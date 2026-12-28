//! Further editions of a series (DI-042).
//!
//! A reprint contains the novels of the main edition under its own numbers. A module therefore only
//! describes which novels an edition contains, and every import derives the issues from the records
//! that it has read anyway.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;

use crate::completeness::{Findings, describe_ranges, ranges};
use crate::{
    AdapterError, CompletenessFinding, CoverFetchResult, FindingKind, FindingSeverity, IssueData,
    SourceDescriptor, SourceReference, WikiAdapter, normalize_and_validate_issue,
    validate_source_reference,
};

/// Key of the main edition, whose issues the adapter reads one by one.
pub const MAIN_EDITION_KEY: &str = "1";

const MAX_KEY_LENGTH: usize = 32;
const MAX_NAME_LENGTH: usize = 100;
const MAX_IDENTIFICATION_LENGTH: usize = 255;
const MAX_REASONS: usize = 5;

/// What a further edition contains.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EditionPlan {
    /// Stable identity within the series, for example `2`. Changing it needs a data migration.
    pub key: &'static str,
    pub name: &'static str,
    /// How collectors recognise a copy, for example a green border.
    pub identification: Option<&'static str>,
    /// Page of the source that documents this edition. All of its issues refer to it.
    pub source_url: &'static str,
    pub sections: &'static [EditionSection],
}

/// Consecutive numbers whose novels follow one another as well.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EditionSection {
    pub first_number: u32,
    pub last_number: u32,
    pub first_novel: EditionNovel,
    /// An issue with several novels carries as many numbers, for example 750/751.
    pub novels_per_issue: u32,
    pub exceptions: &'static [EditionException],
}

/// Reference to a novel. The order puts those of the main edition first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum EditionNovel {
    /// The novel in this issue of the main edition.
    Main(u32),
    /// A novel that the main edition lacks, see [`WikiAdapter::fetch_additional_novel`].
    Additional(u32),
}

/// An issue with other novels than its place in the section suggests. The issues after it are
/// not affected.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EditionException {
    /// First number of the issue.
    pub number: u32,
    pub novels: &'static [EditionNovel],
    /// Page or publication that proves the exception.
    pub source: &'static str,
}

/// The parts of a record that belong to the story and not to the printed issue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NovelData {
    pub title: String,
    pub authors: Vec<String>,
    pub part_number: Option<u32>,
    pub part_total: Option<u32>,
    pub cycle: Option<String>,
    pub keywords: Vec<String>,
    pub notes: Vec<String>,
    /// Where an additional novel appeared before, for example `Gespenster-Krimi 66`. Issues without
    /// their own cover then show the one from there and name it.
    pub first_publication: Option<String>,
    /// Identity of the novel. It has to survive a renamed source page.
    pub source: SourceReference,
}

impl From<&IssueData> for NovelData {
    fn from(issue: &IssueData) -> Self {
        Self {
            title: issue.title.clone(),
            authors: issue.authors.clone(),
            part_number: issue.part_number,
            part_total: issue.part_total,
            cycle: issue.cycle.clone(),
            keywords: issue.keywords.clone(),
            notes: issue.notes.clone(),
            first_publication: None,
            source: issue.source.clone(),
        }
    }
}

/// An issue as the plan describes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlannedIssue {
    pub number: u32,
    /// Last number of an issue that carries several.
    pub number_end: Option<u32>,
    pub novels: Vec<EditionNovel>,
}

/// An issue with the data of its novels.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DerivedIssue {
    pub planned: PlannedIssue,
    pub data: IssueData,
}

/// An issue that cannot be stored because the record of a novel is missing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IncompleteIssue {
    pub planned: PlannedIssue,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DerivedEdition {
    pub issues: Vec<DerivedIssue>,
    pub incomplete: Vec<IncompleteIssue>,
    /// All of them are blocking.
    pub findings: Vec<CompletenessFinding>,
}

