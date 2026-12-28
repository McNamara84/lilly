use sqlx::{MySql, MySqlPool, QueryBuilder};

use crate::db::editions::{cover_columns, join_substitute_cover};
use crate::db::novels::preferred_issue_id;
use crate::models::community::{
    ActiveTraderRow, CollectorQueryParams, CollectorRow, CollectorSort, PopularSeriesRow,
    PublicTraderRow, StatisticsTotals, WantedIssueRow,
};

/// The rule for being listed. The direct links check the same columns in `db::profiles`.
const PUBLIC_COLLECTOR: &str = " FROM users u
     WHERE u.account_state = 'active' AND u.profile_public = TRUE AND u.collection_public = TRUE";

fn push_search(query: &mut QueryBuilder<MySql>, search: Option<&str>) {
    if let Some(search) = search {
        // LOCATE compares with the column collation and has no wildcard characters.
        query
            .push(" AND LOCATE(")
            .push_bind(search.to_string())
            .push(", u.display_name) > 0");
    }
}

pub async fn count_collectors(pool: &MySqlPool, search: Option<&str>) -> Result<u32, sqlx::Error> {
    let mut query = QueryBuilder::<MySql>::new("SELECT COUNT(*)");
    query.push(PUBLIC_COLLECTOR);
    push_search(&mut query, search);
    let count: i64 = query.build_query_scalar().fetch_one(pool).await?;
    Ok(u32::try_from(count).unwrap_or(u32::MAX))
}

pub async fn find_collectors(
    pool: &MySqlPool,
    params: &CollectorQueryParams,
    search: Option<&str>,
) -> Result<Vec<CollectorRow>, sqlx::Error> {
    let mut query = QueryBuilder::<MySql>::new(
        "SELECT u.id, u.display_name, u.avatar_path IS NOT NULL AS has_avatar, u.location,
                (SELECT COUNT(DISTINCT ce.issue_id)
                 FROM collection_entries ce
                 JOIN issues i ON i.id = ce.issue_id
                 JOIN editions e ON e.id = i.edition_id AND e.active
                 JOIN series s ON s.id = i.series_id AND s.active = TRUE
                 WHERE ce.user_id = u.id AND ce.status IN ('owned', 'duplicate')) AS issue_count",
    );
    query.push(PUBLIC_COLLECTOR);
    push_search(&mut query, search);
    query.push(match params.sort {
        CollectorSort::CollectionSize => " ORDER BY issue_count DESC, u.display_name, u.id",
        CollectorSort::DisplayName => " ORDER BY u.display_name, u.id",
    });
    query
        .push(" LIMIT ")
        .push_bind(params.per_page())
        .push(" OFFSET ")
        .push_bind(params.offset());
    query.build_query_as().fetch_all(pool).await
}

pub async fn statistics_totals(pool: &MySqlPool) -> Result<StatisticsTotals, sqlx::Error> {
    sqlx::query_as(
        "SELECT COUNT(DISTINCT ce.user_id) AS collectors, COUNT(*) AS copies,
                (SELECT COUNT(*) FROM trades WHERE status = 'completed') AS completed_trades
         FROM collection_entries ce
         JOIN users u ON u.id = ce.user_id AND u.account_state = 'active'
         JOIN issues i ON i.id = ce.issue_id
         JOIN editions e ON e.id = i.edition_id AND e.active
         JOIN series s ON s.id = i.series_id AND s.active = TRUE
         WHERE ce.status IN ('owned', 'duplicate')",
    )
    .fetch_one(pool)
    .await
}

pub async fn popular_series(
    pool: &MySqlPool,
    minimum_members: u32,
    limit: u32,
) -> Result<Vec<PopularSeriesRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT s.name AS series_name, s.slug AS series_slug,
                COUNT(DISTINCT ce.user_id) AS collector_count
         FROM collection_entries ce
         JOIN users u ON u.id = ce.user_id AND u.account_state = 'active'
         JOIN issues i ON i.id = ce.issue_id
         JOIN editions e ON e.id = i.edition_id AND e.active
         JOIN series s ON s.id = i.series_id AND s.active = TRUE
         WHERE ce.status IN ('owned', 'duplicate')
         GROUP BY s.id, s.name, s.slug
         HAVING collector_count >= ?
         ORDER BY collector_count DESC, s.name, s.id
         LIMIT ?",
    )
    .bind(minimum_members)
    .bind(limit)
    .fetch_all(pool)
    .await
}

