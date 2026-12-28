//! Novels, the stories that issues of one or more editions contain (DI-041).

use std::collections::HashMap;

use sqlx::{MySql, MySqlConnection, MySqlPool, QueryBuilder};

use super::issues::CoverUpdate;
use crate::models::series::NovelSummary;

/// Novels of the joined issue `i` as a JSON array in printed order.
macro_rules! issue_novels_json {
    () => {
        "COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('id', n.id, 'title', n.title)
                                        ORDER BY contents.position)
                   FROM issue_novels contents JOIN novels n ON n.id = contents.novel_id
                   WHERE contents.issue_id = i.id), '[]')"
    };
}
pub(super) use issue_novels_json;

/// SQL condition: the novel of the given column is part of an issue that everybody can see.
macro_rules! is_visible_novel {
    ($novel_id:literal) => {
        concat!(
            "EXISTS (SELECT 1 FROM issue_novels contents
                     JOIN issues issue ON issue.id = contents.issue_id
                     JOIN editions edition ON edition.id = issue.edition_id AND edition.active
                     JOIN series home ON home.id = issue.series_id AND home.active
                     WHERE contents.novel_id = ",
            $novel_id,
            ")"
        )
    };
}
pub(super) use is_visible_novel;

/// Issue whose page represents the novel of the given column. Visible issues come first, then
/// those of the main edition.
macro_rules! preferred_issue_id {
    ($novel_id:literal) => {
        concat!(
            "(SELECT issue.id FROM issue_novels contents
              JOIN issues issue ON issue.id = contents.issue_id
              JOIN editions edition ON edition.id = issue.edition_id
              JOIN series home ON home.id = issue.series_id
              WHERE contents.novel_id = ",
            $novel_id,
            " ORDER BY (home.active AND edition.active) DESC, edition.is_main DESC,
                       edition.sort_order, issue.id
              LIMIT 1)"
        )
    };
}
pub(crate) use preferred_issue_id;

/// Issue that stands for all editions with exactly the novels of the given issue. Visible issues
/// come first, then those of the main edition. Entries without a certain edition refer to it.
macro_rules! representative_issue_id {
    ($issue_id:literal) => {
        concat!(
            "(SELECT issue.id FROM issue_novels contents
              JOIN issue_novels shared ON shared.novel_id = contents.novel_id
              JOIN issues issue ON issue.id = shared.issue_id
              JOIN editions edition ON edition.id = issue.edition_id
              JOIN series home ON home.id = issue.series_id
              WHERE contents.issue_id = ",
            $issue_id,
            " AND (issue.id = ",
            $issue_id,
            " OR (home.active AND edition.active))
              GROUP BY issue.id, home.active, edition.active, edition.is_main, edition.sort_order
              HAVING COUNT(*) = (SELECT COUNT(*) FROM issue_novels own WHERE own.issue_id = ",
            $issue_id,
            ") AND COUNT(*) = (SELECT COUNT(*) FROM issue_novels own WHERE own.issue_id = issue.id)
              ORDER BY (home.active AND edition.active) DESC, edition.is_main DESC,
                       edition.sort_order, issue.id
              LIMIT 1)"
        )
    };
}
pub(super) use representative_issue_id;

/// SQL condition: the first issue contains every novel of the second one.
macro_rules! contains_all_novels {
    ($issue_id:literal, $other_issue_id:literal) => {
        concat!(
            "NOT EXISTS (SELECT 1 FROM issue_novels needed WHERE needed.issue_id = ",
            $other_issue_id,
            " AND NOT EXISTS (SELECT 1 FROM issue_novels given WHERE given.issue_id = ",
            $issue_id,
            " AND given.novel_id = needed.novel_id))"
        )
    };
}
pub(super) use contains_all_novels;

