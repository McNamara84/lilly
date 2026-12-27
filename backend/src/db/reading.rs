use chrono::{NaiveDate, NaiveDateTime};
use sqlx::MySqlPool;

use crate::models::reading::SeriesReadingProgress;

#[derive(Debug, sqlx::FromRow)]
struct SeriesReadingRow {
    series_id: u32,
    series_name: String,
    series_slug: String,
    read_count: i64,
    published_count: i64,
}

/// Issues of active series that the user has marked as read.
pub async fn find_read_issue_ids(
    pool: &MySqlPool,
    user_id: u32,
    series_slug: Option<&str>,
) -> Result<Vec<u32>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT rs.issue_id
         FROM issue_reading_status rs
         JOIN issues i ON i.id = rs.issue_id
         JOIN series s ON s.id = i.series_id
         WHERE rs.user_id = ? AND s.active = TRUE AND (? IS NULL OR s.slug = ?)
         ORDER BY rs.issue_id",
    )
    .bind(user_id)
    .bind(series_slug)
    .bind(series_slug)
    .fetch_all(pool)
    .await
}

pub async fn find_read_at(
    pool: &MySqlPool,
    user_id: u32,
    issue_id: u32,
) -> Result<Option<NaiveDateTime>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT read_at FROM issue_reading_status WHERE user_id = ? AND issue_id = ?",
    )
    .bind(user_id)
    .bind(issue_id)
    .fetch_optional(pool)
    .await
}

/// Idempotent: repeating the mark keeps the original timestamp.
pub async fn mark_read(pool: &MySqlPool, user_id: u32, issue_id: u32) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO issue_reading_status (user_id, issue_id) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE read_at = read_at",
    )
    .bind(user_id)
    .bind(issue_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn mark_unread(pool: &MySqlPool, user_id: u32, issue_id: u32) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM issue_reading_status WHERE user_id = ? AND issue_id = ?")
        .bind(user_id)
        .bind(issue_id)
        .execute(pool)
        .await?;
    Ok(())
}

/// Active series an issue belongs to, or `None` for unknown and hidden issues.
pub async fn find_active_series_id(
    pool: &MySqlPool,
    issue_id: u32,
) -> Result<Option<u32>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT s.id FROM issues i JOIN series s ON s.id = i.series_id
         WHERE i.id = ? AND s.active = TRUE",
    )
    .bind(issue_id)
    .fetch_optional(pool)
    .await
}

/// Reading progress of one or all active series. Numerator and denominator use
/// the same published issues of the main edition, so progress never depends on
/// owned copies.
pub async fn find_series_progress(
    pool: &MySqlPool,
    user_id: u32,
    series_id: Option<u32>,
    today: NaiveDate,
) -> Result<Vec<SeriesReadingProgress>, sqlx::Error> {
    let rows = sqlx::query_as::<_, SeriesReadingRow>(
        "SELECT s.id AS series_id, s.name AS series_name, s.slug AS series_slug,
                COUNT(rs.issue_id) AS read_count, COUNT(i.id) AS published_count
         FROM series s
         JOIN editions e ON e.series_id = s.id AND e.is_main
         LEFT JOIN issues i ON i.edition_id = e.id
              AND (i.published_at IS NULL OR i.published_at <= ?)
         LEFT JOIN issue_reading_status rs ON rs.issue_id = i.id AND rs.user_id = ?
         WHERE s.active = TRUE AND (? IS NULL OR s.id = ?)
         GROUP BY s.id, s.name, s.slug
         ORDER BY s.name, s.id",
    )
    .bind(today)
    .bind(user_id)
    .bind(series_id)
    .bind(series_id)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| {
            SeriesReadingProgress::new(
                row.series_id,
                row.series_name,
                row.series_slug,
                u32::try_from(row.read_count).unwrap_or(u32::MAX),
                u32::try_from(row.published_count).unwrap_or(u32::MAX),
            )
        })
        .collect())
}
