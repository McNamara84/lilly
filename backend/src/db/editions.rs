//! Editions of a series (DI-041).
//!
//! A database trigger creates the main edition together with its series, and the database allows
//! neither a second one nor its removal. Code that selects issues by series or number has to name
//! an edition, because every edition can contain the same number.

use std::collections::HashMap;

use sqlx::{Executor, MySql, MySqlConnection, MySqlPool, QueryBuilder};

use super::novels::representative_issue_id;
use crate::models::series::{IssueEdition, SeriesEdition};
use lilly_importer_core::EditionPlan;

/// SQL condition: the series of the joined edition `e` has another active edition.
macro_rules! has_other_edition {
    () => {
        "EXISTS (SELECT 1 FROM editions other
                 WHERE other.series_id = e.series_id AND other.active AND other.id <> e.id)"
    };
}
pub(super) use has_other_edition;

/// Columns of an `EditionSummary` from the joined edition `e`.
macro_rules! edition_columns {
    () => {
        concat!(
            "e.id AS edition_id, e.edition_key, e.name AS edition_name,
             e.is_main AS edition_is_main, NOT ",
            $crate::db::editions::has_other_edition!(),
            " AS edition_is_only"
        )
    };
}
pub(super) use edition_columns;

/// Cover columns of the joined issue `i`, see [`join_substitute_cover`]. `cover_edition` names the
/// edition or earlier publication of a cover that stands in for a missing one.
macro_rules! cover_columns {
    () => {
        "COALESCE(i.cover_url, main_cover.cover_url) AS cover_url,
         COALESCE(i.cover_local_path, main_cover.cover_local_path, earlier_cover.cover_local_path)
             AS cover_local_path,
         COALESCE(main_cover_edition.name, earlier_cover.cover_publication) AS cover_edition"
    };
}
pub(super) use cover_columns;

/// Joins the cover that the main edition has for the first possible novel of the issue `i` from the
/// edition `e`. If there is none, it joins the one from an earlier publication of a novel instead.
/// Issues with their own cover and those of the main edition skip the search.
macro_rules! join_substitute_cover {
    () => {
        " LEFT JOIN issues main_cover ON main_cover.id = IF(
              e.is_main OR i.cover_url IS NOT NULL OR i.cover_local_path IS NOT NULL, NULL,
              (SELECT candidate.id FROM issue_novels contents
               JOIN issue_novels shared ON shared.novel_id = contents.novel_id
               JOIN issues candidate ON candidate.id = shared.issue_id
               JOIN editions main ON main.id = candidate.edition_id AND main.is_main
               WHERE contents.issue_id = i.id
                 AND (candidate.cover_url IS NOT NULL OR candidate.cover_local_path IS NOT NULL)
               ORDER BY contents.position LIMIT 1))
          LEFT JOIN editions main_cover_edition ON main_cover_edition.id = main_cover.edition_id
          LEFT JOIN novels earlier_cover ON earlier_cover.id = IF(
              e.is_main OR i.cover_url IS NOT NULL OR i.cover_local_path IS NOT NULL
                  OR main_cover.id IS NOT NULL, NULL,
              (SELECT novel.id FROM issue_novels contents
               JOIN novels novel ON novel.id = contents.novel_id
               WHERE contents.issue_id = i.id AND novel.cover_local_path IS NOT NULL
               ORDER BY contents.position LIMIT 1)) "
    };
}
pub(super) use join_substitute_cover;

/// SQL condition: the bound user owns a copy of the joined issue `i` itself. Neither copies of other
/// editions count nor those whose edition is unknown.
macro_rules! is_owned_in_edition {
    () => {
        "EXISTS (SELECT 1 FROM collection_entries ce FORCE INDEX (idx_collection_user_issue_copy)
                 WHERE ce.issue_id = i.id AND ce.user_id = ? AND ce.edition_specified
                   AND ce.status IN ('owned', 'duplicate'))"
    };
}
pub(super) use is_owned_in_edition;

