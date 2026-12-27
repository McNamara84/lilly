//! Problems of published series that need an administrator (DI-012).

use chrono::NaiveDateTime;
use sqlx::MySqlPool;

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

/// Interrupted and cancelled imports say nothing about the source, so the last one that ended
/// on its own counts.
pub async fn incomplete_series(pool: &MySqlPool) -> Result<Vec<SeriesWarning>, sqlx::Error> {
    let imports: Vec<LatestImport> = sqlx::query_as(
        "SELECT s.name AS series_name, s.slug AS series_slug, j.id AS job_id, \
         j.status = 'failed' AS failed, j.error_message, \
         COALESCE(j.completed_at, j.created_at) AS checked_at \
         FROM series s JOIN import_jobs j ON j.id = (SELECT MAX(latest.id) FROM import_jobs latest \
         WHERE latest.series_id = s.id \
         AND latest.status IN ('completed', 'completed_with_errors', 'failed')) \
         WHERE s.active AND (j.status = 'failed' OR EXISTS (SELECT 1 FROM import_job_errors e \
         WHERE e.job_id = j.id AND e.stage = ?)) ORDER BY s.name",
    )
    .bind(COMPLETENESS_STAGE)
    .fetch_all(pool)
    .await?;
    let mut warnings = Vec::with_capacity(imports.len());
    for import in imports {
        let findings: Vec<SeriesFinding> = sqlx::query_as(
            "SELECT code, severity, message FROM import_job_errors \
             WHERE job_id = ? AND stage = ? ORDER BY id",
        )
        .bind(import.job_id)
        .bind(COMPLETENESS_STAGE)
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
