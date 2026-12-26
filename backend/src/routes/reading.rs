use axum::Json;
use axum::extract::{Path, Query, State};
use chrono::{NaiveDate, Utc};

use super::AppState;
use crate::auth::middleware::AuthUser;
use crate::db::reading;
use crate::error::AppError;
use crate::models::reading::{
    IssueReadingStatusResponse, ReadIssuesQuery, ReadIssuesResponse, ReadingProgressResponse,
    ReadingStatus, UpdateReadingStatusRequest,
};

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(list_read_issues))
        .routes(utoipa_axum::routes!(
            get_reading_status,
            update_reading_status
        ))
        .routes(utoipa_axum::routes!(reading_progress))
}

/// Publication dates are calendar days in the publishers' time zone, matching the importers.
fn today() -> NaiveDate {
    Utc::now()
        .with_timezone(&chrono_tz::Europe::Berlin)
        .date_naive()
}

#[utoipa::path(
    get,
    path = "/api/v1/me/reading-status",
    operation_id = "reading_list_read_issues",
    tag = "reading",
    summary = "List read issues",
    description = "List the caller's read issues in active series. Reading status is private and independent of collection entries. Requires an active account.",
    security(("accessCookie" = [])),
    params(ReadIssuesQuery),
    responses(
        (status = 200, description = "Successful operation", body = ReadIssuesResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_read_issues(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(query): Query<ReadIssuesQuery>,
) -> Result<Json<ReadIssuesResponse>, AppError> {
    let read_issue_ids = reading::find_read_issue_ids(
        &state.inner.pool,
        auth.user_id,
        query.series_slug.as_deref(),
    )
    .await?;
    Ok(Json(ReadIssuesResponse { read_issue_ids }))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/reading-status/{issue_id}",
    operation_id = "reading_get_reading_status",
    tag = "reading",
    summary = "Get reading status",
    description = "Return the caller's private reading status of one issue in an active series. Requires an active account.",
    security(("accessCookie" = [])),
    params(("issue_id" = u32, Path, description = "issue id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = IssueReadingStatusResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_reading_status(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(issue_id): Path<u32>,
) -> Result<Json<IssueReadingStatusResponse>, AppError> {
    let series_id = active_series_id(&state, issue_id).await?;
    Ok(Json(
        build_status(&state, auth.user_id, issue_id, series_id).await?,
    ))
}

#[utoipa::path(
    put,
    path = "/api/v1/me/reading-status/{issue_id}",
    operation_id = "reading_update_reading_status",
    tag = "reading",
    summary = "Update reading status",
    description = "Mark one issue of an active series as read or unread for the caller. Repeating a request is harmless. Collection entries are neither required nor changed. Requires an active account.",
    security(("accessCookie" = [])),
    params(("issue_id" = u32, Path, description = "issue id", minimum = 1)),
    request_body = UpdateReadingStatusRequest,
    responses(
        (status = 200, description = "Successful operation", body = IssueReadingStatusResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn update_reading_status(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(issue_id): Path<u32>,
    Json(body): Json<UpdateReadingStatusRequest>,
) -> Result<Json<IssueReadingStatusResponse>, AppError> {
    let series_id = active_series_id(&state, issue_id).await?;
    match body.status {
        ReadingStatus::Read => {
            reading::mark_read(&state.inner.pool, auth.user_id, issue_id).await?;
        }
        ReadingStatus::Unread => {
            reading::mark_unread(&state.inner.pool, auth.user_id, issue_id).await?;
        }
    }
    Ok(Json(
        build_status(&state, auth.user_id, issue_id, series_id).await?,
    ))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/reading-progress",
    operation_id = "reading_reading_progress",
    tag = "reading",
    summary = "Reading progress",
    description = "Reading progress of every active series, separate from collection progress. Never part of public profiles. Requires an active account.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = ReadingProgressResponse),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn reading_progress(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Json<ReadingProgressResponse>, AppError> {
    let series =
        reading::find_series_progress(&state.inner.pool, auth.user_id, None, today()).await?;
    Ok(Json(ReadingProgressResponse { series }))
}

async fn active_series_id(state: &AppState, issue_id: u32) -> Result<u32, AppError> {
    reading::find_active_series_id(&state.inner.pool, issue_id)
        .await?
        .ok_or_else(|| issue_not_found(issue_id))
}

async fn build_status(
    state: &AppState,
    user_id: u32,
    issue_id: u32,
    series_id: u32,
) -> Result<IssueReadingStatusResponse, AppError> {
    let read_at = reading::find_read_at(&state.inner.pool, user_id, issue_id).await?;
    let series_progress =
        reading::find_series_progress(&state.inner.pool, user_id, Some(series_id), today())
            .await?
            .pop()
            .ok_or_else(|| issue_not_found(issue_id))?;
    Ok(IssueReadingStatusResponse {
        issue_id,
        status: if read_at.is_some() {
            ReadingStatus::Read
        } else {
            ReadingStatus::Unread
        },
        read_at,
        series_progress,
    })
}

fn issue_not_found(issue_id: u32) -> AppError {
    AppError::NotFound(format!("Issue {issue_id} not found"))
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::StatusCode;
    use chrono::Days;
    use serde_json::{Value, json};

    use super::*;
    use crate::services::transfer_tests::{Fixture, value};

    async fn call(
        fixture: &Fixture,
        user: Option<u32>,
        method: &str,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let content_type = body.as_ref().map(|_| "application/json");
        let body = body.map_or_else(Body::empty, |body| Body::from(body.to_string()));
        let response = fixture
            .request(user, method, uri, body, false, content_type)
            .await;
        (response.status(), value(response).await)
    }

    async fn set_status(
        fixture: &Fixture,
        user: u32,
        issue: u32,
        status: &str,
    ) -> (StatusCode, Value) {
        call(
            fixture,
            Some(user),
            "PUT",
            &format!("/api/v1/me/reading-status/{issue}"),
            Some(json!({ "status": status })),
        )
        .await
    }

    async fn read_issues(fixture: &Fixture, user: u32) -> Value {
        let uri = format!("/api/v1/me/reading-status?series_slug={}", fixture.slug);
        let (status, body) = call(fixture, Some(user), "GET", &uri, None).await;
        assert_eq!(status, StatusCode::OK);
        body["read_issue_ids"].clone()
    }

    async fn progress(fixture: &Fixture, user: u32) -> Option<Value> {
        let (status, body) = call(
            fixture,
            Some(user),
            "GET",
            "/api/v1/me/reading-progress",
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        body["series"]
            .as_array()
            .unwrap()
            .iter()
            .find(|series| series["series_id"] == fixture.series)
            .cloned()
    }

    async fn collection_count(fixture: &Fixture, user: u32) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM collection_entries WHERE user_id = ?")
            .bind(user)
            .fetch_one(&fixture.state.inner.pool)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn reading_status_is_private_idempotent_and_independent_of_the_collection() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let issue = fixture.issues[0];

        let (status, body) = set_status(&fixture, fixture.owner, issue, "read").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["status"], "read");
        assert_eq!(body["series_progress"]["read_count"], 1);
        assert_eq!(body["series_progress"]["published_count"], 4);
        assert_eq!(body["series_progress"]["progress_percent"], 25.0);
        assert_eq!(collection_count(&fixture, fixture.owner).await, 0);

        sqlx::query("UPDATE issue_reading_status SET read_at = '2020-01-02 03:04:05' WHERE user_id = ? AND issue_id = ?")
            .bind(fixture.owner).bind(issue).execute(pool).await.unwrap();
        let (_, repeated) = set_status(&fixture, fixture.owner, issue, "read").await;
        assert_eq!(repeated["read_at"], "2020-01-02T03:04:05");
        assert_eq!(repeated["series_progress"]["read_count"], 1);

        // Owning unread copies changes nothing; removing copies keeps the reading status.
        sqlx::query("INSERT INTO collection_entries (user_id, issue_id, copy_number, status, condition_grade) VALUES (?, ?, 1, 'owned', 'Z1'), (?, ?, 2, 'duplicate', 'Z2'), (?, ?, 1, 'owned', 'Z1')")
            .bind(fixture.owner).bind(issue).bind(fixture.owner).bind(issue)
            .bind(fixture.owner).bind(fixture.issues[1])
            .execute(pool).await.unwrap();
        assert_eq!(
            progress(&fixture, fixture.owner).await.unwrap()["read_count"],
            1
        );
        sqlx::query("DELETE FROM collection_entries WHERE user_id = ?")
            .bind(fixture.owner)
            .execute(pool)
            .await
            .unwrap();
        assert_eq!(read_issues(&fixture, fixture.owner).await, json!([issue]));

        // Another account neither sees nor changes the owner's status.
        assert_eq!(read_issues(&fixture, fixture.other).await, json!([]));
        let uri = format!("/api/v1/me/reading-status/{issue}");
        let (_, foreign) = call(&fixture, Some(fixture.other), "GET", &uri, None).await;
        assert_eq!(foreign["status"], "unread");
        assert_eq!(foreign["read_at"], Value::Null);
        assert_eq!(foreign["series_progress"]["read_count"], 0);
        let (status, _) = set_status(&fixture, fixture.other, issue, "unread").await;
        assert_eq!(status, StatusCode::OK);
        let (_, own) = call(&fixture, Some(fixture.owner), "GET", &uri, None).await;
        assert_eq!(own["status"], "read");

        let (_, cleared) = set_status(&fixture, fixture.owner, issue, "unread").await;
        assert_eq!(cleared["status"], "unread");
        assert_eq!(cleared["series_progress"]["progress_percent"], 0.0);
        assert_eq!(read_issues(&fixture, fixture.owner).await, json!([]));
        fixture.finish().await;
    }

    #[tokio::test]
    async fn invalid_and_unauthorised_requests_leave_the_status_unchanged() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let issue = fixture.issues[0];
        let uri = format!("/api/v1/me/reading-status/{issue}");
        set_status(&fixture, fixture.owner, issue, "read").await;

        for (method, uri, body) in [
            ("GET", "/api/v1/me/reading-status", None),
            ("GET", uri.as_str(), None),
            ("PUT", uri.as_str(), Some(json!({ "status": "unread" }))),
            ("GET", "/api/v1/me/reading-progress", None),
        ] {
            let (status, _) = call(&fixture, None, method, uri, body).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{method} {uri}");
        }
        // Serde reports null as malformed and other unsupported values as a wrong shape.
        for (body, expected) in [
            (
                json!({ "status": "owned" }),
                StatusCode::UNPROCESSABLE_ENTITY,
            ),
            (json!({}), StatusCode::UNPROCESSABLE_ENTITY),
            (json!({ "status": null }), StatusCode::BAD_REQUEST),
        ] {
            let (status, response) =
                call(&fixture, Some(fixture.owner), "PUT", &uri, Some(body)).await;
            assert_eq!(status, expected);
            assert!(response["error"].is_string());
        }
        let (status, _) = set_status(&fixture, fixture.owner, u32::MAX, "read").await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(read_issues(&fixture, fixture.owner).await, json!([issue]));
        fixture.finish().await;
    }

    #[tokio::test]
    async fn progress_counts_only_published_issues_of_active_series() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let tomorrow = today().checked_add_days(Days::new(1)).unwrap();
        // Issue 1 keeps an unknown date, issue 2 appears today, issue 3 tomorrow.
        for (issue, date) in [(fixture.issues[1], today()), (fixture.issues[2], tomorrow)] {
            sqlx::query("UPDATE issues SET published_at = ? WHERE id = ?")
                .bind(date)
                .bind(issue)
                .execute(pool)
                .await
                .unwrap();
        }
        for issue in &fixture.issues[..3] {
            set_status(&fixture, fixture.owner, *issue, "read").await;
        }
        let current = progress(&fixture, fixture.owner).await.unwrap();
        assert_eq!(current["read_count"], 2);
        assert_eq!(current["published_count"], 3);
        assert_eq!(
            progress(&fixture, fixture.other).await.unwrap()["read_count"],
            0
        );

        sqlx::query("UPDATE issues SET published_at = ? WHERE series_id = ?")
            .bind(tomorrow)
            .bind(fixture.series)
            .execute(pool)
            .await
            .unwrap();
        let unpublished = progress(&fixture, fixture.owner).await.unwrap();
        assert_eq!(unpublished["published_count"], 0);
        assert_eq!(unpublished["progress_percent"], Value::Null);

        // Hidden series disappear without losing the stored status.
        for (active, visible) in [(false, 0), (true, 3)] {
            sqlx::query("UPDATE series SET active = ? WHERE id = ?")
                .bind(active)
                .bind(fixture.series)
                .execute(pool)
                .await
                .unwrap();
            assert_eq!(progress(&fixture, fixture.owner).await.is_some(), active);
            let read = read_issues(&fixture, fixture.owner).await;
            assert_eq!(read.as_array().unwrap().len(), visible);
            let (status, _) = set_status(&fixture, fixture.owner, fixture.issues[0], "read").await;
            assert_eq!(status == StatusCode::OK, active);
        }
        fixture.finish().await;
    }

    #[tokio::test]
    async fn public_statistics_never_contain_reading_data() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        sqlx::query(
            "UPDATE users SET profile_public = TRUE, collection_public = TRUE WHERE id = ?",
        )
        .bind(fixture.owner)
        .execute(&fixture.state.inner.pool)
        .await
        .unwrap();
        set_status(&fixture, fixture.owner, fixture.issues[0], "read").await;
        let uri = format!("/api/v1/users/{}/collection/stats", fixture.owner);
        let (status, public) = call(&fixture, None, "GET", &uri, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(public["series_stats"], json!([]));
        assert!(!public.to_string().contains("read"));
        fixture.finish().await;
    }
}
