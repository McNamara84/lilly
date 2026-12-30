#![allow(dead_code)]

use crate::db::editions::{self, cover_columns, edition_columns, join_substitute_cover};
use crate::db::novels;
use crate::models::series::{Issue, IssueNeighbour, IssueResponse};
use sqlx::{MySqlConnection, MySqlPool};

macro_rules! select_issues {
    ($filter:literal) => {
        concat!(
            "SELECT i.id, i.series_id, ",
            edition_columns!(),
            ", i.issue_number, i.issue_number_end, i.title, i.published_at, i.part_number, \
             i.part_total, i.cycle, ",
            cover_columns!(),
            ", i.cover_source_file, \
             i.cover_source_sha1, i.cover_source_updated_at, i.source_key, i.source_record_id, \
             i.source_wiki_url, i.metadata_synced_at, i.created_at \
             FROM issues i JOIN editions e ON e.id = i.edition_id ",
            join_substitute_cover!(),
            $filter
        )
    };
}

/// Complete issue metadata written as one atomic replacement.
pub enum CoverUpdate<'a> {
    Keep,
    Set {
        local_path: &'a str,
        source_file: &'a str,
        source_sha1: &'a str,
        source_updated_at: chrono::NaiveDateTime,
    },
    Clear,
}

pub struct IssueMetadataUpdate<'a> {
    pub series_id: u32,
    pub edition_id: u32,
    pub issue_number: u32,
    pub title: &'a str,
    pub published_at: Option<chrono::NaiveDate>,
    pub part_number: Option<u32>,
    pub part_total: Option<u32>,
    pub cycle: Option<&'a str>,
    pub cover: CoverUpdate<'a>,
    pub source_key: &'a str,
    pub source_record_id: &'a str,
    pub source_wiki_url: Option<&'a str>,
    pub authors: &'a [String],
    pub cover_artists: &'a [String],
    pub keywords: &'a [String],
    pub notes: &'a [String],
}

/// What distinguishes an issue of a further edition from one that contains its own novel.
pub struct IssueContents {
    /// Last number of an issue that carries several.
    pub number_end: Option<u32>,
    /// Stored novels in printed order, at least one.
    pub novel_ids: Vec<u32>,
}

pub async fn find_issues_by_edition(
    pool: &MySqlPool,
    edition_id: u32,
    page: u32,
    per_page: u32,
) -> Result<Vec<Issue>, sqlx::Error> {
    let offset = u64::from(page.saturating_sub(1))
        .saturating_mul(u64::from(per_page))
        .min(1_000_000);

    sqlx::query_as::<_, Issue>(select_issues!(
        "WHERE i.edition_id = ? ORDER BY i.issue_number LIMIT ? OFFSET ?"
    ))
    .bind(edition_id)
    .bind(per_page)
    .bind(offset)
    .fetch_all(pool)
    .await
}

pub async fn find_all_issues_by_edition(
    pool: &MySqlPool,
    edition_id: u32,
) -> Result<Vec<Issue>, sqlx::Error> {
    sqlx::query_as::<_, Issue>(select_issues!(
        "WHERE i.edition_id = ? ORDER BY i.issue_number"
    ))
    .bind(edition_id)
    .fetch_all(pool)
    .await
}

/// Issues of all active editions, starting with the main edition.
pub async fn find_visible_issues_by_series(
    pool: &MySqlPool,
    series_id: u32,
) -> Result<Vec<Issue>, sqlx::Error> {
    sqlx::query_as::<_, Issue>(select_issues!(
        "WHERE i.series_id = ? AND e.active
         ORDER BY e.is_main DESC, e.sort_order, i.edition_id, i.issue_number"
    ))
    .bind(series_id)
    .fetch_all(pool)
    .await
}

pub async fn find_issue_by_id(
    pool: &MySqlPool,
    issue_id: u32,
) -> Result<Option<Issue>, sqlx::Error> {
    sqlx::query_as::<_, Issue>(select_issues!("WHERE i.id = ?"))
        .bind(issue_id)
        .fetch_optional(pool)
        .await
}

