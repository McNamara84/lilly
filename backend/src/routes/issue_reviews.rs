use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{StatusCode, header};
use axum::response::IntoResponse;

use super::AppState;
use crate::auth::middleware::{AdminUser, AuthUser, OptionalAuthUser};
use crate::error::AppError;
use crate::models::issue_reviews::{
    CommentPageParams, CreateCommentRequest, IssueCommentResponse, IssueRatingResponse,
    PaginatedCommentsResponse, RateIssueRequest, UpdateCommentRequest,
};
use crate::services::issue_reviews;

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(get_rating))
        .routes(utoipa_axum::routes!(rate_issue, withdraw_rating))
        .routes(utoipa_axum::routes!(list_comments, create_comment))
        .routes(utoipa_axum::routes!(update_comment, delete_comment))
        .routes(utoipa_axum::routes!(moderate_comment))
}

fn viewer_id(viewer: &OptionalAuthUser) -> Option<u32> {
    viewer.0.as_ref().map(|user| user.user_id)
}

#[utoipa::path(
    get,
    path = "/api/v1/issues/{id}/rating",
    operation_id = "issue_reviews_get_rating",
    tag = "issue-reviews",
    summary = "Get issue rating",
    description = "Return the average of the current star ratings, their number and, with a session, the caller's own rating. Only ratings of active accounts count. Issues of inactive series are not found.",
    security((), ("accessCookie" = [])),
    params(("id" = u32, Path, description = "issue id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = IssueRatingResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_rating(
    State(state): State<AppState>,
    viewer: OptionalAuthUser,
    Path(id): Path<u32>,
) -> Result<impl IntoResponse, AppError> {
    let rating = issue_reviews::get_rating(&state.inner.pool, id, viewer_id(&viewer)).await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(rating)))
}

#[utoipa::path(
    put,
    path = "/api/v1/me/issue-ratings/{id}",
    operation_id = "issue_reviews_rate_issue",
    tag = "issue-reviews",
    summary = "Rate issue",
    description = "Create or change the caller's own rating of an issue in an active series. Each member has at most one rating per issue, so rating again replaces it.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "issue id", minimum = 1)),
    request_body = RateIssueRequest,
    responses(
        (status = 200, description = "Successful operation", body = IssueRatingResponse),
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
async fn rate_issue(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<u32>,
    Json(rating): Json<RateIssueRequest>,
) -> Result<Json<IssueRatingResponse>, AppError> {
    issue_reviews::rate_issue(&state.inner.pool, auth.user_id, id, rating)
        .await
        .map(Json)
}

#[utoipa::path(
    delete,
    path = "/api/v1/me/issue-ratings/{id}",
    operation_id = "issue_reviews_withdraw_rating",
    tag = "issue-reviews",
    summary = "Withdraw issue rating",
    description = "Remove the caller's own rating of an issue and return the new average. Repeating the request is harmless.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "issue id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = IssueRatingResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn withdraw_rating(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<u32>,
) -> Result<Json<IssueRatingResponse>, AppError> {
    issue_reviews::withdraw_rating(&state.inner.pool, auth.user_id, id)
        .await
        .map(Json)
}

#[utoipa::path(
    get,
    path = "/api/v1/issues/{id}/comments",
    operation_id = "issue_reviews_list_comments",
    tag = "issue-reviews",
    summary = "List issue comments",
    description = "List the comments on an issue of an active series, newest first. The author is only named while the profile is public. Comments of deactivated accounts are left out.",
    security((), ("accessCookie" = [])),
    params(("id" = u32, Path, description = "issue id", minimum = 1), CommentPageParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedCommentsResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_comments(
    State(state): State<AppState>,
    viewer: OptionalAuthUser,
    Path(id): Path<u32>,
    Query(params): Query<CommentPageParams>,
) -> Result<impl IntoResponse, AppError> {
    let comments =
        issue_reviews::list_comments(&state.inner.pool, id, viewer_id(&viewer), &params).await?;
    // A visibility change must take effect with the next request.
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(comments)))
}

#[utoipa::path(
    post,
    path = "/api/v1/issues/{id}/comments",
    operation_id = "issue_reviews_create_comment",
    tag = "issue-reviews",
    summary = "Comment on issue",
    description = "Publish a plain text comment on an issue of an active series. Everyone can read it. Repeating a request with the same client_comment_id returns the existing comment with status 200.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "issue id", minimum = 1)),
    request_body = CreateCommentRequest,
    responses(
        (status = 201, description = "Comment created", body = IssueCommentResponse),
        (status = 200, description = "Comment already created by an earlier request", body = IssueCommentResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "The idempotency key belongs to a comment on another issue", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn create_comment(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<u32>,
    Json(request): Json<CreateCommentRequest>,
) -> Result<(StatusCode, Json<IssueCommentResponse>), AppError> {
    let (comment, created) =
        issue_reviews::create_comment(&state.inner.pool, auth.user_id, id, &request).await?;
    let status = if created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Json(comment)))
}

#[utoipa::path(
    put,
    path = "/api/v1/me/issue-comments/{id}",
    operation_id = "issue_reviews_update_comment",
    tag = "issue-reviews",
    summary = "Edit own comment",
    description = "Replace the text of one of the caller's own comments and mark it as edited. Comments of other members are not found.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "comment id", minimum = 1)),
    request_body = UpdateCommentRequest,
    responses(
        (status = 200, description = "Successful operation", body = IssueCommentResponse),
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
async fn update_comment(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<u32>,
    Json(request): Json<UpdateCommentRequest>,
) -> Result<Json<IssueCommentResponse>, AppError> {
    issue_reviews::update_comment(&state.inner.pool, auth.user_id, id, &request)
        .await
        .map(Json)
}

#[utoipa::path(
    delete,
    path = "/api/v1/me/issue-comments/{id}",
    operation_id = "issue_reviews_delete_comment",
    tag = "issue-reviews",
    summary = "Delete own comment",
    description = "Permanently delete one of the caller's own comments, also while its series is inactive. Comments of other members are not found.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "comment id", minimum = 1)),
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
async fn delete_comment(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<u32>,
) -> Result<StatusCode, AppError> {
    issue_reviews::delete_comment(&state.inner.pool, auth.user_id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    delete,
    path = "/api/v1/admin/issue-comments/{id}",
    operation_id = "issue_reviews_moderate_comment",
    tag = "issue-reviews",
    summary = "Remove comment as admin",
    description = "Permanently delete a comment of any member. Requires the admin role. The rating of the author is not affected.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "comment id", minimum = 1)),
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
async fn moderate_comment(
    admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
) -> Result<StatusCode, AppError> {
    issue_reviews::moderate_comment(&state.inner.pool, admin.0.user_id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