/// SQL condition: the entries of the bound user contain every novel of the joined issue `i`, in
/// whichever edition. The argument restricts the entries, for example to those that are owned.
///
/// Bind the user twice. An entry for the issue itself settles most cases, and `IF` skips the
/// expensive search for its novels in other issues then. `OR` would evaluate both. Without the index
/// hints `MariaDB` reads the entries of all users.
macro_rules! is_covered_by_entries {
    ($restriction:literal) => {
        concat!(
            "IF(EXISTS (SELECT 1 FROM collection_entries ce
                        FORCE INDEX (idx_collection_user_issue_copy)
                        WHERE ce.issue_id = i.id AND ce.user_id = ? ",
            $restriction,
            "), TRUE,
                NOT EXISTS (SELECT 1 FROM issue_novels contents WHERE contents.issue_id = i.id
                            AND NOT EXISTS (SELECT 1 FROM issue_novels held
                                            JOIN collection_entries ce
                                              FORCE INDEX (idx_collection_user_issue_copy)
                                              ON ce.issue_id = held.issue_id
                                            WHERE held.novel_id = contents.novel_id
                                              AND held.issue_id <> i.id
                                              AND ce.user_id = ? ",
            $restriction,
            ")))"
        )
    };
}
pub(super) use is_covered_by_entries;

/// Issues that share a novel with the issue of the bound ID, including that issue.
macro_rules! related_issue_ids {
    () => {
        "SELECT shared.issue_id FROM issue_novels contents
         JOIN issue_novels shared ON shared.novel_id = contents.novel_id
         WHERE contents.issue_id = ?"
    };
}
pub(super) use related_issue_ids;

pub async fn share_a_novel(
    connection: &mut MySqlConnection,
    issue_id: u32,
    other_issue_id: u32,
) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(concat!("SELECT ? IN (", related_issue_ids!(), ")"))
        .bind(other_issue_id)
        .bind(issue_id)
        .fetch_one(connection)
        .await
}

pub async fn is_visible(pool: &MySqlPool, novel_id: u32) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(concat!("SELECT ", is_visible_novel!("?")))
        .bind(novel_id)
        .fetch_one(pool)
        .await
}

/// Stores the novel of an issue that contains exactly the story of its source record.
///
/// The link to the issue counts first, so a novel survives a renamed source page. Without a link
/// the source identity finds a novel that is already known from another issue.
pub async fn store_issue_novel(
    connection: &mut MySqlConnection,
    issue_id: u32,
    title: &str,
    source_key: Option<&str>,
    source_record_id: Option<&str>,
) -> Result<(), sqlx::Error> {
    let linked: Option<u32> = sqlx::query_scalar(
        "SELECT novel_id FROM issue_novels WHERE issue_id = ? ORDER BY position LIMIT 1",
    )
    .bind(issue_id)
    .fetch_optional(&mut *connection)
    .await?;
    let known: Option<u32> = sqlx::query_scalar(
        "SELECT id FROM novels WHERE source_key = ? AND source_record_id = ? FOR UPDATE",
    )
    .bind(source_key)
    .bind(source_record_id)
    .fetch_optional(&mut *connection)
    .await?;
    if let (Some(linked), Some(known)) = (linked, known)
        && linked != known
    {
        return Err(sqlx::Error::Protocol(format!(
            "Source identity '{}:{}' belongs to novel {known}, but issue {issue_id} contains novel {linked}",
            source_key.unwrap_or_default(),
            source_record_id.unwrap_or_default()
        )));
    }

    let novel_id = if let Some(novel_id) = linked.or(known) {
        sqlx::query(
            "UPDATE novels SET title = ?, source_key = ?, source_record_id = ? WHERE id = ?",
        )
        .bind(title)
        .bind(source_key)
        .bind(source_record_id)
        .bind(novel_id)
        .execute(&mut *connection)
        .await?;
        novel_id
    } else {
        let result = sqlx::query(
            "INSERT INTO novels (title, source_key, source_record_id) VALUES (?, ?, ?)",
        )
        .bind(title)
        .bind(source_key)
        .bind(source_record_id)
        .execute(&mut *connection)
        .await?;
        #[allow(clippy::cast_possible_truncation)]
        let novel_id = result.last_insert_id() as u32;
        novel_id
    };
    if linked.is_none() {
        sqlx::query("INSERT INTO issue_novels (issue_id, position, novel_id) VALUES (?, 1, ?)")
            .bind(issue_id)
            .bind(novel_id)
            .execute(connection)
            .await?;
    }
    Ok(())
}

/// Stores a novel that appeared in further editions only and returns its ID.
pub async fn store_novel(
    pool: &MySqlPool,
    title: &str,
    source_key: &str,
    source_record_id: &str,
) -> Result<u32, sqlx::Error> {
    sqlx::query(
        "INSERT INTO novels (title, source_key, source_record_id) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE title = VALUES(title)",
    )
    .bind(title)
    .bind(source_key)
    .bind(source_record_id)
    .execute(pool)
    .await?;
    sqlx::query_scalar("SELECT id FROM novels WHERE source_key = ? AND source_record_id = ?")
        .bind(source_key)
        .bind(source_record_id)
        .fetch_one(pool)
        .await
}

