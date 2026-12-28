//! Derives the issues of further editions after the main edition has been imported (DI-042).
//!
//! The counters of an import job describe the main edition only. Problems of a further edition are
//! recorded with its key, so they never keep the main edition from being released.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use lilly_importer_core::{
    DerivedIssue, EditionNovel, EditionPlan, MAIN_EDITION_KEY, NovelRecords, PlannedIssue,
    WikiAdapter, additional_novels, fetch_additional_novel, validate_edition_plans,
};

use super::import::{
    COMPLETENESS_STAGE, CanonicalIssue, CoverImportResult, IssueOutcome, StoredCover,
    cancel_if_requested, cleanup_replaced_cover, cover_directory, discard_created_cover,
    fetch_and_store_cover, issue_metadata_update, summarize_missing_source_numbers,
};
use crate::db::import_jobs::{self, ImportFinding};
use crate::db::import_review::{self, ReviewResultUpdate};
use crate::db::{editions, issues, novels};
use crate::models::series::IssueResponse;
use crate::routes::AppStateInner;

const COVER_NOTE: &str = "Issues of a further edition show the cover of the main edition";

/// Covers from earlier publications of additional novels. Issues with these novels show them.
type EarlierCovers = BTreeMap<EditionNovel, CoverImportResult>;

pub(super) struct EditionImport<'a> {
    pub state: &'a AppStateInner,
    pub adapter: &'a dyn WikiAdapter,
    pub series_id: u32,
    pub main_edition_id: u32,
    pub job_id: u32,
}

