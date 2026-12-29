use std::collections::{BTreeSet, HashMap};

use lilly_importer_core::{MAIN_EDITION_KEY, ReferenceRecord, WikiAdapter};
use sqlx::MySqlConnection;

use crate::db::editions::EditionRow;
use crate::db::{editions, import_jobs, import_review, series};
use crate::error::AppError;
use crate::models::import_review::{
    ActivationEligibility, ActivationResponse, EditionReview, EligibilityReason, PublicationEvent,
    ReferenceCheck, ReviewItem, ReviewOutcomeCounts, ReviewSummary,
};
use crate::models::series::ImportJob;
use crate::routes::AppStateInner;

const SERIES_NOT_ACTIVE: (&str, &str) = (
    "series_not_active",
    "Publish the series before its further editions",
);

#[allow(clippy::too_many_lines)]
pub async fn evaluate_activation_eligibility(
    state: &AppStateInner,
    job_id: u32,
) -> Result<ReviewSummary, AppError> {
    let job = import_jobs::find_import_job_by_id(&state.pool, job_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Import job {job_id} not found")))?;
    let target_series = series::find_series_by_id(&state.pool, job.series_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Series {} not found", job.series_id)))?;
    let outcomes =
        import_review::review_outcome_counts(&state.pool, job_id, MAIN_EDITION_KEY).await?;
    let (warning_count, blocking_count) =
        import_review::review_risk_counts(&state.pool, job_id, MAIN_EDITION_KEY).await?;
    let latest_job_id =
        import_review::latest_import_job_id_for_series(&state.pool, job.series_id).await?;
    let range_samples =
        import_review::range_sample_numbers(&state.pool, job_id, MAIN_EDITION_KEY).await?;

    let adapter = state.adapter_registry.get(&job.adapter_name);
    let references = adapter.map_or_else(Vec::new, WikiAdapter::reference_records);
    let reference_numbers = references
        .iter()
        .map(|reference| reference.issue_number)
        .collect::<Vec<_>>();
    let reference_items = import_review::find_review_items_by_numbers(
        &state.pool,
        job_id,
        MAIN_EDITION_KEY,
        &reference_numbers,
    )
    .await?;
    let reference_checks = build_reference_checks(&references, &reference_items);

    let mut reasons = Vec::new();
    if target_series.active {
        reasons.push(reason(
            "series_already_active",
            "The series is already published",
        ));
    }
    let is_latest = latest_job_id == Some(job_id);
    reasons.extend(job_reasons(&job, is_latest));
    if outcomes.total == 0 && job.total_issues > 0 {
        reasons.push(reason(
            "review_data_unavailable",
            "This import predates persistent review results; run a new full import",
        ));
    } else if !is_complete(&outcomes, Some(job.total_issues)) {
        reasons.push(review_incomplete());
    }
    if adapter.is_none() || references.is_empty() {
        reasons.push(reason(
            "reference_contract_unavailable",
            "No reference-record contract is available for this adapter",
        ));
    }
    if reference_checks
        .iter()
        .any(|check| check.status != "passed")
    {
        reasons.push(reason(
            "reference_check_failed",
            "At least one pinned reference record is missing or differs",
        ));
    }
    if blocking_count > 0 {
        reasons.push(blocking_findings());
    }

    let sample_issue_numbers = range_samples
        .into_iter()
        .chain(reference_numbers)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let last_publication_event =
        import_review::find_last_publication_event(&state.pool, job.series_id, MAIN_EDITION_KEY)
            .await?;

    let mut edition_name = String::new();
    let mut further_editions = Vec::new();
    for edition in editions::find_editions(&state.pool, job.series_id).await? {
        if edition.is_main {
            edition_name = edition.name;
        } else {
            further_editions.extend(
                review_edition(state, &job, is_latest, target_series.active, edition).await?,
            );
        }
    }

    Ok(ReviewSummary {
        job_id,
        series_id: job.series_id,
        edition_name,
        series_name: target_series.name,
        series_slug: target_series.slug,
        series_active: target_series.active,
        job_status: job.status,
        outcomes,
        warning_count,
        blocking_count,
        eligibility: eligibility(reasons, warning_count),
        reference_checks,
        sample_issue_numbers,
        last_publication_event,
        editions: further_editions,
    })
}

/// Returns `None` for an edition that this import did not contain.
async fn review_edition(
    state: &AppStateInner,
    job: &ImportJob,
    is_latest: bool,
    series_active: bool,
    edition: EditionRow,
) -> Result<Option<EditionReview>, AppError> {
    let pool = &state.pool;
    let key = edition.edition_key;
    let outcomes = import_review::review_outcome_counts(pool, job.id, &key).await?;
    let (warning_count, blocking_count) =
        import_review::review_risk_counts(pool, job.id, &key).await?;
    if outcomes.total == 0 && warning_count == 0 && blocking_count == 0 {
        return Ok(None);
    }
    let mut reasons = Vec::new();
    if edition.active {
        reasons.push(reason(
            "edition_already_active",
            "The edition is already published",
        ));
    }
    if !series_active {
        reasons.push(reason(SERIES_NOT_ACTIVE.0, SERIES_NOT_ACTIVE.1));
    }
    reasons.extend(job_reasons(job, is_latest));
    if !is_complete(&outcomes, None) {
        reasons.push(review_incomplete());
    }
    if blocking_count > 0 {
        reasons.push(blocking_findings());
    }
    Ok(Some(EditionReview {
        name: edition.name,
        identification: edition.identification,
        source_url: edition.source_url,
        active: edition.active,
        outcomes,
        warning_count,
        blocking_count,
        eligibility: eligibility(reasons, warning_count),
        sample_issue_numbers: import_review::range_sample_numbers(pool, job.id, &key).await?,
        last_publication_event: import_review::find_last_publication_event(
            pool,
            job.series_id,
            &key,
        )
        .await?,
        key,
    }))
}

fn eligibility(reasons: Vec<EligibilityReason>, warning_count: u32) -> ActivationEligibility {
    ActivationEligibility {
        eligible: reasons.is_empty(),
        requires_acknowledgement: reasons.is_empty() && warning_count > 0,
        reasons,
    }
}

/// Problems of the job itself, which concern all editions.
fn job_reasons(job: &ImportJob, is_latest: bool) -> Vec<EligibilityReason> {
    let mut reasons = Vec::new();
    if !is_completed(&job.status) {
        reasons.push(reason(
            "job_not_completed",
            "The import job has not completed successfully",
        ));
    }
    if !is_latest {
        reasons.push(reason(
            "newer_import_exists",
            "A newer import job exists for this series",
        ));
    }
    reasons
}

fn review_incomplete() -> EligibilityReason {
    reason(
        "review_incomplete",
        "The persisted review results are incomplete",
    )
}

fn blocking_findings() -> EligibilityReason {
    reason("blocking_findings", "The import contains blocking findings")
}

fn reason(code: &str, message: &str) -> EligibilityReason {
    EligibilityReason {
        code: code.to_string(),
        message: message.to_string(),
    }
}

fn build_reference_checks(
    references: &[ReferenceRecord],
    items: &[ReviewItem],
) -> Vec<ReferenceCheck> {
    let items_by_number: HashMap<u32, &ReviewItem> =
        items.iter().map(|item| (item.issue_number, item)).collect();
    references
        .iter()
        .map(|reference| {
            let expected_authors = reference
                .authors
                .iter()
                .map(|author| (*author).to_string())
                .collect::<Vec<_>>();
            let item = items_by_number.get(&reference.issue_number);
            let passed = item.is_some_and(|item| {
                item.outcome != "failed"
                    && item.title.as_deref() == Some(reference.title)
                    && item.authors == expected_authors
                    && item.published_at == Some(reference.published_at)
            });
            ReferenceCheck {
                issue_number: reference.issue_number,
                expected_title: reference.title.to_string(),
                expected_authors,
                expected_published_at: reference.published_at,
                status: if passed { "passed" } else { "failed" }.to_string(),
                message: (!passed).then(|| {
                    if item.is_some() {
                        "The imported record differs from the pinned reference".to_string()
                    } else {
                        "The pinned reference is missing from this import".to_string()
                    }
                }),
            }
        })
        .collect()
}

/// Publish a series together with its main edition.
pub async fn activate_from_import(
    state: &AppStateInner,
    job_id: u32,
    actor_user_id: u32,
    acknowledge_warnings: bool,
) -> Result<ActivationResponse, AppError> {
    let summary = evaluate_activation_eligibility(state, job_id).await?;
    if summary.series_active {
        return Ok(ActivationResponse {
            series_id: summary.series_id,
            active: true,
            event: summary.last_publication_event,
        });
    }
    require_eligible(&summary.eligibility, acknowledge_warnings)?;

    let mut transaction = state.pool.begin().await?;
    let job = lock_job(&mut transaction, job_id).await?;
    if lock_series(&mut transaction, job.series_id).await? {
        transaction.commit().await?;
        return Ok(ActivationResponse {
            series_id: job.series_id,
            active: true,
            event: import_review::find_last_publication_event(
                &state.pool,
                job.series_id,
                MAIN_EDITION_KEY,
            )
            .await?,
        });
    }
    let review = Review {
        job_id,
        edition_key: MAIN_EDITION_KEY,
        expected_issues: Some(job.total_issues),
    };
    let warning_count = review
        .confirm(&mut transaction, &job, acknowledge_warnings)
        .await?;
    sqlx::query("UPDATE series SET active = TRUE WHERE id = ?")
        .bind(job.series_id)
        .execute(&mut *transaction)
        .await?;
    let event = record_activation(
        &mut transaction,
        job.series_id,
        &review,
        actor_user_id,
        warning_count,
    )
    .await?;
    transaction.commit().await?;

    Ok(ActivationResponse {
        series_id: job.series_id,
        active: true,
        event: Some(event),
    })
}

/// Publish a further edition of a published series.
pub async fn activate_edition(
    state: &AppStateInner,
    job_id: u32,
    edition_key: &str,
    actor_user_id: u32,
    acknowledge_warnings: bool,
) -> Result<ActivationResponse, AppError> {
    let summary = evaluate_activation_eligibility(state, job_id).await?;
    let series_id = summary.series_id;
    let edition = summary
        .editions
        .into_iter()
        .find(|edition| edition.key == edition_key)
        .ok_or_else(|| edition_not_found(edition_key))?;
    if edition.active {
        return Ok(ActivationResponse {
            series_id,
            active: true,
            event: edition.last_publication_event,
        });
    }
    require_eligible(&edition.eligibility, acknowledge_warnings)?;

    let mut transaction = state.pool.begin().await?;
    let job = lock_job(&mut transaction, job_id).await?;
    if !lock_series(&mut transaction, series_id).await? {
        return Err(series_not_active());
    }
    if lock_edition(&mut transaction, series_id, edition_key).await? {
        transaction.commit().await?;
        return Ok(ActivationResponse {
            series_id,
            active: true,
            event: import_review::find_last_publication_event(&state.pool, series_id, edition_key)
                .await?,
        });
    }
    let review = Review {
        job_id,
        edition_key,
        expected_issues: None,
    };
    let warning_count = review
        .confirm(&mut transaction, &job, acknowledge_warnings)
        .await?;
    let has_released_edition: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM series_publication_events \
         WHERE series_id = ? AND edition_key <> ? AND action = 'activated')",
    )
    .bind(series_id)
    .bind(MAIN_EDITION_KEY)
    .fetch_one(&mut *transaction)
    .await?;
    if !has_released_edition {
        let wishes = editions::open_wishes_to_all_editions(&mut transaction, series_id).await?;
        tracing::info!(series_id, wishes, "Wishes accept every edition now");
    }
    set_edition_active(&mut transaction, series_id, edition_key, true).await?;
    let event = record_activation(
        &mut transaction,
        series_id,
        &review,
        actor_user_id,
        warning_count,
    )
    .await?;
    transaction.commit().await?;

    Ok(ActivationResponse {
        series_id,
        active: true,
        event: Some(event),
    })
}

