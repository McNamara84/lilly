//! Completeness audit of one publication line (DI-012).
//!
//! The same rules run in two places: the audit command writes a report before a series is
//! supported, and every import checks the current source again.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt::Write as _;

use chrono::{DateTime, Days, NaiveDate, Utc};
use serde::{Deserialize, Serialize};

use crate::editions::{
    EditionNovel, EditionPlan, NovelRecords, additional_novels, fetch_additional_novel,
    validate_edition_plans,
};
use crate::retry::{fetch_issue_details_with_retry, fetch_issue_list_with_retry};
use crate::{
    AdapterError, IssueData, PreparedIssue, SeriesData, SeriesStatus, WikiAdapter,
    normalize_and_validate_series, prepare_issue_for_import, validate_reference_record,
};

/// A running series without a newer issue for this long is probably not maintained any more.
const OUTDATED_AFTER_DAYS: u64 = 90;
/// Smaller steps back are ordinary shifts of single publication dates.
const RESTART_AFTER_DAYS: u64 = 365;
const MAX_REASONS: usize = 5;

/// What an adapter imports: exactly one sequence of issues with one numbering.
///
/// Restarts and spin-offs are lines of their own with their own adapter. Reprints belong to the same
/// adapter as further editions, see [`WikiAdapter::editions`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PublicationLine {
    pub name: &'static str,
    /// How the publisher counts the issues of this line.
    pub numbering: &'static str,
    pub first_issue: u32,
    /// Numbers that verifiably never appeared.
    pub explained_gaps: &'static [ExplainedGap],
    /// Whether every published issue needs a date. Only series that LILLY supported before the
    /// audit existed may do without.
    pub requires_dates: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExplainedGap {
    pub first: u32,
    pub last: u32,
    pub reason: &'static str,
}

impl PublicationLine {
    pub const REGULAR: Self = Self {
        name: "Reguläre Heftserie, Erstauflage",
        numbering: "Fortlaufend ab Heft 1",
        first_issue: 1,
        explained_gaps: &[],
        requires_dates: true,
    };

    fn explains(&self, number: u32) -> bool {
        self.explained_gaps
            .iter()
            .any(|gap| (gap.first..=gap.last).contains(&number))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FindingKind {
    Gap,
    Duplicate,
    MalformedValue,
    MissingDate,
    UnsupportedStructure,
    Outdated,
    /// A further edition refers to a novel without a record.
    UnknownNovel,
    /// Nothing proves an exception of a further edition.
    MissingSource,
}

impl FindingKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Gap => "gap",
            Self::Duplicate => "duplicate",
            Self::MalformedValue => "malformed_value",
            Self::MissingDate => "missing_date",
            Self::UnsupportedStructure => "unsupported_structure",
            Self::Outdated => "outdated",
            Self::UnknownNovel => "unknown_novel",
            Self::MissingSource => "missing_source",
        }
    }

    const fn label(self) -> &'static str {
        match self {
            Self::Gap => "Lücke",
            Self::Duplicate => "Dublette",
            Self::MalformedValue => "Fehlerhafte Angabe",
            Self::MissingDate => "Fehlendes Datum",
            Self::UnsupportedStructure => "Nicht unterstützte Struktur",
            Self::Outdated => "Veraltet",
            Self::UnknownNovel => "Unbekannter Roman",
            Self::MissingSource => "Fehlender Beleg",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FindingSeverity {
    /// Known and accepted, only part of the report.
    Info,
    /// A person has to decide.
    Warning,
    /// The series is not complete.
    Blocking,
}

impl FindingSeverity {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Info => "info",
            Self::Warning => "warning",
            Self::Blocking => "blocking",
        }
    }

    const fn label(self) -> &'static str {
        match self {
            Self::Info => "Hinweis",
            Self::Warning => "Warnung",
            Self::Blocking => "Blockiert",
        }
    }
}