/// An issue that everybody can see: its series and its edition are published.
pub async fn find_visible_issue(
    pool: &MySqlPool,
    issue_id: u32,
) -> Result<Option<Issue>, sqlx::Error> {
    sqlx::query_as::<_, Issue>(select_issues!(
        "JOIN series s ON s.id = i.series_id AND s.active WHERE i.id = ? AND e.active"
    ))
    .bind(issue_id)
    .fetch_optional(pool)
    .await
}

/// Previous and next issue of the same edition.
pub async fn find_neighbours(
    pool: &MySqlPool,
    issue_id: u32,
) -> Result<(Option<IssueNeighbour>, Option<IssueNeighbour>), sqlx::Error> {
    let previous = sqlx::query_as(
        "SELECT other.id, other.issue_number, other.issue_number_end
         FROM issues i JOIN issues other
             ON other.edition_id = i.edition_id AND other.issue_number < i.issue_number
         WHERE i.id = ? ORDER BY other.issue_number DESC LIMIT 1",
    )
    .bind(issue_id)
    .fetch_optional(pool)
    .await?;
    let next = sqlx::query_as(
        "SELECT other.id, other.issue_number, other.issue_number_end
         FROM issues i JOIN issues other
             ON other.edition_id = i.edition_id AND other.issue_number > i.issue_number
         WHERE i.id = ? ORDER BY other.issue_number LIMIT 1",
    )
    .bind(issue_id)
    .fetch_optional(pool)
    .await?;
    Ok((previous, next))
}

pub async fn count_issues_by_edition(
    pool: &MySqlPool,
    edition_id: u32,
) -> Result<u32, sqlx::Error> {
    let row: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM issues WHERE edition_id = ?")
        .bind(edition_id)
        .fetch_one(pool)
        .await?;

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    Ok(row.0 as u32)
}

/// Position of the issue with this number in its edition, starting at 1. A double issue has both
/// of its numbers.
pub async fn find_issue_position(
    pool: &MySqlPool,
    edition_id: u32,
    issue_number: u32,
) -> Result<Option<u32>, sqlx::Error> {
    // Without a match the inner query returns NULL, and no issue is counted.
    let row: (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM issues
         WHERE edition_id = ? AND issue_number <= (
             SELECT MIN(issue_number) FROM issues
             WHERE edition_id = ?
               AND ? BETWEEN issue_number AND COALESCE(issue_number_end, issue_number)
         )",
    )
    .bind(edition_id)
    .bind(edition_id)
    .bind(issue_number)
    .fetch_one(pool)
    .await?;

    Ok(u32::try_from(row.0).ok().filter(|position| *position > 0))
}

/// Replace an issue and all normalized metadata relations atomically.
pub async fn replace_issue_metadata(
    pool: &MySqlPool,
    update: &IssueMetadataUpdate<'_>,
) -> Result<u32, sqlx::Error> {
    let mut transaction = pool.begin().await?;
    let issue_id = upsert_issue(&mut transaction, update).await?;
    novels::store_issue_novel(
        &mut transaction,
        issue_id,
        update.title,
        Some(update.source_key),
        Some(update.source_record_id),
    )
    .await?;
    replace_issue_relations(&mut transaction, issue_id, update).await?;
    transaction.commit().await?;
    Ok(issue_id)
}

/// Like [`replace_issue_metadata`], for an issue whose novels are already stored.
pub async fn replace_derived_issue(
    pool: &MySqlPool,
    update: &IssueMetadataUpdate<'_>,
    contents: &IssueContents,
) -> Result<u32, sqlx::Error> {
    let mut transaction = pool.begin().await?;
    let issue_id = upsert_issue(&mut transaction, update).await?;
    sqlx::query("UPDATE issues SET issue_number_end = ? WHERE id = ?")
        .bind(contents.number_end)
        .bind(issue_id)
        .execute(&mut *transaction)
        .await?;
    novels::set_issue_novels(&mut transaction, issue_id, &contents.novel_ids).await?;
    replace_issue_relations(&mut transaction, issue_id, update).await?;
    transaction.commit().await?;
    Ok(issue_id)
}

