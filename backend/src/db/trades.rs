use sqlx::{MySql, MySqlConnection, MySqlPool, Transaction};

use crate::db::collection::{
    NewCollectionEntry, add_entry_on_connection, next_copy_number_on_connection,
};
use crate::db::editions::{
    self, cover_columns, edition_columns, is_owned_in_edition, join_substitute_cover,
    wish_for_edition,
};
use crate::db::novels::{contains_all_novels, is_covered_by_entries};
use crate::db::search::escape_like;
use crate::db::trade_matching::lock_reconciliation_users_for_issues;
use crate::models::trades::{
    BulkWantedResponse, TradeListEntryRow, TradeListQueryParams, WantedCandidateRow,
    WantedMutationResult, WantedRejection,
};

/// Oldest wish of the bound user whose issue contains every novel of the joined issue `i`.
macro_rules! wish_for_issue {
    () => {
        concat!(
            "(SELECT MIN(wish.id) FROM issue_novels contents
              JOIN issue_novels shared ON shared.novel_id = contents.novel_id
              JOIN collection_entries wish ON wish.issue_id = shared.issue_id
              WHERE contents.issue_id = i.id AND contents.position = 1
                AND wish.user_id = ? AND wish.status = 'wanted' AND ",
            contains_all_novels!("wish.issue_id", "i.id"),
            ")"
        )
    };
}

const EDITION_COLUMNS: &str = edition_columns!();
const IS_OWNED: &str = is_covered_by_entries!("AND ce.status IN ('owned', 'duplicate')");
const MATCHES_SEARCH: &str = "(? IS NULL OR i.title LIKE CONCAT('%', ?, '%')
    OR EXISTS (
        SELECT 1 FROM issue_persons ip
        JOIN persons p ON p.id = ip.person_id
        WHERE ip.issue_id = i.id AND ip.role = 'author'
          AND p.name COLLATE utf8mb4_unicode_ci LIKE CONCAT('%', ?, '%')
    ))";

/// Tables and conditions of the wanted candidates; see `bind_candidate_filter` for the values.
fn candidate_tables_and_filter(edition: Option<&str>) -> String {
    let (is_searched, is_owned) = if edition.is_some() {
        ("e.active AND e.edition_key = ?", is_owned_in_edition!())
    } else {
        ("e.is_main", IS_OWNED)
    };
    format!(
        "FROM issues i
         JOIN editions e ON e.id = i.edition_id AND {is_searched}
         JOIN series s ON s.id = i.series_id
         WHERE s.slug = ? AND s.active = TRUE AND NOT {is_owned} AND {MATCHES_SEARCH}"
    )
}

/// Binds everything before the search. Without an edition, the ownership test needs the user twice.
macro_rules! bind_candidate_filter {
    ($query:expr, $user_id:expr, $params:expr, $edition:expr) => {{
        let slug = $params.series_slug().unwrap_or_default();
        match $edition {
            Some(edition) => $query.bind(edition).bind(slug).bind($user_id),
            None => $query.bind(slug).bind($user_id).bind($user_id),
        }
    }};
}