/// Consecutive issue numbers, both ends included.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssueRange {
    pub first: u32,
    pub last: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CompletenessFinding {
    pub kind: FindingKind,
    pub severity: FindingSeverity,
    pub issues: Vec<IssueRange>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditedIssue {
    pub issue_number: u32,
    pub title: String,
    pub published_at: Option<NaiveDate>,
}

impl From<&IssueData> for AuditedIssue {
    fn from(issue: &IssueData) -> Self {
        Self {
            issue_number: issue.issue_number,
            title: issue.title.clone(),
            published_at: issue.published_at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReportedGap {
    pub first: u32,
    pub last: u32,
    pub reason: String,
}

/// Machine-readable result of an audit. [`Self::to_markdown`] is the version for people.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CompletenessReport {
    pub passed: bool,
    /// Time at which the source was read.
    pub audited_at: DateTime<Utc>,
    pub source_key: String,
    pub source_record_id: String,
    pub source_url: String,
    pub series_name: String,
    pub series_slug: String,
    pub publication_line: String,
    pub numbering: String,
    pub first_issue: u32,
    pub explained_gaps: Vec<ReportedGap>,
    /// `running`, `completed` or `cancelled`.
    pub status: String,
    pub published_issues: u32,
    pub latest_issue: Option<AuditedIssue>,
    /// Issues with a future date. They do not count as published.
    pub announced_issues: Vec<AuditedIssue>,
    pub covers_permitted: bool,
    pub findings: Vec<CompletenessFinding>,
    /// Further editions, which are derived from the main edition.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub editions: Vec<AuditedEdition>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditedEdition {
    pub key: String,
    pub name: String,
    pub identification: Option<String>,
    pub source_url: String,
    pub issues: u32,
    /// The rules of the plan, see [`EditionPlan::describe`].
    pub contents: Vec<String>,
    pub findings: Vec<CompletenessFinding>,
}

impl AuditedEdition {
    #[must_use]
    pub fn new(plan: &EditionPlan, findings: Vec<CompletenessFinding>) -> Self {
        Self {
            key: plan.key.to_string(),
            name: plan.name.to_string(),
            identification: plan.identification.map(ToString::to_string),
            source_url: plan.source_url.to_string(),
            issues: u32::try_from(plan.issues().len()).unwrap_or(u32::MAX),
            contents: plan.describe(),
            findings,
        }
    }

    fn report_lines(&self) -> Vec<String> {
        let mut lines = vec![
            format!("Quellseite: {}", self.source_url),
            format!("Schlüssel: {}", self.key),
            format!("Hefte: {}", self.issues),
        ];
        if let Some(identification) = &self.identification {
            lines.push(format!("Erkennungsmerkmal: {identification}"));
        }
        lines.extend(self.contents.iter().cloned());
        lines.extend(self.findings.iter().map(CompletenessFinding::report_line));
        lines
    }
}

impl CompletenessFinding {
    fn report_line(&self) -> String {
        format!(
            "**{} ({})**: {}",
            self.kind.label(),
            self.severity.label(),
            self.message
        )
    }
}

#[derive(Default)]
pub(crate) struct Findings(pub(crate) Vec<CompletenessFinding>);

impl Findings {
    /// A finding that concerns no particular issue.
    pub(crate) fn push_blocking(&mut self, kind: FindingKind, message: String) {
        self.0.push(CompletenessFinding {
            kind,
            severity: FindingSeverity::Blocking,
            issues: Vec::new(),
            message,
        });
    }

    /// Nothing is added without affected issues. The message receives their numbers.
    pub(crate) fn add(
        &mut self,
        kind: FindingKind,
        severity: FindingSeverity,
        numbers: &[u32],
        message: impl FnOnce(String) -> String,
    ) {
        if numbers.is_empty() {
            return;
        }
        let issues = ranges(numbers);
        let message = message(describe_ranges(&issues));
        self.0.push(CompletenessFinding {
            kind,
            severity,
            issues,
            message,
        });
    }
}

/// Collects what the source says about every listed issue.
#[derive(Debug, Default)]
pub struct CompletenessAudit {
    listed: BTreeSet<u32>,
    repeated: BTreeSet<u32>,
    published: BTreeMap<u32, AuditedIssue>,
    announced: BTreeMap<u32, AuditedIssue>,
    invalid: BTreeMap<u32, String>,
    /// Source record or address to the issue that used it first.
    identities: HashMap<String, u32>,
}

impl CompletenessAudit {
    #[must_use]
    pub fn new(listed: &[u32]) -> Self {
        let mut audit = Self::default();
        for number in listed {
            if !audit.listed.insert(*number) {
                audit.repeated.insert(*number);
            }
        }
        audit
    }

    pub fn record(&mut self, issue: &PreparedIssue) {
        let (issue, target) = match issue {
            PreparedIssue::Published(issue) => (issue, &mut self.published),
            PreparedIssue::Future(issue) => (issue, &mut self.announced),
        };
        target.insert(issue.issue_number, issue.into());
        for identity in [&issue.source.source_record_id, &issue.source.source_url] {
            let first = *self
                .identities
                .entry(identity.clone())
                .or_insert(issue.issue_number);
            if first != issue.issue_number {
                self.repeated.extend([first, issue.issue_number]);
            }
        }
    }

    pub fn record_invalid(&mut self, issue_number: u32, reason: &str) {
        self.published.remove(&issue_number);
        self.invalid.insert(issue_number, reason.to_string());
    }

    #[must_use]
    pub fn finish(
        self,
        adapter: &dyn WikiAdapter,
        series: &SeriesData,
        audited_at: DateTime<Utc>,
        today: NaiveDate,
    ) -> CompletenessReport {
        let line = adapter.publication_line();
        let descriptor = adapter.source_descriptor();
        let findings = self.findings(&line, series, today);
        CompletenessReport {
            passed: !findings
                .iter()
                .any(|finding| finding.severity == FindingSeverity::Blocking),
            audited_at,
            source_key: descriptor.source_key.to_string(),
            source_record_id: descriptor.series_record_id.to_string(),
            source_url: descriptor.series_url.to_string(),
            series_name: series.name.clone(),
            series_slug: descriptor.series_slug.to_string(),
            publication_line: line.name.to_string(),
            numbering: line.numbering.to_string(),
            first_issue: line.first_issue,
            explained_gaps: line
                .explained_gaps
                .iter()
                .map(|gap| ReportedGap {
                    first: gap.first,
                    last: gap.last,
                    reason: gap.reason.to_string(),
                })
                .collect(),
            status: series.status.to_string(),
            published_issues: u32::try_from(self.published.len()).unwrap_or(u32::MAX),
            latest_issue: self.published.into_values().next_back(),
            announced_issues: self.announced.into_values().collect(),
            covers_permitted: adapter.covers_permitted(),
            findings,
            editions: Vec::new(),
        }
    }

    fn findings(
        &self,
        line: &PublicationLine,
        series: &SeriesData,
        today: NaiveDate,
    ) -> Vec<CompletenessFinding> {
        let mut findings = Findings::default();
        self.check_sequence(line, series, &mut findings);
        self.check_values(line, &mut findings);
        self.check_structure(line, series, today, &mut findings);
        findings.0
    }

    /// Every number of the line appears exactly once.
    fn check_sequence(&self, line: &PublicationLine, series: &SeriesData, findings: &mut Findings) {
        let last_published = self.last_published();
        // Even an unreadable issue shows how far the series goes.
        let last_known = self.invalid.keys().next_back().copied().unwrap_or(0);
        let last_known = last_known.max(last_published).max(line.first_issue);
        let last_listed = self.listed.last().copied().unwrap_or(0);
        let missing = |first: u32, last: u32| {
            (first..=last)
                .filter(|number| !self.listed.contains(number) && !line.explains(*number))
                .collect::<Vec<_>>()
        };

        findings.add(
            FindingKind::Gap,
            FindingSeverity::Blocking,
            &missing(line.first_issue, last_known),
            |numbers| format!("Not listed by the source: {numbers}"),
        );
        findings.add(
            FindingKind::Gap,
            FindingSeverity::Warning,
            &missing(last_known + 1, last_listed),
            |numbers| {
                format!("Missing between the latest published and an announced issue: {numbers}")
            },
        );
        if let Some(declared) = series.total_issues {
            findings.add(
                FindingKind::Gap,
                if series.status == SeriesStatus::Running {
                    FindingSeverity::Warning
                } else {
                    FindingSeverity::Blocking
                },
                &missing(last_listed.max(last_known) + 1, declared),
                |numbers| {
                    format!("The source declares {declared} issues but does not list {numbers}")
                },
            );
        }
        if self.published.is_empty() {
            findings.push_blocking(
                FindingKind::Gap,
                "The source lists no published issue".to_string(),
            );
        }
        findings.add(
            FindingKind::Duplicate,
            FindingSeverity::Blocking,
            &self.repeated.iter().copied().collect::<Vec<_>>(),
            |numbers| format!("Listed twice or sharing one source record: {numbers}"),
        );
    }

    /// Every published issue has usable data.
    fn check_values(&self, line: &PublicationLine, findings: &mut Findings) {
        let reasons = self.invalid.values().collect::<BTreeSet<_>>();
        let reasons = reasons
            .into_iter()
            .take(MAX_REASONS)
            .cloned()
            .collect::<Vec<_>>()
            .join("; ");
        findings.add(
            FindingKind::MalformedValue,
            FindingSeverity::Blocking,
            &self.invalid.keys().copied().collect::<Vec<_>>(),
            |numbers| format!("Unusable data for {numbers}: {reasons}"),
        );
        let misdated = self.announced.range(..self.last_published());
        findings.add(
            FindingKind::MalformedValue,
            FindingSeverity::Blocking,
            &misdated.map(|(number, _)| *number).collect::<Vec<_>>(),
            |numbers| {
                format!("Dated in the future although later issues have been published: {numbers}")
            },
        );
        let undated = self
            .published
            .values()
            .filter(|issue| issue.published_at.is_none());
        findings.add(
            FindingKind::MissingDate,
            if line.requires_dates {
                FindingSeverity::Blocking
            } else {
                FindingSeverity::Info
            },
            &undated.map(|issue| issue.issue_number).collect::<Vec<_>>(),
            |numbers| format!("No publication date: {numbers}"),
        );
    }

    /// The source describes one line and still maintains it.
    fn check_structure(
        &self,
        line: &PublicationLine,
        series: &SeriesData,
        today: NaiveDate,
        findings: &mut Findings,
    ) {
        let first_issue = line.first_issue;
        findings.add(
            FindingKind::UnsupportedStructure,
            FindingSeverity::Blocking,
            &self
                .listed
                .range(..first_issue)
                .copied()
                .collect::<Vec<_>>(),
            |numbers| {
                format!("Before the first issue {first_issue} of this publication line: {numbers}")
            },
        );
        findings.add(
            FindingKind::UnsupportedStructure,
            FindingSeverity::Warning,
            &self.restarts(),
            |numbers| {
                format!(
                    "Published more than a year before the preceding issue, which may be a \
                     restart, a reprint or a wrong date: {numbers}"
                )
            },
        );
        let latest = self
            .published
            .values()
            .filter_map(|issue| Some((issue.published_at?, issue.issue_number)))
            .max();
        if let Some((date, number)) = latest
            && series.status == SeriesStatus::Running
            && date + Days::new(OUTDATED_AFTER_DAYS) < today
        {
            findings.add(
                FindingKind::Outdated,
                FindingSeverity::Warning,
                &[number],
                |number| {
                    format!("The series is running, but its latest issue {number} is from {date}")
                },
            );
        }
    }

    fn last_published(&self) -> u32 {
        self.published.keys().next_back().copied().unwrap_or(0)
    }

    fn restarts(&self) -> Vec<u32> {
        let mut previous: Option<NaiveDate> = None;
        self.published
            .values()
            .filter_map(|issue| issue.published_at.map(|date| (issue.issue_number, date)))
            .filter(|(_, date)| {
                let is_restart = previous
                    .is_some_and(|previous| *date + Days::new(RESTART_AFTER_DAYS) < previous);
                previous = Some(*date);
                is_restart
            })
            .map(|(number, _)| number)
            .collect()
    }
}

impl CompletenessReport {
    /// Findings somebody has to act on.
    pub fn open_findings(&self) -> impl Iterator<Item = &CompletenessFinding> {
        self.findings
            .iter()
            .filter(|finding| finding.severity != FindingSeverity::Info)
    }

    #[must_use]
    pub fn to_markdown(&self) -> String {
        let issue = |issue: &AuditedIssue| {
            let date = issue.published_at.map_or_else(
                || "ohne Datum".to_string(),
                |date| date.format("%d.%m.%Y").to_string(),
            );
            format!("{} „{}“ ({date})", issue.issue_number, issue.title)
        };
        let status = match self.status.as_str() {
            "running" => "laufend",
            "completed" => "abgeschlossen",
            _ => "eingestellt",
        };
        let mut text = format!(
            "# Vollständigkeitsprüfung: {}\n\n**Ergebnis: {}**\n\n| Merkmal | Wert |\n|---|---|\n",
            self.series_name,
            if self.passed {
                "bestanden"
            } else {
                "nicht bestanden"
            }
        );
        for (label, value) in [
            (
                "Quellseite",
                format!("[{}]({})", self.source_record_id, self.source_url),
            ),
            (
                "Abgerufen am",
                self.audited_at.format("%d.%m.%Y %H:%M UTC").to_string(),
            ),
            ("Publikationslinie", self.publication_line.clone()),
            ("Zählweise", self.numbering.clone()),
            ("Startheft", self.first_issue.to_string()),
            ("Status", status.to_string()),
            ("Erschienene Hefte", self.published_issues.to_string()),
            (
                "Neuestes Heft",
                self.latest_issue
                    .as_ref()
                    .map_or_else(|| "keines".to_string(), issue),
            ),
            (
                "Coverimport",
                if self.covers_permitted {
                    "freigegeben"
                } else {
                    "nicht freigegeben"
                }
                .to_string(),
            ),
        ] {
            let _ = writeln!(text, "| {label} | {} |", value.replace('|', "\\|"));
        }
        let mut section = |title: &str, lines: Vec<String>| {
            let lines = if lines.is_empty() {
                "Keine.".to_string()
            } else {
                lines
                    .iter()
                    .map(|line| format!("- {line}"))
                    .collect::<Vec<_>>()
                    .join("\n")
            };
            let _ = write!(text, "\n## {title}\n\n{lines}\n");
        };
        section(
            "Befunde",
            self.findings
                .iter()
                .map(CompletenessFinding::report_line)
                .collect(),
        );
        section(
            "Erklärte Lücken",
            self.explained_gaps
                .iter()
                .map(|gap| {
                    let range = IssueRange {
                        first: gap.first,
                        last: gap.last,
                    };
                    format!("{}: {}", describe_ranges(&[range]), gap.reason)
                })
                .collect(),
        );
        section(
            "Angekündigte Hefte",
            self.announced_issues.iter().map(issue).collect(),
        );
        for edition in &self.editions {
            section(
                &format!("Weitere Auflage: {}", edition.name),
                edition.report_lines(),
            );
        }
        text
    }
}

/// Read the whole source and audit it. Covers are not requested.
pub async fn audit_adapter(
    adapter: &dyn WikiAdapter,
    audited_at: DateTime<Utc>,
    today: NaiveDate,
    mut progress: impl FnMut(usize, usize),
) -> Result<CompletenessReport, AdapterError> {
    let descriptor = adapter.source_descriptor();
    let series = normalize_and_validate_series(descriptor, adapter.fetch_series_metadata().await?)?;
    let listed = fetch_issue_list_with_retry(adapter).await?;
    let references = adapter.reference_records();
    let plans = adapter.editions();
    validate_edition_plans(descriptor, &plans)?;
    let mut records = NovelRecords::new();
    let mut audit = CompletenessAudit::new(&listed);
    let numbers = audit.listed.iter().copied().collect::<Vec<_>>();
    for (index, number) in numbers.iter().enumerate() {
        progress(index, numbers.len());
        let issue = fetch_issue_details_with_retry(adapter, *number)
            .await
            .and_then(|issue| prepare_issue_for_import(descriptor, *number, issue, today))
            .and_then(|issue| {
                if let PreparedIssue::Published(issue) = &issue {
                    validate_reference_record(&references, issue)?;
                }
                Ok(issue)
            });
        match issue {
            Ok(issue) => {
                audit.record(&issue);
                if let PreparedIssue::Published(issue) = &issue
                    && !plans.is_empty()
                {
                    records.insert(EditionNovel::Main(*number), Ok(issue.into()));
                }
            }
            Err(error) => {
                let error = error.to_string();
                audit.record_invalid(*number, &error);
                records.insert(EditionNovel::Main(*number), Err(error));
            }
        }
    }
    for number in additional_novels(&plans) {
        let novel = fetch_additional_novel(adapter, number).await;
        records.insert(
            EditionNovel::Additional(number),
            novel.map_err(|error| error.to_string()),
        );
    }
    let mut report = audit.finish(adapter, &series, audited_at, today);
    for plan in &plans {
        let findings = plan.derive(descriptor, &records).findings;
        report.passed &= findings.is_empty();
        report.editions.push(AuditedEdition::new(plan, findings));
    }
    Ok(report)
}

/// Merge sorted numbers into ranges.
pub(crate) fn ranges(numbers: &[u32]) -> Vec<IssueRange> {
    let mut ranges: Vec<IssueRange> = Vec::new();
    for number in numbers {
        match ranges.last_mut() {
            Some(range) if range.last.checked_add(1) == Some(*number) => range.last = *number,
            _ => ranges.push(IssueRange {
                first: *number,
                last: *number,
            }),
        }
    }
    ranges
}

pub(crate) fn describe_ranges(ranges: &[IssueRange]) -> String {
    const SHOWN: usize = 20;
    let mut text = ranges
        .iter()
        .take(SHOWN)
        .map(|range| {
            if range.first == range.last {
                range.first.to_string()
            } else {
                format!("{}–{}", range.first, range.last)
            }
        })
        .collect::<Vec<_>>()
        .join(", ");
    if ranges.len() > SHOWN {
        let _ = write!(text, " and {} more", ranges.len() - SHOWN);
    }
    text
}

#[cfg(test)]
mod tests {
    use async_trait::async_trait;

    use super::*;
    use crate::{
        CoverFetchResult, EditionException, EditionSection, NovelData, ReferenceRecord,
        SourceDescriptor, SourceReference,
    };

    const DESCRIPTOR: SourceDescriptor = SourceDescriptor {
        source_key: "audit-test",
        display_name: "Audit Test",
        allowed_host: "example.test",
        series_name: "Prüfserie",
        series_slug: "audit-series",
        series_record_id: "Serie | Prüfserie",
        series_url: "https://example.test/series",
    };

    /// A weekly series of ten issues, the last two of them announced.
    struct Source {
        line: PublicationLine,
        status: SeriesStatus,
        declared_total: Option<u32>,
        listed: Vec<u32>,
        change: fn(&mut IssueData),
        references: Vec<ReferenceRecord>,
        editions: Vec<EditionPlan>,
    }

    impl Default for Source {
        fn default() -> Self {
            Self {
                line: PublicationLine::REGULAR,
                status: SeriesStatus::Running,
                declared_total: None,
                listed: (1..=10).collect(),
                change: |_| {},
                references: Vec::new(),
                editions: Vec::new(),
            }
        }
    }

    fn day(day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 1, 1).unwrap() + Days::new(u64::from(day))
    }

    /// Between the publication of issue 8 and issue 9.
    fn today() -> NaiveDate {
        day(60)
    }

    #[async_trait]
    impl WikiAdapter for Source {
        fn name(&self) -> &'static str {
            "audit-test"
        }
        fn display_name(&self) -> &'static str {
            DESCRIPTOR.display_name
        }
        fn version(&self) -> &'static str {
            "1.0"
        }
        fn source_descriptor(&self) -> SourceDescriptor {
            DESCRIPTOR
        }
        fn publication_line(&self) -> PublicationLine {
            self.line
        }
        fn reference_records(&self) -> Vec<ReferenceRecord> {
            self.references.clone()
        }
        fn editions(&self) -> Vec<EditionPlan> {
            self.editions.clone()
        }
        async fn fetch_additional_novel(&self, number: u32) -> Result<NovelData, AdapterError> {
            if number != 1 {
                return Err(AdapterError::NotFound(format!("additional novel {number}")));
            }
            let mut issue = self.fetch_issue_details(100).await?;
            issue.title = "Nur in der 2. Auflage".to_string();
            Ok(NovelData::from(&issue))
        }
        async fn fetch_series_metadata(&self) -> Result<SeriesData, AdapterError> {
            Ok(SeriesData {
                name: DESCRIPTOR.series_name.to_string(),
                slug: DESCRIPTOR.series_slug.to_string(),
                publisher: None,
                genre: None,
                frequency: None,
                total_issues: self.declared_total,
                status: self.status.clone(),
                source: SourceReference {
                    source_key: DESCRIPTOR.source_key.to_string(),
                    source_record_id: DESCRIPTOR.series_record_id.to_string(),
                    source_url: DESCRIPTOR.series_url.to_string(),
                },
            })
        }
        async fn fetch_issue_list(&self) -> Result<Vec<u32>, AdapterError> {
            Ok(self.listed.clone())
        }
        async fn fetch_issue_details(&self, number: u32) -> Result<IssueData, AdapterError> {
            let mut issue = IssueData {
                issue_number: number,
                title: format!("Heft {number}"),
                authors: vec!["Autorin".to_string()],
                published_at: Some(day(number * 7)),
                part_number: None,
                part_total: None,
                cycle: None,
                cover_artists: Vec::new(),
                keywords: Vec::new(),
                notes: Vec::new(),
                source: SourceReference {
                    source_key: DESCRIPTOR.source_key.to_string(),
                    source_record_id: format!("Heft:{number}"),
                    source_url: format!("https://example.test/{number}"),
                },
            };
            (self.change)(&mut issue);
            Ok(issue)
        }
        async fn fetch_cover(
            &self,
            _: u32,
            _: Option<&str>,
        ) -> Result<CoverFetchResult, AdapterError> {
            unreachable!("the audit does not need covers")
        }
    }

    async fn audit(source: Source) -> CompletenessReport {
        let audited_at = "2026-03-02T10:30:00Z".parse().unwrap();
        audit_adapter(&source, audited_at, today(), |_, _| {})
            .await
            .unwrap()
    }

    /// Audit a source with exactly one problem.
    async fn finding(source: Source) -> (FindingKind, FindingSeverity, Vec<(u32, u32)>) {
        let report = audit(source).await;
        assert_eq!(report.findings.len(), 1, "{:?}", report.findings);
        let finding = &report.findings[0];
        assert_eq!(report.passed, finding.severity != FindingSeverity::Blocking);
        let issues = finding.issues.iter().map(|range| (range.first, range.last));
        (finding.kind, finding.severity, issues.collect())
    }

    #[tokio::test]
    async fn a_complete_series_passes_and_keeps_announced_issues_apart() {
        let report = audit(Source::default()).await;
        assert!(report.passed);
        assert_eq!(report.findings, []);
        assert_eq!(report.published_issues, 8);
        assert_eq!(report.latest_issue.as_ref().unwrap().issue_number, 8);
        let announced = report
            .announced_issues
            .iter()
            .map(|issue| issue.issue_number);
        assert_eq!(announced.collect::<Vec<_>>(), [9, 10]);
        assert!(!report.covers_permitted);
        assert_eq!(report.status, "running");
    }

    #[tokio::test]
    async fn further_editions_are_audited_against_the_records_of_the_main_edition() {
        let edition = |last_number, exception: &'static [EditionException]| EditionPlan {
            key: "2",
            name: "2. Auflage",
            identification: Some("grüner Rand"),
            source_url: "https://example.test/editions",
            sections: Box::leak(Box::new([EditionSection {
                first_number: 1,
                last_number,
                first_novel: EditionNovel::Main(1),
                novels_per_issue: 1,
                exceptions: exception,
            }])),
        };
        let replaced: &[EditionException] = &[EditionException {
            number: 2,
            novels: &[EditionNovel::Additional(1)],
            source: "Impressum",
        }];
        let report = audit(Source {
            editions: vec![edition(8, replaced)],
            ..Source::default()
        })
        .await;
        assert!(report.passed);
        assert_eq!(report.editions[0].issues, 8);
        assert_eq!(report.editions[0].findings, []);
        let text = report.to_markdown();
        assert!(text.contains(
            "## Weitere Auflage: 2. Auflage\n\n- Quellseite: https://example.test/editions\n\
             - Schlüssel: 2\n- Hefte: 8\n- Erkennungsmerkmal: grüner Rand\n\
             - Band 1–8: ab Heft 1 der Hauptauflage\n\
             - Band 2: zusätzlicher Roman 1 (Beleg: Impressum)\n"
        ));
        let json = serde_json::to_string(&report).unwrap();
        assert_eq!(
            serde_json::from_str::<CompletenessReport>(&json).unwrap(),
            report
        );

        // Neither an announced novel nor an unknown one makes the main edition incomplete.
        let unknown: &[EditionException] = &[EditionException {
            number: 2,
            novels: &[EditionNovel::Additional(2)],
            source: "Impressum",
        }];
        let report = audit(Source {
            editions: vec![edition(9, unknown)],
            ..Source::default()
        })
        .await;
        assert!(!report.passed);
        assert_eq!(report.findings, []);
        let finding = &report.editions[0].findings[0];
        assert_eq!(finding.kind, FindingKind::UnknownNovel);
        assert_eq!(describe_ranges(&finding.issues), "2, 9");
        assert!(
            report
                .to_markdown()
                .contains("- **Unbekannter Roman (Blockiert)**: ")
        );

        // Reports of series with one edition look as before.
        let report = audit(Source::default()).await;
        assert!(!serde_json::to_string(&report).unwrap().contains("editions"));
        assert!(!report.to_markdown().contains("Weitere Auflage"));
    }

    #[tokio::test]
    async fn gaps_block_unless_they_are_explained_or_only_announced() {
        use FindingKind::Gap;
        use FindingSeverity::{Blocking, Warning};

        let listed = |numbers: &[u32]| Source {
            listed: numbers.to_vec(),
            ..Source::default()
        };
        assert_eq!(
            finding(listed(&[2, 3, 6, 7, 8])).await,
            (Gap, Blocking, vec![(1, 1), (4, 5)])
        );
        assert_eq!(
            finding(listed(&[1, 2, 3, 4, 5, 6, 7, 8, 10])).await,
            (Gap, Warning, vec![(9, 9)])
        );
        let explained = Source {
            line: PublicationLine {
                explained_gaps: &[ExplainedGap {
                    first: 4,
                    last: 5,
                    reason: "Nie erschienen",
                }],
                ..PublicationLine::REGULAR
            },
            ..listed(&[1, 2, 3, 6, 7, 8])
        };
        let report = audit(explained).await;
        assert!(report.passed && report.findings.is_empty());
        assert_eq!(report.explained_gaps[0].reason, "Nie erschienen");

        let report = audit(listed(&[])).await;
        assert!(!report.passed);
        assert_eq!(report.latest_issue, None);
    }

    #[tokio::test]
    async fn a_declared_total_reveals_missing_final_issues() {
        let declared = |status| Source {
            declared_total: Some(12),
            status,
            ..Source::default()
        };
        assert_eq!(
            finding(declared(SeriesStatus::Completed)).await,
            (FindingKind::Gap, FindingSeverity::Blocking, vec![(11, 12)])
        );
        assert_eq!(
            finding(declared(SeriesStatus::Running)).await.1,
            FindingSeverity::Warning
        );
    }

    #[tokio::test]
    async fn duplicates_block() {
        let listed_twice = Source {
            listed: vec![1, 2, 2, 3, 4, 5, 6, 7, 8],
            ..Source::default()
        };
        assert_eq!(
            finding(listed_twice).await,
            (
                FindingKind::Duplicate,
                FindingSeverity::Blocking,
                vec![(2, 2)]
            )
        );
        let shared_page = Source {
            change: |issue| {
                if issue.issue_number == 5 {
                    issue.source.source_url = "https://example.test/2".to_string();
                }
            },
            ..Source::default()
        };
        assert_eq!(finding(shared_page).await.2, [(2, 2), (5, 5)]);
    }

    #[tokio::test]
    async fn unusable_and_contradictory_values_block() {
        let changed = |change| Source {
            change,
            ..Source::default()
        };
        let without_author = changed(|issue| {
            if issue.issue_number == 8 {
                issue.authors.clear();
            }
        });
        let report = audit(without_author).await;
        assert_eq!(report.findings.len(), 1);
        assert_eq!(report.findings[0].kind, FindingKind::MalformedValue);
        assert!(report.findings[0].message.contains("Issue 8 has no author"));
        assert_eq!(report.published_issues, 7);

        let misdated = changed(|issue| {
            if issue.issue_number == 3 {
                issue.published_at = Some(day(9_000));
            }
        });
        assert_eq!(
            finding(misdated).await,
            (
                FindingKind::MalformedValue,
                FindingSeverity::Blocking,
                vec![(3, 3)]
            )
        );

        let wrong_reference = Source {
            references: vec![ReferenceRecord {
                issue_number: 4,
                title: "Ein anderer Titel",
                authors: &["Autorin"],
                published_at: day(28),
            }],
            ..Source::default()
        };
        assert_eq!(finding(wrong_reference).await.2, [(4, 4)]);
    }

    #[tokio::test]
    async fn missing_dates_block_new_series_only() {
        let undated = |requires_dates| Source {
            line: PublicationLine {
                requires_dates,
                ..PublicationLine::REGULAR
            },
            change: |issue| {
                if issue.issue_number == 2 {
                    issue.published_at = None;
                }
            },
            ..Source::default()
        };
        assert_eq!(
            finding(undated(true)).await,
            (
                FindingKind::MissingDate,
                FindingSeverity::Blocking,
                vec![(2, 2)]
            )
        );
        let report = audit(undated(false)).await;
        assert_eq!(report.findings[0].severity, FindingSeverity::Info);
        assert_eq!(report.open_findings().count(), 0);
    }

    #[tokio::test]
    async fn mixed_lines_and_abandoned_sources_are_noticed() {
        let other_start = Source {
            line: PublicationLine {
                first_issue: 3,
                ..PublicationLine::REGULAR
            },
            ..Source::default()
        };
        assert_eq!(
            finding(other_start).await,
            (
                FindingKind::UnsupportedStructure,
                FindingSeverity::Blocking,
                vec![(1, 2)]
            )
        );
        let restart = Source {
            change: |issue| {
                if issue.issue_number == 5 {
                    issue.published_at = NaiveDate::from_ymd_opt(1980, 1, 1);
                }
            },
            ..Source::default()
        };
        assert_eq!(
            finding(restart).await,
            (
                FindingKind::UnsupportedStructure,
                FindingSeverity::Warning,
                vec![(5, 5)]
            )
        );
        let abandoned = |status| Source {
            status,
            change: |issue| {
                issue.published_at = issue.published_at.map(|date| date - Days::new(200));
            },
            ..Source::default()
        };
        assert_eq!(
            finding(abandoned(SeriesStatus::Running)).await,
            (
                FindingKind::Outdated,
                FindingSeverity::Warning,
                vec![(10, 10)]
            )
        );
        let completed = audit(abandoned(SeriesStatus::Completed)).await;
        assert_eq!(completed.findings, []);
    }

    #[tokio::test]
    async fn the_report_is_readable_and_survives_storage() {
        let source = Source {
            line: PublicationLine {
                explained_gaps: &[ExplainedGap {
                    first: 6,
                    last: 6,
                    reason: "Nie erschienen",
                }],
                ..PublicationLine::REGULAR
            },
            listed: vec![1, 2, 5, 7, 8, 9],
            ..Source::default()
        };
        let report = audit(source).await;
        let text = report.to_markdown();
        for expected in [
            "# Vollständigkeitsprüfung: Prüfserie",
            "**Ergebnis: nicht bestanden**",
            "| Quellseite | [Serie \\| Prüfserie](https://example.test/series) |",
            "| Abgerufen am | 02.03.2026 10:30 UTC |",
            "| Status | laufend |",
            "| Neuestes Heft | 8 „Heft 8“ (26.02.2026) |",
            "| Coverimport | nicht freigegeben |",
            "- **Lücke (Blockiert)**: Not listed by the source: 3–4",
            "- 6: Nie erschienen",
            "- 9 „Heft 9“ (05.03.2026)",
        ] {
            assert!(text.contains(expected), "{expected}\n{text}");
        }
        let json = serde_json::to_value(&report).unwrap();
        assert_eq!(json["findings"][0]["kind"], FindingKind::Gap.as_str());
        assert_eq!(
            json["findings"][0]["severity"],
            FindingSeverity::Blocking.as_str()
        );
        let stored: CompletenessReport = serde_json::from_value(json).unwrap();
        assert_eq!(stored, report);
        assert!(
            audit(Source::default())
                .await
                .to_markdown()
                .contains("## Befunde\n\nKeine.")
        );
    }

    #[test]
    fn long_lists_of_ranges_are_shortened() {
        let numbers = (0..30).map(|index| index * 2 + 1).collect::<Vec<_>>();
        let text = describe_ranges(&ranges(&numbers));
        assert!(text.starts_with("1, 3, 5"));
        assert!(text.ends_with("39 and 10 more"), "{text}");
    }
}