async fn replace_issue_relations(
    connection: &mut MySqlConnection,
    issue_id: u32,
    update: &IssueMetadataUpdate<'_>,
) -> Result<(), sqlx::Error> {
    apply_cover_update(connection, issue_id, &update.cover).await?;
    set_issue_persons(connection, issue_id, update.authors, "author").await?;
    set_issue_persons(connection, issue_id, update.cover_artists, "cover_artist").await?;
    set_issue_keywords(connection, issue_id, update.keywords).await?;
    set_issue_notes(connection, issue_id, update.notes).await?;
    mark_issue_metadata_synced(connection, issue_id).await
}

/// Upsert a single issue (without the normalized relations).
async fn upsert_issue(
    connection: &mut MySqlConnection,
    update: &IssueMetadataUpdate<'_>,
) -> Result<u32, sqlx::Error> {
    let source_owner: Option<(u32, u32, u32)> = sqlx::query_as(
        "SELECT id, edition_id, issue_number FROM issues \
         WHERE source_key = ? AND source_record_id = ? FOR UPDATE",
    )
    .bind(update.source_key)
    .bind(update.source_record_id)
    .fetch_optional(&mut *connection)
    .await?;
    if let Some((_, owner_edition_id, owner_issue_number)) = source_owner
        && (owner_edition_id != update.edition_id || owner_issue_number != update.issue_number)
    {
        return Err(sqlx::Error::Protocol(format!(
            "Source identity '{}:{}' belongs to edition {owner_edition_id}, issue {owner_issue_number}",
            update.source_key, update.source_record_id
        )));
    }

    sqlx::query(
        "INSERT INTO issues (series_id, edition_id, issue_number, title, published_at, part_number, \
         part_total, cycle, source_key, source_record_id, source_wiki_url) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
         ON DUPLICATE KEY UPDATE title = VALUES(title), \
         published_at = VALUES(published_at), part_number = VALUES(part_number), \
         part_total = VALUES(part_total), cycle = VALUES(cycle), \
         source_key = VALUES(source_key), source_record_id = VALUES(source_record_id), \
         source_wiki_url = VALUES(source_wiki_url)",
    )
    .bind(update.series_id)
    .bind(update.edition_id)
    .bind(update.issue_number)
    .bind(update.title)
    .bind(update.published_at)
    .bind(update.part_number)
    .bind(update.part_total)
    .bind(update.cycle)
    .bind(update.source_key)
    .bind(update.source_record_id)
    .bind(update.source_wiki_url)
    .execute(&mut *connection)
    .await?;

    let row: (u32,) =
        sqlx::query_as("SELECT id FROM issues WHERE edition_id = ? AND issue_number = ?")
            .bind(update.edition_id)
            .bind(update.issue_number)
            .fetch_one(&mut *connection)
            .await?;
    Ok(row.0)
}

async fn apply_cover_update(
    connection: &mut MySqlConnection,
    issue_id: u32,
    update: &CoverUpdate<'_>,
) -> Result<(), sqlx::Error> {
    match update {
        CoverUpdate::Keep => Ok(()),
        CoverUpdate::Set {
            local_path,
            source_file,
            source_sha1,
            source_updated_at,
        } => {
            sqlx::query(
                "UPDATE issues SET cover_url = NULL, cover_local_path = ?, cover_source_file = ?, \
                 cover_source_sha1 = ?, cover_source_updated_at = ? WHERE id = ?",
            )
            .bind(local_path)
            .bind(source_file)
            .bind(source_sha1)
            .bind(source_updated_at)
            .bind(issue_id)
            .execute(connection)
            .await?;
            Ok(())
        }
        CoverUpdate::Clear => {
            sqlx::query(
                "UPDATE issues SET cover_url = NULL, cover_local_path = NULL, \
                 cover_source_file = NULL, cover_source_sha1 = NULL, \
                 cover_source_updated_at = NULL WHERE id = ?",
            )
            .bind(issue_id)
            .execute(connection)
            .await?;
            Ok(())
        }
    }
}

/// Return all issue numbers already stored for a given edition.
pub async fn find_existing_issue_numbers(
    pool: &MySqlPool,
    edition_id: u32,
) -> Result<std::collections::HashSet<u32>, sqlx::Error> {
    let rows: Vec<(u32,)> = sqlx::query_as("SELECT issue_number FROM issues WHERE edition_id = ?")
        .bind(edition_id)
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().map(|(n,)| n).collect())
}