pub async fn find_trade_list_entries(
    pool: &MySqlPool,
    user_id: u32,
    status: &str,
    params: &TradeListQueryParams,
) -> Result<Vec<TradeListEntryRow>, sqlx::Error> {
    let series_slug = params.series_slug();
    let search = params.search().map(escape_like);

    sqlx::query_as::<_, TradeListEntryRow>(concat!(
        "SELECT ce.id AS entry_id, ce.issue_id, i.issue_number, i.issue_number_end, i.title,
                s.id AS series_id, s.name AS series_name, s.slug AS series_slug,
                ce.copy_number, ",
        cover_columns!(),
        ", ",
        edition_columns!(),
        ", ce.edition_specified, ce.condition_grade,
                u.id AS owner_id, u.display_name AS owner_display_name
         FROM collection_entries ce
         JOIN issues i ON i.id = ce.issue_id
         JOIN editions e ON e.id = i.edition_id AND e.active
         JOIN series s ON s.id = i.series_id
         JOIN users u ON u.id = ce.user_id",
        join_substitute_cover!(),
        "WHERE ce.user_id = ? AND ce.status = ? AND s.active = TRUE
           AND (? IS NULL OR s.slug = ?)
           AND (? IS NULL OR i.title LIKE CONCAT('%', ?, '%')
                OR EXISTS (
                    SELECT 1 FROM issue_persons ip
                    JOIN persons p ON p.id = ip.person_id
                    WHERE ip.issue_id = i.id AND ip.role = 'author'
                      AND p.name COLLATE utf8mb4_unicode_ci LIKE CONCAT('%', ?, '%')
                ))
         ORDER BY s.name ASC, i.issue_number ASC, e.sort_order ASC, ce.copy_number ASC, ce.id ASC
         LIMIT ? OFFSET ?"
    ))
    .bind(user_id)
    .bind(status)
    .bind(series_slug)
    .bind(series_slug)
    .bind(search.as_deref())
    .bind(search.as_deref())
    .bind(search.as_deref())
    .bind(params.per_page())
    .bind(params.offset())
    .fetch_all(pool)
    .await
}

pub async fn count_trade_list_entries(
    pool: &MySqlPool,
    user_id: u32,
    status: &str,
    params: &TradeListQueryParams,
) -> Result<u32, sqlx::Error> {
    let series_slug = params.series_slug();
    let search = params.search().map(escape_like);
    let count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*)
         FROM collection_entries ce
         JOIN issues i ON i.id = ce.issue_id
         JOIN editions e ON e.id = i.edition_id AND e.active
         JOIN series s ON s.id = i.series_id
         WHERE ce.user_id = ? AND ce.status = ? AND s.active = TRUE
           AND (? IS NULL OR s.slug = ?)
           AND (? IS NULL OR i.title LIKE CONCAT('%', ?, '%')
                OR EXISTS (
                    SELECT 1 FROM issue_persons ip
                    JOIN persons p ON p.id = ip.person_id
                    WHERE ip.issue_id = i.id AND ip.role = 'author'
                      AND p.name COLLATE utf8mb4_unicode_ci LIKE CONCAT('%', ?, '%')
                ))",
    )
    .bind(user_id)
    .bind(status)
    .bind(series_slug)
    .bind(series_slug)
    .bind(search.as_deref())
    .bind(search.as_deref())
    .bind(search.as_deref())
    .fetch_one(pool)
    .await?;

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    Ok(count as u32)
}

/// Issues that the user could want: without an edition those of the main edition whose novels the
/// user does not own in any edition, otherwise those of the edition without a copy of their own.
pub async fn find_wanted_candidates(
    pool: &MySqlPool,
    user_id: u32,
    params: &TradeListQueryParams,
    edition: Option<&str>,
) -> Result<Vec<WantedCandidateRow>, sqlx::Error> {
    let search = params.search().map(escape_like);
    let wish = if edition.is_some() {
        wish_for_edition!()
    } else {
        wish_for_issue!()
    };
    let candidates = candidate_tables_and_filter(edition);
    let sql = format!(
        "SELECT i.id AS issue_id, i.issue_number, i.issue_number_end, i.title,
                s.id AS series_id, s.name AS series_name, s.slug AS series_slug,
                i.cover_url, i.cover_local_path, {EDITION_COLUMNS}, {wish} AS wanted_entry_id
         {candidates}
         ORDER BY i.issue_number ASC, i.id ASC
         LIMIT ? OFFSET ?"
    );

    let query = sqlx::query_as::<_, WantedCandidateRow>(sqlx::AssertSqlSafe(sql)).bind(user_id);
    bind_candidate_filter!(query, user_id, params, edition)
        .bind(search.as_deref())
        .bind(search.as_deref())
        .bind(search.as_deref())
        .bind(params.per_page())
        .bind(params.offset())
        .fetch_all(pool)
        .await
}