pub async fn deactivate_series(
    state: &AppStateInner,
    series_id: u32,
    actor_user_id: u32,
) -> Result<Option<PublicationEvent>, AppError> {
    let mut transaction = state.pool.begin().await?;
    if !lock_series(&mut transaction, series_id).await? {
        transaction.commit().await?;
        return Ok(None);
    }
    sqlx::query("UPDATE series SET active = FALSE WHERE id = ?")
        .bind(series_id)
        .execute(&mut *transaction)
        .await?;
    let event =
        record_deactivation(&mut transaction, series_id, MAIN_EDITION_KEY, actor_user_id).await?;
    transaction.commit().await?;
    Ok(Some(event))
}

/// Hide a further edition. The main edition can only be hidden together with its series.
pub async fn deactivate_edition(
    state: &AppStateInner,
    series_id: u32,
    edition_key: &str,
    actor_user_id: u32,
) -> Result<Option<PublicationEvent>, AppError> {
    if edition_key == MAIN_EDITION_KEY {
        return Err(conflict(
            "main_edition",
            "The main edition is published and hidden together with its series",
        ));
    }
    let mut transaction = state.pool.begin().await?;
    lock_series(&mut transaction, series_id).await?;
    if !lock_edition(&mut transaction, series_id, edition_key).await? {
        transaction.commit().await?;
        return Ok(None);
    }
    set_edition_active(&mut transaction, series_id, edition_key, false).await?;
    let event =
        record_deactivation(&mut transaction, series_id, edition_key, actor_user_id).await?;
    transaction.commit().await?;
    Ok(Some(event))
}

