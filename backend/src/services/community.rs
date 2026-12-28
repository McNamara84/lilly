//! Public collectors and community statistics. The rules are documented in docs/community.md.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::{NaiveDateTime, SubsecRound, Utc};
use sqlx::MySqlPool;
use tokio::sync::Mutex;

use crate::db::{community, trade_ratings};
use crate::error::AppError;
use crate::models::community::{
    ActiveTraderEntry, ActiveTraderRow, CollectorQueryParams, CollectorResponse,
    PaginatedCollectorsResponse, PopularSeriesEntry, PublicTrader, StatisticsResponse,
    StatisticsRules, StatisticsTotals, WantedIssueEntry,
};

const RULES: StatisticsRules = StatisticsRules {
    refresh_minutes: 15,
    trade_window_days: 90,
    minimum_members: 3,
    ranking_limit: 10,
};
const REFRESH_INTERVAL: Duration = Duration::from_secs(RULES.refresh_minutes * 60);

pub async fn list_collectors(
    pool: &MySqlPool,
    params: &CollectorQueryParams,
) -> Result<PaginatedCollectorsResponse, AppError> {
    let search = params.search().map_err(AppError::BadRequest)?;
    let total = community::count_collectors(pool, search).await?;
    let rows = community::find_collectors(pool, params, search).await?;
    let user_ids = rows.iter().map(|row| row.id).collect::<Vec<_>>();
    let mut summaries = trade_ratings::find_summaries(pool, &user_ids).await?;
    let data = rows
        .into_iter()
        .map(|row| {
            let summary = summaries.remove(&row.id).unwrap_or_default();
            CollectorResponse::new(row, summary)
        })
        .collect();
    Ok(PaginatedCollectorsResponse {
        data,
        page: params.page(),
        per_page: params.per_page(),
        total,
    })
}

/// Figures without any name. Traders stay account IDs until a response is built.
struct Snapshot {
    generated_at: NaiveDateTime,
    totals: StatisticsTotals,
    popular_series: Vec<PopularSeriesEntry>,
    wanted_issues: Vec<WantedIssueEntry>,
    active_traders: Vec<ActiveTraderRow>,
}

/// Keeps the last snapshot until it expires, so that public requests cannot trigger the
/// aggregation repeatedly.
#[derive(Default)]
pub struct StatisticsCache(Mutex<Option<(Instant, Arc<Snapshot>)>>);

impl StatisticsCache {
    /// Concurrent requests wait for one calculation instead of starting their own.
    async fn snapshot(&self, pool: &MySqlPool) -> Result<Arc<Snapshot>, AppError> {
        let mut cached = self.0.lock().await;
        if let Some((expires_at, snapshot)) = cached.as_ref()
            && Instant::now() < *expires_at
        {
            return Ok(snapshot.clone());
        }
        let snapshot = Arc::new(calculate(pool).await?);
        *cached = Some((Instant::now() + REFRESH_INTERVAL, snapshot.clone()));
        Ok(snapshot)
    }
}

async fn calculate(pool: &MySqlPool) -> Result<Snapshot, AppError> {
    let series =
        community::popular_series(pool, RULES.minimum_members, RULES.ranking_limit).await?;
    let ranks = ranks(series.iter().map(|row| row.collector_count));
    let popular_series = series
        .into_iter()
        .zip(ranks)
        .map(|(row, rank)| PopularSeriesEntry {
            rank,
            series_name: row.series_name,
            series_slug: row.series_slug,
            collector_count: row.collector_count,
        })
        .collect();
    let issues = community::wanted_issues(pool, RULES.minimum_members, RULES.ranking_limit).await?;
    let ranks = self::ranks(issues.iter().map(|row| row.member_count));
    let wanted_issues = issues
        .into_iter()
        .zip(ranks)
        .map(|(row, rank)| WantedIssueEntry {
            rank,
            issue_id: row.issue_id,
            issue_number: row.issue_number,
            title: row.title,
            series_name: row.series_name,
            series_slug: row.series_slug,
            cover_local_path: row.cover_local_path,
            cover_edition: row.cover_edition,
            member_count: row.member_count,
        })
        .collect();
    Ok(Snapshot {
        generated_at: Utc::now().naive_utc().trunc_subsecs(0),
        totals: community::statistics_totals(pool).await?,
        popular_series,
        wanted_issues,
        active_traders: community::active_traders(
            pool,
            RULES.trade_window_days,
            RULES.ranking_limit,
        )
        .await?,
    })
}