/// Returns all issue numbers that still need a one-time metadata backfill.
pub async fn find_unsynced_issue_numbers(
    pool: &MySqlPool,
    edition_id: u32,
) -> Result<Vec<u32>, sqlx::Error> {
    let rows: Vec<(u32,)> = sqlx::query_as(
        "SELECT issue_number FROM issues \
         WHERE edition_id = ? AND metadata_synced_at IS NULL \
         ORDER BY issue_number",
    )
    .bind(edition_id)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(|(number,)| number).collect())
}

/// Marks metadata as fully synchronized after the issue and all relations were persisted.
async fn mark_issue_metadata_synced(
    connection: &mut MySqlConnection,
    issue_id: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE issues SET metadata_synced_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(issue_id)
        .execute(&mut *connection)
        .await?;
    Ok(())
}

pub async fn mark_issue_checked(pool: &MySqlPool, issue_id: u32) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE issues SET metadata_synced_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(issue_id)
        .execute(pool)
        .await?;
    Ok(())
}

// ── Normalized relation helpers ───────────────────────────────────────

/// Get or create a person, returning its id.
async fn get_or_create_person(
    connection: &mut MySqlConnection,
    name: &str,
) -> Result<u32, sqlx::Error> {
    sqlx::query("INSERT IGNORE INTO persons (name) VALUES (?)")
        .bind(name)
        .execute(&mut *connection)
        .await?;
    let row: (u32,) = sqlx::query_as("SELECT id FROM persons WHERE name = ?")
        .bind(name)
        .fetch_one(&mut *connection)
        .await?;
    Ok(row.0)
}

/// Get or create a keyword, returning its id.
async fn get_or_create_keyword(
    connection: &mut MySqlConnection,
    name: &str,
) -> Result<u32, sqlx::Error> {
    sqlx::query("INSERT IGNORE INTO keywords (name) VALUES (?)")
        .bind(name)
        .execute(&mut *connection)
        .await?;
    let row: (u32,) = sqlx::query_as("SELECT id FROM keywords WHERE name = ?")
        .bind(name)
        .fetch_one(&mut *connection)
        .await?;
    Ok(row.0)
}

/// Get or create a note, returning its id.
async fn get_or_create_note(
    connection: &mut MySqlConnection,
    text: &str,
) -> Result<u32, sqlx::Error> {
    sqlx::query("INSERT IGNORE INTO notes (text) VALUES (?)")
        .bind(text)
        .execute(&mut *connection)
        .await?;
    let row: (u32,) = sqlx::query_as("SELECT id FROM notes WHERE text = ?")
        .bind(text)
        .fetch_one(&mut *connection)
        .await?;
    Ok(row.0)
}

/// Link persons to an issue with a given role. Clears previous links for that role first.
async fn set_issue_persons(
    connection: &mut MySqlConnection,
    issue_id: u32,
    names: &[String],
    role: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM issue_persons WHERE issue_id = ? AND role = ?")
        .bind(issue_id)
        .bind(role)
        .execute(&mut *connection)
        .await?;
    for name in names {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            continue;
        }
        let person_id = get_or_create_person(connection, trimmed).await?;
        sqlx::query(
            "INSERT IGNORE INTO issue_persons (issue_id, person_id, role) VALUES (?, ?, ?)",
        )
        .bind(issue_id)
        .bind(person_id)
        .bind(role)
        .execute(&mut *connection)
        .await?;
    }
    Ok(())
}

/// Link keywords to an issue. Clears previous links first.
async fn set_issue_keywords(
    connection: &mut MySqlConnection,
    issue_id: u32,
    keyword_names: &[String],
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM issue_keywords WHERE issue_id = ?")
        .bind(issue_id)
        .execute(&mut *connection)
        .await?;
    for kw in keyword_names {
        let trimmed = kw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let kw_id = get_or_create_keyword(connection, trimmed).await?;
        sqlx::query("INSERT IGNORE INTO issue_keywords (issue_id, keyword_id) VALUES (?, ?)")
            .bind(issue_id)
            .bind(kw_id)
            .execute(&mut *connection)
            .await?;
    }
    Ok(())
}