/// Oldest wish of the bound user that a copy of the joined issue `i` would fulfil: one for this
/// issue, or one for any edition whose novels are all in it. Trades follow the same rule.
macro_rules! wish_for_edition {
    () => {
        concat!(
            "(SELECT MIN(wish.id) FROM issue_novels contents
              JOIN issue_novels shared ON shared.novel_id = contents.novel_id
              JOIN collection_entries wish FORCE INDEX (idx_collection_user_issue_copy)
                ON wish.issue_id = shared.issue_id
              WHERE contents.issue_id = i.id AND wish.user_id = ? AND wish.status = 'wanted'
                AND (wish.issue_id = i.id OR (NOT wish.edition_specified AND ",
            $crate::db::novels::contains_all_novels!("i.id", "wish.issue_id"),
            ")))"
        )
    };
}
pub(super) use wish_for_edition;

pub async fn find_main_edition_id<'e, E>(executor: E, series_id: u32) -> Result<u32, sqlx::Error>
where
    E: Executor<'e, Database = MySql>,
{
    sqlx::query_scalar("SELECT id FROM editions WHERE series_id = ? AND is_main")
        .bind(series_id)
        .fetch_one(executor)
        .await
}

/// The edition with this key if everybody can see it.
pub async fn find_active_edition_id(
    pool: &MySqlPool,
    series_slug: &str,
    key: &str,
) -> Result<Option<u32>, sqlx::Error> {
    // The column only holds ASCII, and the database rejects a comparison with other characters.
    if !key.is_ascii() {
        return Ok(None);
    }
    sqlx::query_scalar(
        "SELECT e.id FROM editions e JOIN series s ON s.id = e.series_id
         WHERE s.slug = ? AND s.active AND e.active AND e.edition_key = ?",
    )
    .bind(series_slug)
    .bind(key)
    .fetch_optional(pool)
    .await
}

/// Active editions of all series, the main edition first.
pub async fn find_active_editions_by_series(
    pool: &MySqlPool,
) -> Result<HashMap<u32, Vec<SeriesEdition>>, sqlx::Error> {
    #[derive(sqlx::FromRow)]
    struct Row {
        series_id: u32,
        #[sqlx(flatten)]
        edition: SeriesEdition,
    }

    let rows: Vec<Row> = sqlx::query_as(
        "SELECT series_id, edition_key, name, is_main, identification FROM editions
         WHERE active ORDER BY series_id, is_main DESC, sort_order, edition_key",
    )
    .fetch_all(pool)
    .await?;
    let mut editions: HashMap<u32, Vec<SeriesEdition>> = HashMap::new();
    for row in rows {
        editions.entry(row.series_id).or_default().push(row.edition);
    }
    Ok(editions)
}

/// An edition as administrators see it.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct EditionRow {
    pub edition_key: String,
    pub name: String,
    pub identification: Option<String>,
    pub is_main: bool,
    pub active: bool,
    pub source_url: Option<String>,
    pub issue_count: u32,
}

/// All editions of a series including hidden ones, the main edition first.
pub async fn find_editions(
    pool: &MySqlPool,
    series_id: u32,
) -> Result<Vec<EditionRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT edition_key, name, identification, is_main, active, source_url,
                CAST((SELECT COUNT(*) FROM issues i WHERE i.edition_id = editions.id)
                     AS UNSIGNED) AS issue_count
         FROM editions WHERE series_id = ?
         ORDER BY is_main DESC, sort_order, edition_key",
    )
    .bind(series_id)
    .fetch_all(pool)
    .await
}

/// Lets every wish of a series accept each edition.
///
/// While there was a single edition, nobody could choose, so a wish says nothing about the edition.
/// Open trades agreed on these wishes and stay valid.
pub async fn open_wishes_to_all_editions(
    connection: &mut MySqlConnection,
    series_id: u32,
) -> Result<u64, sqlx::Error> {
    sqlx::query(
        "UPDATE trade_items item
         JOIN trades trade ON trade.id = item.trade_id AND trade.status IN ('proposed', 'accepted')
         JOIN collection_entries wish ON wish.id = item.wanted_entry_id AND wish.status = 'wanted'
         JOIN issues i ON i.id = wish.issue_id AND i.series_id = ?
         SET item.wanted_edition_specified_snapshot = FALSE",
    )
    .bind(series_id)
    .execute(&mut *connection)
    .await?;
    let wishes = sqlx::query(
        "UPDATE collection_entries wish
         JOIN issues i ON i.id = wish.issue_id AND i.series_id = ?
         SET wish.edition_specified = FALSE, wish.revision = wish.revision + 1
         WHERE wish.status = 'wanted' AND wish.edition_specified",
    )
    .bind(series_id)
    .execute(connection)
    .await?;
    Ok(wishes.rows_affected())
}

