use axum::Json;
#[cfg(test)]
use axum::Router;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use lilly_importer_core::MAIN_EDITION_KEY;
use serde::{Deserialize, Serialize};

use super::AppState;
use crate::auth::middleware::AdminUser;
use crate::db::{admin_warnings, editions, feedback, import_jobs, import_review, issues, series};
use crate::error::AppError;
use crate::models::admin_warning::AdminWarnings;
use crate::models::import_review::{
    ActivateImportRequest, ActivationResponse, PaginatedReviewItems, ReviewSummary,
};
use crate::models::series::{ImportJobError, ImportJobResponse, IssueResponse, SeriesResponse};
use crate::services::import::{
    ImportTrigger, retry_import as retry_import_service, start_import as start_import_service,
};
use crate::services::import_scheduler::ImportScheduleStatus;
use crate::services::publication;

#[cfg(test)]
#[allow(dead_code)]
pub fn router() -> Router<AppState> {
    openapi_router().into()
}

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(warnings))
        .routes(utoipa_axum::routes!(list_all_series))
        .routes(utoipa_axum::routes!(activate_series))
        .routes(utoipa_axum::routes!(deactivate_series))
        .routes(utoipa_axum::routes!(deactivate_edition))
        .routes(utoipa_axum::routes!(list_adapters))
        .routes(utoipa_axum::routes!(start_import))
        .routes(utoipa_axum::routes!(import_schedule))
        .routes(utoipa_axum::routes!(import_history))
        .routes(utoipa_axum::routes!(get_import_job))
        .routes(utoipa_axum::routes!(cancel_import))
        .routes(utoipa_axum::routes!(retry_import))
        .routes(utoipa_axum::routes!(get_import_errors))
        .routes(utoipa_axum::routes!(get_import_review_summary))
        .routes(utoipa_axum::routes!(get_import_review_items))
        .routes(utoipa_axum::routes!(activate_import))
        .routes(utoipa_axum::routes!(activate_import_edition))
        .routes(utoipa_axum::routes!(get_import_series_issues))
}

/// More failures than this mean that no mail works at all.
const SHOWN_FEEDBACK_DELIVERIES: u32 = 50;

#[utoipa::path(
    get,
    path = "/api/v1/admin/warnings",
    operation_id = "admin_warnings",
    tag = "admin",
    summary = "List operational warnings",
    description = "List incomplete settings of this installation, feedback mails that were not delivered, and published series whose source is no longer complete. Contains neither configured values nor feedback texts nor addresses. Requires the Admin role.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = AdminWarnings),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn warnings(
    _admin: AdminUser,
    State(state): State<AppState>,
) -> Result<Json<AdminWarnings>, AppError> {
    let pool = &state.inner.pool;
    Ok(Json(AdminWarnings {
        setup: state.inner.setup_warnings.clone(),
        feedback_deliveries: feedback::failed_deliveries(pool, SHOWN_FEEDBACK_DELIVERIES).await?,
        series: admin_warnings::incomplete_series(pool).await?,
    }))
}

#[utoipa::path(
    get,
    path = "/api/v1/admin/import/schedule",
    operation_id = "admin_import_schedule",
    tag = "admin",
    summary = "Import schedule",
    description = "Import schedule. Requires the Admin role.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = ImportScheduleStatus),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn import_schedule(
    _admin: AdminUser,
    State(state): State<AppState>,
) -> Result<Json<ImportScheduleStatus>, AppError> {
    let status = state
        .inner
        .import_scheduler_config
        .status(chrono::Utc::now())
        .map_err(|error| AppError::InternalError(anyhow::anyhow!(error)))?;
    Ok(Json(status))
}

#[utoipa::path(
    get,
    path = "/api/v1/admin/series",
    operation_id = "admin_list_all_series",
    tag = "admin",
    summary = "List all series",
    description = "List all series. Requires the Admin role.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = Vec<SeriesAdminResponse>),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_all_series(
    _admin: AdminUser,
    State(state): State<AppState>,
) -> Result<Json<Vec<SeriesAdminResponse>>, AppError> {
    let all_series = series::find_all_series(&state.inner.pool, false).await?;
    let responses = series::build_series_responses(&state.inner.pool, &all_series).await?;
    let mut response = Vec::with_capacity(responses.len());
    for target_series in responses {
        response.push(SeriesAdminResponse {
            editions: editions::find_editions(&state.inner.pool, target_series.id)
                .await?
                .into_iter()
                .map(EditionAdminResponse::from)
                .collect(),
            latest_import_job_id: import_review::latest_import_job_id_for_series(
                &state.inner.pool,
                target_series.id,
            )
            .await?,
            series: target_series,
        });
    }
    Ok(Json(response))
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = admin::SeriesAdminResponse)]
struct SeriesAdminResponse {
    #[serde(flatten)]
    series: SeriesResponse,
    /// All editions including hidden ones, the main edition first.
    editions: Vec<EditionAdminResponse>,
    latest_import_job_id: Option<u32>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = admin::EditionAdminResponse)]