/// Counts people per novel, no matter which edition they want. The issue whose page represents the
/// novel stands for it. Wanted entries reserved by an accepted trade are left out, like in shared
/// wanted lists.
///
/// The inner query has to keep its DISTINCT. Without it, `MariaDB` merges both queries and returns no
/// rows from the second execution of the prepared statement on (seen in 13.1).
pub async fn wanted_issues(
    pool: &MySqlPool,
    minimum_members: u32,
    limit: u32,
) -> Result<Vec<WantedIssueRow>, sqlx::Error> {
    sqlx::query_as(concat!(
        "SELECT i.id AS issue_id, i.issue_number, i.title, s.name AS series_name,
                s.slug AS series_slug, wanted.member_count, ",
        cover_columns!(),
        " FROM (
             SELECT wishes.issue_id, COUNT(*) AS member_count
             FROM (
                 SELECT DISTINCT ce.user_id, ",
        preferred_issue_id!("wanted_novels.novel_id"),
        " AS issue_id
                 FROM collection_entries ce
                 JOIN users u ON u.id = ce.user_id AND u.account_state = 'active'
                 JOIN issue_novels wanted_novels ON wanted_novels.issue_id = ce.issue_id
                 WHERE ce.status = 'wanted'
                   AND NOT EXISTS (
                       SELECT 1 FROM trade_items ti
                       JOIN trades t ON t.id = ti.trade_id AND t.status = 'accepted'
                       WHERE ti.wanted_entry_id = ce.id
                   )
             ) wishes
             GROUP BY wishes.issue_id
             HAVING member_count >= ?
         ) wanted
         JOIN issues i ON i.id = wanted.issue_id
         JOIN editions e ON e.id = i.edition_id AND e.active = TRUE
         JOIN series s ON s.id = i.series_id AND s.active = TRUE",
        join_substitute_cover!(),
        "ORDER BY wanted.member_count DESC, s.name, i.issue_number, i.id
         LIMIT ?"
    ))
    .bind(minimum_members)
    .bind(limit)
    .fetch_all(pool)
    .await
}

/// Erased participants have no user reference any more and drop out of the join.
pub async fn active_traders(
    pool: &MySqlPool,
    window_days: u32,
    limit: u32,
) -> Result<Vec<ActiveTraderRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT u.id AS user_id, COUNT(*) AS trade_count
         FROM (SELECT initiator_id AS user_id FROM trades
               WHERE status = 'completed' AND completed_at >= CURRENT_TIMESTAMP - INTERVAL ? DAY
               UNION ALL
               SELECT responder_id FROM trades
               WHERE status = 'completed' AND completed_at >= CURRENT_TIMESTAMP - INTERVAL ? DAY
              ) participation
         JOIN users u ON u.id = participation.user_id AND u.account_state = 'active'
         GROUP BY u.id
         ORDER BY trade_count DESC, u.id
         LIMIT ?",
    )
    .bind(window_days)
    .bind(window_days)
    .bind(limit)
    .fetch_all(pool)
    .await
}

/// Names of those members whose profile is public right now.
pub async fn find_public_traders(
    pool: &MySqlPool,
    user_ids: &[u32],
) -> Result<Vec<PublicTraderRow>, sqlx::Error> {
    if user_ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut query = QueryBuilder::<MySql>::new(
        "SELECT id, display_name, avatar_path IS NOT NULL AS has_avatar FROM users
         WHERE account_state = 'active' AND profile_public = TRUE AND id IN (",
    );
    let mut separated = query.separated(", ");
    for user_id in user_ids {
        separated.push_bind(user_id);
    }
    separated.push_unseparated(")");
    query.build_query_as().fetch_all(pool).await
}
