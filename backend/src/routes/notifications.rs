use axum::Json;
#[cfg(test)]
use axum::Router;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;

use super::AppState;
use crate::auth::middleware::AuthUser;
use crate::db::notifications;
use crate::error::AppError;
use crate::models::notifications::{
    NotificationQueryParams, NotificationResponse, PaginatedNotificationsResponse,
    UnreadCountResponse,
};

#[cfg(test)]
#[allow(dead_code)]
pub fn router() -> Router<AppState> {
    openapi_router().into()
}

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(list_notifications))
        .routes(utoipa_axum::routes!(unread_count))
        .routes(utoipa_axum::routes!(mark_read))
        .routes(utoipa_axum::routes!(mark_all_read))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/notifications",
    operation_id = "notifications_list_notifications",
    tag = "notifications",
    summary = "List notifications",
    description = "List notifications. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(NotificationQueryParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedNotificationsResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_notifications(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(params): Query<NotificationQueryParams>,
) -> Result<Json<PaginatedNotificationsResponse>, AppError> {
    let pagination = params.pagination();
    let total =
        notifications::count_notifications(&state.inner.pool, auth.user_id, params.unread_only)
            .await?;
    let data = notifications::find_notifications(&state.inner.pool, auth.user_id, &params)
        .await?
        .into_iter()
        .map(NotificationResponse::from)
        .collect();
    Ok(Json(PaginatedNotificationsResponse {
        data,
        page: pagination.page(),
        per_page: pagination.per_page(),
        total,
    }))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/notifications/unread-count",
    operation_id = "notifications_unread_count",
    tag = "notifications",
    summary = "Unread count",
    description = "Unread count. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = UnreadCountResponse),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn unread_count(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Json<UnreadCountResponse>, AppError> {
    Ok(Json(UnreadCountResponse {
        unread_count: notifications::count_notifications(&state.inner.pool, auth.user_id, true)
            .await?,
    }))
}

#[utoipa::path(
    patch,
    path = "/api/v1/me/notifications/{notification_id}/read",
    operation_id = "notifications_mark_read",
    tag = "notifications",
    summary = "Mark read",
    description = "Mark read. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(("notification_id" = u32, Path, description = "notification id", minimum = 1)),
    responses(
        (status = 204, description = "Successful operation"),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn mark_read(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(notification_id): Path<u32>,
) -> Result<StatusCode, AppError> {
    if notification_id == 0
        || !notifications::mark_notification_read(&state.inner.pool, auth.user_id, notification_id)
            .await?
    {
        return Err(resource_not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/me/notifications/read-all",
    operation_id = "notifications_mark_all_read",
    tag = "notifications",
    summary = "Mark all read",
    description = "Mark all read. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    responses(
        (status = 204, description = "Successful operation"),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn mark_all_read(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<StatusCode, AppError> {
    notifications::mark_all_notifications_read(&state.inner.pool, auth.user_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn resource_not_found() -> AppError {
    AppError::NotFound("Resource not found".to_string())
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use serde_json::{Value, json};

    use super::*;
    use crate::services::transfer_tests::{Fixture, value};

    async fn list(fixture: &Fixture, query: &str) -> (StatusCode, Value) {
        let uri = format!("/api/v1/me/notifications{query}");
        let response = fixture
            .request(Some(fixture.owner), "GET", &uri, Body::empty(), false, None)
            .await;
        (response.status(), value(response).await)
    }

    #[tokio::test]
    async fn list_accepts_every_combination_of_query_parameters() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        // The newest notification comes first; the second and the fourth are read.
        let mut ids = Vec::new();
        for (user, read) in [
            (fixture.owner, false),
            (fixture.owner, true),
            (fixture.owner, false),
            (fixture.owner, true),
            (fixture.owner, false),
            (fixture.other, false),
        ] {
            let id = sqlx::query(
                "INSERT INTO notifications (user_id, kind, dedupe_key, payload, read_at)
                 VALUES (?, 'trade_match', ?, '{}', IF(?, CURRENT_TIMESTAMP, NULL))",
            )
            .bind(user)
            .bind(format!("notification-query-{}", ids.len()))
            .bind(read)
            .execute(&fixture.state.inner.pool)
            .await
            .unwrap()
            .last_insert_id();
            ids.push(id);
        }

        for (query, page, per_page, total, expected) in [
            ("", 1, 24, 5, vec![4, 3, 2, 1, 0]),
            ("?per_page=2", 1, 2, 5, vec![4, 3]),
            ("?page=2", 2, 24, 5, vec![]),
            ("?page=2&per_page=2", 2, 2, 5, vec![2, 1]),
            ("?unread_only=true", 1, 24, 3, vec![4, 2, 0]),
            ("?unread_only=false&per_page=1", 1, 1, 5, vec![4]),
            ("?page=2&per_page=2&unread_only=true", 2, 2, 3, vec![0]),
            ("?page=0&per_page=500", 1, 100, 5, vec![4, 3, 2, 1, 0]),
        ] {
            let (status, body) = list(&fixture, query).await;
            assert_eq!(status, StatusCode::OK, "{query}: {body}");
            let found: Vec<_> = body["data"]
                .as_array()
                .unwrap()
                .iter()
                .map(|notification| notification["id"].as_u64().unwrap())
                .collect();
            let expected: Vec<_> = expected
                .into_iter()
                .map(|index: usize| ids[index])
                .collect();
            assert_eq!(found, expected, "{query}");
            assert_eq!(
                json!([body["page"], body["per_page"], body["total"]]),
                json!([page, per_page, total]),
                "{query}"
            );
        }

        for query in [
            "?page=abc",
            "?page=-1",
            "?per_page=",
            "?per_page=4294967296",
            "?unread_only=1",
        ] {
            let (status, body) = list(&fixture, query).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{query}: {body}");
        }
    }
}
