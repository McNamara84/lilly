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

/// Visible novels that the user has marked as read, optionally only those of one series.
pub async fn find_read_novel_ids(
    pool: &MySqlPool,
    user_id: u32,
    series_slug: Option<&str>,
) -> Result<Vec<u32>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT DISTINCT rs.novel_id
         FROM novel_reading_status rs
         JOIN issue_novels contents ON contents.novel_id = rs.novel_id
         JOIN issues i ON i.id = contents.issue_id
         JOIN editions e ON e.id = i.edition_id AND e.active
         JOIN series s ON s.id = i.series_id AND s.active
         WHERE rs.user_id = ? AND (? IS NULL OR s.slug = ?)
         ORDER BY rs.novel_id",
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
    novel_id: u32,
) -> Result<Option<NaiveDateTime>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT read_at FROM novel_reading_status WHERE user_id = ? AND novel_id = ?",
    )
    .bind(user_id)
    .bind(novel_id)
    .fetch_optional(pool)
    .await
}

/// Idempotent: repeating the mark keeps the original timestamp.
pub async fn mark_read(pool: &MySqlPool, user_id: u32, novel_id: u32) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO novel_reading_status (user_id, novel_id) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE read_at = read_at",
    )
    .bind(user_id)
    .bind(novel_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn mark_unread(pool: &MySqlPool, user_id: u32, novel_id: u32) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM novel_reading_status WHERE user_id = ? AND novel_id = ?")
        .bind(user_id)
        .bind(novel_id)
        .execute(pool)
        .await?;
    Ok(())
}

/// Reading progress of all active series, or only of those in which a novel visibly appears.
/// Numerator and denominator use the same published novels of the main edition, so progress never
/// depends on owned copies or on the edition that somebody read.
pub async fn find_series_progress(
    pool: &MySqlPool,
    user_id: u32,
    novel_id: Option<u32>,
    today: NaiveDate,
) -> Result<Vec<SeriesReadingProgress>, sqlx::Error> {
    let rows = sqlx::query_as::<_, SeriesReadingRow>(
        "SELECT s.id AS series_id, s.name AS series_name, s.slug AS series_slug,
                COUNT(DISTINCT rs.novel_id) AS read_count,
                COUNT(DISTINCT contents.novel_id) AS published_count
         FROM series s
         JOIN editions e ON e.series_id = s.id AND e.is_main
         LEFT JOIN issues i ON i.edition_id = e.id
              AND (i.published_at IS NULL OR i.published_at <= ?)
         LEFT JOIN issue_novels contents ON contents.issue_id = i.id
         LEFT JOIN novel_reading_status rs
              ON rs.novel_id = contents.novel_id AND rs.user_id = ?
         WHERE s.active = TRUE
           AND (? IS NULL OR s.id IN (
                SELECT issue.series_id FROM issue_novels own
                JOIN issues issue ON issue.id = own.issue_id
                JOIN editions edition ON edition.id = issue.edition_id AND edition.active
                WHERE own.novel_id = ?))
         GROUP BY s.id, s.name, s.slug
         ORDER BY s.name, s.id",
    )
    .bind(today)
    .bind(user_id)
    .bind(novel_id)
    .bind(novel_id)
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