/// Records of the current run. A novel without one keeps the reason.
pub type NovelRecords = BTreeMap<EditionNovel, Result<NovelData, String>>;

impl EditionSection {
    /// `None` for a section that cannot be divided into issues.
    fn issues(&self) -> Option<impl Iterator<Item = PlannedIssue>> {
        let size = self.novels_per_issue;
        let count = self
            .last_number
            .checked_sub(self.first_number)?
            .checked_add(1)?;
        if self.first_number == 0 || size == 0 || !count.is_multiple_of(size) {
            return None;
        }
        self.first_novel.checked_add(count - 1)?;
        Some((0..count / size).map(move |index| {
            let offset = index * size;
            let number = self.first_number + offset;
            let exception = self.exceptions.iter().find(|item| item.number == number);
            PlannedIssue {
                number,
                number_end: (size > 1).then(|| number + size - 1),
                novels: exception.map_or_else(
                    || {
                        (offset..offset + size)
                            .filter_map(|offset| self.first_novel.checked_add(offset))
                            .collect()
                    },
                    |exception| exception.novels.to_vec(),
                ),
            }
        }))
    }
}

impl EditionNovel {
    fn checked_add(self, offset: u32) -> Option<Self> {
        match self {
            Self::Main(number) => number.checked_add(offset).map(Self::Main),
            Self::Additional(number) => number.checked_add(offset).map(Self::Additional),
        }
    }

    /// Fetch the cover that belongs to this novel, see [`WikiAdapter::fetch_cover`].
    pub async fn fetch_cover(
        self,
        adapter: &dyn WikiAdapter,
        known_source_sha1: Option<&str>,
    ) -> Result<CoverFetchResult, AdapterError> {
        match self {
            Self::Main(number) => adapter.fetch_cover(number, known_source_sha1).await,
            Self::Additional(number) => {
                adapter
                    .fetch_additional_cover(number, known_source_sha1)
                    .await
            }
        }
    }

    fn describe(self) -> String {
        match self {
            Self::Main(number) => format!("Heft {number} der Hauptauflage"),
            Self::Additional(number) => format!("zusätzlicher Roman {number}"),
        }
    }
}

impl std::fmt::Display for EditionNovel {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Main(number) => write!(formatter, "issue {number} of the main edition"),
            Self::Additional(number) => write!(formatter, "additional novel {number}"),
        }
    }
}

impl EditionPlan {
    /// Issues in the order of the plan. Every number appears once, even if the plan repeats it.
    #[must_use]
    pub fn issues(&self) -> Vec<PlannedIssue> {
        let mut used = BTreeSet::new();
        self.sections
            .iter()
            .filter_map(EditionSection::issues)
            .flatten()
            .filter(|issue| {
                let numbers = issue.numbers();
                let is_new = numbers.clone().all(|number| !used.contains(&number));
                used.extend(numbers);
                is_new
            })
            .collect()
    }

    /// Rules of the plan in German, for the report that a person checks.
    #[must_use]
    pub fn describe(&self) -> Vec<String> {
        let mut lines = Vec::new();
        for section in self.sections {
            let last = section.last_number;
            let mut line = format!(
                "Band {}–{last}: ab {}",
                section.first_number,
                section.first_novel.describe()
            );
            if section.novels_per_issue != 1 {
                let _ = write!(line, ", {} Romane je Heft", section.novels_per_issue);
            }
            lines.push(line);
            lines.extend(section.exceptions.iter().map(|exception| {
                let novels = exception
                    .novels
                    .iter()
                    .map(|novel| novel.describe())
                    .collect::<Vec<_>>()
                    .join(" und ");
                format!(
                    "Band {}: {novels} (Beleg: {})",
                    exception.number, exception.source
                )
            }));
        }
        lines
    }