pub async fn count_wanted_candidates(
    pool: &MySqlPool,
    user_id: u32,
    params: &TradeListQueryParams,
    edition: Option<&str>,
) -> Result<u32, sqlx::Error> {
    let search = params.search().map(escape_like);
    let sql = format!("SELECT COUNT(*) {}", candidate_tables_and_filter(edition));
    let query = sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(sql));
    let count = bind_candidate_filter!(query, user_id, params, edition)
        .bind(search.as_deref())
        .bind(search.as_deref())
        .bind(search.as_deref())
        .fetch_one(pool)
        .await?;

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    Ok(count as u32)
}

#[allow(dead_code)]
pub async fn add_wanted_entries(
    pool: &MySqlPool,
    user_id: u32,
    issue_ids: &[u32],
    edition_specified: bool,
) -> Result<BulkWantedResponse, sqlx::Error> {
    let mut transaction = pool.begin().await?;
    lock_reconciliation_users_for_issues(&mut transaction, user_id, issue_ids).await?;
    let response =
        add_wanted_entries_in_transaction(&mut transaction, user_id, issue_ids, edition_specified)
            .await?;
    transaction.commit().await?;
    Ok(response)
}

/// Adds wishes for the editions of the issues, or wishes that accept any edition.
///
/// A wish for any edition is pointless if the user owns or wants the novels in whichever edition. A
/// wish for one edition needs a copy of this edition, so only such a copy or a wish that it would
/// fulfil is in the way.
///
/// The caller has to hold the locks of `lock_reconciliation_users_for_issues`. They serialize
/// concurrent requests for the same novels, so the checks below see all earlier entries.
pub async fn add_wanted_entries_in_transaction(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
    issue_ids: &[u32],
    edition_specified: bool,
) -> Result<BulkWantedResponse, sqlx::Error> {
    let mut response = BulkWantedResponse::default();

    for &issue_id in issue_ids {
        let Some(target) =
            editions::resolve_entry_target(&mut *transaction, issue_id, edition_specified).await?
        else {
            response.rejected.push(WantedRejection {
                issue_id,
                reason: "issue_not_found",
            });
            continue;
        };
        let known: (bool, Option<u32>) = if edition_specified {
            sqlx::query_as(concat!(
                "SELECT ",
                is_owned_in_edition!(),
                ", ",
                wish_for_edition!(),
                " FROM issues i WHERE i.id = ?"
            ))
            .bind(user_id)
            .bind(user_id)
            .bind(target.issue_id)
            .fetch_one(&mut **transaction)
            .await?
        } else {
            sqlx::query_as(concat!(
                "SELECT ",
                is_covered_by_entries!("AND ce.status IN ('owned', 'duplicate')"),
                ", ",
                wish_for_issue!(),
                " FROM issues i WHERE i.id = ?"
            ))
            .bind(user_id)
            .bind(user_id)
            .bind(user_id)
            .bind(target.issue_id)
            .fetch_one(&mut **transaction)
            .await?
        };
        let (is_owned, wanted_entry_id) = known;

        if is_owned {
            response.rejected.push(WantedRejection {
                issue_id,
                reason: "already_owned",
            });
        } else if let Some(entry_id) = wanted_entry_id {
            response
                .unchanged
                .push(WantedMutationResult { issue_id, entry_id });
        } else {
            // A copy of unknown edition can already refer to the wanted issue.
            let Some(copy_number) =
                next_copy_number_on_connection(&mut *transaction, user_id, target.issue_id).await?
            else {
                response.rejected.push(WantedRejection {
                    issue_id,
                    reason: "collection_capacity_exceeded",
                });
                continue;
            };
            let entry_id = add_entry_on_connection(
                &mut *transaction,
                NewCollectionEntry {
                    user_id,
                    issue_id: target.issue_id,
                    copy_number,
                    condition_grade: None,
                    status: "wanted",
                    notes: None,
                    edition_specified: target.edition_specified,
                },
            )
            .await?;
            response
                .created
                .push(WantedMutationResult { issue_id, entry_id });
        }
    }

    Ok(response)
}

