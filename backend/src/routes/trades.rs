use axum::Json;
#[cfg(test)]
use axum::Router;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;

use super::AppState;
use crate::auth::middleware::{AdminUser, AuthUser};
use crate::db::trades;
use crate::error::AppError;
use crate::models::trade_matching::{
    CreateTradeProposalRequest, OneSidedTrades, PageParams, PaginatedMatchesResponse,
    PaginatedTradesResponse, TradeMatchResponse, TradePageParams, TradeResponse,
};
use crate::models::trade_ratings::RateTradeRequest;
use crate::models::trades::{
    BulkWantedRequest, BulkWantedResponse, PaginatedTradeOffersResponse,
    PaginatedWantedCandidatesResponse, PaginatedWantedResponse, TradeListQueryParams,
    TradeOfferResponse, WantedCandidateEditionParams, WantedCandidateResponse, WantedEntryResponse,
    normalize_bulk_issue_ids,
};
use crate::services::transaction_retry::retry_transaction;
use crate::services::{
    trade_matching as matching_service, trade_ratings as rating_service, trades as trade_service,
};

#[cfg(test)]
#[allow(dead_code)]
pub fn router() -> Router<AppState> {
    openapi_router().into()
}

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(list_trade_offers))
        .routes(utoipa_axum::routes!(list_wanted_entries))
        .routes(utoipa_axum::routes!(list_wanted_candidates))
        .routes(utoipa_axum::routes!(add_wanted_entries))
        .routes(utoipa_axum::routes!(delete_wanted_entry))
        .routes(utoipa_axum::routes!(list_matches))
        .routes(utoipa_axum::routes!(get_match))
        .routes(utoipa_axum::routes!(create_trade_proposal))
        .routes(utoipa_axum::routes!(list_open_trades))
        .routes(utoipa_axum::routes!(get_trade))
        .routes(utoipa_axum::routes!(accept_trade))
        .routes(utoipa_axum::routes!(cancel_trade))
        .routes(utoipa_axum::routes!(complete_trade))
        .routes(utoipa_axum::routes!(rate_trade, withdraw_trade_rating))
        .routes(utoipa_axum::routes!(list_one_sided_trades))
        .routes(utoipa_axum::routes!(cancel_one_sided_trade))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/matches",
    operation_id = "trades_list_matches",
    tag = "trades",
    summary = "List matches",
    description = "List matches. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(PageParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedMatchesResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_matches(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(params): Query<PageParams>,
) -> Result<Json<PaginatedMatchesResponse>, AppError> {
    Ok(Json(
        matching_service::list_matches(&state.inner.pool, auth.user_id, &params).await?,
    ))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/matches/{match_id}",
    operation_id = "trades_get_match",
    tag = "trades",
    summary = "Get match",
    description = "Get match. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(("match_id" = u32, Path, description = "match id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = TradeMatchResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_match(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(match_id): Path<u32>,
) -> Result<Json<TradeMatchResponse>, AppError> {
    Ok(Json(
        matching_service::get_match(&state.inner.pool, auth.user_id, match_id).await?,
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/me/matches/{match_id}/proposals",
    operation_id = "trades_create_trade_proposal",
    tag = "trades",
    summary = "Create trade proposal",
    description = "Create trade proposal. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(("match_id" = u32, Path, description = "match id", minimum = 1)),
    request_body = CreateTradeProposalRequest,
    responses(
        (status = 201, description = "Successful operation", body = TradeResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn create_trade_proposal(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(match_id): Path<u32>,
    Json(body): Json<CreateTradeProposalRequest>,
) -> Result<(StatusCode, Json<TradeResponse>), AppError> {
    let trade =
        trade_service::create_proposal(&state.inner.pool, auth.user_id, match_id, &body).await?;
    Ok((StatusCode::CREATED, Json(trade)))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/trades",
    operation_id = "trades_list_open_trades",
    tag = "trades",
    summary = "List open trades",
    description = "List open trades. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(TradePageParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedTradesResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_open_trades(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(params): Query<TradePageParams>,
) -> Result<Json<PaginatedTradesResponse>, AppError> {
    Ok(Json(
        trade_service::list_trades(&state.inner.pool, auth.user_id, &params).await?,
    ))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/trades/{trade_id}",
    operation_id = "trades_get_trade",
    tag = "trades",
    summary = "Get trade",
    description = "Get trade. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(("trade_id" = u32, Path, description = "trade id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = TradeResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_trade(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(trade_id): Path<u32>,
) -> Result<Json<TradeResponse>, AppError> {
    Ok(Json(
        trade_service::get_trade(&state.inner.pool, auth.user_id, trade_id).await?,
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/me/trades/{trade_id}/accept",
    operation_id = "trades_accept_trade",
    tag = "trades",
    summary = "Accept trade",
    description = "Accept trade. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(("trade_id" = u32, Path, description = "trade id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = TradeResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn accept_trade(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(trade_id): Path<u32>,
) -> Result<Json<TradeResponse>, AppError> {
    Ok(Json(
        trade_service::accept_trade(&state.inner.pool, auth.user_id, trade_id).await?,
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/me/trades/{trade_id}/cancel",
    operation_id = "trades_cancel_trade",
    tag = "trades",
    summary = "Cancel trade",
    description = "Cancel a proposed or accepted trade. Once a participant has confirmed the receipt, neither side can cancel it any more; an administrator can still end it. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(("trade_id" = u32, Path, description = "trade id", minimum = 1)),
    responses(
        (status = 204, description = "Successful operation"),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn cancel_trade(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(trade_id): Path<u32>,
) -> Result<StatusCode, AppError> {
    trade_service::cancel_trade(&state.inner.pool, auth.user_id, trade_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/me/trades/{trade_id}/complete",
    operation_id = "trades_complete_trade",
    tag = "trades",
    summary = "Complete trade",
    description = "Record this participant's completion confirmation. Only the second confirmation transfers both directions atomically; retries never transfer twice. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(("trade_id" = u32, Path, description = "trade id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = TradeResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn complete_trade(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(trade_id): Path<u32>,
) -> Result<Json<TradeResponse>, AppError> {
    let result = trade_service::complete_trade(&state.inner.pool, auth.user_id, trade_id).await?;
    for storage_key in result.photo_storage_keys {
        if let Err(error) = crate::services::media::process_deletion_key(
            &state.inner.pool,
            &state.inner.media_storage,
            &storage_key,
        )
        .await
        {
            tracing::warn!(
                trade_id,
                error = %error,
                "Transferred collection photo deletion queued for retry"
            );
        }
    }
    Ok(Json(result.trade))
}

#[utoipa::path(
    put,
    path = "/api/v1/me/trades/{trade_id}/rating",
    operation_id = "trades_rate_trade",
    tag = "trades",
    summary = "Rate trade partner",
    description = "Create or change the caller's own rating of the other participant. Rating is optional and only possible for a completed trade. The rated account follows from the trade and cannot be chosen, so nobody can rate themselves or an uninvolved member. Each participant has at most one rating per trade.",
    security(("accessCookie" = [])),
    params(("trade_id" = u32, Path, description = "trade id", minimum = 1)),
    request_body = RateTradeRequest,
    responses(
        (status = 200, description = "Successful operation", body = TradeResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "The trade is not completed, the other account was deleted or an administrator removed the rating", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn rate_trade(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(trade_id): Path<u32>,
    Json(rating): Json<RateTradeRequest>,
) -> Result<Json<TradeResponse>, AppError> {
    rating_service::rate_partner(&state.inner.pool, auth.user_id, trade_id, rating).await?;
    Ok(Json(
        trade_service::get_trade(&state.inner.pool, auth.user_id, trade_id).await?,
    ))
}

#[utoipa::path(
    delete,
    path = "/api/v1/me/trades/{trade_id}/rating",
    operation_id = "trades_withdraw_trade_rating",
    tag = "trades",
    summary = "Withdraw trade rating",
    description = "Remove the caller's own rating of the other participant. A rating received from the other participant is not affected. Repeating the request is harmless.",
    security(("accessCookie" = [])),
    params(("trade_id" = u32, Path, description = "trade id", minimum = 1)),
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
async fn withdraw_trade_rating(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(trade_id): Path<u32>,
) -> Result<StatusCode, AppError> {
    rating_service::withdraw_rating(&state.inner.pool, auth.user_id, trade_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    get,
    path = "/api/v1/me/trade-offers",
    operation_id = "trades_list_trade_offers",
    tag = "trades",
    summary = "List trade offers",
    description = "List trade offers. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(TradeListQueryParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedTradeOffersResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_trade_offers(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(params): Query<TradeListQueryParams>,
) -> Result<Json<PaginatedTradeOffersResponse>, AppError> {
    params.validate().map_err(AppError::BadRequest)?;

    let total =
        trades::count_trade_list_entries(&state.inner.pool, auth.user_id, "duplicate", &params)
            .await?;
    let rows =
        trades::find_trade_list_entries(&state.inner.pool, auth.user_id, "duplicate", &params)
            .await?;
    let data = rows
        .iter()
        .map(TradeOfferResponse::try_from)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|message| AppError::InternalError(anyhow::anyhow!(message)))?;

    Ok(Json(PaginatedTradeOffersResponse {
        data,
        page: params.page(),
        per_page: params.per_page(),
        total,
    }))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/wanted",
    operation_id = "trades_list_wanted_entries",
    tag = "trades",
    summary = "List wanted entries",
    description = "List wanted entries. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(TradeListQueryParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedWantedResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_wanted_entries(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(params): Query<TradeListQueryParams>,
) -> Result<Json<PaginatedWantedResponse>, AppError> {
    params.validate().map_err(AppError::BadRequest)?;

    let total =
        trades::count_trade_list_entries(&state.inner.pool, auth.user_id, "wanted", &params)
            .await?;
    let rows =
        trades::find_trade_list_entries(&state.inner.pool, auth.user_id, "wanted", &params).await?;

    Ok(Json(PaginatedWantedResponse {
        data: rows.iter().map(WantedEntryResponse::from).collect(),
        page: params.page(),
        per_page: params.per_page(),
        total,
    }))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/wanted/candidates",
    operation_id = "trades_list_wanted_candidates",
    tag = "trades",
    summary = "List wanted candidates",
    description = "List wanted candidates. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(TradeListQueryParams, WantedCandidateEditionParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedWantedCandidatesResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_wanted_candidates(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(params): Query<TradeListQueryParams>,
    Query(WantedCandidateEditionParams { edition }): Query<WantedCandidateEditionParams>,
) -> Result<Json<PaginatedWantedCandidatesResponse>, AppError> {
    params.validate().map_err(AppError::BadRequest)?;
    let Some(series_slug) = params.series_slug() else {
        return Err(AppError::BadRequest(
            "series_slug is required for wanted candidates".to_string(),
        ));
    };
    let pool = &state.inner.pool;
    let edition = edition.as_deref();
    if let Some(edition) = edition {
        super::series::find_edition_id(pool, series_slug, edition).await?;
    }

    let total = trades::count_wanted_candidates(pool, auth.user_id, &params, edition).await?;
    let rows = trades::find_wanted_candidates(pool, auth.user_id, &params, edition).await?;

    Ok(Json(PaginatedWantedCandidatesResponse {
        data: rows.iter().map(WantedCandidateResponse::from).collect(),
        page: params.page(),
        per_page: params.per_page(),
        total,
    }))
}

#[utoipa::path(
    post,
    path = "/api/v1/me/wanted/bulk",
    operation_id = "trades_add_wanted_entries",
    tag = "trades",
    summary = "Add wanted entries",
    description = "Add wanted entries. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    request_body = BulkWantedRequest,
    responses(
        (status = 200, description = "Successful operation", body = BulkWantedResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn add_wanted_entries(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(body): Json<BulkWantedRequest>,
) -> Result<Json<BulkWantedResponse>, AppError> {
    let issue_ids = normalize_bulk_issue_ids(&body.issue_ids).map_err(AppError::BadRequest)?;
    let mut transaction = state.inner.pool.begin().await?;
    crate::db::trade_matching::lock_reconciliation_users_for_issues(
        &mut transaction,
        auth.user_id,
        &issue_ids,
    )
    .await?;
    let result = trades::add_wanted_entries_in_transaction(
        &mut transaction,
        auth.user_id,
        &issue_ids,
        body.edition_specified,
    )
    .await?;
    if !result.created.is_empty() {
        crate::db::trade_matching::reconcile_user_matches(&mut transaction, auth.user_id).await?;
    }
    transaction.commit().await?;
    Ok(Json(result))
}

#[utoipa::path(
    delete,
    path = "/api/v1/me/wanted/{entry_id}",
    operation_id = "trades_delete_wanted_entry",
    tag = "trades",
    summary = "Delete wanted entry",
    description = "Delete wanted entry. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(("entry_id" = u32, Path, description = "entry id", minimum = 1)),
    responses(
        (status = 204, description = "Successful operation"),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn delete_wanted_entry(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(entry_id): Path<u32>,
) -> Result<StatusCode, AppError> {
    if entry_id == 0 {
        return Err(wanted_entry_not_found());
    }

    let photo_storage_keys = retry_transaction("delete wanted entry", || {
        delete_wanted_entry_once(&state.inner.pool, auth.user_id, entry_id)
    })
    .await?;

    for storage_key in photo_storage_keys {
        if let Err(error) = crate::services::media::process_deletion_key(
            &state.inner.pool,
            &state.inner.media_storage,
            &storage_key,
        )
        .await
        {
            tracing::warn!(entry_id, error = %error, "Wanted photo deletion queued for retry");
        }
    }

    Ok(StatusCode::NO_CONTENT)
}

/// Returns the storage keys of the photos whose files have to be deleted after the commit.
async fn delete_wanted_entry_once(
    pool: &sqlx::MySqlPool,
    user_id: u32,
    entry_id: u32,
) -> Result<Vec<String>, AppError> {
    let wanted = crate::db::collection::find_entry_by_id_and_user(pool, entry_id, user_id).await?;
    if wanted.as_ref().is_none_or(|entry| entry.status != "wanted") {
        return Err(wanted_entry_not_found());
    }
    let mut transaction = pool.begin().await?;
    matching_service::prepare_entry_mutation_in_transaction(
        &mut transaction,
        user_id,
        entry_id,
        None,
    )
    .await?;
    let photo_storage_keys =
        crate::db::media::enqueue_entry_photo_deletions(&mut transaction, entry_id, user_id)
            .await?;
    if !trades::delete_wanted_entry_on_connection(&mut transaction, user_id, entry_id).await? {
        return Err(wanted_entry_not_found());
    }
    crate::db::trade_matching::reconcile_user_matches(&mut transaction, user_id).await?;
    transaction.commit().await?;
    Ok(photo_storage_keys)
}

fn wanted_entry_not_found() -> AppError {
    AppError::NotFound("Wanted entry not found".to_string())
}

#[utoipa::path(
    get,
    path = "/api/v1/admin/trades",
    operation_id = "trades_list_one_sided",
    tag = "admin",
    summary = "List one-sided trades",
    description = "Accepted trades in which only one member has confirmed the receipt, the oldest confirmation first. The members can no longer cancel them. At most 100 trades are returned, without their messages; total counts all of them. Requires the Admin role.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "One-sided trades", body = OneSidedTrades),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_one_sided_trades(
    _admin: AdminUser,
    State(state): State<AppState>,
) -> Result<Json<OneSidedTrades>, AppError> {
    Ok(Json(
        trade_service::list_one_sided(&state.inner.pool).await?,
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/trades/{id}/cancel",
    operation_id = "trades_cancel_one_sided",
    tag = "admin",
    summary = "End one-sided trade",
    description = "Cancel an accepted trade in which only one member has confirmed the receipt. The collections of both members stay unchanged, their copies are free again and both are notified. A retry succeeds without effect. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "trade id", minimum = 1)),
    responses(
        (status = 204, description = "Trade ended"),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Trade not found", body = crate::openapi::ApiError),
        (status = 409, description = "The trade is not accepted or does not have exactly one confirmation", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn cancel_one_sided_trade(
    _admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
) -> Result<StatusCode, AppError> {
    trade_service::cancel_one_sided(&state.inner.pool, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};

    use axum::body::{Body, to_bytes};
    use axum::http::{Method, Request, header};
    use axum::response::IntoResponse;
    use lilly_importer_core::adapter::AdapterRegistry;
    use serde_json::{Value, json};
    use sqlx::MySqlPool;
    use sqlx::mysql::MySqlPoolOptions;
    use tower::ServiceExt;

    use super::*;
    use crate::auth::jwt;
    use crate::db::test_fixtures::insert_issue;
    use crate::routes::AppStateInner;
    use crate::services::email::EmailService;
    use crate::services::import_scheduler::ImportSchedulerConfig;
    use crate::services::transfer_tests::{Fixture, value};

    const TEST_JWT_SECRET: &str = "trade-route-test-secret";

    #[test]
    fn wanted_not_found_response_is_generic() {
        let response = wanted_entry_not_found().into_response();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn trade_routes_reject_unauthenticated_requests() {
        let app = test_router(lazy_pool(), PathBuf::from("/tmp/lilly-trade-route-tests"));
        let requests = [
            request(Method::GET, "/api/v1/me/trade-offers", "", None),
            request(Method::GET, "/api/v1/me/wanted", "", None),
            request(
                Method::GET,
                "/api/v1/me/wanted/candidates?series_slug=test",
                "",
                None,
            ),
            request(
                Method::POST,
                "/api/v1/me/wanted/bulk",
                r#"{"issue_ids":[1]}"#,
                None,
            ),
            request(Method::DELETE, "/api/v1/me/wanted/1", "", None),
            request(Method::GET, "/api/v1/me/matches", "", None),
            request(Method::GET, "/api/v1/me/matches/1", "", None),
            request(
                Method::POST,
                "/api/v1/me/matches/1/proposals",
                r#"{"offered_entry_ids":[1],"requested_entry_ids":[2]}"#,
                None,
            ),
            request(Method::GET, "/api/v1/me/trades", "", None),
            request(Method::GET, "/api/v1/me/trades/1", "", None),
            request(Method::POST, "/api/v1/me/trades/1/accept", "", None),
            request(Method::POST, "/api/v1/me/trades/1/cancel", "", None),
            request(Method::POST, "/api/v1/me/trades/1/complete", "", None),
        ];

        for request in requests {
            let response = app
                .clone()
                .oneshot(request)
                .await
                .expect("trade route request must complete");
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        }
    }

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn trade_routes_validate_query_path_and_json_extractors() {
        let app = test_router(lazy_pool(), PathBuf::from("/tmp/lilly-trade-route-tests"));
        let long_search = "a".repeat(201);
        let long_slug = "s".repeat(101);

        let invalid_requests = [
            request(
                Method::GET,
                &format!("/api/v1/me/trade-offers?q={long_search}"),
                "",
                Some(1),
            ),
            request(
                Method::GET,
                &format!("/api/v1/me/wanted?series_slug={long_slug}"),
                "",
                Some(1),
            ),
            request(Method::GET, "/api/v1/me/wanted/candidates", "", Some(1)),
            request(
                Method::GET,
                "/api/v1/me/wanted/candidates?series_slug=%20",
                "",
                Some(1),
            ),
            request(
                Method::POST,
                "/api/v1/me/wanted/bulk",
                r#"{"issue_ids":[]}"#,
                Some(1),
            ),
            request(
                Method::POST,
                "/api/v1/me/wanted/bulk",
                r#"{"issue_ids":[0]}"#,
                Some(1),
            ),
            request(
                Method::POST,
                "/api/v1/me/wanted/bulk",
                &json!({ "issue_ids": (1..=101).collect::<Vec<u32>>() }).to_string(),
                Some(1),
            ),
            request(Method::POST, "/api/v1/me/wanted/bulk", "{", Some(1)),
            request(
                Method::DELETE,
                "/api/v1/me/wanted/not-a-number",
                "",
                Some(1),
            ),
            request(Method::GET, "/api/v1/me/matches/not-a-number", "", Some(1)),
            request(
                Method::POST,
                "/api/v1/me/matches/1/proposals",
                r#"{"offered_entry_ids":[],"requested_entry_ids":[2]}"#,
                Some(1),
            ),
            request(
                Method::POST,
                "/api/v1/me/matches/1/proposals",
                r#"{"offered_entry_ids":[1],"requested_entry_ids":[0]}"#,
                Some(1),
            ),
            request(Method::GET, "/api/v1/me/trades/not-a-number", "", Some(1)),
            request(Method::GET, "/api/v1/me/trades?scope=all", "", Some(1)),
            request(
                Method::POST,
                "/api/v1/me/trades/not-a-number/accept",
                "",
                Some(1),
            ),
            request(
                Method::POST,
                "/api/v1/me/trades/not-a-number/complete",
                "",
                Some(1),
            ),
        ];

        for request in invalid_requests {
            let response = app
                .clone()
                .oneshot(request)
                .await
                .expect("invalid trade route request must complete");
            assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        }

        let zero_delete = app
            .oneshot(request(Method::DELETE, "/api/v1/me/wanted/0", "", Some(1)))
            .await
            .expect("zero ID delete request must complete");
        assert_eq!(zero_delete.status(), StatusCode::NOT_FOUND);
        assert_eq!(
            response_json(zero_delete).await,
            json!({ "error": "Wanted entry not found", "code": "not_found" })
        );
    }

    /// LILLY is trade-only (TA-006): unknown fields such as prices are accepted for
    /// compatibility, but they are neither stored nor returned.
    #[tokio::test]
    async fn monetary_fields_are_ignored_along_the_whole_trade_workflow() {
        const MARKER: &str = "MONETARY-MARKER";
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let call = async |user: u32, method: &str, uri: &str, body: Option<Value>| {
            let content_type = body.as_ref().map(|_| "application/json");
            let body = body.map_or_else(Body::empty, |mut body| {
                for field in ["price", "currency", "payment_method", "minimum_bid"] {
                    body[field] = json!(MARKER);
                }
                Body::from(body.to_string())
            });
            let response = fixture
                .request(Some(user), method, uri, body, false, content_type)
                .await;
            let status = response.status();
            let answer = value(response).await;
            assert!(status.is_success(), "{method} {uri}: {status} {answer}");
            for unwanted in [MARKER, "price", "currency", "payment", "bid"] {
                assert!(!answer.to_string().contains(unwanted), "{method} {uri}");
            }
            answer
        };
        let (owner, other) = (fixture.owner, fixture.other);
        let collection = "/api/v1/me/collection";
        for (user, issue) in [(owner, 0), (other, 1)] {
            let offer = json!({
                "issue_id": fixture.issues[issue], "status": "duplicate", "condition_grade": "Z1"
            });
            let entry = call(user, "POST", collection, Some(offer)).await;
            let uri = format!("{collection}/{}", entry["id"]);
            call(user, "PATCH", &uri, Some(json!({ "notes": "Notiz" }))).await;
            let wish = json!({ "issue_ids": [fixture.issues[1 - issue]] });
            call(user, "POST", "/api/v1/me/wanted/bulk", Some(wish)).await;
        }

        let matches = call(owner, "GET", "/api/v1/me/matches", None).await;
        let found = &matches["data"][0];
        let proposal = json!({
            "offered_entry_ids": [found["my_offers"][0]["entry_id"]],
            "requested_entry_ids": [found["partner_offers"][0]["entry_id"]]
        });
        let uri = format!("/api/v1/me/matches/{}/proposals", found["id"]);
        let trade = call(owner, "POST", &uri, Some(proposal)).await;
        let thread = format!("/api/v1/me/messages/{}", trade["thread_id"]);
        let message = json!({
            "client_message_id": "00000000-0000-4000-8000-000000000001", "content": "Hallo"
        });
        call(owner, "POST", &thread, Some(message)).await;
        let inbox = call(owner, "GET", &thread, None).await;
        assert_eq!(inbox["trade_id"], trade["id"]);

        let trade = format!("/api/v1/me/trades/{}", trade["id"]);
        for uri in [
            collection,
            "/api/v1/me/trade-offers",
            "/api/v1/me/wanted",
            &trade,
        ] {
            call(owner, "GET", uri, None).await;
        }
        fixture.finish().await;
    }

    #[tokio::test]
    async fn admin_lists_and_ends_a_trade_with_one_confirmation() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let trade = inserted_id(
            &sqlx::query(
                "INSERT INTO trades (initiator_id, responder_id, status, accepted_at)
                 VALUES (?, ?, 'accepted', NOW())",
            )
            .bind(fixture.owner)
            .bind(fixture.other)
            .execute(pool)
            .await
            .unwrap(),
        );
        sqlx::query("INSERT INTO trade_completion_confirmations (trade_id, user_id) VALUES (?, ?)")
            .bind(trade)
            .bind(fixture.owner)
            .execute(pool)
            .await
            .unwrap();
        let call = async |method: &str, uri: &str| {
            fixture
                .request(Some(fixture.admin), method, uri, Body::empty(), false, None)
                .await
        };
        let listed = async || {
            let response = call("GET", "/api/v1/admin/trades").await;
            assert_eq!(response.status(), StatusCode::OK);
            let mut trades = value(response).await["trades"].take();
            let trades = trades.as_array_mut().unwrap();
            trades.retain(|listed| listed["id"] == trade);
            trades.pop()
        };

        let shown = listed().await.expect("the trade must be listed");
        assert_eq!(shown["confirmed_by"], "Transfer owner");
        assert_eq!(shown["waiting_for"], "Transfer other");

        let uri = format!("/api/v1/admin/trades/{trade}/cancel");
        assert_eq!(call("POST", &uri).await.status(), StatusCode::NO_CONTENT);
        assert_eq!(listed().await, None);
        let unknown = format!("/api/v1/admin/trades/{}/cancel", u32::MAX);
        assert_eq!(call("POST", &unknown).await.status(), StatusCode::NOT_FOUND);

        fixture.finish().await;
    }

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn trade_route_contracts_work_against_mariadb() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .max_connections(5)
            .connect(&database_url)
            .await
            .expect("test database must be reachable");
        crate::db::migrate_test_database(&pool)
            .await
            .expect("test migrations must succeed");

        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock must be after Unix epoch")
            .as_nanos();
        let owner_id = insert_user(&pool, &format!("route-owner-{suffix}@example.test")).await;
        let other_id = insert_user(&pool, &format!("route-other-{suffix}@example.test")).await;
        let series_id = insert_series(&pool, &format!("route-test-{suffix}")).await;
        let offer_issue_id = insert_issue(&pool, series_id, 1, "Route Offer").await;
        let wanted_issue_id = insert_issue(&pool, series_id, 2, "Route Wanted").await;
        let missing_issue_id = insert_issue(&pool, series_id, 3, "Route Missing").await;
        let owned_issue_id = insert_issue(&pool, series_id, 4, "Route Owned").await;
        let foreign_issue_id = insert_issue(&pool, series_id, 5, "Foreign Wanted").await;
        let offer_entry_id =
            insert_entry(&pool, owner_id, offer_issue_id, "duplicate", Some("Z2")).await;
        let wanted_entry_id = insert_entry(&pool, owner_id, wanted_issue_id, "wanted", None).await;
        let owned_entry_id =
            insert_entry(&pool, owner_id, owned_issue_id, "owned", Some("Z1")).await;
        let foreign_wanted_id =
            insert_entry(&pool, other_id, foreign_issue_id, "wanted", None).await;
        let media_root = std::env::temp_dir().join(format!("lilly-trade-route-{suffix}"));
        let wanted_storage_key = format!("{suffix:032x}.jpg");
        let wanted_photo_path = media_root.join("user-photos").join(&wanted_storage_key);
        tokio::fs::create_dir_all(wanted_photo_path.parent().unwrap())
            .await
            .expect("photo fixture directory must be created");
        tokio::fs::write(&wanted_photo_path, b"legacy wanted photo")
            .await
            .expect("photo fixture must be written");
        sqlx::query(
            "INSERT INTO collection_photos \
             (entry_id, storage_key, media_type, byte_size, width, height, sort_order) \
             VALUES (?, ?, 'image/jpeg', 19, 1, 1, 0)",
        )
        .bind(wanted_entry_id)
        .bind(&wanted_storage_key)
        .execute(&pool)
        .await
        .expect("wanted photo fixture must be inserted");
        let app = test_router(pool.clone(), media_root.clone());

        let offers = app
            .clone()
            .oneshot(request(
                Method::GET,
                "/api/v1/me/trade-offers",
                "",
                Some(owner_id),
            ))
            .await
            .expect("offers request must complete");
        assert_eq!(offers.status(), StatusCode::OK);
        let offers = response_json(offers).await;
        assert_eq!(offers["total"], 1);
        assert_eq!(offers["data"][0]["entry_id"], offer_entry_id);

        let wanted = app
            .clone()
            .oneshot(request(
                Method::GET,
                "/api/v1/me/wanted",
                "",
                Some(owner_id),
            ))
            .await
            .expect("wanted request must complete");
        assert_eq!(wanted.status(), StatusCode::OK);
        let wanted = response_json(wanted).await;
        assert_eq!(wanted["total"], 1);
        assert_eq!(wanted["data"][0]["condition_grade"], Value::Null);

        let candidates = app
            .clone()
            .oneshot(request(
                Method::GET,
                &format!("/api/v1/me/wanted/candidates?series_slug=route-test-{suffix}"),
                "",
                Some(owner_id),
            ))
            .await
            .expect("candidate request must complete");
        assert_eq!(candidates.status(), StatusCode::OK);
        let candidates = response_json(candidates).await;
        assert_eq!(candidates["total"], 3);
        assert!(candidates["data"].as_array().is_some_and(|items| {
            items.iter().any(|item| {
                item["issue_id"] == wanted_issue_id && item["wanted_entry_id"] == wanted_entry_id
            })
        }));

        let bulk = app
            .clone()
            .oneshot(request(
                Method::POST,
                "/api/v1/me/wanted/bulk",
                &json!({ "issue_ids": [missing_issue_id, wanted_issue_id, owned_issue_id] })
                    .to_string(),
                Some(owner_id),
            ))
            .await
            .expect("bulk request must complete");
        assert_eq!(bulk.status(), StatusCode::OK);
        let bulk = response_json(bulk).await;
        assert_eq!(bulk["created"][0]["issue_id"], missing_issue_id);
        assert_eq!(bulk["unchanged"][0]["issue_id"], wanted_issue_id);
        assert_eq!(bulk["rejected"][0]["issue_id"], owned_issue_id);
        assert_eq!(bulk["rejected"][0]["reason"], "already_owned");

        for protected_entry_id in [foreign_wanted_id, owned_entry_id] {
            let response = app
                .clone()
                .oneshot(request(
                    Method::DELETE,
                    &format!("/api/v1/me/wanted/{protected_entry_id}"),
                    "",
                    Some(owner_id),
                ))
                .await
                .expect("protected delete request must complete");
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
        }
        assert_eq!(entry_count(&pool, foreign_wanted_id).await, 1);
        assert_eq!(entry_count(&pool, owned_entry_id).await, 1);

        let deleted = app
            .oneshot(request(
                Method::DELETE,
                &format!("/api/v1/me/wanted/{wanted_entry_id}"),
                "",
                Some(owner_id),
            ))
            .await
            .expect("own wanted delete request must complete");
        assert_eq!(deleted.status(), StatusCode::NO_CONTENT);
        assert_eq!(entry_count(&pool, wanted_entry_id).await, 0);
        assert!(!wanted_photo_path.exists());
        let deletion_processed = sqlx::query_scalar::<_, bool>(
            "SELECT processed_at IS NOT NULL FROM media_deletion_jobs WHERE storage_key = ?",
        )
        .bind(&wanted_storage_key)
        .fetch_one(&pool)
        .await
        .expect("wanted photo deletion job must exist");
        assert!(deletion_processed);

        sqlx::query("DELETE FROM users WHERE id IN (?, ?)")
            .bind(owner_id)
            .bind(other_id)
            .execute(&pool)
            .await
            .expect("user fixtures must be deleted");
        sqlx::query("DELETE FROM series WHERE id = ?")
            .bind(series_id)
            .execute(&pool)
            .await
            .expect("series fixture must be deleted");
        let _ = tokio::fs::remove_dir_all(media_root).await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn deleting_a_wish_survives_a_rolled_back_transaction() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        // Session variables survive the rollback and keep the fault away from other tests.
        let pool = MySqlPoolOptions::new()
            .max_connections(1)
            .connect(&database_url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let owner = insert_user(&pool, &format!("wish-retry-{suffix}@example.test")).await;
        cleanup.defer("DELETE FROM users WHERE id = ?", &[owner]);
        let series = insert_series(&pool, &format!("wish-retry-{suffix}")).await;
        cleanup.defer("DELETE FROM series WHERE id = ?", &[series]);
        let issue = insert_issue(&pool, series, 1, "Wish Retry").await;
        let wish = insert_entry(&pool, owner, issue, "wanted", None).await;
        cleanup.defer("DROP TRIGGER IF EXISTS lilly_test_wish_retry", &[]);
        sqlx::query("DROP TRIGGER IF EXISTS lilly_test_wish_retry")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query(
            "CREATE TRIGGER lilly_test_wish_retry AFTER DELETE ON collection_entries FOR EACH ROW
             BEGIN
               IF @lilly_wish_remaining > 0 THEN
                 SET @lilly_wish_remaining = @lilly_wish_remaining - 1;
                 SIGNAL SQLSTATE 'HY000' SET MYSQL_ERRNO = 1020, MESSAGE_TEXT = 'Injected change';
               END IF;
             END",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query("SET @lilly_wish_remaining = 1")
            .execute(&pool)
            .await
            .unwrap();

        let deleted = test_router(pool.clone(), std::env::temp_dir().join("lilly-wish-retry"))
            .oneshot(request(
                Method::DELETE,
                &format!("/api/v1/me/wanted/{wish}"),
                "",
                Some(owner),
            ))
            .await
            .unwrap();
        assert_eq!(deleted.status(), StatusCode::NO_CONTENT);
        assert_eq!(entry_count(&pool, wish).await, 0);
        let remaining: i64 = sqlx::query_scalar("SELECT @lilly_wish_remaining")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(remaining, 0);

        cleanup.finish().await.unwrap();
    }

    fn lazy_pool() -> MySqlPool {
        MySqlPoolOptions::new()
            .connect_lazy("mysql://test:test@localhost/test")
            .expect("lazy test pool URL must be valid")
    }

    fn test_router(pool: MySqlPool, media_root: PathBuf) -> Router {
        let media_storage = crate::services::media::MediaStorage::new(&media_root);
        let erasure_ledger =
            crate::services::account_erasure::ErasureLedger::new(media_root.join("erasure-ledger"));
        router().with_state(AppState {
            inner: Arc::new(AppStateInner {
                pool,
                jwt_secret: TEST_JWT_SECRET.to_string(),
                jwt_access_expiry: 900,
                jwt_refresh_expiry: 2_592_000,
                password_reset_ttl_seconds: 3_600,
                email_service: EmailService::Log {
                    from: "test@lilly.app".to_string(),
                },
                app_base_url: "http://localhost".to_string(),
                cookie_secure: false,
                oauth_service: crate::services::oauth::OAuthService::disabled(),
                privacy_policy_version: "test-v1".to_string(),
                setup_warnings: Vec::new(),
                adapter_registry: AdapterRegistry::new(),
                media_path: media_root,
                media_url_prefix: "/media".to_string(),
                photo_upload_config: crate::config::PhotoUploadConfig::default(),
                media_storage,
                erasure_ledger,
                import_scheduler_config: ImportSchedulerConfig {
                    enabled: false,
                    schedule: "0 10 6 * * Sat *".to_string(),
                    timezone: "Europe/Berlin".to_string(),
                    adapters: Vec::new(),
                },
                transfer_config: crate::services::data_transfer::TransferConfig::for_tests(),
                request_security: crate::services::rate_limit::RequestSecurity::for_tests(),
                community_statistics: crate::services::community::StatisticsCache::default(),
                passkeys: None,
            }),
        })
    }

    fn request(method: Method, uri: &str, body: &str, user_id: Option<u32>) -> Request<Body> {
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(user_id) = user_id {
            let token = jwt::create_token(user_id, "Route Tester", "user", TEST_JWT_SECRET, 3_600)
                .expect("test access token must be created");
            builder = builder.header(header::COOKIE, format!("access_token={token}"));
        }
        if !body.is_empty() {
            builder = builder.header(header::CONTENT_TYPE, "application/json");
        }
        builder
            .body(Body::from(body.to_string()))
            .expect("test request must be valid")
    }

    async fn response_json(response: axum::response::Response) -> Value {
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("response body must be readable");
        serde_json::from_slice(&bytes).expect("response body must contain JSON")
    }

    async fn insert_user(pool: &MySqlPool, email: &str) -> u32 {
        inserted_id(
            &sqlx::query("INSERT INTO users (email, display_name) VALUES (?, 'Route Tester')")
                .bind(email)
                .execute(pool)
                .await
                .expect("user fixture must be inserted"),
        )
    }

    async fn insert_series(pool: &MySqlPool, slug: &str) -> u32 {
        inserted_id(
            &sqlx::query("INSERT INTO series (name, slug, active) VALUES (?, ?, TRUE)")
                .bind(format!("Route Test {slug}"))
                .bind(slug)
                .execute(pool)
                .await
                .expect("series fixture must be inserted"),
        )
    }

    async fn insert_entry(
        pool: &MySqlPool,
        user_id: u32,
        issue_id: u32,
        status: &str,
        condition: Option<&str>,
    ) -> u32 {
        inserted_id(
            &sqlx::query(
                "INSERT INTO collection_entries
                    (user_id, issue_id, copy_number, condition_grade, status)
                 VALUES (?, ?, 1, ?, ?)",
            )
            .bind(user_id)
            .bind(issue_id)
            .bind(condition)
            .bind(status)
            .execute(pool)
            .await
            .expect("collection fixture must be inserted"),
        )
    }

    fn inserted_id(result: &sqlx::mysql::MySqlQueryResult) -> u32 {
        result
            .last_insert_id()
            .try_into()
            .expect("fixture ID must fit into u32")
    }

    async fn entry_count(pool: &MySqlPool, entry_id: u32) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM collection_entries WHERE id = ?")
            .bind(entry_id)
            .fetch_one(pool)
            .await
            .expect("collection fixture must count")
    }
}