    /// Errors in the plan itself, whatever the source says.
    #[must_use]
    pub fn structure_findings(&self) -> Vec<CompletenessFinding> {
        let mut numbers = BTreeSet::new();
        let mut repeated = BTreeSet::new();
        let mut empty = Vec::new();
        let mut unproven = Vec::new();
        let mut misplaced = Vec::new();
        let mut unusable = Vec::new();
        let mut novels: BTreeMap<EditionNovel, u32> = BTreeMap::new();
        let mut repeating = BTreeSet::new();

        for section in self.sections {
            let Some(issues) = section.issues() else {
                unusable.push(section.first_number);
                continue;
            };
            let mut first_numbers = BTreeSet::new();
            for issue in issues {
                first_numbers.insert(issue.number);
                for number in issue.numbers() {
                    if !numbers.insert(number) {
                        repeated.insert(number);
                    }
                }
                if issue.novels.is_empty() {
                    empty.push(issue.number);
                }
                for novel in issue.novels {
                    if let Some(first) = novels.insert(novel, issue.number) {
                        repeating.extend([first, issue.number]);
                    }
                }
            }
            for exception in section.exceptions {
                if exception.source.trim().is_empty() {
                    unproven.push(exception.number);
                }
                // The second of two exceptions for one number would never apply.
                if !first_numbers.remove(&exception.number) {
                    misplaced.push(exception.number);
                }
            }
        }
        let last = numbers.last().copied().unwrap_or(0);
        let missing = (1..=last)
            .filter(|number| !numbers.contains(number))
            .collect::<Vec<_>>();

        let mut findings = Findings::default();
        if numbers.is_empty() {
            findings.push_blocking(
                FindingKind::Gap,
                "The edition contains no issue".to_string(),
            );
        }
        let sorted = |mut numbers: Vec<u32>| {
            numbers.sort_unstable();
            numbers.dedup();
            numbers
        };
        for (kind, numbers, message) in [
            (FindingKind::Gap, missing, "Missing in the edition"),
            (FindingKind::Gap, empty, "Without any novel"),
            (
                FindingKind::Duplicate,
                repeated.into_iter().collect(),
                "Described more than once",
            ),
            (
                FindingKind::Duplicate,
                repeating.into_iter().collect(),
                "The same novel appears several times in this edition",
            ),
            (
                FindingKind::MissingSource,
                unproven,
                "Exceptions without a source",
            ),
            (
                FindingKind::UnsupportedStructure,
                misplaced,
                "Exceptions that match no issue of their section",
            ),
            (
                FindingKind::UnsupportedStructure,
                unusable,
                "Sections that cannot be divided into issues, starting with",
            ),
        ] {
            findings.add(
                kind,
                FindingSeverity::Blocking,
                &sorted(numbers),
                |numbers| format!("{message}: {numbers}"),
            );
        }
        findings.0
    }

    /// Fill the plan with the records of the current run.
    #[must_use]
    pub fn derive(&self, descriptor: SourceDescriptor, records: &NovelRecords) -> DerivedEdition {
        let mut issues = Vec::new();
        let mut incomplete = Vec::new();
        for planned in self.issues() {
            let mut novels = Vec::with_capacity(planned.novels.len());
            let mut reasons = Vec::new();
            for reference in &planned.novels {
                match records.get(reference) {
                    Some(Ok(novel)) => novels.push(novel),
                    Some(Err(reason)) => reasons.push(format!("{reference}: {reason}")),
                    None => reasons.push(format!("{reference} has not been imported")),
                }
            }
            if novels.is_empty() && reasons.is_empty() {
                reasons.push("The issue has no novel".to_string());
            }
            if reasons.is_empty() {
                let data = self.issue_data(descriptor, planned.number, &novels);
                issues.push(DerivedIssue { planned, data });
            } else {
                incomplete.push(IncompleteIssue {
                    planned,
                    reason: reasons.join("; "),
                });
            }
        }

        let mut findings = Findings(self.structure_findings());
        let without_record = incomplete
            .iter()
            .filter(|issue| !issue.planned.novels.is_empty())
            .collect::<Vec<_>>();
        let reasons = without_record
            .iter()
            .take(MAX_REASONS)
            .map(|issue| issue.reason.as_str())
            .collect::<Vec<_>>()
            .join("; ");
        findings.add(
            FindingKind::UnknownNovel,
            FindingSeverity::Blocking,
            &without_record
                .iter()
                .map(|issue| issue.planned.number)
                .collect::<Vec<_>>(),
            |numbers| format!("Novels without a usable record in {numbers}: {reasons}"),
        );
        DerivedEdition {
            issues,
            incomplete,
            findings: findings.0,
        }
    }