/// Stores what an import module says about a further edition. A new edition stays hidden until an
/// administrator releases it.
pub async fn store_plan(
    pool: &MySqlPool,
    series_id: u32,
    plan: &EditionPlan,
    sort_order: u16,
) -> Result<u32, sqlx::Error> {
    sqlx::query(
        "INSERT INTO editions
            (series_id, edition_key, name, identification, sort_order, source_url)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), identification = VALUES(identification),
            sort_order = VALUES(sort_order), source_url = VALUES(source_url)",
    )
    .bind(series_id)
    .bind(plan.key)
    .bind(plan.name)
    .bind(plan.identification)
    .bind(sort_order)
    .bind(plan.source_url)
    .execute(pool)
    .await?;
    sqlx::query_scalar("SELECT id FROM editions WHERE series_id = ? AND edition_key = ?")
        .bind(series_id)
        .bind(plan.key)
        .fetch_one(pool)
        .await
}

/// Issue of a collection entry, and whether its edition is certain. An uncertain edition means
/// "unknown" for a copy and "any" for a wish.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EntryTarget {
    pub issue_id: u32,
    pub edition_specified: bool,
}

/// Decides how an entry for an issue is stored, or returns `None` if the issue is not visible.
///
/// Without a certain edition, the entry refers to the issue that stands for all editions with the
/// same novels. A series with a single active edition leaves nothing uncertain.
pub async fn resolve_entry_target(
    connection: &mut MySqlConnection,
    issue_id: u32,
    edition_specified: bool,
) -> Result<Option<EntryTarget>, sqlx::Error> {
    let found: Option<(bool, u32)> = sqlx::query_as(concat!(
        "SELECT ",
        has_other_edition!(),
        ", COALESCE(",
        representative_issue_id!("i.id"),
        ", i.id)
         FROM issues i
         JOIN editions e ON e.id = i.edition_id AND e.active
         JOIN series s ON s.id = i.series_id AND s.active
         WHERE i.id = ?"
    ))
    .bind(issue_id)
    .fetch_optional(connection)
    .await?;
    Ok(found.map(|(has_choice, representative)| {
        if has_choice && !edition_specified {
            EntryTarget {
                issue_id: representative,
                edition_specified: false,
            }
        } else {
            EntryTarget {
                issue_id,
                edition_specified: true,
            }
        }
    }))
}

