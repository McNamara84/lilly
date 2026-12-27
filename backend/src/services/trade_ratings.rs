//! Optional partner ratings after a completed trade.
//!
//! The rated account always follows from the trade. A request can therefore never rate the
//! caller, a third party, or a member without a shared completed trade.

use sqlx::MySqlPool;

use crate::db::{trade_ratings, trade_workflow};
use crate::error::AppError;
use crate::models::trade_ratings::RateTradeRequest;
use crate::services::transaction_retry::retry_transaction;

pub async fn rate_partner(
    pool: &MySqlPool,
    user_id: u32,
    trade_id: u32,
    rating: RateTradeRequest,
) -> Result<(), AppError> {
    let rating = rating
        .validate()
        .map_err(|fields| AppError::Validation { fields })?;
    retry_transaction("rate trade partner", || {
        rate_partner_once(pool, user_id, trade_id, rating)
    })
    .await
}

async fn rate_partner_once(
    pool: &MySqlPool,
    user_id: u32,
    trade_id: u32,
    rating: RateTradeRequest,
) -> Result<(), AppError> {
    let mut transaction = pool.begin().await?;
    let trade = trade_workflow::lock_trade_for_participant(&mut transaction, trade_id, user_id)
        .await?
        .ok_or_else(trade_not_found)?;
    if trade.status != "completed" {
        return Err(AppError::ConflictWithCode {
            message: "Only completed trades can be rated".to_string(),
            code: "trade_not_completed".to_string(),
        });
    }
    let partner_id = if trade.initiator_id == Some(user_id) {
        trade.responder_id
    } else {
        trade.initiator_id
    };
    let active_partner = match partner_id {
        Some(partner_id)
            if trade_ratings::lock_active_user(&mut transaction, partner_id).await? =>
        {
            partner_id
        }
        _ => {
            return Err(AppError::ConflictWithCode {
                message: "The other account no longer exists".to_string(),
                code: "trade_partner_deleted".to_string(),
            });
        }
    };
    if trade_ratings::was_removed(&mut transaction, trade_id, active_partner).await? {
        return Err(AppError::ConflictWithCode {
            message: "An administrator removed the rating of this trade".to_string(),
            code: "trade_rating_removed".to_string(),
        });
    }
    trade_ratings::save_rating(&mut transaction, trade_id, user_id, active_partner, rating).await?;
    transaction.commit().await?;
    Ok(())
}

/// Withdraw the caller's own rating. Repeating the request is harmless.
pub async fn withdraw_rating(
    pool: &MySqlPool,
    user_id: u32,
    trade_id: u32,
) -> Result<(), AppError> {
    trade_workflow::find_trade_for_participant(pool, user_id, trade_id)
        .await?
        .ok_or_else(trade_not_found)?;
    trade_ratings::delete_rating(pool, trade_id, user_id).await?;
    Ok(())
}