impl EditionImport<'_> {
    /// `records` holds the novels of the main edition that this run has stored. Returns `false`
    /// if the import was cancelled.
    pub(super) async fn run(
        &self,
        plans: &[EditionPlan],
        mut records: NovelRecords,
    ) -> Result<bool, anyhow::Error> {
        if plans.is_empty() {
            return Ok(true);
        }
        if let Err(error) = validate_edition_plans(self.adapter.source_descriptor(), plans) {
            // Without usable keys there is no edition that the problem could belong to.
            self.record_finding(
                MAIN_EDITION_KEY,
                "editions",
                "info",
                "invalid_editions",
                &format!("Further editions were skipped: {error}"),
            )
            .await?;
            return Ok(true);
        }

        let mut novel_ids: BTreeMap<EditionNovel, u32> =
            novels::find_novels_by_issue_number(&self.state.pool, self.main_edition_id)
                .await?
                .into_iter()
                .map(|(number, novel_id)| (EditionNovel::Main(number), novel_id))
                .collect();
        let mut covers = EarlierCovers::new();
        for number in additional_novels(plans) {
            if cancel_if_requested(self.state, self.job_id).await? {
                return Ok(false);
            }
            let reference = EditionNovel::Additional(number);
            let record = match fetch_additional_novel(self.adapter, number).await {
                Ok(novel) => match novels::store_novel(
                    &self.state.pool,
                    &novel.title,
                    &novel.source.source_key,
                    &novel.source.source_record_id,
                )
                .await
                {
                    Ok(novel_id) => {
                        novel_ids.insert(reference, novel_id);
                        if let Some(publication) = &novel.first_publication {
                            let cover = self
                                .store_earlier_cover(reference, novel_id, publication)
                                .await?;
                            covers.insert(reference, cover);
                        }
                        Ok(novel)
                    }
                    Err(error) => Err(error.to_string()),
                },
                Err(error) => Err(error.to_string()),
            };
            records.insert(reference, record);
        }

        for (index, plan) in plans.iter().enumerate() {
            // The main edition comes first.
            let sort_order = u16::try_from(index + 2).unwrap_or(u16::MAX);
            match self
                .import_edition(plan, sort_order, &records, &novel_ids, &covers)
                .await
            {
                Ok(true) => {}
                Ok(false) => return Ok(false),
                Err(error) => {
                    tracing::error!(
                        job_id = self.job_id, edition = plan.key, %error,
                        "Import of a further edition failed"
                    );
                    self.record_finding(
                        plan.key,
                        "editions",
                        "blocking",
                        "import_error",
                        &error.to_string(),
                    )
                    .await?;
                }
            }
        }
        Ok(true)
    }

    async fn store_earlier_cover(
        &self,
        novel: EditionNovel,
        novel_id: u32,
        publication: &str,
    ) -> Result<CoverImportResult, sqlx::Error> {
        let pool = &self.state.pool;
        let existing = StoredCover::from(novels::find_cover(pool, novel_id).await?);
        let cover = fetch_and_store_cover(
            self.state,
            self.adapter,
            self.series_id,
            novel,
            Some(&existing),
        )
        .await;
        let update = cover.persistence.as_update();
        if let Err(error) = novels::store_cover(pool, novel_id, publication, &update).await {
            discard_created_cover(&cover).await;
            // Like every other problem with a cover, this must not stop the import of the issues.
            return Ok(CoverImportResult::warning_keep(
                "storage_failed",
                format!("Failed to save the cover: {error}"),
                Some(&existing),
            ));
        }
        let directory = cover_directory(self.state, self.series_id);
        cleanup_replaced_cover(Some(&existing), &cover.persistence, &directory).await;
        Ok(cover)
    }

    async fn import_edition(
        &self,
        plan: &EditionPlan,
        sort_order: u16,
        records: &NovelRecords,
        novel_ids: &BTreeMap<EditionNovel, u32>,
        covers: &EarlierCovers,
    ) -> Result<bool, anyhow::Error> {
        let pool = &self.state.pool;
        let descriptor = self.adapter.source_descriptor();
        let edition_id = editions::store_plan(pool, self.series_id, plan, sort_order).await?;
        let edition = plan.derive(descriptor, records);
        let numbers = edition
            .issues
            .iter()
            .map(|issue| &issue.planned)
            .chain(edition.incomplete.iter().map(|issue| &issue.planned))
            .map(|issue| issue.number)
            .collect::<BTreeSet<_>>();
        import_review::seed_import_results(
            pool,
            self.job_id,
            descriptor.source_key,
            plan.key,
            &numbers.iter().copied().collect::<Vec<_>>(),
        )
        .await?;

        let stored = issues::find_all_issues_by_edition(pool, edition_id).await?;
        let stored: HashMap<u32, IssueResponse> = issues::build_issue_responses(pool, &stored)
            .await?
            .into_iter()
            .map(|issue| (issue.issue_number, issue))
            .collect();
        let missing = stored
            .keys()
            .copied()
            .filter(|number| !numbers.contains(number))
            .collect::<BTreeSet<_>>();
        if !missing.is_empty() {
            let missing = missing.into_iter().collect::<Vec<_>>();
            self.record_finding(
                plan.key,
                "source-list",
                "warning",
                "source_issue_missing",
                &summarize_missing_source_numbers(&missing),
            )
            .await?;
        }
        for issue in &edition.issues {
            if cancel_if_requested(self.state, self.job_id).await? {
                return Ok(false);
            }
            let result = self
                .store_issue(
                    edition_id,
                    issue,
                    stored.get(&issue.planned.number),
                    novel_ids,
                )
                .await;
            match result {
                Ok((issue_id, outcome)) => {
                    let cover = issue
                        .planned
                        .novels
                        .iter()
                        .find_map(|novel| covers.get(novel));
                    self.record_issue(plan, issue, issue_id, outcome, cover)
                        .await?;
                }
                Err(error) => {
                    let message = error.to_string();
                    self.record_failure(plan, &issue.planned, "persist", &message)
                        .await?;
                    import_jobs::record_import_finding(
                        pool,
                        self.job_id,
                        &ImportFinding {
                            edition_key: plan.key,
                            issue_number: Some(issue.planned.number),
                            source_record_id: Some(&issue.data.source.source_record_id),
                            ..ImportFinding::error(descriptor.source_key, "persist", &message)
                        },
                    )
                    .await?;
                }
            }
        }
        // One finding below names all of these issues.
        for issue in &edition.incomplete {
            self.record_failure(plan, &issue.planned, "derive", &issue.reason)
                .await?;
        }
        for finding in &edition.findings {
            self.record_finding(
                plan.key,
                COMPLETENESS_STAGE,
                finding.severity.as_str(),
                finding.kind.as_str(),
                &finding.message,
            )
            .await?;
        }
        Ok(true)
    }

    async fn store_issue(
        &self,
        edition_id: u32,
        issue: &DerivedIssue,
        existing: Option<&IssueResponse>,
        novel_ids: &BTreeMap<EditionNovel, u32>,
    ) -> Result<(u32, IssueOutcome), anyhow::Error> {
        let contents = issues::IssueContents {
            number_end: issue.planned.number_end,
            novel_ids: issue
                .planned
                .novels
                .iter()
                .map(|novel| {
                    novel_ids
                        .get(novel)
                        .copied()
                        .ok_or_else(|| anyhow::anyhow!("The novel in {novel} is not stored"))
                })
                .collect::<Result<_, _>>()?,
        };
        if let Some(existing) = existing
            && CanonicalIssue::from(existing) == CanonicalIssue::from(&issue.data)
            && existing.issue_number_end == contents.number_end
            && existing
                .novels
                .iter()
                .map(|novel| &novel.id)
                .eq(&contents.novel_ids)
        {
            issues::mark_issue_checked(&self.state.pool, existing.id).await?;
            return Ok((existing.id, IssueOutcome::Unchanged));
        }
        let update = issue_metadata_update(
            self.series_id,
            edition_id,
            &issue.data,
            issues::CoverUpdate::Keep,
        );
        let issue_id = issues::replace_derived_issue(&self.state.pool, &update, &contents).await?;
        let outcome = if existing.is_some() {
            IssueOutcome::Updated
        } else {
            IssueOutcome::Created
        };
        Ok((issue_id, outcome))
    }

    async fn record_issue(
        &self,
        plan: &EditionPlan,
        issue: &DerivedIssue,
        issue_id: u32,
        outcome: IssueOutcome,
        cover: Option<&CoverImportResult>,
    ) -> Result<(), sqlx::Error> {
        let data = &issue.data;
        let severity = cover.map_or("info", CoverImportResult::severity);
        let reason = cover.and_then(|cover| cover.reason.as_deref());
        if severity == "warning" {
            import_jobs::record_import_finding(
                &self.state.pool,
                self.job_id,
                &ImportFinding {
                    edition_key: plan.key,
                    issue_number: Some(data.issue_number),
                    source_record_id: Some(&data.source.source_record_id),
                    severity,
                    code: cover.map_or("not_checked", |cover| cover.status),
                    ..ImportFinding::error(
                        &data.source.source_key,
                        "cover",
                        reason.unwrap_or("Cover is unavailable"),
                    )
                },
            )
            .await?;
        }
        import_review::record_import_result(
            &self.state.pool,
            self.job_id,
            &data.source.source_key,
            &ReviewResultUpdate {
                edition_key: plan.key,
                issue_id: Some(issue_id),
                issue_number: data.issue_number,
                issue_number_end: issue.planned.number_end,
                outcome: outcome.as_str(),
                severity,
                stage: "complete",
                message: reason,
                source_record_id: Some(&data.source.source_record_id),
                source_url: Some(&data.source.source_url),
                title: Some(&data.title),
                authors: &data.authors,
                cover_artists: &data.cover_artists,
                published_at: data.published_at,
                part_number: data.part_number,
                part_total: data.part_total,
                cycle: data.cycle.as_deref(),
                cover_status: cover.map_or("not_checked", |cover| cover.status),
                cover_reason: cover.map_or(Some(COVER_NOTE), |_| reason),
                cover_local_path: cover.and_then(|cover| cover.local_path.as_deref()),
            },
        )
        .await
    }

    async fn record_failure(
        &self,
        plan: &EditionPlan,
        issue: &PlannedIssue,
        stage: &str,
        message: &str,
    ) -> Result<(), sqlx::Error> {
        import_review::record_import_result(
            &self.state.pool,
            self.job_id,
            self.adapter.source_descriptor().source_key,
            &ReviewResultUpdate {
                edition_key: plan.key,
                issue_id: None,
                issue_number: issue.number,
                issue_number_end: issue.number_end,
                outcome: "failed",
                severity: "blocking",
                stage,
                message: Some(message),
                source_record_id: None,
                source_url: Some(plan.source_url),
                title: None,
                authors: &[],
                cover_artists: &[],
                published_at: None,
                part_number: None,
                part_total: None,
                cycle: None,
                cover_status: "not_checked",
                cover_reason: None,
                cover_local_path: None,
            },
        )
        .await
    }

    /// A finding that concerns an edition as a whole.
    async fn record_finding(
        &self,
        edition_key: &str,
        stage: &str,
        severity: &str,
        code: &str,
        message: &str,
    ) -> Result<(), sqlx::Error> {
        import_jobs::record_import_finding(
            &self.state.pool,
            self.job_id,
            &ImportFinding {
                source_key: self.adapter.source_descriptor().source_key,
                edition_key,
                issue_number: None,
                source_record_id: None,
                stage,
                severity,
                code,
                message,
            },
        )
        .await
    }
}
