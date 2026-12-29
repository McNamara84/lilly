use axum::Json;
#[cfg(test)]
use axum::Router;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use sha2::{Digest, Sha256};

use super::AppState;
use crate::auth::middleware::AuthUser;
use crate::db::editions::{self, EntryTarget};
use crate::db::{collection, issues, novels, series};
use crate::error::AppError;
use crate::models::collection::{
    AddCollectionEntryRequest, CollectionEntry, CollectionEntryResponse, CollectionQueryParams,
    CollectionStatsResponse, CollectionSyncMutation, CollectionSyncRequest, CollectionSyncResponse,
    CollectionSyncResult, CollectionSyncStatus, EditionStatsEntry, MAX_SYNC_MUTATIONS,
    OfflineCollectionSnapshotResponse, PaginatedCollectionResponse, SeriesStatsEntry,
    UpdateCollectionEntryRequest, normalize_collection_note, validate_collection_sort,
    validate_condition_grade, validate_missing_collection_sort, validate_mutation_id,
    validate_sort_direction, validate_status_condition,
};
use crate::services::trade_matching;
use crate::services::transaction_retry::is_retryable_transaction_error as is_retryable_collection_transaction_error;

#[cfg(test)]
#[allow(dead_code)]
pub fn router() -> Router<AppState> {
    openapi_router().into()
}

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(list_collection, add_to_collection))
        .routes(utoipa_axum::routes!(offline_snapshot))
        .routes(utoipa_axum::routes!(sync_collection))
        .routes(utoipa_axum::routes!(update_entry, delete_entry))
        .routes(utoipa_axum::routes!(get_entry_by_issue))
        .routes(utoipa_axum::routes!(collection_stats))
}

// ---------------------------------------------------------------------------
// GET /api/v1/me/collection
// ---------------------------------------------------------------------------

#[utoipa::path(
    get,
    path = "/api/v1/me/collection",
    operation_id = "collection_list_collection",
    tag = "collection",
    summary = "List collection",
    description = "List collection. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(CollectionQueryParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedCollectionResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_collection(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(params): Query<CollectionQueryParams>,
) -> Result<Json<PaginatedCollectionResponse>, AppError> {
    validate_collection_query(&params)?;
    if let (Some(slug), Some(edition)) = (&params.series_slug, &params.edition) {
        super::series::find_edition_id(&state.inner.pool, slug, edition).await?;
    }

    // Handle the virtual "missing" status via a separate query path
    if params.status.as_deref() == Some("missing") {
        let per_page = params.per_page.clamp(1, 100);
        let page = params.page.max(1);

        let total =
            collection::count_missing_issues(&state.inner.pool, auth.user_id, &params).await?;

        let missing =
            collection::find_missing_issues(&state.inner.pool, auth.user_id, &params).await?;

        let data = missing
            .iter()
            .map(|m| CollectionEntryResponse {
                id: 0,
                issue_id: m.issue_id,
                edition: Some(m.edition.clone()),
                issue_number: m.issue_number,
                issue_number_end: m.issue_number_end,
                title: m.title.clone(),
                novels: m.novels.clone(),
                series_id: m.series_id,
                series_name: m.series_name.clone(),
                series_slug: m.series_slug.clone(),
                cover_url: m.cover_url.clone(),
                cover_local_path: m.cover_local_path.clone(),
                cover_edition: m.cover_edition.clone(),
                copy_number: None,
                edition_specified: params.edition.is_some(),
                condition_grade: None,
                status: "missing".to_string(),
                notes: None,
                revision: None,
                created_at: None,
                updated_at: None,
            })
            .collect();

        return Ok(Json(PaginatedCollectionResponse {
            data,
            page,
            per_page,
            total,
        }));
    }

    let total =
        collection::count_collection_entries(&state.inner.pool, auth.user_id, &params).await?;

    let entries =
        collection::find_collection_entries(&state.inner.pool, auth.user_id, &params).await?;

    let data = entries.iter().map(CollectionEntryResponse::from).collect();

    Ok(Json(PaginatedCollectionResponse {
        data,
        page: params.page.max(1),
        per_page: params.per_page.clamp(1, 100),
        total,
    }))
}

// ---------------------------------------------------------------------------
// GET /api/v1/me/collection/offline-snapshot
// ---------------------------------------------------------------------------

#[utoipa::path(
    get,
    path = "/api/v1/me/collection/offline-snapshot",
    operation_id = "collection_offline_snapshot",
    tag = "collection",
    summary = "Offline snapshot",
    description = "Read the authenticated user's collection and active catalogue as an offline snapshot. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = OfflineCollectionSnapshotResponse),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn offline_snapshot(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Json<OfflineCollectionSnapshotResponse>, AppError> {
    let catalog_series = series::find_all_series(&state.inner.pool, true).await?;

    let mut catalog_issues = Vec::new();
    for item in &catalog_series {
        let issue_rows = issues::find_visible_issues_by_series(&state.inner.pool, item.id).await?;
        catalog_issues.extend(issues::build_issue_responses(&state.inner.pool, &issue_rows).await?);
    }

    let collection_entries =
        collection::find_all_collection_entries_for_user(&state.inner.pool, auth.user_id)
            .await?
            .iter()
            .map(CollectionEntryResponse::from)
            .collect();
    let generated_at = chrono::Utc::now();

    Ok(Json(OfflineCollectionSnapshotResponse {
        schema_version: 2,
        snapshot_version: generated_at.timestamp_millis().to_string(),
        user_id: auth.user_id,
        generated_at,
        series: series::build_series_responses(&state.inner.pool, &catalog_series).await?,
        issues: catalog_issues,
        collection_entries,
    }))
}

// ---------------------------------------------------------------------------
// POST /api/v1/me/collection/sync
// ---------------------------------------------------------------------------