    /// The date and the cover artists of the first publication say nothing about a reprint.
    fn issue_data(
        &self,
        descriptor: SourceDescriptor,
        number: u32,
        novels: &[&NovelData],
    ) -> IssueData {
        let merged = |values: fn(&NovelData) -> &Vec<String>| {
            novels
                .iter()
                .flat_map(|novel| values(novel))
                .cloned()
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect::<Vec<_>>()
        };
        let single = match novels {
            [novel] => Some(novel),
            _ => None,
        };
        let cycle = novels.first().and_then(|novel| novel.cycle.clone());
        IssueData {
            issue_number: number,
            title: novels
                .iter()
                .map(|novel| novel.title.as_str())
                .collect::<Vec<_>>()
                .join(" / "),
            authors: merged(|novel| &novel.authors),
            published_at: None,
            part_number: single.and_then(|novel| novel.part_number),
            part_total: single.and_then(|novel| novel.part_total),
            cycle: cycle.filter(|_| novels.iter().all(|novel| novel.cycle == novels[0].cycle)),
            cover_artists: Vec::new(),
            keywords: merged(|novel| &novel.keywords),
            notes: merged(|novel| &novel.notes),
            source: SourceReference {
                source_key: descriptor.source_key.to_string(),
                source_record_id: format!("{}#{}-{number}", descriptor.series_record_id, self.key),
                source_url: self.source_url.to_string(),
            },
        }
    }
}

impl PlannedIssue {
    #[must_use]
    pub fn numbers(&self) -> std::ops::RangeInclusive<u32> {
        self.number..=self.number_end.unwrap_or(self.number)
    }

    /// The number as it is printed, for example `750–751`.
    #[must_use]
    pub fn label(&self) -> String {
        describe_ranges(&ranges(&self.numbers().collect::<Vec<_>>()))
    }
}

/// All novels of the plans that the main edition lacks, each of them once.
#[must_use]
pub fn additional_novels(plans: &[EditionPlan]) -> BTreeSet<u32> {
    plans
        .iter()
        .flat_map(EditionPlan::issues)
        .flat_map(|issue| issue.novels)
        .filter_map(|novel| match novel {
            EditionNovel::Additional(number) => Some(number),
            EditionNovel::Main(_) => None,
        })
        .collect()
}

/// Check what identifies the editions of an adapter. [`EditionPlan::derive`] checks the contents.
pub fn validate_edition_plans(
    descriptor: SourceDescriptor,
    plans: &[EditionPlan],
) -> Result<(), AdapterError> {
    let mut keys = BTreeSet::from([MAIN_EDITION_KEY]);
    for plan in plans {
        let invalid = |problem: &str| {
            Err(AdapterError::Other(format!(
                "Edition '{}' {problem}",
                plan.key
            )))
        };
        let is_key = (1..=MAX_KEY_LENGTH).contains(&plan.key.len())
            && plan
                .key
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-');
        if !is_key {
            return invalid("needs a key of up to 32 lowercase letters, digits and hyphens");
        }
        if !keys.insert(plan.key) {
            return invalid("has a key that another edition of the series uses");
        }
        if plan.name.trim().is_empty() || plan.name.chars().count() > MAX_NAME_LENGTH {
            return invalid("needs a name of up to 100 characters");
        }
        if plan.identification.is_some_and(|text| {
            text.trim().is_empty() || text.chars().count() > MAX_IDENTIFICATION_LENGTH
        }) {
            return invalid("needs an identification of up to 255 characters or none");
        }
        validate_source_reference(
            descriptor,
            &SourceReference {
                source_key: descriptor.source_key.to_string(),
                source_record_id: plan.key.to_string(),
                source_url: plan.source_url.to_string(),
            },
        )?;
    }
    Ok(())
}

