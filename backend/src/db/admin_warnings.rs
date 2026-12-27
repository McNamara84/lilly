//! Problems of published series that need an administrator (DI-012).

use chrono::NaiveDateTime;
use sqlx::MySqlPool;

use super::editions::has_other_edition;
use crate::models::admin_warning::{SeriesFinding, SeriesWarning};
use crate::services::import::COMPLETENESS_STAGE;

#[derive(sqlx::FromRow)]
struct LatestImport {
    series_name: String,
    series_slug: String,
    job_id: u32,
    failed: bool,
    error_message: Option<String>,
    checked_at: NaiveDateTime,
}

/// Audit results `finding` of the import job `j` that concern a published edition. Nobody misses
/// anything in a hidden one, and its review shows them.
macro_rules! published_findings {
    () => {
        "import_job_errors finding
         JOIN editions e ON e.edition_key = finding.edition_key AND e.active
              AND e.series_id = j.series_id
         WHERE finding.job_id = j.id AND finding.stage = ?"
    };
}

/// Interrupted and cancelled imports say nothing about the source, so the last one that ended
/// on its own counts.
pub async fn incomplete_series(pool: &MySqlPool) -> Result<Vec<SeriesWarning>, sqlx::Error> {
    let imports: Vec<LatestImport> = sqlx::query_as(concat!(
        "SELECT s.name AS series_name, s.slug AS series_slug, j.id AS job_id, \
         j.status = 'failed' AS failed, j.error_message, \
         COALESCE(j.completed_at, j.created_at) AS checked_at \
         FROM series s JOIN import_jobs j ON j.id = (SELECT MAX(latest.id) FROM import_jobs latest \
         WHERE latest.series_id = s.id \
         AND latest.status IN ('completed', 'completed_with_errors', 'failed')) \
         WHERE s.active AND (j.status = 'failed' OR EXISTS (SELECT 1 FROM ",
        published_findings!(),
        ")) ORDER BY s.name",
    ))
    .bind(COMPLETENESS_STAGE)
    .fetch_all(pool)
    .await?;
    let mut warnings = Vec::with_capacity(imports.len());
    for import in imports {
        let findings: Vec<SeriesFinding> = sqlx::query_as(concat!(
            "SELECT IF(",
            has_other_edition!(),
            ", e.name, NULL) AS edition_name, finding.code, finding.severity, finding.message
             FROM import_jobs j JOIN ",
            published_findings!(),
            " AND j.id = ? ORDER BY finding.id"
        ))
        .bind(COMPLETENESS_STAGE)
        .bind(import.job_id)
        .fetch_all(pool)
        .await?;
        warnings.push(SeriesWarning {
            series_name: import.series_name,
            series_slug: import.series_slug,
            import_job_id: import.job_id,
            import_failed: import.failed,
            error_message: import.error_message.filter(|_| import.failed),
            findings,
            checked_at: import.checked_at,
        });
    }
    Ok(warnings)
}
