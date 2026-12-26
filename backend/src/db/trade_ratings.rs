use std::collections::HashMap;

use sqlx::{MySql, MySqlConnection, MySqlPool, QueryBuilder};

use crate::models::trade_ratings::{
    RateTradeRequest, RatingSummary, RatingSummaryRow, TradeRatingRow,
};

/// Lock the rated account, so that its deactivation cannot overlap with storing a rating.
pub async fn lock_active_user(
    connection: &mut MySqlConnection,
    user_id: u32,
) -> Result<bool, sqlx::Error> {
    Ok(sqlx::query_scalar::<_, u32>(
        "SELECT id FROM users WHERE id = ? AND account_state = 'active' LOCK IN SHARE MODE",
    )
    .bind(user_id)
    .fetch_optional(connection)
    .await?
    .is_some())
}

/// Create or replace the single rating of one participant for one trade.
pub async fn save_rating(
    connection: &mut MySqlConnection,
    trade_id: u32,
    rater_id: u32,
    rated_user_id: u32,
    rating: RateTradeRequest,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO trade_ratings
             (trade_id, rated_user_id, rater_id, reliability, condition_accuracy)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE reliability = VALUES(reliability),
             condition_accuracy = VALUES(condition_accuracy)",
    )
    .bind(trade_id)
    .bind(rated_user_id)
    .bind(rater_id)
    .bind(rating.reliability)
    .bind(rating.condition_accuracy)
    .execute(connection)
    .await?;
    Ok(())
}

pub async fn delete_rating(
    pool: &MySqlPool,
    trade_id: u32,
    rater_id: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM trade_ratings WHERE trade_id = ? AND rater_id = ?")
        .bind(trade_id)
        .bind(rater_id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn find_for_trades(
    pool: &MySqlPool,
    trade_ids: &[u32],
) -> Result<Vec<TradeRatingRow>, sqlx::Error> {
    if trade_ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut query = QueryBuilder::<MySql>::new(
        "SELECT trade_id, rated_user_id, reliability, condition_accuracy, updated_at
         FROM trade_ratings WHERE trade_id IN (",
    );
    let mut separated = query.separated(", ");
    for trade_id in trade_ids {
        separated.push_bind(trade_id);
    }
    separated.push_unseparated(") ORDER BY trade_id, rated_user_id");
    query.build_query_as().fetch_all(pool).await
}

/// Averages per member. Members without a rating are absent from the result.
pub async fn find_summaries(
    pool: &MySqlPool,
    user_ids: &[u32],
) -> Result<HashMap<u32, RatingSummary>, sqlx::Error> {
    if user_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let mut query = QueryBuilder::<MySql>::new(
        "SELECT r.rated_user_id AS user_id, COUNT(*) AS rating_count,
                CAST(AVG(r.reliability) AS DOUBLE) AS reliability_average,
                CAST(AVG(r.condition_accuracy) AS DOUBLE) AS condition_accuracy_average
         FROM trade_ratings r
         JOIN trades t ON t.id = r.trade_id AND t.status = 'completed'
         WHERE r.rated_user_id IN (",
    );
    let mut separated = query.separated(", ");
    for user_id in user_ids {
        separated.push_bind(user_id);
    }
    separated.push_unseparated(") GROUP BY r.rated_user_id");
    let rows: Vec<RatingSummaryRow> = query.build_query_as().fetch_all(pool).await?;
    Ok(rows
        .iter()
        .map(|row| (row.user_id, RatingSummary::from(row)))
        .collect())
}

pub async fn find_summary(pool: &MySqlPool, user_id: u32) -> Result<RatingSummary, sqlx::Error> {
    Ok(find_summaries(pool, &[user_id])
        .await?
        .remove(&user_id)
        .unwrap_or_default())
}