/// Apply the rules for issues to a novel that appeared in further editions only.
pub fn normalize_and_validate_novel(
    descriptor: SourceDescriptor,
    novel: NovelData,
) -> Result<NovelData, AdapterError> {
    const NUMBER: u32 = 1;
    let first_publication = novel
        .first_publication
        .map(|publication| publication.trim().to_string());
    if first_publication
        .as_deref()
        .is_some_and(|name| name.is_empty() || name.chars().count() > MAX_NAME_LENGTH)
    {
        return Err(AdapterError::Parse(format!(
            "The first publication of a novel needs a name of 1 to {MAX_NAME_LENGTH} characters"
        )));
    }
    let issue = IssueData {
        issue_number: NUMBER,
        title: novel.title,
        authors: novel.authors,
        published_at: None,
        part_number: novel.part_number,
        part_total: novel.part_total,
        cycle: novel.cycle,
        cover_artists: Vec::new(),
        keywords: novel.keywords,
        notes: novel.notes,
        source: novel.source,
    };
    normalize_and_validate_issue(descriptor, NUMBER, issue).map(|issue| NovelData {
        first_publication,
        ..NovelData::from(&issue)
    })
}

/// Read one additional novel, repeating requests that failed temporarily.
pub async fn fetch_additional_novel(
    adapter: &dyn WikiAdapter,
    number: u32,
) -> Result<NovelData, AdapterError> {
    let novel = crate::retry::with_retry(|| adapter.fetch_additional_novel(number)).await?;
    normalize_and_validate_novel(adapter.source_descriptor(), novel)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DESCRIPTOR: SourceDescriptor = SourceDescriptor {
        source_key: "edition-test",
        display_name: "Edition Test",
        allowed_host: "example.test",
        series_name: "Auflagenserie",
        series_slug: "edition-series",
        series_record_id: "Overview",
        series_url: "https://example.test/series",
    };

    const PLAN: EditionPlan = EditionPlan {
        key: "2",
        name: "2. Auflage",
        identification: Some("grüner Rand"),
        source_url: "https://example.test/editions",
        sections: &[
            section(1, 2, EditionNovel::Additional(1)),
            EditionSection {
                exceptions: &[EditionException {
                    number: 4,
                    novels: &[EditionNovel::Additional(9)],
                    source: "Editorial of issue 4",
                }],
                ..section(3, 5, EditionNovel::Main(1))
            },
            EditionSection {
                novels_per_issue: 2,
                ..section(6, 9, EditionNovel::Main(4))
            },
        ],
    };

    const fn section(first: u32, last: u32, first_novel: EditionNovel) -> EditionSection {
        EditionSection {
            first_number: first,
            last_number: last,
            first_novel,
            novels_per_issue: 1,
            exceptions: &[],
        }
    }

    fn plan_with(sections: Vec<EditionSection>) -> EditionPlan {
        EditionPlan {
            sections: Box::leak(sections.into_boxed_slice()),
            ..PLAN
        }
    }

    fn exception(
        number: u32,
        novels: &'static [EditionNovel],
        source: &'static str,
    ) -> &'static [EditionException] {
        Box::leak(Box::new([EditionException {
            number,
            novels,
            source,
        }]))
    }

    fn novel(name: &str) -> NovelData {
        NovelData {
            first_publication: None,
            title: format!("Title {name}"),
            authors: vec![format!("Author {name}"), "Shared author".to_string()],
            part_number: Some(1),
            part_total: Some(2),
            cycle: Some("Cycle".to_string()),
            keywords: vec!["shared".to_string(), name.to_string()],
            notes: vec![format!("Note {name}")],
            source: SourceReference {
                source_key: DESCRIPTOR.source_key.to_string(),
                source_record_id: format!("Novel:{name}"),
                source_url: "https://example.test/novel".to_string(),
            },
        }
    }

    fn records() -> NovelRecords {
        (1..=7)
            .map(|number| {
                let record = novel(&format!("main {number}"));
                (EditionNovel::Main(number), Ok(record))
            })
            .chain([1, 2, 9].map(|number| {
                let record = novel(&format!("extra {number}"));
                (EditionNovel::Additional(number), Ok(record))
            }))
            .collect()
    }

    /// Kinds of the findings with the numbers they name.
    fn found(plan: &EditionPlan) -> Vec<(FindingKind, String)> {
        plan.derive(DESCRIPTOR, &records())
            .findings
            .into_iter()
            .map(|finding| {
                assert_eq!(finding.severity, FindingSeverity::Blocking);
                (finding.kind, describe_ranges(&finding.issues))
            })
            .collect()
    }

    #[test]
    fn a_plan_expresses_runs_shifts_replacements_and_double_issues() {
        use EditionNovel::{Additional, Main};

        let issues = PLAN
            .issues()
            .into_iter()
            .map(|issue| (issue.label(), issue.novels))
            .collect::<Vec<_>>();
        assert_eq!(
            issues,
            [
                ("1".to_string(), vec![Additional(1)]),
                ("2".to_string(), vec![Additional(2)]),
                ("3".to_string(), vec![Main(1)]),
                // The replacement does not move the issue after it.
                ("4".to_string(), vec![Additional(9)]),
                ("5".to_string(), vec![Main(3)]),
                ("6–7".to_string(), vec![Main(4), Main(5)]),
                ("8–9".to_string(), vec![Main(6), Main(7)]),
            ]
        );
        assert_eq!(
            PLAN.describe(),
            [
                "Band 1–2: ab zusätzlicher Roman 1",
                "Band 3–5: ab Heft 1 der Hauptauflage",
                "Band 4: zusätzlicher Roman 9 (Beleg: Editorial of issue 4)",
                "Band 6–9: ab Heft 4 der Hauptauflage, 2 Romane je Heft",
            ]
        );
        assert_eq!(found(&PLAN), []);
        assert_eq!(additional_novels(&[PLAN, PLAN]), BTreeSet::from([1, 2, 9]));
    }

    #[test]
    fn derived_issues_carry_the_data_of_their_novels_but_not_of_the_first_print() {
        let edition = PLAN.derive(DESCRIPTOR, &records());
        assert_eq!(edition.incomplete, []);

        let single = &edition.issues[2].data;
        assert_eq!(single.issue_number, 3);
        assert_eq!(single.title, "Title main 1");
        assert_eq!(single.authors, ["Author main 1", "Shared author"]);
        assert_eq!((single.part_number, single.part_total), (Some(1), Some(2)));
        assert_eq!(single.notes, ["Note main 1"]);
        assert_eq!(single.published_at, None);
        assert_eq!(single.source.source_key, "edition-test");
        assert_eq!(single.source.source_record_id, "Overview#2-3");
        assert_eq!(single.source.source_url, "https://example.test/editions");

        let double = &edition.issues[5];
        assert_eq!(double.planned.number_end, Some(7));
        assert_eq!(double.data.title, "Title main 4 / Title main 5");
        assert_eq!(
            double.data.authors,
            ["Author main 4", "Author main 5", "Shared author"]
        );
        assert_eq!(double.data.keywords, ["main 4", "main 5", "shared"]);
        assert_eq!(
            (double.data.part_number, double.data.part_total),
            (None, None)
        );
        assert_eq!(double.data.cycle.as_deref(), Some("Cycle"));

        // A cycle that only one of the novels belongs to is not the cycle of the issue.
        let mut mixed = records();
        let mut other = novel("main 5");
        other.cycle = None;
        mixed.insert(EditionNovel::Main(5), Ok(other));
        assert_eq!(PLAN.derive(DESCRIPTOR, &mixed).issues[5].data.cycle, None);
    }

    #[test]
    fn issues_without_all_records_are_left_out_and_explained() {
        let mut records = records();
        records.remove(&EditionNovel::Main(5));
        records.insert(EditionNovel::Additional(9), Err("Rate limited".to_string()));
        let edition = PLAN.derive(DESCRIPTOR, &records);
        assert_eq!(edition.issues.len(), 5);
        assert_eq!(
            edition
                .incomplete
                .iter()
                .map(|issue| (issue.planned.number, issue.reason.as_str()))
                .collect::<Vec<_>>(),
            [
                (4, "additional novel 9: Rate limited"),
                (6, "issue 5 of the main edition has not been imported"),
            ]
        );
        assert_eq!(edition.findings.len(), 1);
        assert_eq!(edition.findings[0].kind, FindingKind::UnknownNovel);
        assert_eq!(edition.findings[0].severity, FindingSeverity::Blocking);
        assert!(
            edition.findings[0]
                .message
                .contains("in 4, 6: additional novel 9")
        );
    }

    #[test]
    fn missing_repeated_and_empty_numbers_are_reported() {
        use EditionNovel::Main;
        assert_eq!(
            found(&plan_with(vec![
                section(2, 3, Main(1)),
                section(5, 5, Main(3))
            ])),
            [(FindingKind::Gap, "1, 4".to_string())]
        );
        let repeated = plan_with(vec![section(1, 3, Main(1)), section(3, 4, Main(4))]);
        assert_eq!(
            found(&repeated),
            [(FindingKind::Duplicate, "3".to_string())]
        );
        assert_eq!(repeated.issues().len(), 4);
        assert_eq!(
            found(&plan_with(vec![])),
            [(FindingKind::Gap, String::new())]
        );
        let empty = EditionSection {
            exceptions: exception(2, &[], "Editorial"),
            ..section(1, 3, Main(1))
        };
        let empty = plan_with(vec![empty]);
        assert_eq!(found(&empty), [(FindingKind::Gap, "2".to_string())]);
        assert_eq!(empty.derive(DESCRIPTOR, &records()).incomplete.len(), 1);
    }

    #[test]
    fn repeated_and_unknown_novels_are_reported() {
        use EditionNovel::Main;
        assert_eq!(
            found(&plan_with(vec![
                section(1, 2, Main(1)),
                section(3, 4, Main(2))
            ])),
            [(FindingKind::Duplicate, "2–3".to_string())]
        );
        assert_eq!(
            found(&plan_with(vec![section(1, 3, Main(6))])),
            [(FindingKind::UnknownNovel, "3".to_string())]
        );
    }

    #[test]
    fn exceptions_need_a_source_and_an_issue() {
        use EditionNovel::{Additional, Main};
        let with = |exceptions| {
            plan_with(vec![EditionSection {
                exceptions,
                ..section(1, 3, Main(1))
            }])
        };
        assert_eq!(
            found(&with(exception(2, &[Additional(9)], " "))),
            [(FindingKind::MissingSource, "2".to_string())]
        );
        assert_eq!(
            found(&with(exception(4, &[Additional(9)], "Editorial"))),
            [(FindingKind::UnsupportedStructure, "4".to_string())]
        );
        // The second number of a double issue does not start an issue of its own.
        let double = plan_with(vec![EditionSection {
            novels_per_issue: 2,
            exceptions: exception(2, &[Additional(9)], "Editorial"),
            ..section(1, 4, Main(1))
        }]);
        assert_eq!(
            found(&double),
            [(FindingKind::UnsupportedStructure, "2".to_string())]
        );
    }

    #[test]
    fn sections_that_cannot_be_divided_are_reported_without_a_panic() {
        use EditionNovel::Main;
        for section in [
            section(3, 2, Main(1)),
            section(0, 2, Main(1)),
            section(0, u32::MAX, Main(1)),
            section(1, 3, Main(u32::MAX)),
            EditionSection {
                novels_per_issue: 0,
                ..section(1, 3, Main(1))
            },
            EditionSection {
                novels_per_issue: 2,
                ..section(1, 3, Main(1))
            },
        ] {
            let plan = plan_with(vec![section]);
            let kinds = found(&plan).into_iter().map(|(kind, _)| kind);
            assert!(
                kinds
                    .collect::<Vec<_>>()
                    .contains(&FindingKind::UnsupportedStructure),
                "{section:?}"
            );
            assert_eq!(plan.issues(), []);
        }
    }

    #[test]
    fn edition_identities_are_validated() {
        let check = |plans: &[EditionPlan]| validate_edition_plans(DESCRIPTOR, plans);
        assert!(check(&[]).is_ok());
        assert!(
            check(&[
                PLAN,
                EditionPlan {
                    key: "2-special",
                    ..PLAN
                }
            ])
            .is_ok()
        );
        for (plan, expected) in [
            (EditionPlan { key: "", ..PLAN }, "needs a key"),
            (
                EditionPlan {
                    key: "2. Auflage",
                    ..PLAN
                },
                "needs a key",
            ),
            (
                EditionPlan {
                    key: "123456789012345678901234567890123",
                    ..PLAN
                },
                "needs a key",
            ),
            (
                EditionPlan {
                    key: MAIN_EDITION_KEY,
                    ..PLAN
                },
                "another edition",
            ),
            (EditionPlan { name: " ", ..PLAN }, "needs a name"),
            (
                EditionPlan {
                    identification: Some(""),
                    ..PLAN
                },
                "needs an identification",
            ),
            (
                EditionPlan {
                    source_url: "https://other.test/editions",
                    ..PLAN
                },
                "other.test",
            ),
        ] {
            let error = check(&[plan]).unwrap_err().to_string();
            assert!(error.contains(expected), "{error}");
        }
        assert!(check(&[PLAN, PLAN]).is_err());
    }

    #[test]
    fn additional_novels_follow_the_rules_for_issues() {
        let mut untidy = novel("extra");
        untidy.title = " Title ".to_string();
        untidy.authors = vec!["B".to_string(), " A".to_string(), String::new()];
        let tidy = normalize_and_validate_novel(DESCRIPTOR, untidy).unwrap();
        assert_eq!(tidy.title, "Title");
        assert_eq!(tidy.authors, ["A", "B"]);
        assert_eq!(tidy.first_publication, None);

        let publication = |name: &str| {
            let mut reprint = novel("extra");
            reprint.first_publication = Some(name.to_string());
            normalize_and_validate_novel(DESCRIPTOR, reprint).map(|novel| novel.first_publication)
        };
        assert_eq!(
            publication(" Magazine 7 ").unwrap().as_deref(),
            Some("Magazine 7")
        );
        assert!(publication(&"x".repeat(MAX_NAME_LENGTH)).is_ok());
        for invalid in ["", "  ", &"x".repeat(MAX_NAME_LENGTH + 1)] {
            assert!(publication(invalid).is_err(), "{invalid:?}");
        }

        for change in [
            (|novel| novel.title.clear()) as fn(&mut NovelData),
            |novel| novel.authors.clear(),
            |novel| novel.source.source_key = "other".to_string(),
        ] {
            let mut broken = novel("extra");
            change(&mut broken);
            assert!(normalize_and_validate_novel(DESCRIPTOR, broken).is_err());
        }
    }
}