#[allow(dead_code)]
pub async fn delete_wanted_entry(
    pool: &MySqlPool,
    user_id: u32,
    entry_id: u32,
) -> Result<bool, sqlx::Error> {
    let mut connection = pool.acquire().await?;
    delete_wanted_entry_on_connection(&mut connection, user_id, entry_id).await
}

pub async fn delete_wanted_entry_on_connection(
    connection: &mut MySqlConnection,
    user_id: u32,
    entry_id: u32,
) -> Result<bool, sqlx::Error> {
    let result = sqlx::query(
        "DELETE FROM collection_entries
         WHERE id = ? AND user_id = ? AND status = 'wanted'",
    )
    .bind(entry_id)
    .bind(user_id)
    .execute(connection)
    .await?;

    Ok(result.rows_affected() > 0)
}

#[cfg(test)]
mod tests {
    use std::time::{SystemTime, UNIX_EPOCH};

    use sqlx::mysql::MySqlPoolOptions;

    use super::*;
    use crate::db::test_fixtures::insert_issue;

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn trade_queries_and_wanted_mutations_work_against_mariadb() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .max_connections(5)
            .connect(&database_url)
            .await
            .expect("test database must be reachable");
        crate::db::migrate_test_database(&pool)
            .await
            .expect("test migrations must succeed");

        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock must be after Unix epoch")
            .as_nanos();
        let first_user_id = insert_user(
            &pool,
            &format!("trade-owner-{suffix}@example.test"),
            "Trade Owner",
        )
        .await;
        let second_user_id = insert_user(
            &pool,
            &format!("trade-other-{suffix}@example.test"),
            "Other Collector",
        )
        .await;
        let active_series_id = insert_series(
            &pool,
            &format!("Trade Test {suffix}"),
            &format!("trade-test-{suffix}"),
            true,
        )
        .await;
        let inactive_series_id = insert_series(
            &pool,
            &format!("Inactive Trade Test {suffix}"),
            &format!("inactive-trade-test-{suffix}"),
            false,
        )
        .await;

        let offer_issue_id = insert_issue(&pool, active_series_id, 1, "Frozen Offer").await;
        let owned_issue_id = insert_issue(&pool, active_series_id, 2, "Already Owned").await;
        let wanted_issue_id = insert_issue(&pool, active_series_id, 3, "Already Wanted").await;
        let missing_issue_id = insert_issue(&pool, active_series_id, 4, "Missing Target").await;
        let concurrent_issue_id =
            insert_issue(&pool, active_series_id, 5, "Concurrent Target").await;
        let inactive_issue_id = insert_issue(&pool, inactive_series_id, 1, "Inactive Target").await;

        let author_id: u32 = sqlx::query("INSERT INTO persons (name) VALUES (?)")
            .bind(format!("ÁUTHOR {suffix}"))
            .execute(&pool)
            .await
            .expect("author fixture must be inserted")
            .last_insert_id()
            .try_into()
            .expect("author fixture ID must fit into u32");
        for issue_id in [offer_issue_id, missing_issue_id] {
            sqlx::query(
                "INSERT INTO issue_persons (issue_id, person_id, role) VALUES (?, ?, 'author')",
            )
            .bind(issue_id)
            .bind(author_id)
            .execute(&pool)
            .await
            .expect("author relation fixture must be inserted");
        }