/// Cover from an earlier publication of a novel.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct NovelCover {
    pub local_path: Option<String>,
    pub source_file: Option<String>,
    pub source_sha1: Option<String>,
    pub source_updated_at: Option<chrono::NaiveDateTime>,
}

pub async fn find_cover(pool: &MySqlPool, novel_id: u32) -> Result<NovelCover, sqlx::Error> {
    sqlx::query_as(
        "SELECT cover_local_path AS local_path, cover_source_file AS source_file,
                cover_source_sha1 AS source_sha1, cover_source_updated_at AS source_updated_at
         FROM novels WHERE id = ?",
    )
    .bind(novel_id)
    .fetch_one(pool)
    .await
}

/// Stores the cover together with the publication that it comes from.
pub async fn store_cover(
    pool: &MySqlPool,
    novel_id: u32,
    publication: &str,
    cover: &CoverUpdate<'_>,
) -> Result<(), sqlx::Error> {
    let query = match cover {
        CoverUpdate::Keep => sqlx::query(
            "UPDATE novels SET cover_publication = ? WHERE id = ? AND cover_local_path IS NOT NULL",
        )
        .bind(publication),
        CoverUpdate::Set {
            local_path,
            source_file,
            source_sha1,
            source_updated_at,
        } => sqlx::query(
            "UPDATE novels SET cover_publication = ?, cover_local_path = ?, cover_source_file = ?,
                cover_source_sha1 = ?, cover_source_updated_at = ?
             WHERE id = ?",
        )
        .bind(publication)
        .bind(*local_path)
        .bind(*source_file)
        .bind(*source_sha1)
        .bind(*source_updated_at),
        CoverUpdate::Clear => sqlx::query(
            "UPDATE novels SET cover_publication = NULL, cover_local_path = NULL,
                cover_source_file = NULL, cover_source_sha1 = NULL, cover_source_updated_at = NULL
             WHERE id = ?",
        ),
    };
    query.bind(novel_id).execute(pool).await?;
    Ok(())
}

/// Issue numbers of an edition with the first novel of each issue.
pub async fn find_novels_by_issue_number(
    pool: &MySqlPool,
    edition_id: u32,
) -> Result<Vec<(u32, u32)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT i.issue_number, contents.novel_id FROM issues i
         JOIN issue_novels contents ON contents.issue_id = i.id AND contents.position = 1
         WHERE i.edition_id = ?",
    )
    .bind(edition_id)
    .fetch_all(pool)
    .await
}

/// Replaces the contents of an issue with these novels in printed order.
pub async fn set_issue_novels(
    connection: &mut MySqlConnection,
    issue_id: u32,
    novel_ids: &[u32],
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM issue_novels WHERE issue_id = ?")
        .bind(issue_id)
        .execute(&mut *connection)
        .await?;
    let mut query =
        QueryBuilder::<MySql>::new("INSERT INTO issue_novels (issue_id, position, novel_id) ");
    query.push_values((1_u8..).zip(novel_ids), |mut row, (position, novel_id)| {
        row.push_bind(issue_id)
            .push_bind(position)
            .push_bind(*novel_id);
    });
    query.build().execute(connection).await?;
    Ok(())
}

/// Gives every issue of a series that was written without the importer its novel.
pub async fn add_missing_novels(
    connection: &mut MySqlConnection,
    series_id: u32,
) -> Result<(), sqlx::Error> {
    let issues: Vec<(u32, String, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT i.id, i.title, i.source_key, i.source_record_id FROM issues i
         WHERE i.series_id = ?
           AND NOT EXISTS (SELECT 1 FROM issue_novels contents WHERE contents.issue_id = i.id)
         ORDER BY i.id",
    )
    .bind(series_id)
    .fetch_all(&mut *connection)
    .await?;
    for (issue_id, title, source_key, source_record_id) in issues {
        store_issue_novel(
            connection,
            issue_id,
            &title,
            source_key.as_deref(),
            source_record_id.as_deref(),
        )
        .await?;
    }
    Ok(())
}