fn require_eligible(
    eligibility: &ActivationEligibility,
    acknowledge_warnings: bool,
) -> Result<(), AppError> {
    if let Some(reason) = eligibility.reasons.first() {
        return Err(conflict(&reason.code, &reason.message));
    }
    if eligibility.requires_acknowledgement && !acknowledge_warnings {
        return Err(acknowledgement_required());
    }
    Ok(())
}

#[derive(sqlx::FromRow)]
struct LockedJob {
    series_id: u32,
    status: String,
    total_issues: u32,
}

async fn lock_job(connection: &mut MySqlConnection, job_id: u32) -> Result<LockedJob, AppError> {
    sqlx::query_as(
        "SELECT series_id, status, total_issues FROM import_jobs WHERE id = ? FOR UPDATE",
    )
    .bind(job_id)
    .fetch_optional(connection)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Import job {job_id} not found")))
}

/// Returns whether the series is published.
async fn lock_series(connection: &mut MySqlConnection, series_id: u32) -> Result<bool, AppError> {
    sqlx::query_scalar("SELECT active FROM series WHERE id = ? FOR UPDATE")
        .bind(series_id)
        .fetch_optional(connection)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Series {series_id} not found")))
}

/// Returns whether the edition is published.
async fn lock_edition(
    connection: &mut MySqlConnection,
    series_id: u32,
    edition_key: &str,
) -> Result<bool, AppError> {
    sqlx::query_scalar(
        "SELECT active FROM editions WHERE series_id = ? AND edition_key = ? FOR UPDATE",
    )
    .bind(series_id)
    .bind(edition_key)
    .fetch_optional(connection)
    .await?
    .ok_or_else(|| edition_not_found(edition_key))
}