        let offer_entry_id = insert_collection_entry(
            &pool,
            first_user_id,
            offer_issue_id,
            "duplicate",
            Some("Z1"),
        )
        .await;
        let owned_entry_id =
            insert_collection_entry(&pool, first_user_id, owned_issue_id, "owned", Some("Z2"))
                .await;
        let wanted_entry_id =
            insert_collection_entry(&pool, first_user_id, wanted_issue_id, "wanted", None).await;
        let foreign_offer_id = insert_collection_entry(
            &pool,
            second_user_id,
            missing_issue_id,
            "duplicate",
            Some("Z3"),
        )
        .await;

        let params = TradeListQueryParams {
            page: 1,
            per_page: 50,
            ..TradeListQueryParams::default()
        };
        let offers = find_trade_list_entries(&pool, first_user_id, "duplicate", &params)
            .await
            .expect("offers must load");
        assert_eq!(offers.len(), 1);
        assert_eq!(offers[0].entry_id, offer_entry_id);
        assert_eq!(offers[0].owner_id, first_user_id);
        assert_eq!(offers[0].condition_grade.as_deref(), Some("Z1"));
        assert_ne!(offers[0].entry_id, foreign_offer_id);
        assert_eq!(
            count_trade_list_entries(&pool, first_user_id, "duplicate", &params)
                .await
                .expect("offers must count"),
            1
        );

        let author_search = TradeListQueryParams {
            series_slug: Some(format!("trade-test-{suffix}")),
            q: Some(format!("author {suffix}")),
            page: 1,
            per_page: 50,
        };
        assert_eq!(
            find_trade_list_entries(&pool, first_user_id, "duplicate", &author_search)
                .await
                .expect("offers must be searchable by author")
                .len(),
            1
        );
        assert_eq!(
            count_trade_list_entries(&pool, first_user_id, "duplicate", &author_search)
                .await
                .expect("filtered offer count must ignore case and accents"),
            1
        );
        let author_candidates = find_wanted_candidates(&pool, first_user_id, &author_search, None)
            .await
            .expect("wanted candidates must be searchable regardless of case and accents");
        assert_eq!(author_candidates.len(), 1);
        assert_eq!(author_candidates[0].issue_id, missing_issue_id);
        assert_eq!(
            count_wanted_candidates(&pool, first_user_id, &author_search, None)
                .await
                .expect("filtered candidate count must ignore case and accents"),
            1
        );

        // No title or author of the series contains a percent sign.
        let wildcard_search = TradeListQueryParams {
            q: Some("%".into()),
            ..author_search
        };
        assert_eq!(
            find_trade_list_entries(&pool, first_user_id, "duplicate", &wildcard_search)
                .await
                .expect("offers must be searchable by a wildcard character")
                .len(),
            0
        );
        assert_eq!(
            count_trade_list_entries(&pool, first_user_id, "duplicate", &wildcard_search)
                .await
                .expect("offers matching a wildcard character must count"),
            0
        );
        assert_eq!(
            find_wanted_candidates(&pool, first_user_id, &wildcard_search, None)
                .await
                .expect("wanted candidates must be searchable by a wildcard character")
                .len(),
            0
        );
        assert_eq!(
            count_wanted_candidates(&pool, first_user_id, &wildcard_search, None)
                .await
                .expect("wanted candidates matching a wildcard character must count"),
            0
        );

        let candidate_params = TradeListQueryParams {
            series_slug: Some(format!("trade-test-{suffix}")),
            page: 1,
            per_page: 50,
            ..TradeListQueryParams::default()
        };
        let candidates = find_wanted_candidates(&pool, first_user_id, &candidate_params, None)
            .await
            .expect("wanted candidates must load");
        assert_eq!(candidates.len(), 3);
        assert!(
            candidates
                .iter()
                .all(|candidate| candidate.issue_id != offer_issue_id
                    && candidate.issue_id != owned_issue_id)
        );
        assert_eq!(
            candidates
                .iter()
                .find(|candidate| candidate.issue_id == wanted_issue_id)
                .and_then(|candidate| candidate.wanted_entry_id),
            Some(wanted_entry_id)
        );
        assert!(
            candidates
                .iter()
                .any(|candidate| candidate.issue_id == missing_issue_id)
        );
        assert_eq!(
            count_wanted_candidates(&pool, first_user_id, &candidate_params, None)
                .await
                .expect("wanted candidates must count"),
            3
        );

