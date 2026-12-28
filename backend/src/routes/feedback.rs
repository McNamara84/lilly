//! HTTP endpoints for feedback to the administrators (UX-002).

use axum::Json;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{HeaderMap, StatusCode};

use super::AppState;
use crate::auth::middleware::{AdminUser, OptionalAuthUser};
use crate::error::AppError;
use crate::models::feedback::{FeedbackRequest, FeedbackResponse};
use crate::services::feedback;
use crate::services::rate_limit::{PeerAddress, RateLimitPolicy};

/// Enough for the longest message in any encoding.
const MAX_BODY_BYTES: usize = 64 * 1024;

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(submit))
        .routes(utoipa_axum::routes!(retry_delivery))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
}

#[utoipa::path(
    post,
    path = "/api/v1/feedback",
    operation_id = "feedback_submit",
    tag = "feedback",
    summary = "Send feedback",
    description = "Send a message to all active administrators by mail. Works with and without a session. The answer never tells who receives the message. Repeating a request with the same submission_id sends nothing twice.",
    security((), ("accessCookie" = [])),
    request_body = FeedbackRequest,
    responses(
        (status = 202, description = "Feedback accepted for delivery", body = FeedbackResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "A reply to the account needs a valid session", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError),
        (status = 503, description = "Feedback cannot be delivered right now", body = crate::openapi::ApiError)
    )
)]
async fn submit(
    State(state): State<AppState>,
    OptionalAuthUser(auth): OptionalAuthUser,
    headers: HeaderMap,
    peer: PeerAddress,
    Json(payload): Json<FeedbackRequest>,
) -> Result<(StatusCode, Json<FeedbackResponse>), AppError> {
    let accepted = || {
        let message = "Feedback accepted".to_string();
        (StatusCode::ACCEPTED, Json(FeedbackResponse { message }))
    };
    if payload.reply_to_account && auth.is_none() {
        return Err(AppError::SessionRequired(
            "The session ended before the feedback was sent".to_string(),
        ));
    }
    let is_automated = !payload.website.is_empty();
    // Typing errors do not use up the few attempts.
    let checked = feedback::validate(payload, auth.is_some())?;
    let security = &state.inner.request_security;
    match &auth {
        Some(auth) => {
            security
                .enforce_user(RateLimitPolicy::Feedback, auth.user_id)
                .await?;
        }
        None => {
            security
                .enforce_client(
                    RateLimitPolicy::Feedback,
                    &security.client_identity(&headers, peer.0),
                )
                .await?;
        }
    }
    if is_automated {
        // The same answer as for people, so nobody learns how to avoid the trap.
        tracing::info!("Automated feedback was discarded");
        return Ok(accepted());
    }
    if let Some(submission_id) =
        feedback::submit(&state.inner, &checked, auth.map(|auth| auth.user_id)).await?
    {
        feedback::deliver_in_background(state.inner.clone(), submission_id);
    }
    Ok(accepted())
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/feedback-deliveries/{id}/retry",
    operation_id = "feedback_retry_delivery",
    tag = "admin",
    summary = "Retry a failed feedback mail",
    description = "Queue a failed feedback mail again. Not possible once the content was erased. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "Delivery ID")),
    responses(
        (status = 204, description = "Successful operation"),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn retry_delivery(
    _admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
) -> Result<StatusCode, AppError> {
    feedback::retry(&state.inner, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