/// Novels of several issues in printed order, grouped by issue.
pub async fn find_novels_by_issues(
    pool: &MySqlPool,
    issue_ids: &[u32],
) -> Result<HashMap<u32, Vec<NovelSummary>>, sqlx::Error> {
    let mut novels: HashMap<u32, Vec<NovelSummary>> = HashMap::new();
    if issue_ids.is_empty() {
        return Ok(novels);
    }
    let mut query = QueryBuilder::new(
        "SELECT contents.issue_id, n.id, n.title
         FROM issue_novels contents JOIN novels n ON n.id = contents.novel_id
         WHERE contents.issue_id IN (",
    );
    let mut separated = query.separated(", ");
    for issue_id in issue_ids {
        separated.push_bind(issue_id);
    }
    separated.push_unseparated(") ORDER BY contents.issue_id, contents.position");
    let rows: Vec<(u32, u32, String)> = query.build_query_as().fetch_all(pool).await?;
    for (issue_id, id, title) in rows {
        novels
            .entry(issue_id)
            .or_default()
            .push(NovelSummary { id, title });
    }
    Ok(novels)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::editions::find_main_edition_id;
    use crate::db::issues::{CoverUpdate, IssueMetadataUpdate, replace_issue_metadata};
    use crate::db::test_fixtures::insert_edition;

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn novels_keep_their_identity_across_imports_and_editions() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let pool = MySqlPool::connect(&database_url).await.unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let suffix = crate::auth::oauth::random_urlsafe_token();
        let series_id: u32 = sqlx::query("INSERT INTO series (name, slug) VALUES (?, ?)")
            .bind(&suffix)
            .bind(format!("novel-identity-{suffix}"))
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_id()
            .try_into()
            .unwrap();
        let main_id = find_main_edition_id(&pool, series_id).await.unwrap();
        let second_id = insert_edition(&pool, series_id, "2").await;
        let source_key = "novel-identity-test";
        let store = async |edition_id, issue_number, title: &str, page: &str| {
            replace_issue_metadata(
                &pool,
                &IssueMetadataUpdate {
                    series_id,
                    edition_id,
                    issue_number,
                    title,
                    published_at: None,
                    part_number: None,
                    part_total: None,
                    cycle: None,
                    cover: CoverUpdate::Keep,
                    source_key,
                    source_record_id: &format!("{page}-{suffix}"),
                    source_wiki_url: None,
                    authors: &[],
                    cover_artists: &[],
                    keywords: &[],
                    notes: &[],
                },
            )
            .await
        };
        let novels_of = async |issue_id: u32| {
            find_novels_by_issues(&pool, &[issue_id])
                .await
                .unwrap()
                .remove(&issue_id)
                .unwrap_or_default()
        };

        let first = store(main_id, 1, "Title", "Page").await.unwrap();
        let original = novels_of(first).await;
        assert_eq!(original.len(), 1);
        assert_eq!(original[0].title, "Title");

        // A repeated import changes nothing; a renamed page and title keep the novel.
        assert_eq!(store(main_id, 1, "Title", "Page").await.unwrap(), first);
        assert_eq!(novels_of(first).await, original);
        assert_eq!(
            store(main_id, 1, "New title", "Renamed").await.unwrap(),
            first
        );
        let renamed = novels_of(first).await;
        assert_eq!(renamed.len(), 1);
        assert_eq!(renamed[0].id, original[0].id);
        assert_eq!(renamed[0].title, "New title");

        // A page whose novel is already part of another issue must not be claimed twice.
        let second = store(main_id, 2, "Second", "Second").await.unwrap();
        assert!(store(main_id, 2, "Second", "Renamed").await.is_err());
        assert_ne!(novels_of(second).await[0].id, original[0].id);

        // An issue of another edition finds the novel by its source record.
        let mut connection = pool.acquire().await.unwrap();
        let reprint = crate::db::test_fixtures::insert_empty_issue(
            &pool,
            series_id,
            second_id,
            1,
            "New title",
        )
        .await
        .unwrap();
        store_issue_novel(
            &mut connection,
            reprint,
            "New title",
            Some(source_key),
            Some(&format!("Renamed-{suffix}")),
        )
        .await
        .unwrap();
        assert_eq!(novels_of(reprint).await, renamed);

        // Issues that were written directly receive their novel exactly once.
        let direct =
            crate::db::test_fixtures::insert_empty_issue(&pool, series_id, main_id, 3, "Direct")
                .await
                .unwrap();
        for _ in 0..2 {
            add_missing_novels(&mut connection, series_id)
                .await
                .unwrap();
        }
        let direct = novels_of(direct).await;
        assert_eq!(direct.len(), 1);
        assert_eq!(direct[0].title, "Direct");
        drop(connection);

        sqlx::query("DELETE FROM series WHERE id = ?")
            .bind(series_id)
            .execute(&pool)
            .await
            .unwrap();
        let stored = sqlx::query("DELETE FROM novels WHERE source_key = ?")
            .bind(source_key)
            .execute(&pool)
            .await
            .unwrap()
            .rows_affected();
        assert_eq!(stored, 2);
    }
}
