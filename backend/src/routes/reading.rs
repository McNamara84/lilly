use axum::Json;
use axum::extract::{Path, Query, State};
use chrono::{NaiveDate, Utc};

use super::AppState;
use crate::auth::middleware::AuthUser;
use crate::db::{novels, reading};
use crate::error::AppError;
use crate::models::reading::{
    NovelReadingStatusResponse, ReadNovelsQuery, ReadNovelsResponse, ReadingProgressResponse,
    ReadingStatus, UpdateReadingStatusRequest,
};

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(list_read_novels))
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
    operation_id = "reading_list_read_novels",
    tag = "reading",
    summary = "List read novels",
    description = "List the caller's read novels in active series. Every edition of a novel shares its status. Reading status is private and independent of collection entries. Requires an active account.",
    security(("accessCookie" = [])),
    params(ReadNovelsQuery),
    responses(
        (status = 200, description = "Successful operation", body = ReadNovelsResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_read_novels(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(query): Query<ReadNovelsQuery>,
) -> Result<Json<ReadNovelsResponse>, AppError> {
    let read_novel_ids = reading::find_read_novel_ids(
        &state.inner.pool,
        auth.user_id,
        query.series_slug.as_deref(),
    )
    .await?;
    Ok(Json(ReadNovelsResponse { read_novel_ids }))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/reading-status/{novel_id}",
    operation_id = "reading_get_reading_status",
    tag = "reading",
    summary = "Get reading status",
    description = "Return the caller's private reading status of one novel in an active series. Requires an active account.",
    security(("accessCookie" = [])),
    params(("novel_id" = u32, Path, description = "novel id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = NovelReadingStatusResponse),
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
    Path(novel_id): Path<u32>,
) -> Result<Json<NovelReadingStatusResponse>, AppError> {
    Ok(Json(build_status(&state, auth.user_id, novel_id).await?))
}

#[utoipa::path(
    put,
    path = "/api/v1/me/reading-status/{novel_id}",
    operation_id = "reading_update_reading_status",
    tag = "reading",
    summary = "Update reading status",
    description = "Mark one novel of an active series as read or unread for the caller, for all of its editions. Repeating a request is harmless. Collection entries are neither required nor changed. Requires an active account.",
    security(("accessCookie" = [])),
    params(("novel_id" = u32, Path, description = "novel id", minimum = 1)),
    request_body = UpdateReadingStatusRequest,
    responses(
        (status = 200, description = "Successful operation", body = NovelReadingStatusResponse),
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
    Path(novel_id): Path<u32>,
    Json(body): Json<UpdateReadingStatusRequest>,
) -> Result<Json<NovelReadingStatusResponse>, AppError> {
    if !novels::is_visible(&state.inner.pool, novel_id).await? {
        return Err(novel_not_found(novel_id));
    }
    match body.status {
        ReadingStatus::Read => {
            reading::mark_read(&state.inner.pool, auth.user_id, novel_id).await?;
        }
        ReadingStatus::Unread => {
            reading::mark_unread(&state.inner.pool, auth.user_id, novel_id).await?;
        }
    }
    Ok(Json(build_status(&state, auth.user_id, novel_id).await?))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/reading-progress",
    operation_id = "reading_reading_progress",
    tag = "reading",
    summary = "Reading progress",
    description = "Reading progress of every active series, separate from collection progress. It counts the novels of the main edition, whatever the edition they were read in. Never part of public profiles. Requires an active account.",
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

async fn build_status(
    state: &AppState,
    user_id: u32,
    novel_id: u32,
) -> Result<NovelReadingStatusResponse, AppError> {
    let read_at = reading::find_read_at(&state.inner.pool, user_id, novel_id).await?;
    let series_progress =
        reading::find_series_progress(&state.inner.pool, user_id, Some(novel_id), today()).await?;
    if series_progress.is_empty() {
        return Err(novel_not_found(novel_id));
    }
    Ok(NovelReadingStatusResponse {
        novel_id,
        status: if read_at.is_some() {
            ReadingStatus::Read
        } else {
            ReadingStatus::Unread
        },
        read_at,
        series_progress,
    })
}

fn novel_not_found(novel_id: u32) -> AppError {
    AppError::NotFound(format!("Novel {novel_id} not found"))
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
        novel: u32,
        status: &str,
    ) -> (StatusCode, Value) {
        call(
            fixture,
            Some(user),
            "PUT",
            &format!("/api/v1/me/reading-status/{novel}"),
            Some(json!({ "status": status })),
        )
        .await
    }

    async fn read_novels(fixture: &Fixture, user: u32) -> Value {
        let uri = format!("/api/v1/me/reading-status?series_slug={}", fixture.slug);
        let (status, body) = call(fixture, Some(user), "GET", &uri, None).await;
        assert_eq!(status, StatusCode::OK);
        body["read_novel_ids"].clone()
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
        let novel = fixture.novels[0];

        let (status, body) = set_status(&fixture, fixture.owner, novel, "read").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["status"], "read");
        assert_eq!(body["series_progress"][0]["read_count"], 1);
        assert_eq!(body["series_progress"][0]["published_count"], 4);
        assert_eq!(body["series_progress"][0]["progress_percent"], 25.0);
        assert_eq!(collection_count(&fixture, fixture.owner).await, 0);

        sqlx::query("UPDATE novel_reading_status SET read_at = '2020-01-02 03:04:05' WHERE user_id = ? AND novel_id = ?")
            .bind(fixture.owner).bind(novel).execute(pool).await.unwrap();
        let (_, repeated) = set_status(&fixture, fixture.owner, novel, "read").await;
        assert_eq!(repeated["read_at"], "2020-01-02T03:04:05");
        assert_eq!(repeated["series_progress"][0]["read_count"], 1);

        let issue = fixture.issues[0];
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
        assert_eq!(read_novels(&fixture, fixture.owner).await, json!([novel]));

        // Another account neither sees nor changes the owner's status.
        assert_eq!(read_novels(&fixture, fixture.other).await, json!([]));
        let uri = format!("/api/v1/me/reading-status/{novel}");
        let (_, foreign) = call(&fixture, Some(fixture.other), "GET", &uri, None).await;
        assert_eq!(foreign["status"], "unread");
        assert_eq!(foreign["read_at"], Value::Null);
        assert_eq!(foreign["series_progress"][0]["read_count"], 0);
        let (status, _) = set_status(&fixture, fixture.other, novel, "unread").await;
        assert_eq!(status, StatusCode::OK);
        let (_, own) = call(&fixture, Some(fixture.owner), "GET", &uri, None).await;
        assert_eq!(own["status"], "read");

        let (_, cleared) = set_status(&fixture, fixture.owner, novel, "unread").await;
        assert_eq!(cleared["status"], "unread");
        assert_eq!(cleared["series_progress"][0]["progress_percent"], 0.0);
        assert_eq!(read_novels(&fixture, fixture.owner).await, json!([]));
        fixture.finish().await;
    }

    #[tokio::test]
    async fn a_novel_is_read_in_every_edition_and_counts_for_the_main_edition() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let owner = fixture.owner;
        let second = fixture.add_second_edition().await;
        let double = fixture.novels_of_issue(second.issues[1]).await;

        // Reading the first story of the double issue leaves the issue itself unread.
        let (_, saved) = set_status(&fixture, owner, double[0], "read").await;
        assert_eq!(saved["novel_id"], double[0]);
        assert_eq!(read_novels(&fixture, owner).await, json!([double[0]]));
        let (_, saved) = set_status(&fixture, owner, double[1], "read").await;
        assert_eq!(read_novels(&fixture, owner).await, json!(double));
        let counts = |progress: &Value| {
            (
                progress["read_count"].as_u64().unwrap(),
                progress["published_count"].as_u64().unwrap(),
            )
        };
        assert_eq!(counts(&saved["series_progress"][0]), (2, 4));

        // A story that the main edition lacks can be read, but does not change the progress.
        let (status, saved) = set_status(&fixture, owner, second.own_novel, "read").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(counts(&saved["series_progress"][0]), (2, 4));
        fixture.set_edition_active(second.id, false).await;
        assert_eq!(read_novels(&fixture, owner).await, json!(double));
        let uri = format!("/api/v1/me/reading-status/{}", second.own_novel);
        let (status, _) = call(&fixture, Some(owner), "GET", &uri, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = set_status(&fixture, owner, second.own_novel, "unread").await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        fixture.set_edition_active(second.id, true).await;
        assert_eq!(
            read_novels(&fixture, owner).await,
            json!([double[0], double[1], second.own_novel])
        );

        // Another series that reprints the story counts it as well.
        let slug = format!("{}-other", fixture.slug);
        let series: u32 =
            sqlx::query("INSERT INTO series (name, slug, active) VALUES (?, ?, TRUE)")
                .bind(&slug)
                .bind(&slug)
                .execute(pool)
                .await
                .unwrap()
                .last_insert_id()
                .try_into()
                .unwrap();
        let edition = crate::db::editions::find_main_edition_id(pool, series)
            .await
            .unwrap();
        let issue =
            crate::db::test_fixtures::insert_empty_issue(pool, series, edition, 1, "Reprint")
                .await
                .unwrap();
        crate::db::test_fixtures::add_novels(pool, issue, &[double[0]]).await;
        let uri = format!("/api/v1/me/reading-status/{}", double[0]);
        let (_, shared) = call(&fixture, Some(owner), "GET", &uri, None).await;
        let shared = shared["series_progress"].as_array().unwrap();
        assert_eq!(
            shared.iter().map(counts).collect::<Vec<_>>(),
            [(2, 4), (1, 1)]
        );
        sqlx::query("DELETE FROM series WHERE id = ?")
            .bind(series)
            .execute(pool)
            .await
            .unwrap();
        fixture.finish().await;
    }

    #[tokio::test]
    async fn invalid_and_unauthorised_requests_leave_the_status_unchanged() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let novel = fixture.novels[0];
        let uri = format!("/api/v1/me/reading-status/{novel}");
        set_status(&fixture, fixture.owner, novel, "read").await;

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
        assert_eq!(read_novels(&fixture, fixture.owner).await, json!([novel]));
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
        for novel in &fixture.novels[..3] {
            set_status(&fixture, fixture.owner, *novel, "read").await;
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
            let read = read_novels(&fixture, fixture.owner).await;
            assert_eq!(read.as_array().unwrap().len(), visible);
            let (status, _) = set_status(&fixture, fixture.owner, fixture.novels[0], "read").await;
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
        set_status(&fixture, fixture.owner, fixture.novels[0], "read").await;
        let uri = format!("/api/v1/users/{}/collection/stats", fixture.owner);
        let (status, public) = call(&fixture, None, "GET", &uri, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(public["series_stats"], json!([]));
        assert!(!public.to_string().contains("read"));
        fixture.finish().await;
    }
}