/// Link notes to an issue. Clears previous links first.
async fn set_issue_notes(
    connection: &mut MySqlConnection,
    issue_id: u32,
    note_texts: &[String],
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM issue_notes WHERE issue_id = ?")
        .bind(issue_id)
        .execute(&mut *connection)
        .await?;
    for text in note_texts {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            continue;
        }
        let note_id = get_or_create_note(connection, trimmed).await?;
        sqlx::query("INSERT IGNORE INTO issue_notes (issue_id, note_id) VALUES (?, ?)")
            .bind(issue_id)
            .bind(note_id)
            .execute(&mut *connection)
            .await?;
    }
    Ok(())
}

/// Fetch person names for a given issue and role.
pub async fn get_issue_persons(
    pool: &MySqlPool,
    issue_id: u32,
    role: &str,
) -> Result<Vec<String>, sqlx::Error> {
    let rows: Vec<(String,)> = sqlx::query_as(
        "SELECT p.name FROM persons p \
         JOIN issue_persons ip ON ip.person_id = p.id \
         WHERE ip.issue_id = ? AND ip.role = ? \
         ORDER BY p.name COLLATE utf8mb4_unicode_ci, p.name COLLATE utf8mb4_bin",
    )
    .bind(issue_id)
    .bind(role)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(|(n,)| n).collect())
}

/// Fetch keyword names for a given issue.
pub async fn get_issue_keywords(
    pool: &MySqlPool,
    issue_id: u32,
) -> Result<Vec<String>, sqlx::Error> {
    let rows: Vec<(String,)> = sqlx::query_as(
        "SELECT k.name FROM keywords k \
         JOIN issue_keywords ik ON ik.keyword_id = k.id \
         WHERE ik.issue_id = ? \
         ORDER BY k.name COLLATE utf8mb4_unicode_ci, k.name COLLATE utf8mb4_bin",
    )
    .bind(issue_id)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(|(n,)| n).collect())
}

/// Fetch note texts for a given issue.
pub async fn get_issue_notes(pool: &MySqlPool, issue_id: u32) -> Result<Vec<String>, sqlx::Error> {
    let rows: Vec<(String,)> = sqlx::query_as(
        "SELECT n.text FROM notes n \
         JOIN issue_notes ino ON ino.note_id = n.id \
         WHERE ino.issue_id = ? \
         ORDER BY n.text COLLATE utf8mb4_unicode_ci, n.text COLLATE utf8mb4_bin",
    )
    .bind(issue_id)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(|(n,)| n).collect())
}

/// Build a full `IssueResponse` from an `Issue` row by loading all n:m relations.
pub async fn build_issue_response(
    pool: &MySqlPool,
    issue: &Issue,
) -> Result<IssueResponse, sqlx::Error> {
    let authors = get_issue_persons(pool, issue.id, "author").await?;
    let cover_artists = get_issue_persons(pool, issue.id, "cover_artist").await?;
    let keywords = get_issue_keywords(pool, issue.id).await?;
    let notes = get_issue_notes(pool, issue.id).await?;
    let novels = novels::find_novels_by_issues(pool, &[issue.id])
        .await?
        .remove(&issue.id)
        .unwrap_or_default();
    let editions = editions::find_editions_by_issues(pool, &[issue.id])
        .await?
        .remove(&issue.id)
        .unwrap_or_default();
    Ok(IssueResponse::from_issue_with_relations(
        issue,
        novels,
        editions,
        authors,
        cover_artists,
        keywords,
        notes,
    ))
}