async fn set_edition_active(
    connection: &mut MySqlConnection,
    series_id: u32,
    edition_key: &str,
    active: bool,
) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE editions SET active = ? WHERE series_id = ? AND edition_key = ?")
        .bind(active)
        .bind(series_id)
        .bind(edition_key)
        .execute(connection)
        .await?;
    Ok(())
}

/// Results of one edition in an import job.
struct Review<'a> {
    job_id: u32,
    edition_key: &'a str,
    /// The job counts the issues of the main edition only.
    expected_issues: Option<u32>,
}

impl Review<'_> {
    /// Repeat the decisive checks while the job is locked. Returns the number of warnings.
    async fn confirm(
        &self,
        connection: &mut MySqlConnection,
        job: &LockedJob,
        acknowledge_warnings: bool,
    ) -> Result<u32, AppError> {
        if !is_completed(&job.status) {
            return Err(conflict(
                "job_not_completed",
                "The import job is no longer eligible",
            ));
        }
        let (latest_job_id,): (Option<u32>,) =
            sqlx::query_as("SELECT MAX(id) FROM import_jobs WHERE series_id = ?")
                .bind(job.series_id)
                .fetch_one(&mut *connection)
                .await?;
        if latest_job_id != Some(self.job_id) {
            return Err(conflict(
                "newer_import_exists",
                "A newer import job exists for this series",
            ));
        }
        let outcomes =
            import_review::review_outcome_counts(&mut *connection, self.job_id, self.edition_key)
                .await?;
        let (warning_count, blocking_count) =
            import_review::review_risk_counts(connection, self.job_id, self.edition_key).await?;
        if !is_complete(&outcomes, self.expected_issues) {
            return Err(conflict(
                "review_incomplete",
                "The persisted review results are incomplete",
            ));
        }
        if blocking_count > 0 {
            return Err(conflict(
                "blocking_findings",
                "The import contains blocking findings",
            ));
        }
        if warning_count > 0 && !acknowledge_warnings {
            return Err(acknowledgement_required());
        }
        Ok(warning_count)
    }
}