struct EditionAdminResponse {
    key: String,
    name: String,
    /// The main edition is published and hidden together with its series.
    is_main: bool,
    active: bool,
    issue_count: u32,
}

impl From<editions::EditionRow> for EditionAdminResponse {
    fn from(row: editions::EditionRow) -> Self {
        Self {
            key: row.edition_key,
            name: row.name,
            is_main: row.is_main,
            active: row.active,
            issue_count: row.issue_count,
        }
    }
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/series/{slug}/activate",
    operation_id = "admin_activate_series",
    tag = "admin",
    summary = "Activate series",
    description = "Compatibility operation: an inactive series returns review_required. Activate a reviewed import job instead. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("slug" = String, Path, description = "slug")),
    responses(
        (status = 200, description = "Successful operation", body = crate::models::user::MessageResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn activate_series(
    _admin: AdminUser,
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let s = series::find_series_by_slug(&state.inner.pool, &slug)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Series '{slug}' not found")))?;

    if !s.active {
        return Err(AppError::ConflictWithCode {
            message: "Review and activate the latest import job instead".to_string(),
            code: "review_required".to_string(),
        });
    }

    Ok(Json(
        serde_json::json!({ "message": "Series is already active" }),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/series/{slug}/deactivate",
    operation_id = "admin_deactivate_series",
    tag = "admin",
    summary = "Deactivate series",
    description = "Deactivate series. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("slug" = String, Path, description = "slug")),
    responses(
        (status = 200, description = "Successful operation", body = crate::models::user::MessageResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn deactivate_series(
    admin: AdminUser,
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let s = series::find_series_by_slug(&state.inner.pool, &slug)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Series '{slug}' not found")))?;

    publication::deactivate_series(&state.inner, s.id, admin.0.user_id).await?;
    tracing::info!(slug = %slug, "Series deactivated");

    Ok(Json(serde_json::json!({ "message": "Series deactivated" })))
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/series/{slug}/editions/{edition_key}/deactivate",
    operation_id = "admin_deactivate_edition",
    tag = "admin",
    summary = "Deactivate edition",
    description = "Hide a further edition of a series from all other users. Collection entries are kept. The main edition can only be hidden together with its series. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(
        ("slug" = String, Path, description = "slug"),
        ("edition_key" = String, Path, description = "Key of the edition", max_length = 32)
    ),
    responses(
        (status = 200, description = "Successful operation", body = crate::models::user::MessageResponse),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn deactivate_edition(
    admin: AdminUser,
    State(state): State<AppState>,
    Path((slug, edition_key)): Path<(String, String)>,
) -> Result<Json<serde_json::Value>, AppError> {
    let s = series::find_series_by_slug(&state.inner.pool, &slug)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Series '{slug}' not found")))?;

    publication::deactivate_edition(&state.inner, s.id, &edition_key, admin.0.user_id).await?;
    tracing::info!(slug = %slug, edition = %edition_key, "Edition deactivated");

    Ok(Json(
        serde_json::json!({ "message": "Edition deactivated" }),
    ))
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = admin::AdapterInfo)]
struct AdapterInfo {
    name: String,
    display_name: String,
    version: String,
    source_key: String,
}

#[utoipa::path(
    get,
    path = "/api/v1/admin/adapters",
    operation_id = "admin_list_adapters",
    tag = "admin",
    summary = "List adapters",
    description = "List adapters. Requires the Admin role.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = Vec<AdapterInfo>),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_adapters(
    _admin: AdminUser,
    State(state): State<AppState>,
) -> Result<Json<Vec<AdapterInfo>>, AppError> {
    let adapters = state
        .inner
        .adapter_registry
        .list()
        .into_iter()
        .map(|(name, display_name, version, source)| AdapterInfo {
            name: name.to_string(),
            display_name: display_name.to_string(),
            version: version.to_string(),
            source_key: source.source_key.to_string(),
        })
        .collect();

    Ok(Json(adapters))
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = admin::StartImportRequest)]
struct StartImportRequest {
    adapter: String,
}

#[derive(Debug, sqlx::FromRow)]
struct ImportJobWithSlug {
    id: u32,
    series_id: u32,
    series_slug: String,
    adapter_name: String,
    source_key: Option<String>,
    trigger_type: String,
    scheduled_for: Option<chrono::NaiveDateTime>,
    status: String,
    total_issues: u32,
    imported_issues: u32,
    created_issues: u32,
    updated_issues: u32,
    unchanged_issues: u32,
    skipped_issues: u32,
    failed_issues: u32,
    error_message: Option<String>,
    started_by: Option<u32>,
    started_at: Option<chrono::NaiveDateTime>,
    completed_at: Option<chrono::NaiveDateTime>,
    #[allow(dead_code)]
    created_at: chrono::NaiveDateTime,
    updated_at: chrono::NaiveDateTime,
    cancel_requested_at: Option<chrono::NaiveDateTime>,
    cancel_requested_by: Option<u32>,
    retry_of_job_id: Option<u32>,
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/import",
    operation_id = "admin_start_import",
    tag = "admin",
    summary = "Start import",
    description = "Start an asynchronous full synchronization. Only administrators may start imports; poll the returned job ID for progress. Requires the Admin role.",
    security(("accessCookie" = [])),
    request_body = StartImportRequest,
    responses(
        (status = 202, description = "Successful operation", body = ImportJobResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn start_import(
    admin: AdminUser,
    State(state): State<AppState>,
    Json(request): Json<StartImportRequest>,
) -> Result<(StatusCode, Json<ImportJobResponse>), AppError> {
    let job = start_import_service(
        state.inner.clone(),
        &request.adapter,
        ImportTrigger::Manual {
            user_id: admin.0.user_id,
        },
    )
    .await?;
    Ok((StatusCode::ACCEPTED, Json(job)))
}

#[utoipa::path(
    get,
    path = "/api/v1/admin/import/{id}",
    operation_id = "admin_get_import_job",
    tag = "admin",
    summary = "Get import job",
    description = "Get import job. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = ImportJobResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_import_job(
    _admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
) -> Result<Json<ImportJobResponse>, AppError> {
    let job = import_jobs::find_import_job_by_id(&state.inner.pool, id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Import job {id} not found")))?;

    let slug = resolve_series_slug(&state.inner.pool, job.series_id).await?;
    Ok(Json(ImportJobResponse::from_job_with_slug(&job, slug)))
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/import/{id}/cancel",
    operation_id = "admin_cancel_import",
    tag = "admin",
    summary = "Cancel import",
    description = "Persist a cooperative cancellation request. Returns 202 while cancellation is pending, or 200 for an already terminal job. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = ImportJobResponse),
        (status = 202, description = "Successful operation", body = ImportJobResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn cancel_import(
    admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
) -> Result<(StatusCode, Json<ImportJobResponse>), AppError> {
    let existing = import_jobs::find_import_job_by_id(&state.inner.pool, id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Import job {id} not found")))?;
    if existing.status == "cancelled" {
        let slug = resolve_series_slug(&state.inner.pool, existing.series_id).await?;
        return Ok((
            StatusCode::OK,
            Json(ImportJobResponse::from_job_with_slug(&existing, slug)),
        ));
    }
    if !matches!(existing.status.as_str(), "pending" | "running") {
        return Err(import_finished(format!(
            "Import job {id} is already finished"
        )));
    }
    let cancellation_persisted =
        import_jobs::request_import_cancellation(&state.inner.pool, id, admin.0.user_id).await?;
    let job = import_jobs::find_import_job_by_id(&state.inner.pool, id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Import job {id} not found")))?;
    let response_status = if cancellation_persisted {
        StatusCode::ACCEPTED
    } else {
        cancellation_status_after_noop(id, &job.status, job.cancel_requested_at.is_some())?
    };
    let slug = resolve_series_slug(&state.inner.pool, job.series_id).await?;
    Ok((
        response_status,
        Json(ImportJobResponse::from_job_with_slug(&job, slug)),
    ))
}

fn cancellation_status_after_noop(
    id: u32,
    status: &str,
    cancellation_already_requested: bool,
) -> Result<StatusCode, AppError> {
    if status == "cancelled" {
        return Ok(StatusCode::OK);
    }
    if matches!(status, "pending" | "running") && cancellation_already_requested {
        return Ok(StatusCode::ACCEPTED);
    }
    Err(import_finished(format!(
        "Import job {id} reached status '{status}' before cancellation was accepted"
    )))
}

fn import_finished(message: String) -> AppError {
    AppError::ConflictWithCode {
        message,
        code: "import_finished".to_string(),
    }
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/import/{id}/retry",
    operation_id = "admin_retry_import",
    tag = "admin",
    summary = "Retry import",
    description = "Create a new full scan linked to an interrupted, cancelled or failed job. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "id", minimum = 1)),
    responses(
        (status = 202, description = "Successful operation", body = ImportJobResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn retry_import(
    admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
) -> Result<(StatusCode, Json<ImportJobResponse>), AppError> {
    let job = retry_import_service(state.inner.clone(), id, admin.0.user_id).await?;
    Ok((StatusCode::ACCEPTED, Json(job)))
}

#[utoipa::path(
    get,
    path = "/api/v1/admin/import/{id}/errors",
    operation_id = "admin_get_import_errors",
    tag = "admin",
    summary = "Get import errors",
    description = "Get import errors. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "id", minimum = 1), PaginationParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedImportErrorResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_import_errors(
    _admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
    Query(params): Query<PaginationParams>,
) -> Result<Json<PaginatedImportErrorResponse>, AppError> {
    if import_jobs::find_import_job_by_id(&state.inner.pool, id)
        .await?
        .is_none()
    {
        return Err(AppError::NotFound(format!("Import job {id} not found")));
    }
    let page = params.page.max(1);
    let per_page = params.per_page.clamp(1, 100);
    let total = import_jobs::count_import_errors(&state.inner.pool, id).await?;
    let data = import_jobs::find_import_errors(&state.inner.pool, id, page, per_page).await?;
    Ok(Json(PaginatedImportErrorResponse {
        data,
        page,
        per_page,
        total,
    }))
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = admin::PaginatedImportErrorResponse)]
struct PaginatedImportErrorResponse {
    data: Vec<ImportJobError>,
    page: u32,
    per_page: u32,
    total: u32,
}

#[utoipa::path(
    get,
    path = "/api/v1/admin/import/{id}/review/summary",
    operation_id = "admin_get_import_review_summary",
    tag = "admin",
    summary = "Get import review summary",
    description = "Get import review summary. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = ReviewSummary),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_import_review_summary(
    _admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
) -> Result<Json<ReviewSummary>, AppError> {
    Ok(Json(
        publication::evaluate_activation_eligibility(&state.inner, id).await?,
    ))
}

#[derive(Debug, Deserialize, Default, utoipa::ToSchema, utoipa::IntoParams)]
#[schema(as = admin::ReviewItemParams)]
#[into_params(parameter_in = Query)]
struct ReviewItemParams {
    #[serde(default = "default_page")]
    page: u32,
    #[serde(default = "default_per_page")]
    per_page: u32,
    q: Option<String>,
    /// Key of an edition. Without it, the items of all editions are listed.
    edition: Option<String>,
    outcome: Option<String>,
    severity: Option<String>,
    cover_status: Option<String>,
    #[serde(default)]
    sample: bool,
}

#[utoipa::path(
    get,
    path = "/api/v1/admin/import/{id}/review/items",
    operation_id = "admin_get_import_review_items",
    tag = "admin",
    summary = "Get import review items",
    description = "Get import review items. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "id", minimum = 1), ReviewItemParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedReviewItems),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_import_review_items(
    _admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
    Query(params): Query<ReviewItemParams>,
) -> Result<Json<PaginatedReviewItems>, AppError> {
    if import_jobs::find_import_job_by_id(&state.inner.pool, id)
        .await?
        .is_none()
    {
        return Err(AppError::NotFound(format!("Import job {id} not found")));
    }
    validate_review_filter(
        params.outcome.as_deref(),
        &[
            "not_processed",
            "created",
            "updated",
            "unchanged",
            "skipped",
            "failed",
        ],
        "outcome",
    )?;
    validate_review_filter(
        params.severity.as_deref(),
        &["info", "warning", "blocking"],
        "severity",
    )?;
    validate_review_filter(
        params.cover_status.as_deref(),
        &[
            "imported",
            "reused",
            "missing_at_source",
            "not_permitted",
            "fetch_failed",
            "invalid",
            "storage_failed",
            "not_checked",
        ],
        "cover_status",
    )?;
    let query = normalize_review_query(params.q)?;
    let samples = if params.sample {
        let summary = publication::evaluate_activation_eligibility(&state.inner, id).await?;
        std::iter::once((MAIN_EDITION_KEY.to_owned(), summary.sample_issue_numbers))
            .chain(
                summary
                    .editions
                    .into_iter()
                    .map(|edition| (edition.key, edition.sample_issue_numbers)),
            )
            .filter(|(_, numbers)| !numbers.is_empty())
            .collect()
    } else {
        Vec::new()
    };
    let filter = import_review::ReviewItemFilter {
        query,
        edition_key: params.edition,
        outcome: params.outcome,
        severity: params.severity,
        cover_status: params.cover_status,
        samples,
    };
    let page = params.page.max(1);
    let per_page = params.per_page.clamp(1, 100);
    let total = import_review::count_review_items(&state.inner.pool, id, &filter).await?;
    let items =
        import_review::find_review_items(&state.inner.pool, id, &filter, page, per_page).await?;
    Ok(Json(PaginatedReviewItems {
        items,
        total,
        page,
        per_page,
    }))
}

fn validate_review_filter(
    value: Option<&str>,
    allowed: &[&str],
    field: &str,
) -> Result<(), AppError> {
    if let Some(value) = value
        && !allowed.contains(&value)
    {
        return Err(AppError::BadRequest(format!(
            "Unknown review {field} filter '{value}'"
        )));
    }
    Ok(())
}

fn normalize_review_query(query: Option<String>) -> Result<Option<String>, AppError> {
    let query = query
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    if query
        .as_deref()
        .is_some_and(|value| value.chars().count() > 200)
    {
        return Err(AppError::BadRequest(
            "Review search must not exceed 200 characters".to_string(),
        ));
    }
    Ok(query)
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/import/{id}/activate",
    operation_id = "admin_activate_import",
    tag = "admin",
    summary = "Activate import",
    description = "Publish the latest complete reviewed import. Blocking findings prevent activation; non-blocking warnings require acknowledgement. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "id", minimum = 1)),
    request_body = ActivateImportRequest,
    responses(
        (status = 200, description = "Successful operation", body = ActivationResponse),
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
async fn activate_import(
    admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
    Json(request): Json<ActivateImportRequest>,
) -> Result<Json<ActivationResponse>, AppError> {
    let response = publication::activate_from_import(
        &state.inner,
        id,
        admin.0.user_id,
        request.acknowledge_warnings,
    )
    .await?;
    tracing::info!(
        job_id = id,
        series_id = response.series_id,
        "Series activated after import review"
    );
    Ok(Json(response))
}

#[utoipa::path(
    post,
    path = "/api/v1/admin/import/{id}/editions/{edition_key}/activate",
    operation_id = "admin_activate_import_edition",
    tag = "admin",
    summary = "Activate import edition",
    description = "Publish a further edition from the latest complete reviewed import of a published series. Blocking findings of this edition prevent activation; non-blocking warnings require acknowledgement. The first further edition of a series opens all of its wishes to every edition. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(
        ("id" = u32, Path, description = "id", minimum = 1),
        ("edition_key" = String, Path, description = "Key of the edition", max_length = 32)
    ),
    request_body = ActivateImportRequest,
    responses(
        (status = 200, description = "Successful operation", body = ActivationResponse),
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
async fn activate_import_edition(
    admin: AdminUser,
    State(state): State<AppState>,
    Path((id, edition_key)): Path<(u32, String)>,
    Json(request): Json<ActivateImportRequest>,
) -> Result<Json<ActivationResponse>, AppError> {
    let response = publication::activate_edition(
        &state.inner,
        id,
        &edition_key,
        admin.0.user_id,
        request.acknowledge_warnings,
    )
    .await?;
    tracing::info!(
        job_id = id,
        series_id = response.series_id,
        edition = %edition_key,
        "Edition activated after import review"
    );
    Ok(Json(response))
}

#[derive(Debug, Deserialize, utoipa::ToSchema, utoipa::IntoParams)]
#[schema(as = admin::PaginationParams)]
#[into_params(parameter_in = Query)]
struct PaginationParams {
    #[serde(default = "default_page")]
    page: u32,
    #[serde(default = "default_per_page")]
    per_page: u32,
}

const fn default_page() -> u32 {
    1
}

const fn default_per_page() -> u32 {
    50
}

/// Returns all issues for the series associated with this import job (not just issues from this specific import run).
#[utoipa::path(
    get,
    path = "/api/v1/admin/import/{id}/series-issues",
    operation_id = "admin_get_import_series_issues",
    tag = "admin",
    summary = "Get import series issues",
    description = "Get import series issues. Requires the Admin role.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "id", minimum = 1), PaginationParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedIssueResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_import_series_issues(
    _admin: AdminUser,
    State(state): State<AppState>,
    Path(id): Path<u32>,
    Query(params): Query<PaginationParams>,
) -> Result<Json<PaginatedIssueResponse>, AppError> {
    let per_page = params.per_page.clamp(1, 100);
    let page = params.page.max(1);

    let job = import_jobs::find_import_job_by_id(&state.inner.pool, id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Import job {id} not found")))?;

    let edition_id = editions::find_main_edition_id(&state.inner.pool, job.series_id).await?;
    let total = issues::count_issues_by_edition(&state.inner.pool, edition_id).await?;
    let issue_list =
        issues::find_issues_by_edition(&state.inner.pool, edition_id, page, per_page).await?;
    let data = issues::build_issue_responses(&state.inner.pool, &issue_list).await?;

    Ok(Json(PaginatedIssueResponse {
        data,
        page,
        per_page,
        total,
    }))
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = admin::PaginatedIssueResponse)]
struct PaginatedIssueResponse {
    data: Vec<IssueResponse>,
    page: u32,
    per_page: u32,
    total: u32,
}

#[utoipa::path(
    get,
    path = "/api/v1/admin/import/history",
    operation_id = "admin_import_history",
    tag = "admin",
    summary = "Import history",
    description = "Import history. Requires the Admin role.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = Vec<ImportJobResponse>),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn import_history(
    _admin: AdminUser,
    State(state): State<AppState>,
) -> Result<Json<Vec<ImportJobResponse>>, AppError> {
    let rows: Vec<ImportJobWithSlug> = sqlx::query_as(
        "SELECT j.id, j.series_id, s.slug AS series_slug, j.adapter_name, j.source_key, j.trigger_type, \
         j.scheduled_for, j.status, j.total_issues, j.imported_issues, j.failed_issues, \
         j.created_issues, j.updated_issues, j.unchanged_issues, j.skipped_issues, \
         j.error_message, j.started_by, j.started_at, j.completed_at, j.created_at, j.updated_at, \
         j.cancel_requested_at, j.cancel_requested_by, j.retry_of_job_id \
         FROM import_jobs j \
         JOIN series s ON s.id = j.series_id \
         ORDER BY j.created_at DESC",
    )
    .fetch_all(&state.inner.pool)
    .await?;

    let response = rows
        .iter()
        .map(|r| ImportJobResponse {
            id: r.id,
            series_id: r.series_id,
            series_slug: r.series_slug.clone(),
            adapter_name: r.adapter_name.clone(),
            source_key: r.source_key.clone(),
            trigger_type: r.trigger_type.clone(),
            scheduled_for: r.scheduled_for,
            status: r.status.clone(),
            total_issues: r.total_issues,
            imported_issues: r.imported_issues,
            created_issues: r.created_issues,
            updated_issues: r.updated_issues,
            unchanged_issues: r.unchanged_issues,
            skipped_issues: r.skipped_issues,
            failed_issues: r.failed_issues,
            error_message: r.error_message.clone(),
            started_by: r.started_by,
            started_at: r.started_at,
            completed_at: r.completed_at,
            created_at: r.created_at,
            updated_at: r.updated_at,
            cancel_requested_at: r.cancel_requested_at,
            cancel_requested_by: r.cancel_requested_by,
            retry_of_job_id: r.retry_of_job_id,
        })
        .collect();
    Ok(Json(response))
}

async fn resolve_series_slug(pool: &sqlx::MySqlPool, series_id: u32) -> Result<String, AppError> {
    let s = series::find_series_by_id(pool, series_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Series {series_id} not found")))?;
    Ok(s.slug)
}

#[cfg(test)]
pub(crate) mod tests {
    use std::path::PathBuf;
    use std::sync::Arc;

    use axum::body::{Body, to_bytes};
    use axum::http::{Method, Request};
    use lilly_importer_core::AdapterRegistry;
    use sqlx::mysql::MySqlPoolOptions;
    use tower::ServiceExt;

    use super::*;
    use crate::auth::jwt;
    use crate::routes::AppStateInner;
    use crate::services::email::EmailService;

    const TEST_JWT_SECRET: &str = "admin-route-test-secret";

    pub(crate) fn test_state() -> AppState {
        let pool = MySqlPoolOptions::new()
            .connect_lazy("mysql://test:test@127.0.0.1:9/lilly")
            .unwrap();
        AppState {
            inner: Arc::new(AppStateInner {
                pool,
                jwt_secret: TEST_JWT_SECRET.to_string(),
                jwt_access_expiry: 900,
                jwt_refresh_expiry: 2_592_000,
                password_reset_ttl_seconds: 3_600,
                email_service: EmailService::Log {
                    from: "test@example.test".to_string(),
                },
                app_base_url: "http://localhost".to_string(),
                cookie_secure: false,
                oauth_service: crate::services::oauth::OAuthService::disabled(),
                privacy_policy_version: "test-v1".to_string(),
                setup_warnings: Vec::new(),
                adapter_registry: AdapterRegistry::new(),
                media_path: PathBuf::from("/tmp/lilly-admin-route-test"),
                media_url_prefix: "/media".to_string(),
                photo_upload_config: crate::config::PhotoUploadConfig::default(),
                media_storage: crate::services::media::MediaStorage::new(std::path::Path::new(
                    "/tmp/lilly-admin-route-test",
                )),
                erasure_ledger: crate::services::account_erasure::ErasureLedger::new(
                    "/tmp/lilly-admin-route-test-erasure-ledger",
                ),
                import_scheduler_config: crate::services::import_scheduler::ImportSchedulerConfig {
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
        }
    }

    fn protected_routes() -> Vec<(Method, &'static str)> {
        vec![
            (Method::GET, "/api/v1/admin/account-erasure-jobs"),
            (Method::GET, "/api/v1/admin/series"),
            (Method::POST, "/api/v1/admin/series/test/activate"),
            (Method::POST, "/api/v1/admin/series/test/deactivate"),
            (
                Method::POST,
                "/api/v1/admin/series/test/editions/2/deactivate",
            ),
            (Method::POST, "/api/v1/admin/import/1/editions/2/activate"),
            (Method::GET, "/api/v1/admin/adapters"),
            (Method::POST, "/api/v1/admin/import"),
            (Method::GET, "/api/v1/admin/import/schedule"),
            (Method::GET, "/api/v1/admin/import/history"),
            (Method::GET, "/api/v1/admin/import/1"),
            (Method::POST, "/api/v1/admin/import/1/cancel"),
            (Method::POST, "/api/v1/admin/import/1/retry"),
            (Method::GET, "/api/v1/admin/import/1/errors"),
            (Method::GET, "/api/v1/admin/import/1/review/summary"),
            (Method::GET, "/api/v1/admin/import/1/review/items"),
            (Method::POST, "/api/v1/admin/import/1/activate"),
            (Method::GET, "/api/v1/admin/import/1/series-issues"),
            (Method::GET, "/api/v1/admin/trades"),
            (Method::POST, "/api/v1/admin/trades/1/cancel"),
        ]
    }

    fn request(method: Method, uri: &str, role: Option<&str>) -> Request<Body> {
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header("content-type", "application/json");
        if let Some(role) = role {
            let token = jwt::create_token(7, "Route Tester", role, TEST_JWT_SECRET, 3_600)
                .expect("test JWT must be created");
            builder = builder.header("cookie", format!("access_token={token}"));
        }
        builder.body(Body::from("{}")).unwrap()
    }

    #[tokio::test]
    async fn every_admin_route_rejects_anonymous_and_regular_users_before_the_handler() {
        for (method, uri) in protected_routes() {
            let app = Router::new()
                .merge(router())
                .merge(crate::routes::account_erasure::router())
                .merge(crate::routes::trades::router())
                .with_state(test_state());
            let anonymous = app
                .clone()
                .oneshot(request(method.clone(), uri, None))
                .await
                .unwrap();
            assert_eq!(
                anonymous.status(),
                StatusCode::UNAUTHORIZED,
                "{method} {uri}"
            );
            let body = to_bytes(anonymous.into_body(), 4_096).await.unwrap();
            let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(json["code"], "SESSION_REQUIRED", "{method} {uri}");

            let user = app
                .oneshot(request(method.clone(), uri, Some("user")))
                .await
                .unwrap();
            assert_eq!(user.status(), StatusCode::FORBIDDEN, "{method} {uri}");
            let body = to_bytes(user.into_body(), 4_096).await.unwrap();
            let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(json["code"], "ADMIN_REQUIRED", "{method} {uri}");
            assert_eq!(json["error"], "Admin access required", "{method} {uri}");
            assert_eq!(json.as_object().unwrap().len(), 2, "{method} {uri}");
        }
    }

    #[tokio::test]
    async fn administrator_reaches_a_protected_handler() {
        let app = Router::new()
            .merge(router())
            .merge(crate::routes::account_erasure::router())
            .with_state(test_state());
        let response = app
            .oneshot(request(
                Method::GET,
                "/api/v1/admin/adapters",
                Some("admin"),
            ))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn finished_imports_can_neither_be_cancelled_nor_retried() {
        if std::env::var("DATABASE_URL").is_err() {
            return;
        }
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = crate::services::transfer_tests::Fixture::new().await;
        let job = sqlx::query(
            "INSERT INTO import_jobs \
             (series_id, adapter_name, source_key, trigger_type, started_by, status) \
             VALUES (?, 'finished-test', 'finished-test', 'manual', ?, 'completed')",
        )
        .bind(fixture.series)
        .bind(fixture.admin)
        .execute(&fixture.state.inner.pool)
        .await
        .unwrap()
        .last_insert_id();
        for (action, code) in [
            ("cancel", "import_finished"),
            ("retry", "import_not_retryable"),
        ] {
            let uri = format!("/api/v1/admin/import/{job}/{action}");
            let response = fixture
                .request(
                    Some(fixture.admin),
                    "POST",
                    &uri,
                    Body::empty(),
                    false,
                    None,
                )
                .await;
            assert_eq!(response.status(), StatusCode::CONFLICT, "{action}");
            let body = to_bytes(response.into_body(), 4_096).await.unwrap();
            let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(json["code"], code);
        }
        fixture.finish().await;
    }

    #[test]
    fn test_adapter_info_serialization() {
        let info = AdapterInfo {
            name: "maddrax".to_string(),
            display_name: "Maddrax".to_string(),
            version: "0.9".to_string(),
            source_key: "maddraxikon".to_string(),
        };
        let json = serde_json::to_value(&info).unwrap();
        assert_eq!(json["name"], "maddrax");
        assert_eq!(json["display_name"], "Maddrax");
        assert_eq!(json["version"], "0.9");
        assert_eq!(json["source_key"], "maddraxikon");
    }

    #[test]
    fn test_start_import_request_deserialization() {
        let req: StartImportRequest = serde_json::from_str(r#"{"adapter": "maddrax"}"#).unwrap();
        assert_eq!(req.adapter, "maddrax");
    }

    #[test]
    fn test_paginated_issue_response_serialization() {
        let resp = PaginatedIssueResponse {
            data: vec![],
            page: 1,
            per_page: 50,
            total: 0,
        };
        let json = serde_json::to_value(&resp).unwrap();
        assert_eq!(json["page"], 1);
        assert_eq!(json["total"], 0);
        assert_eq!(json["data"], serde_json::json!([]));
    }

    #[test]
    fn test_default_pagination() {
        assert_eq!(default_page(), 1);
        assert_eq!(default_per_page(), 50);
    }

    #[test]
    fn review_filters_reject_unknown_database_enum_values() {
        assert!(validate_review_filter(Some("created"), &["created"], "outcome").is_ok());
        assert!(matches!(
            validate_review_filter(Some("unknown"), &["created"], "outcome"),
            Err(AppError::BadRequest(_))
        ));
    }

    #[test]
    fn review_search_limit_counts_trimmed_unicode_characters() {
        let accepted = format!("  {}  ", "ä".repeat(150));
        assert_eq!(
            normalize_review_query(Some(accepted)).unwrap(),
            Some("ä".repeat(150))
        );
        assert_eq!(
            normalize_review_query(Some("ä".repeat(200))).unwrap(),
            Some("ä".repeat(200))
        );
        assert_eq!(
            normalize_review_query(Some("   ".to_string())).unwrap(),
            None
        );
        assert!(matches!(
            normalize_review_query(Some("ä".repeat(201))),
            Err(AppError::BadRequest(message))
                if message == "Review search must not exceed 200 characters"
        ));
    }

    #[test]
    fn cancellation_noop_reports_the_concurrent_job_state() {
        assert_eq!(
            cancellation_status_after_noop(5, "cancelled", true).unwrap(),
            StatusCode::OK
        );
        assert_eq!(
            cancellation_status_after_noop(5, "running", true).unwrap(),
            StatusCode::ACCEPTED
        );

        let error = cancellation_status_after_noop(5, "completed", false).unwrap_err();
        assert_eq!(error.code(), "import_finished");
        assert!(error.to_string().contains("reached status 'completed'"));
    }
}