/// Build `IssueResponse` items for a list of issues using batched queries.
/// Uses one query per relation instead of one per issue and relation.
pub async fn build_issue_responses(
    pool: &MySqlPool,
    issues: &[Issue],
) -> Result<Vec<IssueResponse>, sqlx::Error> {
    if issues.is_empty() {
        return Ok(Vec::new());
    }

    let ids: Vec<u32> = issues.iter().map(|i| i.id).collect();
    let placeholders = ids.iter().map(|_| "?").collect::<Vec<_>>().join(",");

    // Batch-load persons (authors + cover_artists)
    let persons_query = format!(
        "SELECT ip.issue_id, p.name, ip.role FROM persons p \
         JOIN issue_persons ip ON ip.person_id = p.id \
         WHERE ip.issue_id IN ({placeholders}) \
         ORDER BY ip.issue_id, p.name COLLATE utf8mb4_unicode_ci, p.name COLLATE utf8mb4_bin"
    );
    let mut q = sqlx::query_as::<_, (u32, String, String)>(sqlx::AssertSqlSafe(persons_query));
    for id in &ids {
        q = q.bind(id);
    }
    let person_rows = q.fetch_all(pool).await?;

    // Batch-load keywords
    let keywords_query = format!(
        "SELECT ik.issue_id, k.name FROM keywords k \
         JOIN issue_keywords ik ON ik.keyword_id = k.id \
         WHERE ik.issue_id IN ({placeholders}) \
         ORDER BY ik.issue_id, k.name COLLATE utf8mb4_unicode_ci, k.name COLLATE utf8mb4_bin"
    );
    let mut q = sqlx::query_as::<_, (u32, String)>(sqlx::AssertSqlSafe(keywords_query));
    for id in &ids {
        q = q.bind(id);
    }
    let keyword_rows = q.fetch_all(pool).await?;

    // Batch-load notes
    let notes_query = format!(
        "SELECT ino.issue_id, n.text FROM notes n \
         JOIN issue_notes ino ON ino.note_id = n.id \
         WHERE ino.issue_id IN ({placeholders}) \
         ORDER BY ino.issue_id, n.text COLLATE utf8mb4_unicode_ci, n.text COLLATE utf8mb4_bin"
    );
    let mut q = sqlx::query_as::<_, (u32, String)>(sqlx::AssertSqlSafe(notes_query));
    for id in &ids {
        q = q.bind(id);
    }
    let note_rows = q.fetch_all(pool).await?;

    let mut novels_map = novels::find_novels_by_issues(pool, &ids).await?;
    let mut editions_map = editions::find_editions_by_issues(pool, &ids).await?;

    // Group by issue_id
    let mut authors_map: std::collections::HashMap<u32, Vec<String>> =
        std::collections::HashMap::new();
    let mut cover_artists_map: std::collections::HashMap<u32, Vec<String>> =
        std::collections::HashMap::new();
    let mut keywords_map: std::collections::HashMap<u32, Vec<String>> =
        std::collections::HashMap::new();
    let mut notes_map: std::collections::HashMap<u32, Vec<String>> =
        std::collections::HashMap::new();

    for (issue_id, name, role) in &person_rows {
        if role == "author" {
            authors_map.entry(*issue_id).or_default().push(name.clone());
        } else {
            cover_artists_map
                .entry(*issue_id)
                .or_default()
                .push(name.clone());
        }
    }
    for (issue_id, name) in keyword_rows {
        keywords_map.entry(issue_id).or_default().push(name);
    }
    for (issue_id, text) in note_rows {
        notes_map.entry(issue_id).or_default().push(text);
    }

    let result = issues
        .iter()
        .map(|issue| {
            IssueResponse::from_issue_with_relations(
                issue,
                novels_map.remove(&issue.id).unwrap_or_default(),
                editions_map.remove(&issue.id).unwrap_or_default(),
                authors_map.remove(&issue.id).unwrap_or_default(),
                cover_artists_map.remove(&issue.id).unwrap_or_default(),
                keywords_map.remove(&issue.id).unwrap_or_default(),
                notes_map.remove(&issue.id).unwrap_or_default(),
            )
        })
        .collect();

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn single_and_batch_metadata_sort_case_and_accent_variants_deterministically() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let pool = MySqlPool::connect(&database_url).await.unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let suffix = crate::auth::oauth::random_urlsafe_token();
        let series_id: u32 = sqlx::query("INSERT INTO series (name, slug) VALUES (?, ?)")
            .bind(format!("Metadata sorting test {suffix}"))
            .bind(format!("metadata-sorting-{suffix}"))
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_id()
            .try_into()
            .unwrap();
        let edition_id = crate::db::editions::find_main_edition_id(&pool, series_id)
            .await
            .unwrap();
        let expected = ["Alpha", "alpha", "Álpha", "zebra"].map(|name| format!("{name} {suffix}"));
        let mut rows = Vec::new();
        for (index, order) in [[3, 1, 2, 0], [2, 0, 3, 1]].into_iter().enumerate() {
            let names = order.map(|index| expected[index].clone());
            let issue_number = u32::try_from(index + 1).unwrap();
            let issue_id = replace_issue_metadata(
                &pool,
                &IssueMetadataUpdate {
                    series_id,
                    edition_id,
                    issue_number,
                    title: "Metadata sorting test",
                    published_at: None,
                    part_number: None,
                    part_total: None,
                    cycle: None,
                    cover: CoverUpdate::Keep,
                    source_key: "metadata-sorting-test",
                    source_record_id: &format!("{suffix}-{issue_number}"),
                    source_wiki_url: None,
                    authors: &names,
                    cover_artists: &names,
                    keywords: &names,
                    notes: &names,
                },
            )
            .await
            .unwrap();
            rows.push(find_issue_by_id(&pool, issue_id).await.unwrap().unwrap());
        }
        // Batch loading must preserve the caller's issue order as well as relation order.
        rows.reverse();
        let batch = build_issue_responses(&pool, &rows).await.unwrap();
        let mut single = Vec::new();
        for row in &rows {
            single.push(build_issue_response(&pool, row).await.unwrap());
        }

        sqlx::query("DELETE FROM series WHERE id = ?")
            .bind(series_id)
            .execute(&pool)
            .await
            .unwrap();
        for value in &expected {
            for query in [
                "DELETE FROM persons WHERE name = ?",
                "DELETE FROM keywords WHERE name = ?",
                "DELETE FROM notes WHERE text = ?",
            ] {
                sqlx::query(query).bind(value).execute(&pool).await.unwrap();
            }
        }

        for responses in [&single, &batch] {
            assert_eq!(responses.len(), rows.len());
            for (row, response) in rows.iter().zip(responses) {
                assert_eq!(response.id, row.id);
                assert_eq!(response.authors, expected);
                assert_eq!(response.cover_artists, expected);
                assert_eq!(response.keywords, expected);
                assert_eq!(response.notes, expected);
            }
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn neighbours_stay_within_the_edition_and_skip_gaps() {
        use crate::db::test_fixtures::{insert_edition, insert_empty_issue, insert_issue};

        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let pool = MySqlPool::connect(&database_url).await.unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let suffix = crate::auth::oauth::random_urlsafe_token();
        let series_id: u32 = sqlx::query("INSERT INTO series (name, slug) VALUES (?, ?)")
            .bind(format!("Neighbour test {suffix}"))
            .bind(format!("neighbours-{suffix}"))
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_id()
            .try_into()
            .unwrap();
        cleanup.defer("DELETE FROM series WHERE id = ?", &[series_id]);
        let first = insert_issue(&pool, series_id, 1, "First").await;
        let third = insert_issue(&pool, series_id, 3, "Third").await;
        let double = insert_issue(&pool, series_id, 4, "Double").await;
        sqlx::query("UPDATE issues SET issue_number_end = 5 WHERE id = ?")
            .bind(double)
            .execute(&pool)
            .await
            .unwrap();
        let edition_id = insert_edition(&pool, series_id, "2").await;
        let reprint = insert_empty_issue(&pool, series_id, edition_id, 2, "Reprint")
            .await
            .unwrap();
        let neighbour = |id, issue_number, issue_number_end| {
            Some(IssueNeighbour {
                id,
                issue_number,
                issue_number_end,
            })
        };

        for (issue_id, expected) in [
            (first, (None, neighbour(third, 3, None))),
            (
                third,
                (neighbour(first, 1, None), neighbour(double, 4, Some(5))),
            ),
            (double, (neighbour(third, 3, None), None)),
            (reprint, (None, None)),
        ] {
            assert_eq!(find_neighbours(&pool, issue_id).await.unwrap(), expected);
        }
        cleanup.finish().await.unwrap();
    }
}
