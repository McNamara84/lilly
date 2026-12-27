//! Editions of a series (DI-041).
//!
//! A database trigger creates the main edition together with its series, and the database allows
//! neither a second one nor its removal. Code that selects issues by series or number has to name
//! an edition, because every edition can contain the same number.

use sqlx::{Executor, MySql};

pub async fn find_main_edition_id<'e, E>(executor: E, series_id: u32) -> Result<u32, sqlx::Error>
where
    E: Executor<'e, Database = MySql>,
{
    sqlx::query_scalar("SELECT id FROM editions WHERE series_id = ? AND is_main")
        .bind(series_id)
        .fetch_one(executor)
        .await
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
    async fn further_editions_share_novels_and_leave_series_figures_unchanged() {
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

        // One copy of each edition with the number 1, one of the double issue.
        let user_id: u32 = sqlx::query("INSERT INTO users (email, display_name) VALUES (?, 'E')")
            .bind(format!("editions-{suffix}@example.test"))
            .execute(&pool)
            .await
            .unwrap()
            .last_insert_id()
            .try_into()
            .unwrap();
        for issue_id in [main_issues[0], reprint_id, double_id] {
            collection::add_entry(
                &pool,
                NewCollectionEntry {
                    user_id,
                    issue_id,
                    copy_number: 1,
                    condition_grade: Some("Z1"),
                    status: "owned",
                    notes: None,
                    edition_label: None,
                },
            )
            .await
            .unwrap();
            reading::mark_read(&pool, user_id, issue_id).await.unwrap();
        }

        let mut params = CollectionQueryParams {
            series_slug: Some(slug.clone()),
            page: 1,
            per_page: 50,
            ..Default::default()
        };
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

        // Gaps, totals, and progress describe the main edition only.
        let missing = collection::find_missing_issues(&pool, user_id, &params)
            .await
            .unwrap();
        assert_eq!(
            missing
                .iter()
                .map(|issue| issue.issue_id)
                .collect::<Vec<_>>(),
            main_issues[1..]
        );
        assert_eq!(missing[0].edition.id, main_id);
        assert_eq!(missing[0].novels[0].id, novels[1]);
        params.issue_number = Some(1);
        assert_eq!(
            collection::count_collection_entries(&pool, user_id, &params)
                .await
                .unwrap(),
            2
        );
        params.issue_number = None;
        assert_eq!(
            collection::count_missing_issues(&pool, user_id, &params)
                .await
                .unwrap(),
            2
        );
        let totals = collection::get_collection_stats(&pool, user_id)
            .await
            .unwrap();
        assert_eq!((totals.total_physical_owned, totals.total_owned), (3, 1));
        let series = collection::get_series_stats(&pool, user_id).await.unwrap();
        assert_eq!(series.len(), 1);
        assert_eq!((series[0].imported_total, series[0].owned_count), (3, 1));
        let today = NaiveDate::from_ymd_opt(2026, 12, 27).unwrap();
        let progress = reading::find_series_progress(&pool, user_id, Some(series_id), today)
            .await
            .unwrap();
        assert_eq!(
            (progress[0].read_count, progress[0].published_count),
            (1, 3)
        );
        let candidates = TradeListQueryParams {
            series_slug: Some(slug.clone()),
            q: None,
            page: 1,
            per_page: 50,
        };
        let wanted = trades::find_wanted_candidates(&pool, user_id, &candidates)
            .await
            .unwrap();
        assert_eq!(
            wanted
                .iter()
                .map(|issue| issue.issue_id)
                .collect::<Vec<_>>(),
            main_issues[1..]
        );
        assert_eq!(
            trades::count_wanted_candidates(&pool, user_id, &candidates)
                .await
                .unwrap(),
            2
        );

        // The number in a collection file means the main edition: that copy exists already.
        let mut connection = pool.acquire().await.unwrap();
        let entry = TransferEntry {
            copy_key: format!("editions-{suffix}"),
            series_slug: slug,
            issue_number: 1,
            copy_number: 1,
            status: "owned".to_string(),
            source_key: None,
            source_record_id: None,
            condition_grade: Some("Z1".to_string()),
            edition_label: None,
            notes: None,
            series_name: None,
            title: None,
        };
        let (_, issue_id) = collection_transfer::classify_entry(&mut connection, user_id, &entry)
            .await
            .unwrap();
        let double = TransferEntry {
            issue_number: 4,
            ..entry
        };
        let (rejected, _) = collection_transfer::classify_entry(&mut connection, user_id, &double)
            .await
            .unwrap();
        assert_eq!(issue_id, Some(main_issues[0]));
        assert_eq!(rejected.code.as_deref(), Some("issue_not_found"));
        drop(connection);

        sqlx::query("DELETE FROM users WHERE id = ?")
            .bind(user_id)
            .execute(&pool)
            .await
            .unwrap();
        delete_series(&pool, series_id).await;
    }
}
