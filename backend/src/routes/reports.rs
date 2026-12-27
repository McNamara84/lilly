//! Reports about comments and received trade ratings, and the decisions of administrators.

use axum::Json;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::StatusCode;

use super::AppState;
use crate::auth::middleware::{AdminUser, AuthUser};
use crate::error::AppError;
use crate::models::reports::{OpenReports, Outcome, ReportCommentRequest, ReportRatingRequest};
use crate::models::trade_matching::TradeResponse;
use crate::services::rate_limit::RateLimitPolicy;
use crate::services::{reports, trades};

/// Enough for the longest explanation in any encoding.
const MAX_BODY_BYTES: usize = 16 * 1024;

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(report_comment))
        .routes(utoipa_axum::routes!(report_received_rating))
        .routes(utoipa_axum::routes!(list_open_reports))
        .routes(utoipa_axum::routes!(remove_reported_content))
        .routes(utoipa_axum::routes!(dismiss_report))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
}

#[utoipa::path(
    post,
    path = "/api/v1/issue-comments/{id}/reports",
    operation_id = "reports_report_comment",
    tag = "reports",
    summary = "Report comment",
    description = "Ask the administrators to check a visible comment of another member. The comment stays visible until they decide, and the author never learns who reported it. Each member has at most one open report per comment.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "comment id", minimum = 1)),
    request_body = ReportCommentRequest,
    responses(
        (status = 204, description = "Report stored"),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "The comment belongs to the caller or the operation is forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "The caller's report is still open", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn report_comment(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<u32>,
    Json(request): Json<ReportCommentRequest>,
) -> Result<StatusCode, AppError> {
    // Typing errors do not use up the few attempts.
    reports::validate_note(request.note.as_deref())?;
    limit(&state, &auth).await?;
    reports::report_comment(&state.inner.pool, auth.user_id, id, &request).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/me/trades/{trade_id}/rating/reports",
    operation_id = "reports_report_received_rating",
    tag = "reports",
    summary = "Report received trade rating",
    description = "Ask the administrators to check the rating that the caller received for a trade. Only the rated member can do this. The rating keeps counting until they decide. Each rating has at most one open report.",
    security(("accessCookie" = [])),
    params(("trade_id" = u32, Path, description = "trade id", minimum = 1)),
    request_body = ReportRatingRequest,
    responses(
        (status = 200, description = "Report stored", body = TradeResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "The caller received no rating for this trade", body = crate::openapi::ApiError),
        (status = 409, description = "The caller's report is still open", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn report_received_rating(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(trade_id): Path<u32>,
    Json(request): Json<ReportRatingRequest>,
) -> Result<Json<TradeResponse>, AppError> {
    reports::validate_note(request.note.as_deref())?;
    limit(&state, &auth).await?;
    let pool = &state.inner.pool;
    reports::report_received_rating(pool, auth.user_id, trade_id, &request).await?;
    Ok(Json(trades::get_trade(pool, auth.user_id, trade_id).await?))
}

async fn limit(state: &AppState, auth: &AuthUser) -> Result<(), AppError> {
    state
        .inner
        .request_security
        .enforce_user(RateLimitPolicy::Report, auth.user_id)
        .await
}

#[utoipa::path(
    get,
    path = "/api/v1/admin/reports",
    operation_id = "reports_list_open",
    tag = "admin",
    summary = "List open reports",
    description = "List open reports about comments and trade ratings, oldest first and grouped by the reported content. Neither the reporting member of a comment nor the messages of a trade are part of the answer. At most 100 reports of each kind are listed; the total counts all. Requires the Admin role.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = OpenReports),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_open_reports(
    _admin: AdminUser,
    State(state): State<AppState>,
) -> Result<Json<OpenReports>, AppError> {
    Ok(Json(reports::list_open(&state.inner.pool).await?))
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/reports/{id}/remove-content",
    operation_id = "reports_remove_content",
    tag = "admin",
    summary = "Remove reported content",
    description = "Permanently delete the reported comment or trade rating and close all open reports about it. A removed rating no longer counts and cannot be given again. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "report id", minimum = 1)),
    responses(
        (status = 204, description = "Content removed"),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Report not found", body = crate::openapi::ApiError),
        (status = 409, description = "The report was already closed or the content no longer exists", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn remove_reported_content(
    admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
) -> Result<StatusCode, AppError> {
    reports::decide(&state.inner.pool, admin.0.user_id, id, Outcome::Removed).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/reports/{id}/dismiss",
    operation_id = "reports_dismiss",
    tag = "admin",
    summary = "Dismiss report",
    description = "Keep the reported content and close all open reports about it. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "report id", minimum = 1)),
    responses(
        (status = 204, description = "Reports closed"),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Report not found", body = crate::openapi::ApiError),
        (status = 409, description = "The report was already closed", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn dismiss_report(
    admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
) -> Result<StatusCode, AppError> {
    reports::decide(&state.inner.pool, admin.0.user_id, id, Outcome::Dismissed).await?;
    Ok(StatusCode::NO_CONTENT)
}