fn trade_not_found() -> AppError {
    AppError::NotFound("Resource not found".to_string())
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::StatusCode;
    use serde_json::{Value, json};

    use crate::services::transfer_tests::{Fixture, value};

    async fn insert_trade(fixture: &Fixture, status: &str) -> u32 {
        let pool = &fixture.state.inner.pool;
        let trade = sqlx::query(
            "INSERT INTO trades (initiator_id, responder_id, status, completed_at)
             VALUES (?, ?, ?, IF(? = 'completed', CURRENT_TIMESTAMP, NULL))",
        )
        .bind(fixture.owner)
        .bind(fixture.other)
        .bind(status)
        .bind(status)
        .execute(pool)
        .await
        .unwrap()
        .last_insert_id();
        sqlx::query("INSERT INTO message_threads (trade_id) VALUES (?)")
            .bind(trade)
            .execute(pool)
            .await
            .unwrap();
        u32::try_from(trade).unwrap()
    }

    async fn call(
        fixture: &Fixture,
        user: u32,
        method: &str,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let content_type = body.is_some().then_some("application/json");
        let body = body.map_or_else(Body::empty, |body| Body::from(body.to_string()));
        let response = fixture
            .request(Some(user), method, uri, body, false, content_type)
            .await;
        let status = response.status();
        if status == StatusCode::NO_CONTENT {
            return (status, Value::Null);
        }
        (status, value(response).await)
    }

    fn scores(reliability: u8, condition_accuracy: u8) -> Value {
        json!({ "reliability": reliability, "condition_accuracy": condition_accuracy })
    }

    #[tokio::test]
    async fn each_participant_rates_the_other_once_after_completion() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let trade = insert_trade(&fixture, "completed").await;
        let trade_uri = format!("/api/v1/me/trades/{trade}");
        let uri = format!("{trade_uri}/rating");

        // Nothing is required: the completed trade is readable without any rating.
        let (_, unrated) = call(&fixture, fixture.owner, "GET", &trade_uri, None).await;
        assert_eq!(unrated["my_rating"], Value::Null);
        assert_eq!(unrated["received_rating"], Value::Null);
        assert_eq!(unrated["partner_rating_summary"]["count"], 0);

        let (status, rated) = call(&fixture, fixture.owner, "PUT", &uri, Some(scores(4, 2))).await;
        assert_eq!(status, StatusCode::OK, "{rated}");
        assert_eq!(rated["my_rating"]["reliability"], 4);
        assert_eq!(rated["my_rating"]["condition_accuracy"], 2);
        assert_eq!(rated["received_rating"], Value::Null);
        assert_eq!(
            rated["partner_rating_summary"],
            json!({ "count": 1, "reliability_average": 4.0, "condition_accuracy_average": 2.0 })
        );

        // Rating again changes the same rating instead of adding another one.
        let (_, changed) = call(&fixture, fixture.owner, "PUT", &uri, Some(scores(5, 3))).await;
        assert_eq!(changed["partner_rating_summary"]["count"], 1);
        assert_eq!(changed["my_rating"]["reliability"], 5);

        // The rated member sees the rating and can neither change nor remove it.
        let (_, partner) = call(&fixture, fixture.other, "GET", &trade_uri, None).await;
        assert_eq!(partner["received_rating"], changed["my_rating"]);
        assert_eq!(partner["my_rating"], Value::Null);
        let (status, partner) =
            call(&fixture, fixture.other, "PUT", &uri, Some(scores(1, 1))).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(partner["received_rating"], changed["my_rating"]);
        for _ in 0..2 {
            let (status, _) = call(&fixture, fixture.other, "DELETE", &uri, None).await;
            assert_eq!(status, StatusCode::NO_CONTENT);
        }
        let (_, partner) = call(&fixture, fixture.other, "GET", &trade_uri, None).await;
        assert_eq!(partner["my_rating"], Value::Null);
        assert_eq!(partner["received_rating"], changed["my_rating"]);
        assert_eq!(partner["partner_rating_summary"]["count"], 0);
        let (_, list) = call(
            &fixture,
            fixture.other,
            "GET",
            "/api/v1/me/trades?scope=closed",
            None,
        )
        .await;
        assert_eq!(list["data"][0]["received_rating"], changed["my_rating"]);
        fixture.finish().await;
    }

    #[tokio::test]
    async fn unfinished_foreign_and_invalid_ratings_are_rejected() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        for status in ["cancelled", "proposed", "accepted"] {
            let trade = insert_trade(&fixture, status).await;
            let uri = format!("/api/v1/me/trades/{trade}/rating");
            let (code, body) = call(&fixture, fixture.owner, "PUT", &uri, Some(scores(5, 5))).await;
            assert_eq!(code, StatusCode::CONFLICT, "{status}");
            assert_eq!(body["code"], "trade_not_completed");
        }
        let trade = insert_trade(&fixture, "completed").await;
        let uri = format!("/api/v1/me/trades/{trade}/rating");
        for method in ["PUT", "DELETE"] {
            let body = (method == "PUT").then(|| scores(5, 5));
            let (code, _) = call(&fixture, fixture.admin, method, &uri, body).await;
            assert_eq!(code, StatusCode::NOT_FOUND, "{method}");
        }
        let (code, body) = call(&fixture, fixture.owner, "PUT", &uri, Some(scores(0, 6))).await;
        assert_eq!(code, StatusCode::BAD_REQUEST);
        assert_eq!(body["fields"].as_object().unwrap().len(), 2);
        let (code, _) = call(
            &fixture,
            fixture.owner,
            "PUT",
            &uri,
            Some(json!({ "reliability": 5 })),
        )
        .await;
        assert_eq!(code, StatusCode::UNPROCESSABLE_ENTITY);
        let stored: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM trade_ratings WHERE trade_id = ?")
                .bind(trade)
                .fetch_one(&fixture.state.inner.pool)
                .await
                .unwrap();
        assert_eq!(stored, 0);

        sqlx::query("UPDATE users SET account_state = 'pending_deletion' WHERE id = ?")
            .bind(fixture.other)
            .execute(&fixture.state.inner.pool)
            .await
            .unwrap();
        let (code, body) = call(&fixture, fixture.owner, "PUT", &uri, Some(scores(5, 5))).await;
        assert_eq!(code, StatusCode::CONFLICT);
        assert_eq!(body["code"], "trade_partner_deleted");
        fixture.finish().await;
    }

    #[tokio::test]
    async fn averages_use_completed_trades_and_appear_with_the_member() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        for (reliability, condition) in [(5, 4), (4, 4), (4, 5)] {
            let trade = insert_trade(&fixture, "completed").await;
            let uri = format!("/api/v1/me/trades/{trade}/rating");
            let body = Some(scores(reliability, condition));
            let (status, _) = call(&fixture, fixture.owner, "PUT", &uri, body).await;
            assert_eq!(status, StatusCode::OK);
        }
        // A rating without a completed trade cannot be created; one in the table is ignored.
        let cancelled = insert_trade(&fixture, "cancelled").await;
        sqlx::query("INSERT INTO trade_ratings (trade_id, rated_user_id, rater_id, reliability, condition_accuracy) VALUES (?, ?, ?, 1, 1)")
            .bind(cancelled).bind(fixture.other).bind(fixture.owner).execute(pool).await.unwrap();
        let expected = json!({
            "count": 3, "reliability_average": 4.3, "condition_accuracy_average": 4.3
        });

        let (_, own) = call(&fixture, fixture.other, "GET", "/api/v1/me/profile", None).await;
        assert_eq!(own["rating_summary"], expected);
        sqlx::query(
            "UPDATE users SET profile_public = TRUE, collection_public = TRUE WHERE id = ?",
        )
        .bind(fixture.other)
        .execute(pool)
        .await
        .unwrap();
        let profile = format!("/api/v1/users/{}/profile", fixture.other);
        let (_, public) = call(&fixture, fixture.owner, "GET", &profile, None).await;
        assert_eq!(public["rating_summary"], expected);
        let (_, list) = call(
            &fixture,
            fixture.owner,
            "GET",
            "/api/v1/users?q=Transfer%20other&per_page=100",
            None,
        )
        .await;
        let listed = list["data"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["id"] == fixture.other)
            .unwrap();
        assert_eq!(listed["rating_summary"], expected);

        let (low, high) =
            crate::db::trade_matching::normalize_user_pair(fixture.owner, fixture.other).unwrap();
        let match_id = sqlx::query("INSERT INTO trade_matches (user_low_id, user_high_id, status, fingerprint) VALUES (?, ?, 'active', REPEAT('b', 64))")
            .bind(low).bind(high).execute(pool).await.unwrap().last_insert_id();
        let (_, matches) = call(&fixture, fixture.owner, "GET", "/api/v1/me/matches", None).await;
        assert_eq!(matches["data"][0]["partner_rating_summary"], expected);
        let uri = format!("/api/v1/me/matches/{match_id}");
        let (_, single) = call(&fixture, fixture.owner, "GET", &uri, None).await;
        assert_eq!(single["partner_rating_summary"], expected);
        fixture.finish().await;
    }
}