#[utoipa::path(
    post,
    path = "/api/v1/me/collection/sync",
    operation_id = "collection_sync_collection",
    tag = "collection",
    summary = "Sync collection",
    description = "Apply up to 100 durable offline mutations. Mutation IDs make retries idempotent; stale revisions return per-item conflicts without discarding local changes. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    request_body = CollectionSyncRequest,
    responses(
        (status = 200, description = "Successful operation", body = CollectionSyncResponse),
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
async fn sync_collection(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(body): Json<CollectionSyncRequest>,
) -> Result<Json<CollectionSyncResponse>, AppError> {
    if body.mutations.len() > MAX_SYNC_MUTATIONS {
        return Err(AppError::BadRequest(format!(
            "A sync request must not contain more than {MAX_SYNC_MUTATIONS} mutations"
        )));
    }

    let mut results = Vec::with_capacity(body.mutations.len());
    for mutation in body.mutations {
        results.push(process_sync_mutation(&state, &auth, mutation).await?);
    }

    Ok(Json(CollectionSyncResponse { results }))
}

async fn process_sync_mutation(
    state: &AppState,
    auth: &AuthUser,
    mutation: CollectionSyncMutation,
) -> Result<CollectionSyncResult, AppError> {
    const MAX_TRANSACTION_ATTEMPTS: u8 = 5;

    if let Err(message) = validate_mutation_id(mutation.mutation_id()) {
        return Ok(rejected_sync_result(
            mutation.mutation_id(),
            message,
            "invalid_mutation_id",
        ));
    }

    for attempt in 1..=MAX_TRANSACTION_ATTEMPTS {
        match process_sync_mutation_once(state, auth, &mutation).await {
            Err(error)
                if attempt < MAX_TRANSACTION_ATTEMPTS
                    && is_retryable_collection_transaction_error(&error) =>
            {
                tracing::warn!(
                    mutation_id = mutation.mutation_id(),
                    attempt,
                    "Collection sync transaction was rolled back; retrying"
                );
                tokio::time::sleep(std::time::Duration::from_millis(
                    50 * 2_u64.pow(u32::from(attempt - 1)),
                ))
                .await;
            }
            result => return result,
        }
    }

    unreachable!("the bounded transaction retry loop always returns")
}

async fn process_sync_mutation_once(
    state: &AppState,
    auth: &AuthUser,
    mutation: &CollectionSyncMutation,
) -> Result<CollectionSyncResult, AppError> {
    let fingerprint = mutation_fingerprint(mutation)?;
    let mut transaction = state.inner.pool.begin().await?;
    let reservation = rejected_sync_result(
        mutation.mutation_id(),
        "Mutation is being processed".to_string(),
        "mutation_processing",
    );
    match collection::insert_mutation_receipt_on_connection(
        &mut transaction,
        auth.user_id,
        mutation.mutation_id(),
        mutation.operation(),
        &fingerprint,
        &reservation,
    )
    .await
    {
        Ok(()) => {}
        Err(error) if is_unique_violation(&error) => {
            let receipt = collection::find_mutation_receipt_on_connection(
                &mut transaction,
                auth.user_id,
                mutation.mutation_id(),
            )
            .await?
            .ok_or_else(|| {
                AppError::InternalError(anyhow::anyhow!(
                    "Duplicate mutation receipt disappeared before it could be read"
                ))
            })?;
            transaction.commit().await?;
            return Ok(stored_sync_result(receipt, mutation, &fingerprint));
        }
        Err(error) => return Err(error.into()),
    }

    sqlx::query("SAVEPOINT collection_sync_mutation")
        .execute(&mut *transaction)
        .await?;
    let outcome = apply_sync_mutation(auth, mutation, &mut transaction).await?;
    if outcome.result.status == CollectionSyncStatus::Applied {
        sqlx::query("RELEASE SAVEPOINT collection_sync_mutation")
            .execute(&mut *transaction)
            .await?;
    } else {
        sqlx::query("ROLLBACK TO SAVEPOINT collection_sync_mutation")
            .execute(&mut *transaction)
            .await?;
        sqlx::query("RELEASE SAVEPOINT collection_sync_mutation")
            .execute(&mut *transaction)
            .await?;
    }
    let receipt_updated = collection::update_mutation_receipt_result_on_connection(
        &mut transaction,
        auth.user_id,
        mutation.mutation_id(),
        &outcome.result,
    )
    .await?;
    if !receipt_updated {
        return Err(AppError::InternalError(anyhow::anyhow!(
            "Failed to finalize mutation receipt"
        )));
    }
    transaction.commit().await?;

    if let Some(entry_id) = outcome.photo_deletion_entry_id {
        process_collection_photo_deletions(state, entry_id, outcome.photo_storage_keys).await;
    }

    Ok(outcome.result)
}

async fn apply_sync_mutation(
    auth: &AuthUser,
    mutation: &CollectionSyncMutation,
    transaction: &mut sqlx::Transaction<'_, sqlx::MySql>,
) -> Result<SyncMutationOutcome, AppError> {
    let outcome = match mutation {
        CollectionSyncMutation::Create { mutation_id, entry } => {
            match add_to_collection_in_transaction(transaction, auth, entry).await {
                Ok(entry) => SyncMutationOutcome {
                    result: CollectionSyncResult {
                        mutation_id: mutation_id.clone(),
                        status: CollectionSyncStatus::Applied,
                        entry: Some(entry),
                        error: None,
                        code: None,
                    },
                    photo_deletion_entry_id: None,
                    photo_storage_keys: Vec::new(),
                },
                Err(error) => SyncMutationOutcome {
                    result: sync_result_from_error(mutation.mutation_id(), error)?,
                    photo_deletion_entry_id: None,
                    photo_storage_keys: Vec::new(),
                },
            }
        }
        CollectionSyncMutation::Update {
            mutation_id,
            entry_id,
            base_revision,
            changes,
        } => {
            let mut changes = changes.clone();
            changes.base_revision = Some(*base_revision);
            match update_entry_in_transaction(transaction, auth, *entry_id, &changes).await {
                Ok(updated) => SyncMutationOutcome {
                    result: CollectionSyncResult {
                        mutation_id: mutation_id.clone(),
                        status: CollectionSyncStatus::Applied,
                        entry: Some(updated.entry),
                        error: None,
                        code: None,
                    },
                    photo_deletion_entry_id: Some(*entry_id),
                    photo_storage_keys: updated.photo_storage_keys,
                },
                Err(AppError::ConflictWithCode { message, code })
                    if code == "collection_revision_conflict" =>
                {
                    let current = collection::find_entry_row_by_id_and_user_on_connection(
                        transaction,
                        *entry_id,
                        auth.user_id,
                    )
                    .await?;
                    SyncMutationOutcome {
                        result: CollectionSyncResult {
                            mutation_id: mutation_id.clone(),
                            status: CollectionSyncStatus::Conflict,
                            entry: current.as_ref().map(CollectionEntryResponse::from),
                            error: Some(message),
                            code: Some(code),
                        },
                        photo_deletion_entry_id: None,
                        photo_storage_keys: Vec::new(),
                    }
                }
                Err(error) => SyncMutationOutcome {
                    result: sync_result_from_error(mutation.mutation_id(), error)?,
                    photo_deletion_entry_id: None,
                    photo_storage_keys: Vec::new(),
                },
            }
        }
    };

    Ok(outcome)
}

struct SyncMutationOutcome {
    result: CollectionSyncResult,
    photo_deletion_entry_id: Option<u32>,
    photo_storage_keys: Vec<String>,
}

fn stored_sync_result(
    receipt: collection::CollectionMutationReceipt,
    mutation: &CollectionSyncMutation,
    fingerprint: &str,
) -> CollectionSyncResult {
    if receipt.operation == mutation.operation() && receipt.request_fingerprint == fingerprint {
        let mut stored = receipt.result_json.0;
        if stored.status == CollectionSyncStatus::Applied {
            stored.status = CollectionSyncStatus::AlreadyApplied;
        }
        stored
    } else {
        rejected_sync_result(
            mutation.mutation_id(),
            "mutation_id was already used for a different request".to_string(),
            "mutation_id_reused",
        )
    }
}

fn is_unique_violation(error: &sqlx::Error) -> bool {
    matches!(
        error,
        sqlx::Error::Database(database_error)
            if database_error.kind() == sqlx::error::ErrorKind::UniqueViolation
    )
}

fn mutation_fingerprint(mutation: &CollectionSyncMutation) -> Result<String, AppError> {
    let payload = serde_json::to_vec(mutation).map_err(|error| {
        AppError::InternalError(anyhow::anyhow!(
            "Failed to fingerprint sync mutation: {error}"
        ))
    })?;
    Ok(hex::encode(Sha256::digest(payload)))
}

fn sync_result_from_error(
    mutation_id: &str,
    error: AppError,
) -> Result<CollectionSyncResult, AppError> {
    let status = match &error {
        AppError::BadRequest(_)
        | AppError::BadRequestWithCode { .. }
        | AppError::Validation { .. }
        | AppError::PayloadTooLarge(_)
        | AppError::PayloadTooLargeWithCode { .. }
        | AppError::NotFound(_)
        | AppError::Forbidden { .. } => CollectionSyncStatus::Rejected,
        AppError::Conflict(_) | AppError::ConflictWithCode { .. } => CollectionSyncStatus::Conflict,
        _ => return Err(error),
    };
    let message = match &error {
        AppError::Validation { fields } => format!("Validation failed: {fields:?}"),
        _ => error.to_string(),
    };

    Ok(CollectionSyncResult {
        mutation_id: mutation_id.to_string(),
        status,
        entry: None,
        error: Some(message),
        code: Some(error.code().to_string()),
    })
}

fn rejected_sync_result(mutation_id: &str, message: String, code: &str) -> CollectionSyncResult {
    CollectionSyncResult {
        mutation_id: mutation_id.to_string(),
        status: CollectionSyncStatus::Rejected,
        entry: None,
        error: Some(message),
        code: Some(code.to_string()),
    }
}

fn validate_collection_query(params: &CollectionQueryParams) -> Result<(), AppError> {
    if let Some(ref status) = params.status
        && status != "missing"
        && status != "owned"
        && status != "duplicate"
        && status != "wanted"
    {
        return Err(AppError::BadRequest(format!(
            "Invalid status filter '{status}'. Must be one of: owned, duplicate, wanted, missing"
        )));
    }
    if let Some(ref g) = params.condition_min {
        validate_condition_grade(g).map_err(AppError::BadRequest)?;
    }
    if let Some(ref g) = params.condition_max {
        validate_condition_grade(g).map_err(AppError::BadRequest)?;
    }
    // Both condition bounds must be provided together or not at all
    if params.condition_min.is_some() != params.condition_max.is_some() {
        return Err(AppError::BadRequest(
            "condition_min and condition_max must be provided together".to_string(),
        ));
    }
    if let Some(ref condition) = params.condition {
        validate_condition_grade(condition).map_err(AppError::BadRequest)?;
    }
    if params.edition.is_some() && params.series_slug.is_none() {
        return Err(AppError::BadRequest(
            "series_slug is required when filtering by edition".to_string(),
        ));
    }
    if params.issue_number == Some(0) {
        return Err(AppError::BadRequest(
            "issue_number must be greater than zero".to_string(),
        ));
    }
    if params.issue_id == Some(0) {
        return Err(AppError::BadRequest(
            "issue_id must be greater than zero".to_string(),
        ));
    }
    if let Some(ref sort) = params.sort {
        validate_collection_sort(sort).map_err(AppError::BadRequest)?;
    }
    if let Some(ref direction) = params.sort_dir {
        validate_sort_direction(direction).map_err(AppError::BadRequest)?;
    }

    if params.status.as_deref() == Some("missing") {
        params.series_slug.as_deref().ok_or_else(|| {
            AppError::BadRequest(
                "series_slug is required when filtering by status=missing".to_string(),
            )
        })?;
        if params.condition.is_some()
            || params.condition_min.is_some()
            || params.condition_max.is_some()
        {
            return Err(AppError::BadRequest(
                "condition filters cannot be used with status=missing".to_string(),
            ));
        }
        if let Some(ref sort) = params.sort {
            validate_missing_collection_sort(sort).map_err(AppError::BadRequest)?;
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// POST /api/v1/me/collection
// ---------------------------------------------------------------------------

#[utoipa::path(
    post,
    path = "/api/v1/me/collection",
    operation_id = "collection_add_to_collection",
    tag = "collection",
    summary = "Add to collection",
    description = "Add to collection. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    request_body = AddCollectionEntryRequest,
    responses(
        (status = 201, description = "Successful operation", body = CollectionEntryResponse),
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
async fn add_to_collection(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(body): Json<AddCollectionEntryRequest>,
) -> Result<(StatusCode, Json<CollectionEntryResponse>), AppError> {
    for attempt in 1..=5_u8 {
        match add_to_collection_once(&state, &auth, &body).await {
            Err(error) if attempt < 5 && is_retryable_collection_transaction_error(&error) => {
                tracing::warn!(
                    attempt,
                    "Collection creation transaction was rolled back; retrying"
                );
                tokio::time::sleep(std::time::Duration::from_millis(
                    50 * 2_u64.pow(u32::from(attempt - 1)),
                ))
                .await;
            }
            result => return result,
        }
    }
    unreachable!("the bounded transaction retry loop always returns")
}

async fn add_to_collection_once(
    state: &AppState,
    auth: &AuthUser,
    body: &AddCollectionEntryRequest,
) -> Result<(StatusCode, Json<CollectionEntryResponse>), AppError> {
    let mut transaction = state.inner.pool.begin().await?;
    let entry = add_to_collection_in_transaction(&mut transaction, auth, body).await?;
    transaction.commit().await?;

    Ok((StatusCode::CREATED, Json(entry)))
}

pub(crate) async fn add_to_collection_in_transaction(
    transaction: &mut sqlx::Transaction<'_, sqlx::MySql>,
    auth: &AuthUser,
    body: &AddCollectionEntryRequest,
) -> Result<CollectionEntryResponse, AppError> {
    // Validate fields
    let status = body.status.as_deref().unwrap_or("owned");
    validate_status_condition(status, body.condition_grade.as_deref())
        .map_err(AppError::BadRequest)?;
    if body.copy_number == Some(0) {
        return Err(AppError::BadRequest(
            "copy_number must be at least 1".to_string(),
        ));
    }

    let notes = normalize_collection_note(body.notes.as_deref()).map_err(AppError::BadRequest)?;

    // Acquire issue/user locks before the first consistent read. Otherwise a
    // transaction waiting for another create can retain a stale allocation snapshot.
    crate::db::trade_matching::lock_reconciliation_users_for_issues(
        transaction,
        auth.user_id,
        &[body.issue_id],
    )
    .await?;
    let edition_specified = body.edition_specified.unwrap_or(status != "wanted");
    let target = editions::resolve_entry_target(transaction, body.issue_id, edition_specified)
        .await?
        .ok_or_else(|| issue_not_found(body.issue_id))?;

    let copy_number = match body.copy_number {
        Some(copy_number) => copy_number,
        None => allocate_copy_number(transaction, auth.user_id, target.issue_id).await?,
    };
    let entry_id = collection::add_entry_on_connection(
        transaction,
        collection::NewCollectionEntry {
            user_id: auth.user_id,
            issue_id: target.issue_id,
            copy_number,
            condition_grade: body.condition_grade.as_deref(),
            status,
            notes,
            edition_specified: target.edition_specified,
        },
    )
    .await
    .map_err(|e| {
        // Detect duplicate key violation
        if let sqlx::Error::Database(ref db_err) = e
            && db_err.kind() == sqlx::error::ErrorKind::UniqueViolation
        {
            return AppError::BadRequestWithCode {
                message: "Duplicate entry: this issue with the same copy number already exists in your collection".to_string(),
                code: "copy_already_exists".to_string(),
            };
        }
        AppError::InternalError(anyhow::Error::new(e).context("Inserting a collection copy"))
    })?;

    let row = collection::find_entry_row_by_id_and_user_on_connection(
        transaction,
        entry_id,
        auth.user_id,
    )
    .await?
    .ok_or_else(|| {
        AppError::InternalError(anyhow::anyhow!("Failed to retrieve newly created entry"))
    })?;

    if matches!(status, "duplicate" | "wanted") {
        crate::db::trade_matching::reconcile_user_matches(transaction, auth.user_id)
            .await
            .map_err(|error| {
                AppError::InternalError(
                    anyhow::Error::new(error).context("Reconciling collection matches"),
                )
            })?;
    }

    Ok(CollectionEntryResponse::from(&row))
}

fn issue_not_found(issue_id: u32) -> AppError {
    AppError::NotFound(format!("Issue {issue_id} not found"))
}

async fn allocate_copy_number(
    connection: &mut sqlx::MySqlConnection,
    user_id: u32,
    issue_id: u32,
) -> Result<u8, AppError> {
    collection::next_copy_number_on_connection(connection, user_id, issue_id)
        .await
        .map_err(|error| {
            AppError::InternalError(
                anyhow::Error::new(error).context("Allocating a collection copy"),
            )
        })?
        .ok_or_else(|| AppError::ConflictWithCode {
            message: "No free copy number is available for this issue".to_string(),
            code: "collection_capacity_exceeded".to_string(),
        })
}

// ---------------------------------------------------------------------------
// PATCH /api/v1/me/collection/:id
// ---------------------------------------------------------------------------

#[utoipa::path(
    patch,
    path = "/api/v1/me/collection/{id}",
    operation_id = "collection_update_entry",
    tag = "collection",
    summary = "Update entry",
    description = "Update entry. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "id", minimum = 1)),
    request_body = UpdateCollectionEntryRequest,
    responses(
        (status = 200, description = "Successful operation", body = CollectionEntryResponse),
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
async fn update_entry(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(entry_id): Path<u32>,
    Json(body): Json<UpdateCollectionEntryRequest>,
) -> Result<Json<CollectionEntryResponse>, AppError> {
    let updated = crate::services::transaction_retry::retry_transaction(
        "updating collection entry",
        || async {
            let mut transaction = state.inner.pool.begin().await?;
            let updated =
                update_entry_in_transaction(&mut transaction, &auth, entry_id, &body).await?;
            transaction.commit().await?;
            Ok(updated)
        },
    )
    .await?;

    process_collection_photo_deletions(&state, entry_id, updated.photo_storage_keys).await;

    Ok(Json(updated.entry))
}

struct UpdatedCollectionEntry {
    entry: CollectionEntryResponse,
    photo_storage_keys: Vec<String>,
}

async fn update_entry_in_transaction(
    transaction: &mut sqlx::Transaction<'_, sqlx::MySql>,
    auth: &AuthUser,
    entry_id: u32,
    body: &UpdateCollectionEntryRequest,
) -> Result<UpdatedCollectionEntry, AppError> {
    // Reject empty updates — at least one field must be provided
    if body.condition_grade.is_none()
        && body.status.is_none()
        && body.notes.is_none()
        && !changes_edition(body)
    {
        return Err(AppError::BadRequest(
            "At least one field (condition_grade, status, notes, issue_id, or edition_specified) \
             must be provided"
                .to_string(),
        ));
    }

    // A present but empty note explicitly clears the stored value. Omitting the
    let notes_param = body
        .notes
        .as_deref()
        .map(|note| normalize_collection_note(Some(note)))
        .transpose()
        .map_err(AppError::BadRequest)?;

    if body.status.is_some() || body.condition_grade.is_some() || changes_edition(body) {
        trade_matching::prepare_entry_mutation_in_transaction(
            transaction,
            auth.user_id,
            entry_id,
            body.issue_id,
        )
        .await?;
    }

    let existing =
        collection::find_entry_by_id_and_user_on_connection(transaction, entry_id, auth.user_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Collection entry {entry_id} not found")))?;
    if let Some(base_revision) = body.base_revision
        && existing.revision != base_revision
    {
        return Err(AppError::ConflictWithCode {
            message: "The collection entry changed on the server".to_string(),
            code: "collection_revision_conflict".to_string(),
        });
    }

    let final_status = body.status.as_deref().unwrap_or(&existing.status);
    let final_condition = body
        .condition_grade
        .as_deref()
        .or(existing.condition_grade.as_deref());
    validate_status_condition(final_status, final_condition).map_err(AppError::BadRequest)?;
    let target = find_changed_target(transaction, &existing, body).await?;

    let photo_storage_keys = if final_status == "wanted" && existing.status != "wanted" {
        crate::db::media::enqueue_entry_photo_deletions(transaction, entry_id, auth.user_id).await?
    } else {
        Vec::new()
    };

    collection::update_entry_on_connection(
        transaction,
        entry_id,
        auth.user_id,
        &collection::CollectionEntryChanges {
            condition_grade: body.condition_grade.as_deref(),
            status: body.status.as_deref(),
            notes: notes_param,
            target,
        },
    )
    .await?;

    let row = collection::find_entry_row_by_id_and_user_on_connection(
        transaction,
        entry_id,
        auth.user_id,
    )
    .await?
    .ok_or_else(|| AppError::InternalError(anyhow::anyhow!("Failed to retrieve updated entry")))?;

    if body.status.is_some()
        || target.is_some()
        || (body.condition_grade.is_some()
            && matches!(existing.status.as_str(), "duplicate" | "wanted"))
    {
        crate::db::trade_matching::reconcile_user_matches(transaction, auth.user_id)
            .await
            .map_err(|error| {
                AppError::InternalError(
                    anyhow::Error::new(error).context("Reconciling collection matches"),
                )
            })?;
    }

    Ok(UpdatedCollectionEntry {
        entry: CollectionEntryResponse::from(&row),
        photo_storage_keys,
    })
}

const fn changes_edition(body: &UpdateCollectionEntryRequest) -> bool {
    body.issue_id.is_some() || body.edition_specified.is_some()
}

/// Issue, edition marker, and copy number of an entry whose edition changes, or `None` if it stays
/// where it is.
async fn find_changed_target(
    connection: &mut sqlx::MySqlConnection,
    existing: &CollectionEntry,
    body: &UpdateCollectionEntryRequest,
) -> Result<Option<(EntryTarget, u8)>, AppError> {
    let current = EntryTarget {
        issue_id: existing.issue_id,
        edition_specified: existing.edition_specified,
    };
    let issue_id = body.issue_id.unwrap_or(current.issue_id);
    let requested = EntryTarget {
        issue_id,
        edition_specified: body
            .edition_specified
            .unwrap_or(issue_id != current.issue_id || current.edition_specified),
    };
    if requested == current {
        return Ok(None);
    }
    if !novels::share_a_novel(connection, current.issue_id, issue_id).await? {
        return Err(AppError::BadRequestWithCode {
            message: "The entry can only move to an issue with one of its novels".to_string(),
            code: "edition_without_common_novel".to_string(),
        });
    }
    let target = editions::resolve_entry_target(connection, issue_id, requested.edition_specified)
        .await?
        .ok_or_else(|| issue_not_found(issue_id))?;
    if target == current {
        return Ok(None);
    }
    let copy_number = if target.issue_id == current.issue_id {
        existing.copy_number
    } else {
        allocate_copy_number(connection, existing.user_id, target.issue_id).await?
    };
    Ok(Some((target, copy_number)))
}

async fn process_collection_photo_deletions(
    state: &AppState,
    entry_id: u32,
    photo_storage_keys: Vec<String>,
) {
    for storage_key in photo_storage_keys {
        if let Err(error) = crate::services::media::process_deletion_key(
            &state.inner.pool,
            &state.inner.media_storage,
            &storage_key,
        )
        .await
        {
            tracing::warn!(entry_id, error = %error, "Collection photo deletion queued for retry");
        }
    }
}

// ---------------------------------------------------------------------------
// DELETE /api/v1/me/collection/:id
// ---------------------------------------------------------------------------

#[utoipa::path(
    delete,
    path = "/api/v1/me/collection/{id}",
    operation_id = "collection_delete_entry",
    tag = "collection",
    summary = "Delete entry",
    description = "Delete entry. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(("id" = u32, Path, description = "id", minimum = 1)),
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
async fn delete_entry(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(entry_id): Path<u32>,
) -> Result<StatusCode, AppError> {
    for attempt in 1..=5_u8 {
        match delete_entry_once(&state, &auth, entry_id).await {
            Err(error) if attempt < 5 && is_retryable_collection_transaction_error(&error) => {
                tracing::warn!(
                    entry_id,
                    attempt,
                    "Collection deletion transaction was rolled back; retrying"
                );
                tokio::time::sleep(std::time::Duration::from_millis(
                    50 * 2_u64.pow(u32::from(attempt - 1)),
                ))
                .await;
            }
            result => return result,
        }
    }
    unreachable!("the bounded transaction retry loop always returns")
}

async fn delete_entry_once(
    state: &AppState,
    auth: &AuthUser,
    entry_id: u32,
) -> Result<StatusCode, AppError> {
    let mut transaction = state.inner.pool.begin().await?;
    trade_matching::prepare_entry_mutation_in_transaction(
        &mut transaction,
        auth.user_id,
        entry_id,
        None,
    )
    .await?;
    let photo_storage_keys =
        crate::db::media::enqueue_entry_photo_deletions(&mut transaction, entry_id, auth.user_id)
            .await?;
    let deleted =
        collection::delete_entry_on_connection(&mut transaction, entry_id, auth.user_id).await?;

    if !deleted {
        return Err(AppError::NotFound(format!(
            "Collection entry {entry_id} not found"
        )));
    }

    crate::db::trade_matching::reconcile_user_matches(&mut transaction, auth.user_id).await?;
    transaction.commit().await?;

    for storage_key in photo_storage_keys {
        if let Err(error) = crate::services::media::process_deletion_key(
            &state.inner.pool,
            &state.inner.media_storage,
            &storage_key,
        )
        .await
        {
            tracing::warn!(entry_id, error = %error, "Collection photo deletion queued for retry");
        }
    }

    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------
// GET /api/v1/me/collection/by-issue/:issue_id
// ---------------------------------------------------------------------------

#[utoipa::path(
    get,
    path = "/api/v1/me/collection/by-issue/{issue_id}",
    operation_id = "collection_get_entry_by_issue",
    tag = "collection",
    summary = "Get entry by issue",
    description = "Return the selected entry for an issue, or JSON null if the user has no entry. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    params(("issue_id" = u32, Path, description = "issue id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = Option<CollectionEntryResponse>),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_entry_by_issue(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(issue_id): Path<u32>,
) -> Result<Json<Option<CollectionEntryResponse>>, AppError> {
    let row =
        collection::find_entry_row_by_issue_and_user(&state.inner.pool, issue_id, auth.user_id)
            .await?;
    Ok(Json(row.as_ref().map(CollectionEntryResponse::from)))
}

// ---------------------------------------------------------------------------
// GET /api/v1/me/collection/stats
// ---------------------------------------------------------------------------

#[utoipa::path(
    get,
    path = "/api/v1/me/collection/stats",
    operation_id = "collection_collection_stats",
    tag = "collection",
    summary = "Collection stats",
    description = "Collection stats. Requires an active account; resource ownership and visibility are checked by the backend.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = CollectionStatsResponse),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn collection_stats(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Json<CollectionStatsResponse>, AppError> {
    Ok(Json(
        build_collection_stats(&state.inner.pool, auth.user_id).await?,
    ))
}

#[allow(clippy::similar_names)]
pub(super) async fn build_collection_stats(
    pool: &sqlx::MySqlPool,
    user_id: u32,
) -> Result<CollectionStatsResponse, AppError> {
    let stats = collection::get_collection_stats(pool, user_id).await?;
    let series = collection::get_series_stats(pool, user_id).await?;
    let editions = collection::get_edition_stats(pool, user_id).await?;

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let total_owned = stats.total_owned as u32;

    let series_stats = series
        .iter()
        .map(|s| {
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let imported = s.imported_total as u32;
            let total = resolve_series_total(s.declared_total, imported);
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let owned = s.owned_count as u32;
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let duplicate = s.duplicate_count as u32;
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let wanted = s.wanted_count as u32;
            let editions = editions
                .iter()
                .filter(|edition| edition.series_id == s.series_id);
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let unknown_edition_copies = editions
                .clone()
                .map(|edition| edition.unknown_copies)
                .sum::<i64>() as u32;

            SeriesStatsEntry {
                series_id: s.series_id,
                series_name: s.series_name.clone(),
                series_slug: s.series_slug.clone(),
                total_in_series: total,
                owned_count: owned,
                duplicate_count: duplicate,
                wanted_count: wanted,
                progress_percent: calculate_progress(owned, total),
                editions: editions
                    .filter(|edition| edition.owned_count > 0)
                    .map(|edition| edition_stats(edition, total))
                    .collect(),
                unknown_edition_copies,
            }
        })
        .collect::<Vec<_>>();

    let (total_issues, overall_progress) = calculate_overall_stats(&series_stats);

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    Ok(CollectionStatsResponse {
        total_issues,
        total_physical_owned: stats.total_physical_owned as u32,
        total_owned,
        total_duplicate: stats.total_duplicate as u32,
        total_wanted: stats.total_wanted as u32,
        overall_progress_percent: overall_progress,
        series_stats,
    })
}

/// The main edition is as large as the series, even while some of its issues are not imported yet.
fn edition_stats(
    edition: &collection::EditionStatsRow,
    series_total: Option<u32>,
) -> EditionStatsEntry {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let (issue_count, owned_count) = (edition.issue_count as u32, edition.owned_count as u32);
    let total_in_edition = series_total
        .filter(|_| edition.is_main)
        .unwrap_or(issue_count);
    EditionStatsEntry {
        key: edition.edition_key.clone(),
        name: edition.name.clone(),
        is_main: edition.is_main,
        total_in_edition,
        owned_count,
        progress_percent: calculate_progress(owned_count, Some(total_in_edition)),
    }
}

fn resolve_series_total(declared_total: Option<u32>, imported_total: u32) -> Option<u32> {
    match declared_total {
        Some(declared) => Some(declared.max(imported_total)),
        None if imported_total > 0 => Some(imported_total),
        None => None,
    }
}

fn calculate_progress(owned: u32, total: Option<u32>) -> Option<f64> {
    total
        .filter(|total| *total > 0)
        .map(|total| (f64::from(owned.min(total)) / f64::from(total)) * 100.0)
}

fn calculate_overall_stats(series_stats: &[SeriesStatsEntry]) -> (Option<u32>, Option<f64>) {
    if series_stats.is_empty()
        || series_stats
            .iter()
            .any(|series| series.total_in_series.is_none())
    {
        return (None, None);
    }

    let total_issues = series_stats.iter().fold(0u32, |sum, series| {
        sum.saturating_add(series.total_in_series.unwrap_or_default())
    });
    let total_owned = series_stats.iter().fold(0u32, |sum, series| {
        if series.total_in_series.is_some_and(|total| total > 0) {
            sum.saturating_add(series.owned_count)
        } else {
            sum
        }
    });
    let total_issues = Some(total_issues);

    (total_issues, calculate_progress(total_owned, total_issues))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};

    use axum::response::IntoResponse;
    use lilly_importer_core::adapter::AdapterRegistry;
    use serde_json::json;
    use sqlx::mysql::MySqlPoolOptions;

    use super::*;
    use crate::db::test_fixtures::insert_issue;
    use crate::models::collection::{
        SeriesStatsEntry, validate_collection_sort, validate_condition_grade,
        validate_sort_direction, validate_status,
    };
    use crate::routes::AppStateInner;
    use crate::services::email::EmailService;
    use crate::services::import_scheduler::ImportSchedulerConfig;
    use crate::services::transfer_tests::{self, Fixture};

    fn series_stats(owned_count: u32, total_in_series: Option<u32>) -> SeriesStatsEntry {
        SeriesStatsEntry {
            series_id: 1,
            series_name: "Test series".to_string(),
            series_slug: "test-series".to_string(),
            total_in_series,
            owned_count,
            duplicate_count: 0,
            wanted_count: 0,
            progress_percent: calculate_progress(owned_count, total_in_series),
            editions: Vec::new(),
            unknown_edition_copies: 0,
        }
    }

    #[test]
    fn test_status_filter_values() {
        // Valid collection statuses
        for s in &["owned", "duplicate", "wanted"] {
            assert!(validate_status(s).is_ok());
        }
        // "missing" is virtual (not stored) → rejected by validate_status
        assert!(validate_status("missing").is_err());
    }

    #[test]
    fn test_condition_grade_filter_values() {
        for g in &["Z0", "Z1", "Z2", "Z3", "Z4"] {
            assert!(validate_condition_grade(g).is_ok());
        }
        assert!(validate_condition_grade("Z5").is_err());
        assert!(validate_condition_grade("Z6").is_err());
    }

    #[test]
    fn test_sort_filter_values() {
        for sort in &[
            "series",
            "issue_number",
            "condition",
            "title",
            "author",
            "added",
        ] {
            assert!(validate_collection_sort(sort).is_ok());
        }
        assert!(validate_collection_sort("unknown").is_err());
        assert!(validate_sort_direction("asc").is_ok());
        assert!(validate_sort_direction("desc").is_ok());
        assert!(validate_sort_direction("random").is_err());
    }

    #[test]
    fn series_total_prefers_the_larger_known_value() {
        assert_eq!(resolve_series_total(Some(620), 600), Some(620));
        assert_eq!(resolve_series_total(Some(600), 620), Some(620));
        assert_eq!(resolve_series_total(Some(0), 0), Some(0));
        assert_eq!(resolve_series_total(None, 620), Some(620));
        assert_eq!(resolve_series_total(None, 0), None);
    }

    #[test]
    fn progress_handles_known_unknown_and_zero_totals() {
        assert_eq!(calculate_progress(50, Some(200)), Some(25.0));
        assert_eq!(calculate_progress(250, Some(200)), Some(100.0));
        assert_eq!(calculate_progress(0, Some(0)), None);
        assert_eq!(calculate_progress(0, None), None);
    }

    #[test]
    fn overall_stats_require_every_series_total_to_be_known() {
        let mixed_totals = [series_stats(10, Some(10)), series_stats(0, None)];
        assert_eq!(calculate_overall_stats(&mixed_totals), (None, None));

        let known_totals = [series_stats(10, Some(10)), series_stats(5, Some(10))];
        assert_eq!(
            calculate_overall_stats(&known_totals),
            (Some(20), Some(75.0))
        );

        assert_eq!(calculate_overall_stats(&[]), (None, None));
    }

    async fn call(
        fixture: &Fixture,
        method: &str,
        path: &str,
        body: serde_json::Value,
    ) -> (axum::http::StatusCode, serde_json::Value) {
        let response = fixture
            .request(
                Some(fixture.owner),
                method,
                &format!("/api/v1/me/collection{path}"),
                body.to_string().into(),
                false,
                Some("application/json"),
            )
            .await;
        (response.status(), transfer_tests::value(response).await)
    }

    fn edition_of(entry: &serde_json::Value) -> (u64, u64, bool) {
        (
            entry["issue_id"].as_u64().unwrap(),
            entry["copy_number"].as_u64().unwrap(),
            entry["edition_specified"].as_bool().unwrap(),
        )
    }

    /// See `Fixture::add_second_edition` for the issues.
    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn entries_can_change_their_edition_and_keep_everything_else() {
        if std::env::var("DATABASE_URL").is_err() {
            return;
        }
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let second = fixture.add_second_edition().await;
        let [main, reprint] = [u64::from(fixture.issues[0]), u64::from(second.issues[0])];

        // A copy has a known edition by default, a wish accepts any.
        let (_, copy) = call(
            &fixture,
            "POST",
            "",
            json!({"issue_id": reprint, "condition_grade": "Z1", "notes": "Aufkleber"}),
        )
        .await;
        assert_eq!(edition_of(&copy), (reprint, 1, true));
        let (_, wish) = call(
            &fixture,
            "POST",
            "",
            json!({"issue_id": reprint, "status": "wanted"}),
        )
        .await;
        assert_eq!(edition_of(&wish), (main, 1, false));
        let (_, unknown) = call(
            &fixture,
            "POST",
            "",
            json!({"issue_id": reprint, "condition_grade": "Z3", "edition_specified": false}),
        )
        .await;
        assert_eq!(edition_of(&unknown), (main, 2, false));

        sqlx::query(
            "INSERT INTO collection_photos
                 (entry_id, storage_key, media_type, byte_size, width, height, sort_order)
             VALUES (?, ?, 'image/jpeg', 10, 1, 1, 0)",
        )
        .bind(copy["id"].as_u64())
        .bind(format!("edition-{}.jpg", fixture.slug))
        .execute(pool)
        .await
        .unwrap();
        let photos = async || {
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM collection_photos WHERE entry_id = ?",
            )
            .bind(copy["id"].as_u64())
            .fetch_one(pool)
            .await
            .unwrap()
        };
        let path = format!("/{}", copy["id"]);
        // The numbers 1 and 2 of the main issue are taken.
        let (status, moved) = call(&fixture, "PATCH", &path, json!({"issue_id": main})).await;
        assert_eq!(status, axum::http::StatusCode::OK, "{moved}");
        assert_eq!(edition_of(&moved), (main, 3, true));
        assert_eq!(moved["edition"]["name"], "1. Auflage");
        assert_eq!(
            (&moved["condition_grade"], &moved["notes"]),
            (&json!("Z1"), &json!("Aufkleber"))
        );
        assert_eq!(photos().await, 1);
        // Only the certainty changes, so the copy keeps its number.
        let (_, uncertain) = call(
            &fixture,
            "PATCH",
            &path,
            json!({"edition_specified": false}),
        )
        .await;
        assert_eq!(edition_of(&uncertain), (main, 3, false));
        // A request without an edition leaves it alone.
        let (_, noted) = call(&fixture, "PATCH", &path, json!({"condition_grade": "Z2"})).await;
        assert_eq!(edition_of(&noted), (main, 3, false));
        // The wish can name an edition and return to any.
        let wish_path = format!("/{}", wish["id"]);
        let (_, specific) = call(&fixture, "PATCH", &wish_path, json!({"issue_id": reprint})).await;
        assert_eq!(edition_of(&specific), (reprint, 1, true));
        let (_, open) = call(
            &fixture,
            "PATCH",
            &wish_path,
            json!({"edition_specified": false}),
        )
        .await;
        assert_eq!(edition_of(&open), (main, 1, false));

        for issue in [fixture.issues[1], u32::MAX] {
            let (status, error) = call(&fixture, "PATCH", &path, json!({"issue_id": issue})).await;
            assert_eq!(status, axum::http::StatusCode::BAD_REQUEST, "{error}");
            assert_eq!(error["code"], "edition_without_common_novel");
        }

        // All issues of the novel, no matter from which edition the page was opened.
        for issue in [main, reprint] {
            let (_, list) = call(
                &fixture,
                "GET",
                &format!("?issue_id={issue}&any_edition=true"),
                json!(null),
            )
            .await;
            assert_eq!(list["total"], 3);
        }
        let (_, list) = call(
            &fixture,
            "GET",
            &format!("?issue_id={reprint}"),
            json!(null),
        )
        .await;
        assert_eq!(list["total"], 0);

        // Copies that an accepted trade reserves are fixed.
        let trade = sqlx::query(
            "INSERT INTO trades (initiator_id, responder_id, status) VALUES (?, ?, 'accepted')",
        )
        .bind(fixture.owner)
        .bind(fixture.other)
        .execute(pool)
        .await
        .unwrap()
        .last_insert_id();
        sqlx::query(
            "INSERT INTO trade_items
                 (trade_id, offer_entry_id, issue_id, offered_by_user_id, receiving_user_id,
                  copy_number_snapshot, condition_grade_snapshot, edition_specified_snapshot,
                  wanted_issue_id_snapshot, wanted_edition_specified_snapshot)
             VALUES (?, ?, ?, ?, ?, 3, 'Z2', FALSE, ?, FALSE)",
        )
        .bind(trade)
        .bind(copy["id"].as_u64())
        .bind(main)
        .bind(fixture.owner)
        .bind(fixture.other)
        .bind(main)
        .execute(pool)
        .await
        .unwrap();
        for change in [
            json!({"issue_id": reprint}),
            json!({"edition_specified": true}),
        ] {
            let (status, error) = call(&fixture, "PATCH", &path, change).await;
            assert_eq!(status, axum::http::StatusCode::CONFLICT, "{error}");
            assert_eq!(error["code"], "entry_reserved_by_trade");
        }
        fixture.finish().await;
    }

    fn numbers(page: &serde_json::Value) -> Vec<u64> {
        page["data"]
            .as_array()
            .unwrap_or_else(|| panic!("no page: {page}"))
            .iter()
            .map(|item| item["issue_number"].as_u64().unwrap())
            .collect()
    }

    /// See `Fixture::add_second_edition` for the issues.
    #[tokio::test]
    async fn gaps_entries_and_progress_can_be_limited_to_an_edition() {
        if std::env::var("DATABASE_URL").is_err() {
            return;
        }
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let second = fixture.add_second_edition().await;
        let slug = &fixture.slug;
        for entry in [
            json!({"issue_id": second.issues[0], "condition_grade": "Z1"}),
            json!({"issue_id": fixture.issues[1], "condition_grade": "Z3", "edition_specified": false}),
            json!({"issue_id": fixture.issues[3], "status": "wanted"}),
        ] {
            let (status, body) = call(&fixture, "POST", "", entry).await;
            assert_eq!(status, axum::http::StatusCode::CREATED, "{body}");
        }
        let list = async |query: &str| {
            let path = format!("?series_slug={slug}{query}");
            let (status, body) = call(&fixture, "GET", &path, json!(null)).await;
            assert_eq!(status, axum::http::StatusCode::OK, "{body}");
            assert_eq!(body["total"], body["data"].as_array().unwrap().len());
            body
        };

        // Any copy or wish fills a gap of the series, whereas an edition needs one of its own. A
        // wish for any edition also asks for the issue of this edition.
        let gaps = list("&status=missing").await;
        assert_eq!(numbers(&gaps), [3]);
        assert_eq!(gaps["data"][0]["edition_specified"], false);
        let gaps = list("&status=missing&edition=1").await;
        assert_eq!(numbers(&gaps), [1, 2, 3]);
        assert_eq!(gaps["data"][0]["edition_specified"], true);
        assert_eq!(gaps["data"][0]["edition"]["name"], "1. Auflage");
        assert_eq!(numbers(&list("&status=missing&edition=2").await), [12, 13]);
        let wish =
            json!({"issue_id": second.issues[2], "status": "wanted", "edition_specified": true});
        call(&fixture, "POST", "", wish).await;
        assert_eq!(numbers(&list("&status=missing&edition=2").await), [12]);
        assert_eq!(
            numbers(&list("&status=missing&edition=2&issue_number=13").await),
            [] as [u64; 0]
        );

        // Entries whose edition is not certain belong to none in particular.
        assert_eq!(numbers(&list("").await), [2, 4, 11, 13]);
        assert_eq!(numbers(&list("&edition=1").await), [] as [u64; 0]);
        assert_eq!(numbers(&list("&edition=2").await), [11, 13]);
        assert_eq!(numbers(&list("&edition=2&status=owned").await), [11]);

        let statistics = async || {
            let (_, body) = call(&fixture, "GET", "/stats", json!(null)).await;
            body["series_stats"][0].clone()
        };
        let figures = statistics().await;
        assert_eq!(
            (&figures["owned_count"], &figures["total_in_series"]),
            (&json!(2), &json!(4))
        );
        assert_eq!(figures["unknown_edition_copies"], 1);
        assert_eq!(
            figures["editions"],
            json!([{
                "key": "2", "name": "2. Auflage", "is_main": false,
                "total_in_edition": 3, "owned_count": 1, "progress_percent": 1.0 / 3.0 * 100.0
            }])
        );
        let copy = json!({"issue_id": fixture.issues[0], "condition_grade": "Z1"});
        for _ in 0..2 {
            call(&fixture, "POST", "", copy.clone()).await;
        }
        let figures = statistics().await;
        assert_eq!(figures["owned_count"], 2);
        assert_eq!(
            figures["editions"][0],
            json!({
                "key": "1", "name": "1. Auflage", "is_main": true,
                "total_in_edition": 4, "owned_count": 1, "progress_percent": 25.0
            })
        );

        for (path, expected) in [
            (format!("?series_slug={slug}&edition=9"), 404),
            (format!("?series_slug={slug}&edition=%C3%A4"), 404),
            (format!("?series_slug={slug}&status=missing&edition="), 404),
            ("?edition=1".to_string(), 400),
        ] {
            let (status, body) = call(&fixture, "GET", &path, json!(null)).await;
            assert_eq!(status.as_u16(), expected, "{path}: {body}");
        }

        // A hidden edition cannot be chosen, and the only one left needs no figures of its own.
        fixture.set_edition_active(second.id, false).await;
        let path = format!("?series_slug={slug}&edition=2");
        let (status, _) = call(&fixture, "GET", &path, json!(null)).await;
        assert_eq!(status, axum::http::StatusCode::NOT_FOUND);
        let figures = statistics().await;
        assert_eq!(figures["editions"], json!([]));
        assert_eq!(figures["unknown_edition_copies"], 0);
        fixture.finish().await;
    }

    /// See `Fixture::add_second_edition` for the issues.
    #[tokio::test]
    async fn offline_changes_and_the_snapshot_know_every_edition() {
        if std::env::var("DATABASE_URL").is_err() {
            return;
        }
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let second = fixture.add_second_edition().await;
        let [main, reprint] = [u64::from(fixture.issues[0]), u64::from(second.issues[0])];
        let mutations = json!({"mutations": [{
            "operation": "create",
            "mutation_id": "5f0f6d1c-8b7a-4a53-9d0f-0a6a0f6f8f01",
            "entry": {
                "issue_id": reprint, "condition_grade": "Z2", "status": "owned",
                "edition_specified": true
            }
        }]});
        let (_, created) = call(&fixture, "POST", "/sync", mutations).await;
        let created = &created["results"][0];
        assert_eq!(created["status"], "applied", "{created}");
        assert_eq!(edition_of(&created["entry"]), (reprint, 1, true));
        let mutations = json!({"mutations": [{
            "operation": "update",
            "mutation_id": "5f0f6d1c-8b7a-4a53-9d0f-0a6a0f6f8f02",
            "entry_id": created["entry"]["id"],
            "base_revision": created["entry"]["revision"],
            "changes": {"issue_id": reprint, "edition_specified": false}
        }]});
        let (_, updated) = call(&fixture, "POST", "/sync", mutations.clone()).await;
        assert_eq!(
            edition_of(&updated["results"][0]["entry"]),
            (main, 1, false)
        );
        let (_, repeated) = call(&fixture, "POST", "/sync", mutations).await;
        assert_eq!(repeated["results"][0]["status"], "already_applied");

        let (_, snapshot) = call(&fixture, "GET", "/offline-snapshot", json!(null)).await;
        assert_eq!(snapshot["schema_version"], 2);
        let series = snapshot["series"].as_array().unwrap();
        let series = series
            .iter()
            .find(|series| series["slug"] == fixture.slug)
            .unwrap();
        assert_eq!(
            series["active_editions"],
            json!([
                {"key": "1", "name": "1. Auflage", "is_main": true, "identification": null},
                {"key": "2", "name": "2. Auflage", "is_main": false, "identification": null}
            ])
        );
        let issues = snapshot["issues"].as_array().unwrap();
        let find = |id: u64| issues.iter().find(|issue| issue["id"] == id).unwrap();
        for id in [main, reprint] {
            let editions: Vec<_> = find(id)["editions"]
                .as_array()
                .unwrap()
                .iter()
                .map(|edition| edition["issue_id"].as_u64().unwrap())
                .collect();
            assert_eq!(editions, [main, reprint]);
        }
        assert_eq!(find(u64::from(fixture.issues[3]))["editions"], json!([]));
        fixture.finish().await;
    }

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn edition_crud_and_copy_allocation_work_against_mariadb() {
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
        let user_id = inserted_id(
            &sqlx::query("INSERT INTO users (email, display_name) VALUES (?, 'Edition Tester')")
                .bind(format!("collection-editions-{suffix}@example.test"))
                .execute(&pool)
                .await
                .expect("user fixture must be inserted"),
        );
        let series_id = inserted_id(
            &sqlx::query("INSERT INTO series (name, slug, active) VALUES (?, ?, TRUE)")
                .bind(format!("Collection Edition Test {suffix}"))
                .bind(format!("collection-edition-test-{suffix}"))
                .execute(&pool)
                .await
                .expect("series fixture must be inserted"),
        );
        let issue_id = insert_issue(&pool, series_id, 1, "Edition Target").await;
        let other_issue_id = insert_issue(&pool, series_id, 2, "Other Target").await;
        let media_root = std::env::temp_dir().join(format!("lilly-collection-edition-{suffix}"));
        let state = test_state(pool.clone(), media_root.clone());
        let auth = AuthUser {
            user_id,
            display_name: "Edition Tester".to_string(),
            role: "user".to_string(),
            auth_time: 0,
            session_version: 0,
        };

        let (_, Json(first)) = add_to_collection(
            State(state.clone()),
            auth.clone(),
            Json(AddCollectionEntryRequest {
                issue_id,
                condition_grade: Some("Z1".to_string()),
                status: Some("owned".to_string()),
                notes: None,
                copy_number: None,
                // The series has only one edition, so nothing about it can be unknown.
                edition_specified: Some(false),
            }),
        )
        .await
        .expect("first edition must be added");
        assert_eq!(first.copy_number, Some(1));
        assert!(first.edition_specified);

        let (_, Json(second)) = add_to_collection(
            State(state.clone()),
            auth.clone(),
            Json(AddCollectionEntryRequest {
                issue_id,
                condition_grade: Some("Z2".to_string()),
                status: Some("duplicate".to_string()),
                notes: None,
                copy_number: None,
                edition_specified: Some(true),
            }),
        )
        .await
        .expect("second edition must be added");
        assert_eq!(second.copy_number, Some(2));

        let by_issue = async |issue_id| {
            get_entry_by_issue(State(state.clone()), auth.clone(), Path(issue_id))
                .await
                .expect("the entry must be readable")
                .0
                .map(|entry| entry.issue_id)
        };
        assert_eq!(by_issue(issue_id).await, Some(issue_id));
        assert_eq!(by_issue(other_issue_id).await, None);

        let duplicate_copy = add_to_collection(
            State(state.clone()),
            auth.clone(),
            Json(AddCollectionEntryRequest {
                issue_id,
                condition_grade: Some("Z3".to_string()),
                status: Some("owned".to_string()),
                notes: None,
                copy_number: Some(2),
                edition_specified: None,
            }),
        )
        .await;
        let duplicate_copy = duplicate_copy.unwrap_err();
        assert_eq!(duplicate_copy.code(), "copy_already_exists");
        assert_eq!(
            duplicate_copy.into_response().status(),
            StatusCode::BAD_REQUEST
        );

        delete_entry(State(state.clone()), auth.clone(), Path(first.id))
            .await
            .expect("first edition must be deleted");
        let (_, Json(reallocated)) = add_to_collection(
            State(state.clone()),
            auth.clone(),
            Json(AddCollectionEntryRequest {
                issue_id,
                condition_grade: Some("Z0".to_string()),
                status: Some("owned".to_string()),
                notes: None,
                copy_number: None,
                edition_specified: None,
            }),
        )
        .await
        .expect("copy number hole must be reused");
        assert_eq!(reallocated.copy_number, Some(1));

        let Json(unchanged) = update_entry(
            State(state.clone()),
            auth.clone(),
            Path(second.id),
            Json(UpdateCollectionEntryRequest {
                condition_grade: None,
                status: None,
                notes: None,
                issue_id: Some(issue_id),
                edition_specified: Some(false),
                base_revision: None,
            }),
        )
        .await
        .expect("naming the current issue must change nothing");
        assert!(unchanged.edition_specified);
        assert_eq!(unchanged.copy_number, second.copy_number);

        let _other = add_to_collection(
            State(state.clone()),
            auth.clone(),
            Json(AddCollectionEntryRequest {
                issue_id: other_issue_id,
                condition_grade: Some("Z2".to_string()),
                status: Some("owned".to_string()),
                notes: None,
                copy_number: None,
                edition_specified: None,
            }),
        )
        .await
        .expect("other issue fixture must be added");
        let Json(filtered) = list_collection(
            State(state.clone()),
            auth.clone(),
            Query(CollectionQueryParams {
                issue_id: Some(issue_id),
                ..CollectionQueryParams::default()
            }),
        )
        .await
        .expect("issue copies must be filtered");
        assert_eq!(filtered.total, 2);
        assert!(filtered.data.iter().all(|entry| entry.issue_id == issue_id));

        let sync_issue_id = insert_issue(&pool, series_id, 3, "Offline Sync Target").await;
        let create_mutation = CollectionSyncMutation::Create {
            mutation_id: "18b89e92-36d8-4e12-a5c2-6f79a78fb929".to_string(),
            entry: AddCollectionEntryRequest {
                issue_id: sync_issue_id,
                condition_grade: Some("Z2".to_string()),
                status: Some("owned".to_string()),
                notes: Some("offline angelegt".to_string()),
                copy_number: None,
                edition_specified: None,
            },
        };
        let Json(first_sync) = sync_collection(
            State(state.clone()),
            auth.clone(),
            Json(CollectionSyncRequest {
                mutations: vec![create_mutation.clone()],
            }),
        )
        .await
        .expect("offline create must sync");
        assert_eq!(first_sync.results[0].status, CollectionSyncStatus::Applied);
        let synced_entry = first_sync.results[0]
            .entry
            .clone()
            .expect("applied mutation must return the entry");
        assert_eq!(synced_entry.revision, Some(1));

        let Json(retried_sync) = sync_collection(
            State(state.clone()),
            auth.clone(),
            Json(CollectionSyncRequest {
                mutations: vec![create_mutation],
            }),
        )
        .await
        .expect("identical retry must succeed");
        assert_eq!(
            retried_sync.results[0].status,
            CollectionSyncStatus::AlreadyApplied
        );
        let sync_copy_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM collection_entries WHERE user_id = ? AND issue_id = ?",
        )
        .bind(user_id)
        .bind(sync_issue_id)
        .fetch_one(&pool)
        .await
        .expect("synced entry count must be readable");
        assert_eq!(sync_copy_count, 1);

        let concurrent_issue_id =
            insert_issue(&pool, series_id, 4, "Concurrent Offline Sync Target").await;
        let concurrent_mutation = CollectionSyncMutation::Create {
            mutation_id: "e785a9bf-41fd-4e14-a1b8-59b144cbe777".to_string(),
            entry: AddCollectionEntryRequest {
                issue_id: concurrent_issue_id,
                condition_grade: Some("Z2".to_string()),
                status: Some("owned".to_string()),
                notes: Some("parallel angelegt".to_string()),
                copy_number: None,
                edition_specified: None,
            },
        };
        let (first_concurrent, second_concurrent) = tokio::join!(
            process_sync_mutation(&state, &auth, concurrent_mutation.clone()),
            process_sync_mutation(&state, &auth, concurrent_mutation)
        );
        let concurrent_results = [
            first_concurrent.expect("first concurrent sync must finish"),
            second_concurrent.expect("second concurrent sync must finish"),
        ];
        assert_eq!(
            concurrent_results
                .iter()
                .filter(|result| result.status == CollectionSyncStatus::Applied)
                .count(),
            1
        );
        assert_eq!(
            concurrent_results
                .iter()
                .filter(|result| result.status == CollectionSyncStatus::AlreadyApplied)
                .count(),
            1
        );
        let concurrent_copy_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM collection_entries WHERE user_id = ? AND issue_id = ?",
        )
        .bind(user_id)
        .bind(concurrent_issue_id)
        .fetch_one(&pool)
        .await
        .expect("concurrent sync entry count must be readable");
        assert_eq!(concurrent_copy_count, 1);
        let concurrent_receipt_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM collection_mutation_receipts
             WHERE user_id = ? AND mutation_id = ?",
        )
        .bind(user_id)
        .bind("e785a9bf-41fd-4e14-a1b8-59b144cbe777")
        .fetch_one(&pool)
        .await
        .expect("concurrent sync receipt count must be readable");
        assert_eq!(concurrent_receipt_count, 1);

        let Json(reused_id) = sync_collection(
            State(state.clone()),
            auth.clone(),
            Json(CollectionSyncRequest {
                mutations: vec![CollectionSyncMutation::Create {
                    mutation_id: "18b89e92-36d8-4e12-a5c2-6f79a78fb929".to_string(),
                    entry: AddCollectionEntryRequest {
                        issue_id: sync_issue_id,
                        condition_grade: Some("Z4".to_string()),
                        status: Some("owned".to_string()),
                        notes: None,
                        copy_number: None,
                        edition_specified: None,
                    },
                }],
            }),
        )
        .await
        .expect("reused ID must produce an item result");
        assert_eq!(reused_id.results[0].status, CollectionSyncStatus::Rejected);
        assert_eq!(
            reused_id.results[0].code.as_deref(),
            Some("mutation_id_reused")
        );

        let Json(unknown_issue) = sync_collection(
            State(state.clone()),
            auth.clone(),
            Json(CollectionSyncRequest {
                mutations: vec![CollectionSyncMutation::Create {
                    mutation_id: "5f0f4ab6-6c1c-4b2f-9a35-0f3a1d2f7c11".to_string(),
                    entry: AddCollectionEntryRequest {
                        issue_id: u32::MAX,
                        condition_grade: Some("Z4".to_string()),
                        status: Some("owned".to_string()),
                        notes: None,
                        copy_number: None,
                        edition_specified: None,
                    },
                }],
            }),
        )
        .await
        .expect("an unknown issue must produce an item result");
        assert_eq!(
            unknown_issue.results[0].status,
            CollectionSyncStatus::Rejected
        );
        assert_eq!(unknown_issue.results[0].code.as_deref(), Some("not_found"));

        let Json(conflict) = sync_collection(
            State(state.clone()),
            auth.clone(),
            Json(CollectionSyncRequest {
                mutations: vec![CollectionSyncMutation::Update {
                    mutation_id: "c3fccac0-0ed0-4df5-a743-ab2872790eb5".to_string(),
                    entry_id: synced_entry.id,
                    base_revision: 0,
                    changes: UpdateCollectionEntryRequest {
                        condition_grade: Some("Z1".to_string()),
                        status: None,
                        notes: None,
                        issue_id: None,
                        edition_specified: None,
                        base_revision: None,
                    },
                }],
            }),
        )
        .await
        .expect("stale update must produce a conflict result");
        assert_eq!(conflict.results[0].status, CollectionSyncStatus::Conflict);
        assert_eq!(
            conflict.results[0].code.as_deref(),
            Some("collection_revision_conflict")
        );
        assert_eq!(
            conflict.results[0]
                .entry
                .as_ref()
                .and_then(|entry| entry.revision),
            Some(1)
        );

        let Json(applied_update) = sync_collection(
            State(state.clone()),
            auth.clone(),
            Json(CollectionSyncRequest {
                mutations: vec![CollectionSyncMutation::Update {
                    mutation_id: "cd591217-c507-4cc3-b876-2864cf9c7526".to_string(),
                    entry_id: synced_entry.id,
                    base_revision: 1,
                    changes: UpdateCollectionEntryRequest {
                        condition_grade: Some("Z1".to_string()),
                        status: None,
                        notes: None,
                        issue_id: None,
                        edition_specified: None,
                        base_revision: None,
                    },
                }],
            }),
        )
        .await
        .expect("current update must be applied");
        assert_eq!(
            applied_update.results[0]
                .entry
                .as_ref()
                .and_then(|entry| entry.revision),
            Some(2)
        );

        let Json(snapshot) = offline_snapshot(State(state), auth)
            .await
            .expect("offline snapshot must load");
        assert_eq!(snapshot.user_id, user_id);
        assert_eq!(snapshot.schema_version, 2);
        // Every active series is available offline, whichever import module added it.
        assert!(snapshot.series.iter().any(|item| item.id == series_id));
        assert!(
            snapshot
                .issues
                .iter()
                .any(|issue| issue.id == sync_issue_id)
        );
        assert!(
            snapshot
                .collection_entries
                .iter()
                .any(|entry| entry.id == synced_entry.id && entry.revision == Some(2))
        );

        sqlx::query("DELETE FROM users WHERE id = ?")
            .bind(user_id)
            .execute(&pool)
            .await
            .expect("user fixture must be deleted");
        sqlx::query("DELETE FROM series WHERE id = ?")
            .bind(series_id)
            .execute(&pool)
            .await
            .expect("series fixture must be deleted");
        let _ = tokio::fs::remove_dir_all(media_root).await;
    }

    #[tokio::test]
    async fn concurrent_collection_creates_and_deletions_preserve_consistency() {
        let Ok(url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .max_connections(8)
            .connect(&url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let series_id = inserted_id(
            &sqlx::query("INSERT INTO series (name, slug, active) VALUES (?, ?, TRUE)")
                .bind(format!("Concurrent deletes {suffix}"))
                .bind(format!("concurrent-deletes-{suffix}"))
                .execute(&pool)
                .await
                .unwrap(),
        );
        let issue_id = insert_issue(&pool, series_id, 1, "Delete fixture").await;
        let root = std::env::temp_dir().join(format!("lilly-concurrent-deletes-{suffix}"));
        let state = test_state(pool.clone(), root.clone());
        let mut users = Vec::new();
        let mut targets = Vec::new();
        let mut creates = tokio::task::JoinSet::new();
        for index in 0..2 {
            let user_id = inserted_id(&sqlx::query("INSERT INTO users (email, display_name) VALUES (?, 'Concurrent delete tester')")
                .bind(format!("delete-{suffix}-{index}@example.test")).execute(&pool).await.unwrap());
            users.push(user_id);
            let auth = AuthUser {
                user_id,
                display_name: "Delete tester".into(),
                role: "user".into(),
                auth_time: 0,
                session_version: 0,
            };
            for _ in 1..=8 {
                let state = state.clone();
                let auth = auth.clone();
                creates.spawn(async move {
                    let (_, Json(entry)) = add_to_collection(
                        State(state),
                        auth.clone(),
                        Json(AddCollectionEntryRequest {
                            issue_id,
                            copy_number: None,
                            edition_specified: None,
                            condition_grade: Some("Z2".into()),
                            status: Some(if index == 0 { "duplicate" } else { "wanted" }.into()),
                            notes: None,
                        }),
                    )
                    .await
                    .unwrap();
                    (auth, entry.id)
                });
            }
        }
        while let Some(result) = creates.join_next().await {
            targets.push(result.unwrap());
        }
        assert_eq!(targets.len(), 16);
        let barrier = Arc::new(tokio::sync::Barrier::new(targets.len()));
        let mut tasks = tokio::task::JoinSet::new();
        for (auth, id) in targets {
            let state = state.clone();
            let barrier = barrier.clone();
            tasks.spawn(async move {
                barrier.wait().await;
                delete_entry(State(state), auth, Path(id)).await
            });
        }
        while let Some(result) = tasks.join_next().await {
            assert_eq!(result.unwrap().unwrap(), StatusCode::NO_CONTENT);
        }
        let remaining: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM collection_entries WHERE issue_id = ?")
                .bind(issue_id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(remaining, 0);
        for user in users {
            sqlx::query("DELETE FROM users WHERE id = ?")
                .bind(user)
                .execute(&pool)
                .await
                .unwrap();
        }
        sqlx::query("DELETE FROM series WHERE id = ?")
            .bind(series_id)
            .execute(&pool)
            .await
            .unwrap();
        let _ = tokio::fs::remove_dir_all(root).await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[allow(clippy::too_many_lines)]
    async fn patch_retries_reconciliation_and_deletes_photos_only_after_commit() {
        let Ok(url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .max_connections(1)
            .connect(&url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let _lock = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let mut users = Vec::new();
        for index in 0..2 {
            let id = inserted_id(
                &sqlx::query(
                    "INSERT INTO users (email, display_name) VALUES (?, 'PATCH retry fixture')",
                )
                .bind(format!("patch-retry-{suffix}-{index}@example.test"))
                .execute(&pool)
                .await
                .unwrap(),
            );
            cleanup.defer("DELETE FROM users WHERE id = ?", &[id]);
            users.push(id);
        }
        let (owner, partner) = (users[0], users[1]);
        let series = inserted_id(
            &sqlx::query(
                "INSERT INTO series (name, slug, active) VALUES ('PATCH retries', ?, TRUE)",
            )
            .bind(format!("patch-retries-{suffix}"))
            .execute(&pool)
            .await
            .unwrap(),
        );
        cleanup.defer("DELETE FROM series WHERE id = ?", &[series]);
        let first = insert_issue(&pool, series, 1, "PATCH photo fixture").await;
        let second = insert_issue(&pool, series, 2, "Reciprocal offer").await;
        let mut entries = Vec::new();
        for (user, issue, status) in [
            (owner, first, "owned"),
            (partner, first, "duplicate"),
            (owner, second, "duplicate"),
            (partner, second, "wanted"),
        ] {
            entries.push(inserted_id(&sqlx::query("INSERT INTO collection_entries (user_id, issue_id, copy_number, condition_grade, status) VALUES (?, ?, 1, 'Z2', ?)")
                .bind(user).bind(issue).bind(status).execute(&pool).await.unwrap()));
        }
        let entry_id = entries[0];
        let media_root = std::env::temp_dir().join(format!("lilly-patch-retry-{suffix}"));
        let state = test_state(pool.clone(), media_root.clone());
        let staged = state
            .inner
            .media_storage
            .stage(b"photo must survive rollback")
            .await
            .unwrap();
        state.inner.media_storage.commit(&staged).await.unwrap();
        cleanup.defer_text(
            "DELETE FROM media_deletion_jobs WHERE storage_key = ?",
            &staged.storage_key,
        );
        let photo_id = crate::db::media::insert_photo(
            &mut pool.acquire().await.unwrap(),
            entry_id,
            &staged.storage_key,
            "image/jpeg",
            27,
            1,
            1,
            0,
        )
        .await
        .unwrap();
        let auth = AuthUser {
            user_id: owner,
            display_name: "PATCH tester".into(),
            role: "user".into(),
            auth_time: 0,
            session_version: 0,
        };
        let update = || UpdateCollectionEntryRequest {
            condition_grade: None,
            status: Some("wanted".into()),
            notes: Some("saved once".into()),
            issue_id: None,
            edition_specified: None,
            base_revision: Some(1),
        };
        // Reconciliation creates the reciprocal match after updating the entry and queuing its photo.
        // Session variables survive rollback and keep this injection isolated from other tests.
        cleanup.defer("DROP TRIGGER IF EXISTS lilly_test_patch_retry", &[]);
        sqlx::query("DROP TRIGGER IF EXISTS lilly_test_patch_retry")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("CREATE TRIGGER lilly_test_patch_retry BEFORE INSERT ON trade_matches FOR EACH ROW
            BEGIN
              IF @lilly_patch_remaining > 0 THEN
                SET @lilly_patch_remaining = @lilly_patch_remaining - 1;
                IF @lilly_patch_errno = 1064 THEN
                  SIGNAL SQLSTATE '42000' SET MYSQL_ERRNO = 1064, MESSAGE_TEXT = 'Injected permanent error';
                ELSE
                  SIGNAL SQLSTATE '40001' SET MYSQL_ERRNO = 1213, MESSAGE_TEXT = 'Injected PATCH deadlock';
                END IF;
              END IF;
            END").execute(&pool).await.unwrap();

        for (code, attempts, remaining) in [(1213, 5, 0), (1064, 2, 1)] {
            sqlx::query("SET @lilly_patch_errno = ?, @lilly_patch_remaining = ?")
                .bind(code)
                .bind(attempts)
                .execute(&pool)
                .await
                .unwrap();
            assert!(matches!(
                update_entry(
                    State(state.clone()),
                    auth.clone(),
                    Path(entry_id),
                    Json(update())
                )
                .await,
                Err(AppError::InternalError(_))
            ));
            let left: i64 = sqlx::query_scalar("SELECT @lilly_patch_remaining")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(left, remaining);
            let unchanged = collection::find_entry_by_id_and_user(&pool, entry_id, owner)
                .await
                .unwrap()
                .unwrap();
            assert_eq!(unchanged.status, "owned");
            assert_eq!(unchanged.revision, 1);
            assert!(unchanged.notes.is_none());
            assert!(
                crate::db::media::find_photo(&pool, photo_id)
                    .await
                    .unwrap()
                    .is_some()
            );
            assert_eq!(
                state
                    .inner
                    .media_storage
                    .read(&staged.storage_key)
                    .await
                    .unwrap(),
                b"photo must survive rollback"
            );
            let jobs: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM media_deletion_jobs WHERE storage_key = ?",
            )
            .bind(&staged.storage_key)
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(jobs, 0);
        }
        let mut conflict = update();
        conflict.base_revision = Some(0);
        assert!(matches!(
            update_entry(
                State(state.clone()),
                auth.clone(),
                Path(entry_id),
                Json(conflict)
            )
            .await,
            Err(AppError::ConflictWithCode { .. })
        ));
        let left: i64 = sqlx::query_scalar("SELECT @lilly_patch_remaining")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(left, 1);

        sqlx::query("SET @lilly_patch_errno = 1213, @lilly_patch_remaining = 2")
            .execute(&pool)
            .await
            .unwrap();
        let Json(saved) = update_entry(State(state.clone()), auth, Path(entry_id), Json(update()))
            .await
            .unwrap();
        assert_eq!(saved.status, "wanted");
        assert_eq!(saved.revision, Some(2));
        assert_eq!(saved.notes.as_deref(), Some("saved once"));
        assert!(
            crate::db::media::find_photo(&pool, photo_id)
                .await
                .unwrap()
                .is_none()
        );
        assert!(
            state
                .inner
                .media_storage
                .read(&staged.storage_key)
                .await
                .is_err()
        );
        let job: (i64, i64) = sqlx::query_as("SELECT COUNT(*), CAST(SUM(attempts) AS SIGNED) FROM media_deletion_jobs WHERE storage_key = ? AND processed_at IS NOT NULL")
            .bind(&staged.storage_key).fetch_one(&pool).await.unwrap();
        assert_eq!(job, (1, 1));
        let matches: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM trade_matches WHERE user_low_id = LEAST(?, ?) AND user_high_id = GREATEST(?, ?)")
            .bind(owner).bind(partner).bind(owner).bind(partner).fetch_one(&pool).await.unwrap();
        assert_eq!(matches, 1);
        cleanup.finish().await.unwrap();
        // This path is constructed exclusively below the OS temporary directory.
        assert!(media_root.starts_with(std::env::temp_dir()));
        tokio::fs::remove_dir_all(media_root).await.unwrap();
    }

    fn test_state(pool: sqlx::MySqlPool, media_root: PathBuf) -> AppState {
        let media_storage = crate::services::media::MediaStorage::new(&media_root);
        let erasure_ledger =
            crate::services::account_erasure::ErasureLedger::new(media_root.join("erasure-ledger"));
        AppState {
            inner: Arc::new(AppStateInner {
                pool,
                jwt_secret: "collection-test-secret".to_string(),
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
        }
    }

    fn inserted_id(result: &sqlx::mysql::MySqlQueryResult) -> u32 {
        result
            .last_insert_id()
            .try_into()
            .expect("fixture ID must fit into u32")
    }
}