fn is_completed(job_status: &str) -> bool {
    matches!(job_status, "completed" | "completed_with_errors")
}

fn is_complete(outcomes: &ReviewOutcomeCounts, expected_issues: Option<u32>) -> bool {
    outcomes.not_processed == 0
        && expected_issues.map_or(outcomes.total > 0, |expected| outcomes.total == expected)
}

async fn record_activation(
    connection: &mut MySqlConnection,
    series_id: u32,
    review: &Review<'_>,
    actor_user_id: u32,
    warning_count: u32,
) -> Result<PublicationEvent, sqlx::Error> {
    let decision = if warning_count > 0 {
        "warnings_acknowledged"
    } else {
        "clean"
    };
    let insert = sqlx::query(
        "INSERT INTO series_publication_events (series_id, edition_key, import_job_id, \
         actor_user_id, action, decision, warning_count, blocking_count) \
         VALUES (?, ?, ?, ?, 'activated', ?, ?, 0)",
    )
    .bind(series_id)
    .bind(review.edition_key)
    .bind(review.job_id)
    .bind(actor_user_id)
    .bind(decision)
    .bind(warning_count)
    .execute(&mut *connection)
    .await?;
    find_event(connection, insert.last_insert_id()).await
}

async fn record_deactivation(
    connection: &mut MySqlConnection,
    series_id: u32,
    edition_key: &str,
    actor_user_id: u32,
) -> Result<PublicationEvent, sqlx::Error> {
    let insert = sqlx::query(
        "INSERT INTO series_publication_events \
         (series_id, edition_key, actor_user_id, action, warning_count, blocking_count) \
         VALUES (?, ?, ?, 'deactivated', 0, 0)",
    )
    .bind(series_id)
    .bind(edition_key)
    .bind(actor_user_id)
    .execute(&mut *connection)
    .await?;
    find_event(connection, insert.last_insert_id()).await
}