/// Competition ranking for descending counts: equal counts share a rank and the next one skips.
fn ranks(counts: impl Iterator<Item = i64>) -> Vec<u32> {
    let mut ranks = Vec::new();
    let mut previous = None;
    for (position, count) in (1_u32..).zip(counts) {
        let rank = match previous {
            Some((same, rank)) if same == count => rank,
            _ => position,
        };
        previous = Some((count, rank));
        ranks.push(rank);
    }
    ranks
}

/// Visibility is checked for every request. A profile that turned private loses its name at once,
/// although the counts may be a few minutes old.
pub async fn statistics(
    pool: &MySqlPool,
    cache: &StatisticsCache,
) -> Result<StatisticsResponse, AppError> {
    let snapshot = cache.snapshot(pool).await?;
    let user_ids = snapshot
        .active_traders
        .iter()
        .map(|row| row.user_id)
        .collect::<Vec<_>>();
    let public_traders = community::find_public_traders(pool, &user_ids)
        .await?
        .into_iter()
        .map(|row| (row.id, PublicTrader::from(row)))
        .collect();
    Ok(StatisticsResponse {
        generated_at: snapshot.generated_at,
        rules: RULES,
        totals: snapshot.totals.clone(),
        popular_series: snapshot.popular_series.clone(),
        wanted_issues: snapshot.wanted_issues.clone(),
        active_traders: name_traders(&snapshot.active_traders, public_traders),
    })
}