/// Visible issues that share a novel with one of the given issues, grouped by the given issue.
/// Issues without an alternative are left out.
pub async fn find_editions_by_issues(
    pool: &MySqlPool,
    issue_ids: &[u32],
) -> Result<HashMap<u32, Vec<IssueEdition>>, sqlx::Error> {
    #[derive(sqlx::FromRow)]
    struct Row {
        requested_issue_id: u32,
        #[sqlx(flatten)]
        edition: IssueEdition,
    }

    let mut editions: HashMap<u32, Vec<IssueEdition>> = HashMap::new();
    if issue_ids.is_empty() {
        return Ok(editions);
    }
    let mut query = QueryBuilder::new(concat!(
        "SELECT DISTINCT contents.issue_id AS requested_issue_id, i.id AS issue_id, ",
        edition_columns!(),
        ", e.identification, i.issue_number, i.issue_number_end, e.sort_order,
                (SELECT JSON_ARRAYAGG(printed.novel_id ORDER BY printed.position)
                 FROM issue_novels printed WHERE printed.issue_id = i.id) AS novel_ids
         FROM issue_novels contents
         JOIN issue_novels shared ON shared.novel_id = contents.novel_id
         JOIN issues i ON i.id = shared.issue_id
         JOIN editions e ON e.id = i.edition_id AND e.active
         JOIN series s ON s.id = i.series_id AND s.active
         WHERE ",
        has_other_edition!(),
        " AND contents.issue_id IN ("
    ));
    let mut separated = query.separated(", ");
    for issue_id in issue_ids {
        separated.push_bind(issue_id);
    }
    separated.push_unseparated(
        ") ORDER BY requested_issue_id, e.is_main DESC, e.sort_order, i.issue_number, i.id",
    );
    let rows: Vec<Row> = query.build_query_as().fetch_all(pool).await?;
    for row in rows {
        editions
            .entry(row.requested_issue_id)
            .or_default()
            .push(row.edition);
    }
    editions.retain(|issue_id, found| found.iter().any(|edition| edition.issue_id != *issue_id));
    Ok(editions)
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;
    use sqlx::MySqlPool;

    use super::*;
    use crate::db::collection::{self, NewCollectionEntry};
    use crate::db::test_fixtures::{add_novels, insert_edition, insert_empty_issue, insert_issue};
    use crate::db::{collection_transfer, issues, reading, trades};
    use crate::models::collection::{CollectionEntryResponse, CollectionQueryParams};
    use crate::models::collection_transfer::TransferEntry;
    use crate::models::trades::TradeListQueryParams;

    /// Checks the server's error number, so that a test cannot pass for another reason.
    fn assert_rejected<T: std::fmt::Debug>(result: Result<T, sqlx::Error>, number: u16) {
        let error = result.expect_err("the database must reject the statement");
        let code = error
            .as_database_error()
            .and_then(|error| error.try_downcast_ref::<sqlx::mysql::MySqlDatabaseError>())
            .map(sqlx::mysql::MySqlDatabaseError::number);
        assert_eq!(code, Some(number), "unexpected error: {error}");
    }

    async fn insert_series(pool: &MySqlPool, slug: &str) -> u32 {
        sqlx::query("INSERT INTO series (name, slug, active) VALUES (?, ?, TRUE)")
            .bind(slug)
            .bind(slug)
            .execute(pool)
            .await
            .unwrap()
            .last_insert_id()
            .try_into()
            .unwrap()
    }

    async fn delete_series(pool: &MySqlPool, series_id: u32) {
        sqlx::query("DELETE FROM series WHERE id = ?")
            .bind(series_id)
            .execute(pool)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn database_keeps_one_main_edition_and_consistent_issues() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let pool = MySqlPool::connect(&database_url).await.unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let suffix = crate::auth::oauth::random_urlsafe_token();
        let series_id = insert_series(&pool, &format!("edition-rules-{suffix}")).await;
        let other_series_id = insert_series(&pool, &format!("edition-rules-other-{suffix}")).await;

        // A new series has its main edition without any further statement.
        let main_id = find_main_edition_id(&pool, series_id).await.unwrap();
        let other_main_id = find_main_edition_id(&pool, other_series_id).await.unwrap();
        assert_ne!(main_id, other_main_id);
        let second_id = insert_edition(&pool, series_id, "2").await;

        let duplicate_key = 1062;
        let signalled = 1644;
        assert_rejected(
            sqlx::query("UPDATE editions SET is_main = TRUE WHERE id = ?")
                .bind(second_id)
                .execute(&pool)
                .await,
            duplicate_key,
        );
        assert_rejected(
            sqlx::query("UPDATE editions SET is_main = FALSE WHERE id = ?")
                .bind(main_id)
                .execute(&pool)
                .await,
            signalled,
        );
        assert_rejected(
            sqlx::query("DELETE FROM editions WHERE id = ?")
                .bind(main_id)
                .execute(&pool)
                .await,
            signalled,
        );

        // The same number is free in the other edition, but not a second time in the same one.
        insert_empty_issue(&pool, series_id, main_id, 1, "First")
            .await
            .unwrap();
        insert_empty_issue(&pool, series_id, second_id, 1, "First")
            .await
            .unwrap();
        assert_rejected(
            insert_empty_issue(&pool, series_id, second_id, 1, "Again").await,
            duplicate_key,
        );
        let foreign_key = 1452;
        assert_rejected(
            insert_empty_issue(&pool, series_id, other_main_id, 2, "Foreign").await,
            foreign_key,
        );
        let missing_value = 1364;
        assert_rejected(
            sqlx::query("INSERT INTO issues (series_id, issue_number, title) VALUES (?, 3, 'X')")
                .bind(series_id)
                .execute(&pool)
                .await,
            missing_value,
        );
        let check_failed = 4025;
        assert_rejected(
            sqlx::query("UPDATE issues SET issue_number_end = 1 WHERE edition_id = ?")
                .bind(second_id)
                .execute(&pool)
                .await,
            check_failed,
        );

        delete_series(&pool, series_id).await;
        delete_series(&pool, other_series_id).await;
    }

    /// The main edition has the issues 1 to 3. The second edition repeats number 1 and has the
    /// double issue 4/5, which contains the novels of the issues 3 and 2 in that order.
    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn further_editions_share_novels_and_count_towards_the_main_edition() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let pool = MySqlPool::connect(&database_url).await.unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let suffix = crate::auth::oauth::random_urlsafe_token();
        let slug = format!("two-editions-{suffix}");
        let series_id = insert_series(&pool, &slug).await;
        let main_id = find_main_edition_id(&pool, series_id).await.unwrap();
        let second_id = insert_edition(&pool, series_id, "2").await;

        let mut main_issues = Vec::new();
        for (number, title) in [(1, "One"), (2, "Two"), (3, "Three")] {
            main_issues.push(insert_issue(&pool, series_id, number, title).await);
        }
        let mut novels = Vec::new();
        for issue_id in &main_issues {
            let issue = issues::find_issue_by_id(&pool, *issue_id)
                .await
                .unwrap()
                .unwrap();
            let response = issues::build_issue_response(&pool, &issue).await.unwrap();
            assert_eq!(response.edition.id, main_id);
            assert_eq!(response.edition.key, "1");
            assert_eq!(response.issue_number_end, None);
            assert_eq!(response.novels.len(), 1);
            assert_eq!(response.novels[0].title, response.title);
            novels.push(response.novels[0].id);
        }
        let reprint_id = insert_empty_issue(&pool, series_id, second_id, 1, "One again")
            .await
            .unwrap();
        add_novels(&pool, reprint_id, &[novels[0]]).await;
        let double_id = insert_empty_issue(&pool, series_id, second_id, 4, "Three / Two")
            .await
            .unwrap();
        sqlx::query("UPDATE issues SET issue_number_end = 5 WHERE id = ?")
            .bind(double_id)
            .execute(&pool)
            .await
            .unwrap();
        add_novels(&pool, double_id, &[novels[2], novels[1]]).await;

        // Every edition lists its own issues.
        let main_rows = issues::find_all_issues_by_edition(&pool, main_id)
            .await
            .unwrap();
        assert_eq!(
            main_rows.iter().map(|issue| issue.id).collect::<Vec<_>>(),
            main_issues
        );
        assert_eq!(
            issues::count_issues_by_edition(&pool, main_id)
                .await
                .unwrap(),
            3
        );
        let second_rows = issues::find_issues_by_edition(&pool, second_id, 1, 10)
            .await
            .unwrap();
        let second = issues::build_issue_responses(&pool, &second_rows)
            .await
            .unwrap();
        assert_eq!(
            second.iter().map(|issue| issue.id).collect::<Vec<_>>(),
            [reprint_id, double_id]
        );
        assert_eq!(second[0].novels[0].id, novels[0]);
        assert_eq!(second[1].edition.name, "2. Auflage");
        assert_eq!(second[1].issue_number_end, Some(5));
        assert_eq!(
            second[1]
                .novels
                .iter()
                .map(|novel| novel.title.as_str())
                .collect::<Vec<_>>(),
            ["Three", "Two"]
        );

        // One copy of each edition with the number 1, later one of the double issue.
        let user_id: u32 = sqlx::query("INSERT INTO users (email, display_name) VALUES (?, 'E')")
            .bind(format!("editions-{suffix}@example.test"))
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_id()
            .try_into()
            .unwrap();
        let add_copy = async |issue_id| {
            collection::add_entry(
                &pool,
                NewCollectionEntry {
                    user_id,
                    issue_id,
                    copy_number: 1,
                    condition_grade: Some("Z1"),
                    status: "owned",
                    notes: None,
                    edition_specified: true,
                },
            )
            .await
            .unwrap();
        };
        add_copy(main_issues[0]).await;
        add_copy(reprint_id).await;
        reading::mark_read(&pool, user_id, novels[0]).await.unwrap();

        let mut params = CollectionQueryParams {
            series_slug: Some(slug.clone()),
            page: 1,
            per_page: 50,
            ..Default::default()
        };
        let candidates = TradeListQueryParams {
            series_slug: Some(slug.clone()),
            q: None,
            page: 1,
            per_page: 50,
        };
        // Gaps, totals, and progress describe the main edition, but a novel counts in any edition.
        let assert_figures = async |missing_issues: &[u32], copies: i64, owned: i64| {
            let missing = collection::find_missing_issues(&pool, user_id, &params)
                .await
                .unwrap();
            assert_eq!(
                missing
                    .iter()
                    .map(|issue| issue.issue_id)
                    .collect::<Vec<_>>(),
                missing_issues
            );
            assert!(missing.iter().all(|issue| issue.edition.id == main_id));
            let gaps = u32::try_from(missing_issues.len()).unwrap();
            assert_eq!(
                collection::count_missing_issues(&pool, user_id, &params)
                    .await
                    .unwrap(),
                gaps
            );
            let totals = collection::get_collection_stats(&pool, user_id)
                .await
                .unwrap();
            assert_eq!(
                (totals.total_physical_owned, totals.total_owned),
                (copies, owned)
            );
            let series = collection::get_series_stats(&pool, user_id).await.unwrap();
            assert_eq!(series.len(), 1);
            assert_eq!(
                (series[0].imported_total, series[0].owned_count),
                (3, owned)
            );
            let wanted = trades::find_wanted_candidates(&pool, user_id, &candidates, None)
                .await
                .unwrap();
            assert_eq!(
                wanted
                    .iter()
                    .map(|issue| issue.issue_id)
                    .collect::<Vec<_>>(),
                missing_issues
            );
            assert_eq!(
                trades::count_wanted_candidates(&pool, user_id, &candidates, None)
                    .await
                    .unwrap(),
                gaps
            );
        };
        assert_figures(&main_issues[1..], 2, 1).await;
        add_copy(double_id).await;
        assert_figures(&[], 3, 3).await;

        let page = collection::find_collection_entries(&pool, user_id, &params)
            .await
            .unwrap();
        let offline = collection::find_all_collection_entries_for_user(&pool, user_id)
            .await
            .unwrap();
        for rows in [&page, &offline] {
            let entries: Vec<_> = rows.iter().map(CollectionEntryResponse::from).collect();
            assert_eq!(entries.len(), 3);
            let double = entries
                .iter()
                .find(|entry| entry.issue_id == double_id)
                .unwrap();
            assert_eq!(double.edition.as_ref().unwrap().id, second_id);
            assert_eq!((double.issue_number, double.issue_number_end), (4, Some(5)));
            assert_eq!(
                double
                    .novels
                    .iter()
                    .map(|novel| novel.id)
                    .collect::<Vec<_>>(),
                [novels[2], novels[1]]
            );
        }

        // The number of the reprint equals that of the original.
        params.issue_number = Some(1);
        assert_eq!(
            collection::count_collection_entries(&pool, user_id, &params)
                .await
                .unwrap(),
            2
        );
        // The double issue is found under its second number as well.
        for (number, expected) in [(3, 0), (4, 1), (5, 1), (6, 0)] {
            params.issue_number = Some(number);
            assert_eq!(
                collection::count_collection_entries(&pool, user_id, &params)
                    .await
                    .unwrap(),
                expected
            );
        }
        let today = NaiveDate::from_ymd_opt(2026, 12, 27).unwrap();
        let progress = reading::find_series_progress(&pool, user_id, Some(novels[0]), today)
            .await
            .unwrap();
        assert_eq!(
            (progress[0].read_count, progress[0].published_count),
            (1, 3)
        );
        // Without an edition, the number in a collection file means the main edition.
        let mut connection = pool.acquire().await.unwrap();
        let entry = TransferEntry {
            copy_key: format!("editions-{suffix}"),
            series_slug: slug,
            edition: None,
            issue_number: 1,
            copy_number: 1,
            status: "owned".to_string(),
            source_key: None,
            source_record_id: None,
            condition_grade: Some("Z1".to_string()),
            edition_specified: None,
            notes: None,
            series_name: None,
            title: None,
        };
        for (edition, issue_number, expected) in [
            (None, 1, Some(main_issues[0])),
            (Some("1"), 1, Some(main_issues[0])),
            (Some("2"), 1, Some(reprint_id)),
            (Some("2"), 4, Some(double_id)),
            (None, 4, None),
            (Some("3"), 1, None),
        ] {
            let entry = TransferEntry {
                edition: edition.map(str::to_string),
                issue_number,
                ..entry.clone()
            };
            let (result, target) =
                collection_transfer::classify_entry(&mut connection, user_id, &entry)
                    .await
                    .unwrap();
            assert_eq!(target.map(|target| target.issue_id), expected);
            let code = if expected.is_some() {
                "copy_number_occupied"
            } else {
                "issue_not_found"
            };
            assert_eq!(result.code.as_deref(), Some(code));
        }
        drop(connection);

        sqlx::query("DELETE FROM users WHERE id = ?")
            .bind(user_id)
            .execute(&pool)
            .await
            .unwrap();
        delete_series(&pool, series_id).await;
    }

    /// See `Fixture::add_second_edition` for the issues.
    #[tokio::test]
    async fn entries_without_a_certain_edition_refer_to_the_issue_for_all_editions() {
        if std::env::var("DATABASE_URL").is_err() {
            return;
        }
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = crate::services::transfer_tests::Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let resolve = async |issue_id, edition_specified| {
            let mut connection = pool.acquire().await.unwrap();
            resolve_entry_target(&mut connection, issue_id, edition_specified)
                .await
                .unwrap()
                .map(|target| (target.issue_id, target.edition_specified))
        };
        let [first, second] = [fixture.issues[0], fixture.issues[1]];
        assert_eq!(resolve(first, false).await, Some((first, true)));

        let edition = fixture.add_second_edition().await;
        let [reprint, double, only_here] = edition.issues[..] else {
            panic!("the fixture has three issues");
        };
        // The same novel is also in a third edition, which comes later.
        let third = insert_edition(pool, fixture.series, "3").await;
        sqlx::query("UPDATE editions SET sort_order = 3 WHERE id = ?")
            .bind(third)
            .execute(pool)
            .await
            .unwrap();
        let later = insert_empty_issue(pool, fixture.series, third, 1, "Later")
            .await
            .unwrap();
        add_novels(pool, later, &[edition.own_novel]).await;

        assert_eq!(resolve(reprint, true).await, Some((reprint, true)));
        assert_eq!(resolve(reprint, false).await, Some((first, false)));
        assert_eq!(resolve(first, false).await, Some((first, false)));
        assert_eq!(resolve(later, false).await, Some((only_here, false)));
        assert_eq!(resolve(u32::MAX, true).await, None);

        // The issue editor offers all issues with a common novel, the main edition first.
        let choices =
            find_editions_by_issues(pool, &[second, double, only_here, fixture.issues[3]])
                .await
                .unwrap();
        let issues_of = |issue_id: u32| -> Vec<u32> {
            let editions = choices.get(&issue_id).into_iter().flatten();
            editions.map(|edition| edition.issue_id).collect()
        };
        assert_eq!(issues_of(second), [second, double]);
        assert_eq!(issues_of(double), [second, fixture.issues[2], double]);
        assert_eq!(choices[&second][1].novel_ids.0, fixture.novels[1..3]);
        assert_eq!(issues_of(only_here), [only_here, later]);
        assert_eq!(issues_of(fixture.issues[3]), [] as [u32; 0]);

        for id in [edition.id, third] {
            fixture.set_edition_active(id, false).await;
        }
        assert_eq!(resolve(reprint, true).await, None);
        assert_eq!(resolve(first, false).await, Some((first, true)));
        assert!(
            find_editions_by_issues(pool, &[first, reprint])
                .await
                .unwrap()
                .is_empty()
        );
        fixture.finish().await;
    }
}