        let mutation = add_wanted_entries(
            &pool,
            first_user_id,
            &[
                owned_issue_id,
                wanted_issue_id,
                missing_issue_id,
                inactive_issue_id,
                u32::MAX,
            ],
            false,
        )
        .await
        .expect("bulk wanted mutation must succeed");
        assert_eq!(mutation.created.len(), 1);
        assert_eq!(mutation.created[0].issue_id, missing_issue_id);
        assert_eq!(mutation.unchanged.len(), 1);
        assert_eq!(mutation.unchanged[0].entry_id, wanted_entry_id);
        assert_eq!(mutation.rejected.len(), 3);
        assert!(mutation.rejected.iter().any(|rejection| {
            rejection.issue_id == owned_issue_id && rejection.reason == "already_owned"
        }));
        assert!(mutation.rejected.iter().any(|rejection| {
            rejection.issue_id == inactive_issue_id && rejection.reason == "issue_not_found"
        }));
        assert!(mutation.rejected.iter().any(|rejection| {
            rejection.issue_id == u32::MAX && rejection.reason == "issue_not_found"
        }));

        let stored_condition = sqlx::query_scalar::<_, Option<String>>(
            "SELECT condition_grade FROM collection_entries WHERE id = ?",
        )
        .bind(mutation.created[0].entry_id)
        .fetch_one(&pool)
        .await
        .expect("created wanted entry must exist");
        assert!(stored_condition.is_none());

        let repeated = add_wanted_entries(&pool, first_user_id, &[missing_issue_id], false)
            .await
            .expect("repeated wanted mutation must succeed");
        assert!(repeated.created.is_empty());
        assert_eq!(repeated.unchanged.len(), 1);
        assert_eq!(repeated.unchanged[0].entry_id, mutation.created[0].entry_id);