/// Within a shared rank, public names come first in alphabetical order.
fn name_traders(
    rows: &[ActiveTraderRow],
    mut public_traders: HashMap<u32, PublicTrader>,
) -> Vec<ActiveTraderEntry> {
    let mut entries = rows
        .iter()
        .zip(ranks(rows.iter().map(|row| row.trade_count)))
        .map(|(row, rank)| ActiveTraderEntry {
            rank,
            trade_count: row.trade_count,
            member: public_traders.remove(&row.user_id),
        })
        .collect::<Vec<_>>();
    entries.sort_by_cached_key(|entry| {
        (
            entry.rank,
            entry.member.is_none(),
            entry
                .member
                .as_ref()
                .map(|member| member.display_name.to_lowercase()),
        )
    });
    entries
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::{StatusCode, header};
    use serde_json::{Value, json};

    use super::*;
    use crate::services::transfer_tests::{Fixture, value};

    #[test]
    fn equal_counts_share_a_rank_and_the_next_rank_is_skipped() {
        assert_eq!(ranks([9, 7, 7, 7, 2].into_iter()), [1, 2, 2, 2, 5]);
        assert_eq!(ranks([4, 4].into_iter()), [1, 1]);
        assert_eq!(ranks(std::iter::empty()), Vec::<u32>::new());
    }

    #[test]
    fn hidden_traders_keep_their_rank_without_an_identity() {
        let rows = [(1, 5), (2, 3), (3, 3), (4, 3)].map(|(user_id, trade_count)| ActiveTraderRow {
            user_id,
            trade_count,
        });
        let public = [(3, "zora"), (4, "Anton")].map(|(id, name)| {
            (
                id,
                PublicTrader {
                    id,
                    display_name: name.to_string(),
                    avatar_url: None,
                },
            )
        });
        let entries = name_traders(&rows, HashMap::from(public));
        let shown = entries
            .iter()
            .map(|entry| {
                (
                    entry.rank,
                    entry.trade_count,
                    entry.member.as_ref().map(|member| member.id),
                )
            })
            .collect::<Vec<_>>();
        assert_eq!(
            shown,
            [(1, 5, None), (2, 3, Some(4)), (2, 3, Some(3)), (2, 3, None)]
        );
        assert!(name_traders(&[], HashMap::new()).is_empty());
    }

    async fn get(fixture: &Fixture, uri: &str) -> (StatusCode, Value) {
        let response = fixture
            .request(None, "GET", uri, Body::empty(), false, None)
            .await;
        let status = response.status();
        if status.is_success() && !uri.ends_with("/collection") {
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        }
        (status, value(response).await)
    }

    /// Members with names of their own, so that searching for the slug finds nobody else.
    async fn named_fixture() -> Fixture {
        let fixture = Fixture::new().await;
        sqlx::query(
            "UPDATE users SET display_name = CONCAT(?, REPLACE(display_name, 'Transfer', ''))
             WHERE id IN (?, ?, ?)",
        )
        .bind(&fixture.slug)
        .bind(fixture.owner)
        .bind(fixture.other)
        .bind(fixture.admin)
        .execute(&fixture.state.inner.pool)
        .await
        .unwrap();
        fixture
    }

    async fn collectors(fixture: &Fixture, query: &str) -> Value {
        let uri = format!("/api/v1/users?q={}{query}", fixture.slug);
        let (status, body) = get(fixture, &uri).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    fn names(list: &Value) -> Vec<&str> {
        list["data"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["display_name"].as_str().unwrap())
            .map(|name| name.rsplit(' ').next().unwrap())
            .collect()
    }

    async fn set_visibility(fixture: &Fixture, user: u32, profile: bool, collection: bool) {
        sqlx::query("UPDATE users SET profile_public = ?, collection_public = ? WHERE id = ?")
            .bind(profile)
            .bind(collection)
            .bind(user)
            .execute(&fixture.state.inner.pool)
            .await
            .unwrap();
    }

    async fn insert_entry(
        fixture: &Fixture,
        user: u32,
        issue: usize,
        copy: u8,
        status: &str,
    ) -> u64 {
        sqlx::query(
            "INSERT INTO collection_entries
                 (user_id, issue_id, copy_number, status, condition_grade, notes)
             VALUES (?, ?, ?, ?, IF(? = 'wanted', NULL, 'Z2'), 'PRIVATE note')",
        )
        .bind(user)
        .bind(fixture.issues[issue])
        .bind(copy)
        .bind(status)
        .bind(status)
        .execute(&fixture.state.inner.pool)
        .await
        .unwrap()
        .last_insert_id()
    }

    async fn insert_trade(fixture: &Fixture, status: &str, days_ago: u32) -> u64 {
        sqlx::query(
            "INSERT INTO trades (initiator_id, responder_id, status, completed_at)
             VALUES (?, ?, ?, IF(? = 'completed', CURRENT_TIMESTAMP - INTERVAL ? DAY, NULL))",
        )
        .bind(fixture.owner)
        .bind(fixture.other)
        .bind(status)
        .bind(status)
        .bind(days_ago)
        .execute(&fixture.state.inner.pool)
        .await
        .unwrap()
        .last_insert_id()
    }

    #[tokio::test]
    async fn only_members_with_public_profile_and_collection_are_listed() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = named_fixture().await;
        for (profile, collection) in [(false, false), (true, false), (false, true)] {
            set_visibility(&fixture, fixture.owner, profile, collection).await;
            assert_eq!(collectors(&fixture, "").await["total"], 0);
        }
        set_visibility(&fixture, fixture.owner, true, true).await;
        let list = collectors(&fixture, "").await;
        assert_eq!(
            list,
            json!({
                "data": [{
                    "id": fixture.owner, "display_name": format!("{} owner", fixture.slug),
                    "avatar_url": null, "location": list["data"][0]["location"],
                    "issue_count": 0,
                    "rating_summary": {
                        "count": 0, "reliability_average": null, "condition_accuracy_average": null
                    }
                }],
                "page": 1, "per_page": 24, "total": 1
            })
        );
        // The direct link follows the same rule in the same moment.
        let collection = format!("/api/v1/users/{}/collection", fixture.owner);
        assert_eq!(get(&fixture, &collection).await.0, StatusCode::OK);
        set_visibility(&fixture, fixture.owner, true, false).await;
        assert_eq!(collectors(&fixture, "").await["total"], 0);
        assert_eq!(get(&fixture, &collection).await.0, StatusCode::NOT_FOUND);

        set_visibility(&fixture, fixture.owner, true, true).await;
        sqlx::query("UPDATE users SET account_state = 'pending_deletion' WHERE id = ?")
            .bind(fixture.owner)
            .execute(&fixture.state.inner.pool)
            .await
            .unwrap();
        assert_eq!(collectors(&fixture, "").await["total"], 0);
        assert_eq!(get(&fixture, &collection).await.0, StatusCode::NOT_FOUND);
        fixture.finish().await;
    }

    #[tokio::test]
    async fn collectors_can_be_sorted_searched_and_paged() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = named_fixture().await;
        for user in [fixture.owner, fixture.other, fixture.admin] {
            set_visibility(&fixture, user, true, true).await;
        }
        // Two copies of one issue count once and wanted issues do not count.
        for (user, issue, copy, status) in [
            (fixture.owner, 0, 1, "owned"),
            (fixture.owner, 0, 2, "duplicate"),
            (fixture.owner, 1, 1, "wanted"),
            (fixture.other, 0, 1, "owned"),
            (fixture.other, 1, 1, "duplicate"),
        ] {
            insert_entry(&fixture, user, issue, copy, status).await;
        }
        let by_size = collectors(&fixture, "").await;
        assert_eq!(names(&by_size), ["other", "owner", "admin"]);
        let counts = by_size["data"].as_array().unwrap();
        assert_eq!(
            counts
                .iter()
                .map(|entry| entry["issue_count"].as_i64().unwrap())
                .collect::<Vec<_>>(),
            [2, 1, 0]
        );
        assert!(!by_size.to_string().contains("PRIVATE note"));
        assert!(!by_size.to_string().contains("example.test"));

        let by_name = collectors(&fixture, "&sort=display_name").await;
        assert_eq!(names(&by_name), ["admin", "other", "owner"]);
        let page = collectors(&fixture, "&sort=display_name&per_page=2&page=2").await;
        assert_eq!(names(&page), ["owner"]);
        assert_eq!((&page["page"], &page["total"]), (&json!(2), &json!(3)));

        let found = collectors(&fixture, "%20OTH%20").await;
        assert_eq!(names(&found), ["other"]);
        // Wildcards are ordinary characters.
        let found = collectors(&fixture, "%25").await;
        assert_eq!(found["total"], 0);
        for invalid in ["sort=email".to_string(), format!("q={}", "x".repeat(101))] {
            let (status, _) = get(&fixture, &format!("/api/v1/users?{invalid}")).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{invalid}");
        }

        // Entries of a withdrawn series are not part of the public collection either.
        sqlx::query("UPDATE series SET active = FALSE WHERE id = ?")
            .bind(fixture.series)
            .execute(&fixture.state.inner.pool)
            .await
            .unwrap();
        let hidden = collectors(&fixture, "").await;
        assert_eq!(hidden["data"][0]["issue_count"], 0);
        fixture.finish().await;
    }

    /// The members want the same two novels, one of them in the double issue of the reprint.
    #[tokio::test]
    async fn wanted_novels_count_people_regardless_of_the_edition() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let second = fixture.add_second_edition().await;
        insert_entry(&fixture, fixture.owner, 1, 1, "wanted").await;
        insert_entry(&fixture, fixture.owner, 2, 1, "wanted").await;
        for (user, issue) in [
            (fixture.owner, second.issues[1]),
            (fixture.other, second.issues[1]),
            (fixture.other, second.issues[2]),
        ] {
            sqlx::query(
                "INSERT INTO collection_entries (user_id, issue_id, copy_number, status)
                 VALUES (?, ?, 1, 'wanted')",
            )
            .bind(user)
            .bind(issue)
            .execute(pool)
            .await
            .unwrap();
        }
        let wanted = async || {
            community::wanted_issues(pool, 1, 1_000_000)
                .await
                .unwrap()
                .into_iter()
                .filter(|row| row.series_slug == fixture.slug)
                .map(|row| (row.issue_id, row.member_count))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            wanted().await,
            [
                (fixture.issues[1], 2),
                (fixture.issues[2], 2),
                (second.issues[2], 1)
            ]
        );
        // The main edition has no cover for this novel, but an earlier publication does.
        sqlx::query(
            "UPDATE novels JOIN issue_novels contents ON contents.novel_id = novels.id
             SET cover_publication = 'Magazine 7', cover_local_path = '/media/magazine.png'
             WHERE contents.issue_id = ?",
        )
        .bind(second.issues[2])
        .execute(pool)
        .await
        .unwrap();
        let ranking = community::wanted_issues(pool, 1, 1_000_000).await.unwrap();
        let entry = ranking
            .iter()
            .find(|row| row.issue_id == second.issues[2])
            .unwrap();
        assert_eq!(
            (
                entry.cover_local_path.as_deref(),
                entry.cover_edition.as_deref()
            ),
            (Some("/media/magazine.png"), Some("Magazine 7"))
        );
        // Novels of the main edition stay listed when the reprint is withdrawn.
        fixture.set_edition_active(second.id, false).await;
        assert_eq!(
            wanted().await,
            [(fixture.issues[1], 2), (fixture.issues[2], 2)]
        );
        fixture.finish().await;
    }

    #[tokio::test]
    async fn rankings_follow_their_documented_definitions() {
        const ALL: u32 = 1_000_000;
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let series = async |minimum| {
            community::popular_series(pool, minimum, ALL)
                .await
                .unwrap()
                .into_iter()
                .find(|row| row.series_slug == fixture.slug)
                .map(|row| row.collector_count)
        };
        let wanted = async |minimum| {
            community::wanted_issues(pool, minimum, ALL)
                .await
                .unwrap()
                .into_iter()
                .find(|row| row.issue_id == fixture.issues[1])
                .map(|row| row.member_count)
        };
        let traders = async || {
            community::active_traders(pool, RULES.trade_window_days, ALL)
                .await
                .unwrap()
                .into_iter()
                .filter(|row| [fixture.owner, fixture.other].contains(&row.user_id))
                .map(|row| (row.user_id, row.trade_count))
                .collect::<Vec<_>>()
        };
        assert_eq!((series(1).await, wanted(1).await), (None, None));
        assert_eq!(traders().await, []);
        let before = community::statistics_totals(pool).await.unwrap();

        // Several copies of one member still count as one collector and one seeker.
        insert_entry(&fixture, fixture.owner, 0, 1, "owned").await;
        insert_entry(&fixture, fixture.owner, 0, 2, "duplicate").await;
        insert_entry(&fixture, fixture.other, 0, 1, "duplicate").await;
        insert_entry(&fixture, fixture.owner, 1, 1, "wanted").await;
        insert_entry(&fixture, fixture.owner, 1, 2, "wanted").await;
        let wish = insert_entry(&fixture, fixture.other, 1, 1, "wanted").await;
        assert_eq!(series(2).await, Some(2));
        assert_eq!(wanted(2).await, Some(2));
        // Too few members would allow conclusions about a single private list.
        assert_eq!((series(3).await, wanted(3).await), (None, None));

        // Only completed trades within the window count, for both participants.
        insert_trade(&fixture, "completed", 1).await;
        insert_trade(&fixture, "completed", 91).await;
        insert_trade(&fixture, "cancelled", 0).await;
        let accepted = insert_trade(&fixture, "accepted", 0).await;
        assert_eq!(traders().await, [(fixture.owner, 1), (fixture.other, 1)]);
        let after = community::statistics_totals(pool).await.unwrap();
        assert_eq!(after.collectors - before.collectors, 2);
        assert_eq!(after.copies - before.copies, 3);
        assert_eq!(after.completed_trades - before.completed_trades, 2);

        // A wish reserved by an accepted trade is no longer open.
        sqlx::query("INSERT INTO trade_items (trade_id, wanted_entry_id, issue_id, offered_by_user_id, receiving_user_id, copy_number_snapshot, condition_grade_snapshot, edition_specified_snapshot, wanted_issue_id_snapshot, wanted_edition_specified_snapshot) VALUES (?, ?, ?, ?, ?, 1, 'Z2', TRUE, issue_id, TRUE)")
            .bind(accepted).bind(wish).bind(fixture.issues[1]).bind(fixture.owner).bind(fixture.other)
            .execute(pool).await.unwrap();
        assert_eq!(wanted(1).await, Some(1));
        sqlx::query("DELETE FROM collection_entries WHERE user_id = ? AND status = 'wanted'")
            .bind(fixture.owner)
            .execute(pool)
            .await
            .unwrap();
        assert_eq!(wanted(1).await, None);

        // Deactivated accounts leave every figure; the other participant keeps the trade.
        sqlx::query("UPDATE users SET account_state = 'pending_deletion' WHERE id = ?")
            .bind(fixture.other)
            .execute(pool)
            .await
            .unwrap();
        assert_eq!(series(1).await, Some(1));
        assert_eq!(traders().await, [(fixture.owner, 1)]);
        sqlx::query("UPDATE series SET active = FALSE WHERE id = ?")
            .bind(fixture.series)
            .execute(pool)
            .await
            .unwrap();
        assert_eq!(series(1).await, None);
        fixture.finish().await;
    }

    #[tokio::test]
    async fn statistics_are_cached_but_names_follow_the_current_visibility() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let uri = "/api/v1/community/statistics";
        for user in [fixture.owner, fixture.other, fixture.admin] {
            insert_entry(&fixture, user, 0, 1, "owned").await;
            insert_entry(&fixture, user, 1, 1, "wanted").await;
        }
        for _ in 0..3 {
            insert_trade(&fixture, "completed", 0).await;
        }
        let (status, first) = get(&fixture, uri).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            first["rules"],
            json!({
                "refresh_minutes": 15, "trade_window_days": 90,
                "minimum_members": 3, "ranking_limit": 10
            })
        );
        let entry = |list: &Value, key: &str, expected: &Value| {
            list.as_array()
                .unwrap()
                .iter()
                .find(|entry| entry[key] == *expected)
                .cloned()
        };
        let series = entry(
            &first["popular_series"],
            "series_slug",
            &json!(fixture.slug),
        );
        assert_eq!(series.unwrap()["collector_count"], 3);
        let issue = entry(
            &first["wanted_issues"],
            "issue_id",
            &json!(fixture.issues[1]),
        )
        .unwrap();
        assert_eq!(issue["title"], "Transfer issue 2");
        assert_eq!(issue["member_count"], 3);

        // Private members appear without any identity.
        assert!(!first.to_string().contains("Transfer o"));
        let anonymous = entry(&first["active_traders"], "trade_count", &json!(3)).unwrap();
        assert_eq!(anonymous["member"], Value::Null);
        assert_eq!(anonymous.as_object().unwrap().len(), 3);

        set_visibility(&fixture, fixture.owner, true, false).await;
        insert_trade(&fixture, "completed", 0).await;
        let public = json!({
            "id": fixture.owner, "display_name": "Transfer owner", "avatar_url": null
        });
        let (_, second) = get(&fixture, uri).await;
        assert_eq!(second["generated_at"], first["generated_at"]);
        let owner = entry(&second["active_traders"], "member", &public).unwrap();
        assert_eq!(owner["trade_count"], 3);

        set_visibility(&fixture, fixture.owner, false, false).await;
        let (_, third) = get(&fixture, uri).await;
        assert!(entry(&third["active_traders"], "member", &public).is_none());

        // The next request after the interval calculates again.
        fixture
            .state
            .inner
            .community_statistics
            .0
            .lock()
            .await
            .as_mut()
            .unwrap()
            .0 = Instant::now();
        let (_, refreshed) = get(&fixture, uri).await;
        assert!(entry(&refreshed["active_traders"], "trade_count", &json!(4)).is_some());

        // Without any active trader there is nobody to name.
        let nobody = community::find_public_traders(&fixture.state.inner.pool, &[]).await;
        assert!(nobody.unwrap().is_empty());
        fixture.finish().await;
    }
}
