//! Catalogue rows for database tests.

use sqlx::MySqlPool;

use super::{editions, novels};

/// Inserts an issue with its novel into the main edition of a series.
pub async fn insert_issue(pool: &MySqlPool, series_id: u32, number: u32, title: &str) -> u32 {
    let edition_id = editions::find_main_edition_id(pool, series_id)
        .await
        .expect("a series must have a main edition");
    let issue_id = insert_empty_issue(pool, series_id, edition_id, number, title)
        .await
        .expect("issue fixture must be inserted");
    let mut connection = pool.acquire().await.unwrap();
    novels::store_issue_novel(&mut connection, issue_id, title, None, None)
        .await
        .expect("novel fixture must be inserted");
    issue_id
}

/// The first novel of an issue.
pub async fn first_novel(pool: &MySqlPool, issue_id: u32) -> u32 {
    sqlx::query_scalar("SELECT novel_id FROM issue_novels WHERE issue_id = ? AND position = 1")
        .bind(issue_id)
        .fetch_one(pool)
        .await
        .expect("an issue fixture must contain a novel")
}

/// Inserts an active edition besides the main edition.
pub async fn insert_edition(pool: &MySqlPool, series_id: u32, key: &str) -> u32 {
    sqlx::query(
        "INSERT INTO editions (series_id, edition_key, name, sort_order, active)
         VALUES (?, ?, CONCAT(?, '. Auflage'), 2, TRUE)",
    )
    .bind(series_id)
    .bind(key)
    .bind(key)
    .execute(pool)
    .await
    .expect("edition fixture must be inserted")
    .last_insert_id()
    .try_into()
    .unwrap()
}

/// Inserts an issue without any novel into the given edition.
pub async fn insert_empty_issue(
    pool: &MySqlPool,
    series_id: u32,
    edition_id: u32,
    number: u32,
    title: &str,
) -> Result<u32, sqlx::Error> {
    let result = sqlx::query(
        "INSERT INTO issues (series_id, edition_id, issue_number, title) VALUES (?, ?, ?, ?)",
    )
    .bind(series_id)
    .bind(edition_id)
    .bind(number)
    .bind(title)
    .execute(pool)
    .await?;
    Ok(result.last_insert_id().try_into().unwrap())
}

/// Appends novels to an issue in the given order.
pub async fn add_novels(pool: &MySqlPool, issue_id: u32, novel_ids: &[u32]) {
    for novel_id in novel_ids {
        sqlx::query(
            "INSERT INTO issue_novels (issue_id, position, novel_id)
             SELECT ?, COALESCE(MAX(position), 0) + 1, ? FROM issue_novels WHERE issue_id = ?",
        )
        .bind(issue_id)
        .bind(novel_id)
        .bind(issue_id)
        .execute(pool)
        .await
        .expect("novel link fixture must be inserted");
    }
}