async fn find_event(
    connection: &mut MySqlConnection,
    event_id: u64,
) -> Result<PublicationEvent, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, series_id, edition_key, import_job_id, actor_user_id, action, decision, \
         warning_count, blocking_count, created_at FROM series_publication_events WHERE id = ?",
    )
    .bind(event_id)
    .fetch_one(connection)
    .await
}

fn series_not_active() -> AppError {
    conflict(SERIES_NOT_ACTIVE.0, SERIES_NOT_ACTIVE.1)
}

fn acknowledgement_required() -> AppError {
    conflict(
        "warning_acknowledgement_required",
        "The import has warnings that must be acknowledged",
    )
}

fn edition_not_found(edition_key: &str) -> AppError {
    AppError::NotFound(format!("Edition '{edition_key}' not found"))
}

fn conflict(code: &str, message: &str) -> AppError {
    AppError::ConflictWithCode {
        message: message.to_string(),
        code: code.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;
    use lilly_importer_adapters::adapters::maddrax::MaddraxAdapter;
    use lilly_importer_core::AdapterRegistry;
    use sqlx::mysql::MySqlPoolOptions;

    use super::*;
    use crate::db::import_jobs::{ImportFinding, ImportProgress, NewImportJob};
    use crate::services::email::EmailService;
    use crate::services::import_scheduler::ImportSchedulerConfig;

    fn reference() -> ReferenceRecord {
        ReferenceRecord {
            issue_number: 1,
            title: "Pinned title",
            authors: &["Pinned Author"],
            published_at: NaiveDate::from_ymd_opt(2025, 1, 2).unwrap(),
        }
    }

    fn item() -> ReviewItem {
        ReviewItem {
            id: 1,
            job_id: 2,
            edition_key: MAIN_EDITION_KEY.to_string(),
            edition_name: "1. Auflage".to_string(),
            issue_id: Some(3),
            issue_number: 1,
            issue_number_end: None,
            outcome: "created".to_string(),
            severity: "info".to_string(),
            stage: Some("complete".to_string()),
            message: None,
            source_key: "test".to_string(),
            source_record_id: Some("Issue:1".to_string()),
            source_url: Some("https://example.test/1".to_string()),
            title: Some("Pinned title".to_string()),
            authors: vec!["Pinned Author".to_string()],
            cover_artists: Vec::new(),
            published_at: Some(NaiveDate::from_ymd_opt(2025, 1, 2).unwrap()),
            part_number: None,
            part_total: None,
            cycle: None,
            cover_status: "imported".to_string(),
            cover_reason: None,
            cover_local_path: Some("/cover.jpg".to_string()),
            processed_at: None,
        }
    }

    #[test]
    fn reference_check_passes_only_for_an_exact_snapshot() {
        let reference = reference();
        assert_eq!(
            build_reference_checks(std::slice::from_ref(&reference), &[item()])[0].status,
            "passed"
        );
        let mut changed = item();
        changed.title = Some("Changed".to_string());
        assert_eq!(
            build_reference_checks(&[reference], &[changed])[0].status,
            "failed"
        );
    }

    #[test]
    fn missing_reference_is_reported_as_failed() {
        assert_eq!(
            build_reference_checks(&[reference()], &[])[0].status,
            "failed"
        );
    }

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn warning_acknowledgement_activation_and_audit_are_persistent() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let _database_guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let pool = MySqlPoolOptions::new()
            .max_connections(5)
            .connect(&database_url)
            .await
            .expect("test database must be reachable");
        crate::db::migrate_test_database(&pool)
            .await
            .expect("test migrations must succeed");
        let suffix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("system clock must be after Unix epoch")
            .as_nanos();
        let actor_user_id: u32 = sqlx::query(
            "INSERT INTO users (email, display_name, role) VALUES (?, 'Review Tester', 'admin')",
        )
        .bind(format!("review-{suffix}@example.test"))
        .execute(&pool)
        .await
        .expect("admin fixture must be inserted")
        .last_insert_id()
        .try_into()
        .expect("admin fixture ID must fit u32");
        let series_id: u32 = sqlx::query(
            "INSERT INTO series (name, slug, source_key, source_record_id, source_url) \
             VALUES ('Review Test', ?, 'maddraxikon', ?, 'https://de.maddraxikon.com/wiki/Hauptseite')",
        )
        .bind(format!("review-test-{suffix}"))
        .bind(format!("Review:{suffix}"))
        .execute(&pool)
        .await
        .expect("series fixture must be inserted")
        .last_insert_id()
        .try_into()
        .expect("series fixture ID must fit u32");
        let job_id = import_jobs::create_import_job_if_idle(
            &pool,
            &NewImportJob {
                series_id,
                adapter_name: "maddrax",
                source_key: "maddraxikon",
                started_by: Some(actor_user_id),
                trigger_type: "manual",
                scheduled_for: None,
                retry_of_job_id: None,
            },
        )
        .await
        .unwrap()
        .unwrap();
        assert!(
            import_jobs::mark_import_running(&pool, job_id)
                .await
                .unwrap()
        );

        let adapter = MaddraxAdapter::new().expect("Maddrax adapter must be constructible");
        let references = adapter.reference_records();
        let numbers = references
            .iter()
            .map(|reference| reference.issue_number)
            .collect::<Vec<_>>();
        import_review::seed_import_results(
            &pool,
            job_id,
            "maddraxikon",
            MAIN_EDITION_KEY,
            &numbers,
        )
        .await
        .unwrap();
        for reference in &references {
            let authors = reference
                .authors
                .iter()
                .map(|author| (*author).to_string())
                .collect::<Vec<_>>();
            let warning = reference.issue_number == 555;
            import_review::record_import_result(
                &pool,
                job_id,
                "maddraxikon",
                &import_review::ReviewResultUpdate {
                    edition_key: MAIN_EDITION_KEY,
                    issue_id: None,
                    issue_number: reference.issue_number,
                    issue_number_end: None,
                    outcome: "created",
                    severity: if warning { "warning" } else { "info" },
                    stage: "complete",
                    message: warning.then_some("The source does not provide a cover"),
                    source_record_id: Some("test-reference"),
                    source_url: Some("https://de.maddraxikon.com/wiki/Test"),
                    title: Some(reference.title),
                    authors: &authors,
                    cover_artists: &[],
                    published_at: Some(reference.published_at),
                    part_number: None,
                    part_total: None,
                    cycle: None,
                    cover_status: if warning {
                        "missing_at_source"
                    } else {
                        "imported"
                    },
                    cover_reason: warning.then_some("The source does not provide a cover"),
                    cover_local_path: (!warning).then_some("/media/test.jpg"),
                },
            )
            .await
            .unwrap();
            if warning {
                import_jobs::record_import_finding(
                    &pool,
                    job_id,
                    &ImportFinding {
                        issue_number: Some(reference.issue_number),
                        source_record_id: Some("test-reference"),
                        severity: "warning",
                        code: "missing_at_source",
                        ..ImportFinding::error(
                            "maddraxikon",
                            "cover",
                            "The source does not provide a cover",
                        )
                    },
                )
                .await
                .unwrap();
            }
        }
        let progress = ImportProgress {
            total: 3,
            created: 3,
            ..ImportProgress::default()
        };
        assert!(
            import_jobs::complete_import_job(&pool, job_id, progress, None)
                .await
                .unwrap()
        );

        let mut registry = AdapterRegistry::new();
        registry.register(Box::new(adapter)).unwrap();
        let state = AppStateInner {
            pool: pool.clone(),
            jwt_secret: "test-secret".to_string(),
            jwt_access_expiry: 900,
            jwt_refresh_expiry: 2_592_000,
            password_reset_ttl_seconds: 3_600,
            email_service: EmailService::Log {
                from: "test@example.test".to_string(),
            },
            app_base_url: "http://localhost".to_string(),
            cookie_secure: false,
            oauth_service: crate::services::oauth::OAuthService::disabled(),
            privacy_policy_version: "test-v1".to_string(),
            setup_warnings: Vec::new(),
            adapter_registry: registry,
            media_path: std::path::PathBuf::from("/tmp/lilly-review-test"),
            media_url_prefix: "/media".to_string(),
            photo_upload_config: crate::config::PhotoUploadConfig::default(),
            media_storage: crate::services::media::MediaStorage::new(std::path::Path::new(
                "/tmp/lilly-review-test",
            )),
            erasure_ledger: crate::services::account_erasure::ErasureLedger::new(
                "/tmp/lilly-review-test-erasure-ledger",
            ),
            import_scheduler_config: ImportSchedulerConfig {
                enabled: false,
                schedule: "0 10 6 * * Sat *".to_string(),
                timezone: "Europe/Berlin".to_string(),
                adapters: Vec::new(),
            },
            transfer_config: crate::services::data_transfer::TransferConfig::for_tests(),
            request_security: crate::services::rate_limit::RequestSecurity::for_tests(),
            community_statistics: crate::services::community::StatisticsCache::default(),
            passkeys: None,
        };

        let summary = evaluate_activation_eligibility(&state, job_id)
            .await
            .unwrap();
        assert!(summary.eligibility.eligible);
        assert!(summary.eligibility.requires_acknowledgement);
        assert_eq!(summary.warning_count, 1);
        assert!(
            summary
                .reference_checks
                .iter()
                .all(|check| check.status == "passed")
        );
        assert!(matches!(
            activate_from_import(&state, job_id, actor_user_id, false).await,
            Err(AppError::ConflictWithCode { code, .. })
                if code == "warning_acknowledgement_required"
        ));
        let activated = activate_from_import(&state, job_id, actor_user_id, true)
            .await
            .unwrap();
        let activation_event = activated.event.expect("activation event must be returned");
        assert_eq!(activation_event.actor_user_id, Some(actor_user_id));
        assert_eq!(
            activation_event.decision.as_deref(),
            Some("warnings_acknowledged")
        );
        assert_eq!(activation_event.warning_count, 1);

        let repeated = activate_from_import(&state, job_id, actor_user_id, true)
            .await
            .unwrap();
        assert_eq!(repeated.event.unwrap().id, activation_event.id);
        let deactivation_event = deactivate_series(&state, series_id, actor_user_id)
            .await
            .unwrap()
            .expect("deactivation event must be written");
        assert_eq!(deactivation_event.action, "deactivated");
        assert!(
            !series::find_series_by_id(&pool, series_id)
                .await
                .unwrap()
                .unwrap()
                .active
        );

        assert!(
            sqlx::query("DELETE FROM series WHERE id = ?")
                .bind(series_id)
                .execute(&pool)
                .await
                .is_err(),
            "publication history must prevent deletion of its series"
        );
        sqlx::query("DELETE FROM import_jobs WHERE id = ?")
            .bind(job_id)
            .execute(&pool)
            .await
            .expect("import job fixture must be deleted");
        sqlx::query("DELETE FROM users WHERE id = ?")
            .bind(actor_user_id)
            .execute(&pool)
            .await
            .expect("actor fixture must be deletable");
        let retained_event =
            import_review::find_last_publication_event(&pool, series_id, MAIN_EDITION_KEY)
                .await
                .unwrap()
                .expect("audit event must survive actor deletion");
        assert_eq!(retained_event.actor_user_id, None);
        assert_eq!(retained_event.import_job_id, None);

        sqlx::query("DELETE FROM series_publication_events WHERE series_id = ?")
            .bind(series_id)
            .execute(&pool)
            .await
            .expect("audit fixture must be deleted explicitly");
        sqlx::query("DELETE FROM series WHERE id = ?")
            .bind(series_id)
            .execute(&pool)
            .await
            .expect("series fixture must be deleted after its audit fixtures");
    }
}