        let concurrent_ids = [concurrent_issue_id];
        let (first_concurrent, second_concurrent) = tokio::join!(
            add_wanted_entries(&pool, first_user_id, &concurrent_ids, false),
            add_wanted_entries(&pool, first_user_id, &concurrent_ids, false)
        );
        let first_concurrent = first_concurrent.expect("first concurrent mutation must succeed");
        let second_concurrent = second_concurrent.expect("second concurrent mutation must succeed");
        assert_eq!(
            first_concurrent.created.len() + second_concurrent.created.len(),
            1
        );
        assert_eq!(
            first_concurrent.unchanged.len() + second_concurrent.unchanged.len(),
            1
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM collection_entries
                 WHERE user_id = ? AND issue_id = ? AND status = 'wanted'",
            )
            .bind(first_user_id)
            .bind(concurrent_issue_id)
            .fetch_one(&pool)
            .await
            .expect("concurrent wanted entries must count"),
            1
        );

        let foreign_wanted_id =
            insert_collection_entry(&pool, second_user_id, concurrent_issue_id, "wanted", None)
                .await;
        assert!(
            !delete_wanted_entry(&pool, first_user_id, foreign_wanted_id)
                .await
                .expect("foreign delete must be handled")
        );
        assert!(
            !delete_wanted_entry(&pool, first_user_id, owned_entry_id)
                .await
                .expect("owned delete must be handled")
        );
        assert!(
            delete_wanted_entry(&pool, first_user_id, wanted_entry_id)
                .await
                .expect("own wanted delete must succeed")
        );

        sqlx::query("DELETE FROM users WHERE id IN (?, ?)")
            .bind(first_user_id)
            .bind(second_user_id)
            .execute(&pool)
            .await
            .expect("user fixtures must be deleted");
        sqlx::query("DELETE FROM series WHERE id IN (?, ?)")
            .bind(active_series_id)
            .bind(inactive_series_id)
            .execute(&pool)
            .await
            .expect("series fixtures must be deleted");
    }

    /// See `Fixture::add_second_edition` for the issues.
    #[tokio::test]
    async fn wishes_accept_any_edition_and_leave_out_known_novels() {
        if std::env::var("DATABASE_URL").is_err() {
            return;
        }
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = crate::services::transfer_tests::Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let edition = fixture.add_second_edition().await;
        let [reprint, double, only_here] = edition.issues[..] else {
            panic!("the fixture has three issues");
        };
        insert_collection_entry(pool, fixture.owner, reprint, "owned", Some("Z2")).await;
        let wish = insert_collection_entry(pool, fixture.owner, double, "wanted", None).await;

        let params = TradeListQueryParams {
            series_slug: Some(fixture.slug.clone()),
            page: 1,
            per_page: 50,
            ..TradeListQueryParams::default()
        };
        let candidates = find_wanted_candidates(pool, fixture.owner, &params, None)
            .await
            .unwrap();
        let candidates: Vec<_> = candidates
            .iter()
            .map(|candidate| (candidate.issue_id, candidate.wanted_entry_id))
            .collect();
        let mut expected = vec![
            (fixture.issues[1], Some(wish)),
            (fixture.issues[2], Some(wish)),
        ];
        expected.extend(fixture.issues[3..].iter().map(|issue| (*issue, None)));
        assert_eq!(candidates, expected);

        let result = add_wanted_entries(
            pool,
            fixture.owner,
            &[
                fixture.issues[0],
                fixture.issues[1],
                fixture.issues[3],
                fixture.issues[3],
                only_here,
            ],
            false,
        )
        .await
        .unwrap();
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(result.rejected[0].issue_id, fixture.issues[0]);
        assert_eq!(result.rejected[0].reason, "already_owned");
        assert_eq!(
            result
                .unchanged
                .iter()
                .map(|item| (item.issue_id, item.entry_id))
                .collect::<Vec<_>>(),
            [
                (fixture.issues[1], wish),
                (fixture.issues[3], result.created[0].entry_id)
            ]
        );
        let rows = find_trade_list_entries(pool, fixture.owner, "wanted", &params)
            .await
            .unwrap();
        assert_eq!(
            rows.iter()
                .map(|row| (row.issue_id, row.edition.is_main, row.edition_specified))
                .collect::<Vec<_>>(),
            [
                (fixture.issues[3], true, false),
                (double, false, true),
                (only_here, false, false)
            ]
        );
        fixture.finish().await;
    }

    /// See `Fixture::add_second_edition` for the issues.
    #[tokio::test]
    async fn wishes_for_one_edition_only_consider_its_own_copies() {
        if std::env::var("DATABASE_URL").is_err() {
            return;
        }
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = crate::services::transfer_tests::Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let edition = fixture.add_second_edition().await;
        let [reprint, double, only_here] = edition.issues[..] else {
            panic!("the fixture has three issues");
        };
        let [first, second, third, _] = fixture.issues[..] else {
            panic!("the fixture has four issues");
        };
        let owner = fixture.owner;
        insert_collection_entry(pool, owner, first, "owned", Some("Z2")).await;
        // Its edition is unknown, so it does not count as a copy of the first edition.
        let unknown = insert_collection_entry(pool, owner, second, "owned", Some("Z2")).await;
        sqlx::query("UPDATE collection_entries SET edition_specified = FALSE WHERE id = ?")
            .bind(unknown)
            .execute(pool)
            .await
            .unwrap();

        let params = TradeListQueryParams {
            series_slug: Some(fixture.slug.clone()),
            page: 1,
            per_page: 50,
            ..TradeListQueryParams::default()
        };
        let candidates = async |edition| -> Vec<(u32, Option<u32>)> {
            let rows = find_wanted_candidates(pool, owner, &params, Some(edition))
                .await
                .unwrap();
            let count = count_wanted_candidates(pool, owner, &params, Some(edition)).await;
            assert_eq!(count.unwrap() as usize, rows.len());
            assert!(rows.iter().all(|row| row.edition.key == edition));
            rows.iter()
                .map(|row| (row.issue_id, row.wanted_entry_id))
                .collect()
        };
        assert_eq!(
            candidates("2").await,
            [(reprint, None), (double, None), (only_here, None)]
        );
        assert_eq!(
            candidates("1").await,
            fixture.issues[1..]
                .iter()
                .map(|issue| (*issue, None))
                .collect::<Vec<_>>()
        );

        let result = add_wanted_entries(pool, owner, &[first, second, reprint], true)
            .await
            .unwrap();
        assert_eq!(result.rejected.len(), 1);
        assert_eq!(
            (result.rejected[0].issue_id, result.rejected[0].reason),
            (first, "already_owned")
        );
        let wishes: Vec<(u32, u8, bool)> = sqlx::query_as(
            "SELECT issue_id, copy_number, edition_specified FROM collection_entries
             WHERE user_id = ? AND status = 'wanted' ORDER BY issue_id",
        )
        .bind(owner)
        .fetch_all(pool)
        .await
        .unwrap();
        assert_eq!(wishes, [(second, 2, true), (reprint, 1, true)]);

        // The double issue would fulfil a wish for its second novel in any edition, but not the
        // other way round.
        let open = add_wanted_entries(pool, owner, &[third], false)
            .await
            .unwrap();
        let open = open.created[0].entry_id;
        let wish_for_reprint = result.created[1].entry_id;
        assert_eq!(
            candidates("2").await,
            [
                (reprint, Some(wish_for_reprint)),
                (double, Some(open)),
                (only_here, None)
            ]
        );
        let repeated = add_wanted_entries(pool, owner, &[reprint, double], true)
            .await
            .unwrap();
        assert!(repeated.created.is_empty() && repeated.rejected.is_empty());
        assert_eq!(
            repeated
                .unchanged
                .iter()
                .map(|item| item.entry_id)
                .collect::<Vec<_>>(),
            [wish_for_reprint, open]
        );
        fixture.finish().await;
    }

    async fn insert_user(pool: &MySqlPool, email: &str, display_name: &str) -> u32 {
        sqlx::query("INSERT INTO users (email, display_name) VALUES (?, ?)")
            .bind(email)
            .bind(display_name)
            .execute(pool)
            .await
            .expect("user fixture must be inserted")
            .last_insert_id()
            .try_into()
            .expect("user fixture ID must fit into u32")
    }

    async fn insert_series(pool: &MySqlPool, name: &str, slug: &str, active: bool) -> u32 {
        sqlx::query("INSERT INTO series (name, slug, active) VALUES (?, ?, ?)")
            .bind(name)
            .bind(slug)
            .bind(active)
            .execute(pool)
            .await
            .expect("series fixture must be inserted")
            .last_insert_id()
            .try_into()
            .expect("series fixture ID must fit into u32")
    }

    async fn insert_collection_entry(
        pool: &MySqlPool,
        user_id: u32,
        issue_id: u32,
        status: &str,
        condition: Option<&str>,
    ) -> u32 {
        sqlx::query(
            "INSERT INTO collection_entries
                (user_id, issue_id, copy_number, condition_grade, status)
             VALUES (?, ?, 1, ?, ?)",
        )
        .bind(user_id)
        .bind(issue_id)
        .bind(condition)
        .bind(status)
        .execute(pool)
        .await
        .expect("collection fixture must be inserted")
        .last_insert_id()
        .try_into()
        .expect("collection fixture ID must fit into u32")
    }
}
