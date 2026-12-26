use axum::Json;
use axum::extract::{Query, State};
use axum::http::header;
use axum::response::IntoResponse;

use super::AppState;
use crate::error::AppError;
use crate::models::community::{
    CollectorQueryParams, PaginatedCollectorsResponse, StatisticsResponse,
};
use crate::services::community;

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(list_collectors))
        .routes(utoipa_axum::routes!(get_statistics))
}

#[utoipa::path(
    get,
    path = "/api/v1/users",
    operation_id = "community_list_collectors",
    tag = "community",
    summary = "List public collectors",
    description = "Browse members whose profile and collection are both public. The conditions are those of the direct links, so a member disappears as soon as one of both becomes private or the account is deactivated. Email addresses, notes and photos are never included.",
    security(),
    params(CollectorQueryParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedCollectorsResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_collectors(
    State(state): State<AppState>,
    Query(params): Query<CollectorQueryParams>,
) -> Result<impl IntoResponse, AppError> {
    let collectors = community::list_collectors(&state.inner.pool, &params).await?;
    // A visibility change must take effect with the next request.
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(collectors)))
}

#[utoipa::path(
    get,
    path = "/api/v1/community/statistics",
    operation_id = "community_get_statistics",
    tag = "community",
    summary = "Get community statistics",
    description = "Return totals and rankings of popular series, frequently wanted issues and active traders. The figures are recalculated after rules.refresh_minutes at the earliest; the names of traders are checked against their current profile visibility for every request. docs/community.md defines each figure.",
    security(),
    responses(
        (status = 200, description = "Successful operation", body = StatisticsResponse),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_statistics(State(state): State<AppState>) -> Result<impl IntoResponse, AppError> {
    let statistics =
        community::statistics(&state.inner.pool, &state.inner.community_statistics).await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(statistics)))
}
