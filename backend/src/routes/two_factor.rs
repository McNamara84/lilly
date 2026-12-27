//! HTTP endpoints for the optional second factor (BN-006).

use axum::Json;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum_extra::extract::CookieJar;
use axum_extra::extract::cookie::{Cookie, SameSite};
use serde::Serialize;

use super::AppState;
use crate::auth::middleware::{AuthUser, RecentAuthUser};
use crate::error::AppError;
use crate::models::two_factor::{
    RecoveryCodesResponse, TwoFactorCodeRequest, TwoFactorSetupRequest, TwoFactorSetupResponse,
    TwoFactorStatusResponse,
};
use crate::models::user::LoginResponse;
use crate::services::rate_limit::{ClientIdentity, PeerAddress, RateLimitPolicy};
use crate::services::two_factor::{self, CHALLENGE_TTL_SECONDS};

/// Proves that this browser already sent the correct password. It is not a session.
pub const CHALLENGE_COOKIE: &str = "two_factor_challenge";
const CHALLENGE_COOKIE_PATH: &str = "/api/v1/auth/login";
const MAX_BODY_BYTES: usize = 4 * 1024;

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(finish_login))
        .routes(utoipa_axum::routes!(status))
        .routes(utoipa_axum::routes!(start_setup))
        .routes(utoipa_axum::routes!(confirm_setup))
        .routes(utoipa_axum::routes!(renew_recovery_codes))
        .routes(utoipa_axum::routes!(disable))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
}

pub(super) fn challenge_cookie(state: &AppState, token: String) -> Cookie<'static> {
    cookie(state, token, CHALLENGE_TTL_SECONDS)
}

fn cookie(state: &AppState, value: String, max_age_seconds: i64) -> Cookie<'static> {
    Cookie::build((CHALLENGE_COOKIE, value))
        .path(CHALLENGE_COOKIE_PATH)
        .http_only(true)
        .same_site(SameSite::Strict)
        .secure(state.inner.cookie_secure)
        .max_age(time::Duration::seconds(max_age_seconds))
        .build()
}

/// Secrets and recovery codes must not end up in any cache.
type Private<T> = ([(header::HeaderName, HeaderValue); 1], Json<T>);

fn private<T: Serialize>(body: T) -> Private<T> {
    (
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(body),
    )
}

/// Every endpoint that checks a code shares one limit per account, whatever browser is used.
async fn enforce_limits(
    state: &AppState,
    headers: &HeaderMap,
    peer: PeerAddress,
    user_id: u32,
) -> Result<ClientIdentity, AppError> {
    let security = &state.inner.request_security;
    let client = security.client_identity(headers, peer.0);
    security
        .enforce_user(RateLimitPolicy::TwoFactor, user_id)
        .await?;
    Ok(client)
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/login/two-factor",
    operation_id = "two_factor_finish_login",
    tag = "two_factor",
    summary = "Finish sign-in with second factor",
    description = "Send a code from the authenticator app or a recovery code after the password was accepted. Issues the ordinary session. After five wrong codes the password has to be entered again.",
    security(("twoFactorChallengeCookie" = [])),
    request_body = TwoFactorCodeRequest,
    responses(
        (status = 200, description = "Successful operation", body = LoginResponse),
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
async fn finish_login(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
    Json(payload): Json<TwoFactorCodeRequest>,
) -> Result<(CookieJar, Json<LoginResponse>), AppError> {
    let security = &state.inner.request_security;
    security
        .enforce_client(
            RateLimitPolicy::LoginClient,
            &security.client_identity(&headers, peer.0),
        )
        .await?;
    // Without the cookie the empty token matches no pending sign-in, so the usual error applies.
    let token = jar
        .get(CHALLENGE_COOKIE)
        .map_or_else(String::new, |cookie| cookie.value().to_string());
    let user_id = two_factor::challenge_owner(&state.inner, &token).await?;
    let client = enforce_limits(&state, &headers, peer, user_id).await?;
    let user = two_factor::finish_challenge(
        &state.inner,
        client.fingerprint(),
        user_id,
        &token,
        &payload.code,
    )
    .await?;
    let jar = jar.add(cookie(&state, String::new(), 0));
    super::auth::complete_sign_in(&state, jar, &user).await
}

#[utoipa::path(
    get,
    path = "/api/v1/me/two-factor",
    operation_id = "two_factor_status",
    tag = "two_factor",
    summary = "Read two-factor status",
    description = "Whether the own account uses a second factor and how many recovery codes are left.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = TwoFactorStatusResponse),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn status(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Json<TwoFactorStatusResponse>, AppError> {
    Ok(Json(two_factor::status(&state.inner, auth.user_id).await?))
}

#[utoipa::path(
    post,
    path = "/api/v1/me/two-factor/setup",
    operation_id = "two_factor_start_setup",
    tag = "two_factor",
    summary = "Start two-factor setup",
    description = "Create a secret for an authenticator app. Requires credentials verified within ten minutes and, to replace an active second factor, one of its codes. The secret is returned once and stays inactive until it is confirmed.",
    security(("accessCookie" = [])),
    request_body = TwoFactorSetupRequest,
    responses(
        (status = 200, description = "Successful operation", body = TwoFactorSetupResponse),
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
async fn start_setup(
    State(state): State<AppState>,
    RecentAuthUser(auth): RecentAuthUser,
    headers: HeaderMap,
    peer: PeerAddress,
    Json(payload): Json<TwoFactorSetupRequest>,
) -> Result<Private<TwoFactorSetupResponse>, AppError> {
    let client = enforce_limits(&state, &headers, peer, auth.user_id).await?;
    let setup = two_factor::start_setup(
        &state.inner,
        client.fingerprint(),
        &auth,
        payload.current_code.as_deref(),
    )
    .await?;
    Ok(private(setup))
}

#[utoipa::path(
    post,
    path = "/api/v1/me/two-factor/confirm",
    operation_id = "two_factor_confirm_setup",
    tag = "two_factor",
    summary = "Confirm two-factor setup",
    description = "Activate the new secret with a code generated from it. The setup must have been started by the same session. Returns recovery codes exactly once.",
    security(("accessCookie" = [])),
    request_body = TwoFactorCodeRequest,
    responses(
        (status = 200, description = "Successful operation", body = RecoveryCodesResponse),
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
async fn confirm_setup(
    State(state): State<AppState>,
    auth: AuthUser,
    headers: HeaderMap,
    peer: PeerAddress,
    Json(payload): Json<TwoFactorCodeRequest>,
) -> Result<Private<RecoveryCodesResponse>, AppError> {
    let client = enforce_limits(&state, &headers, peer, auth.user_id).await?;
    let codes =
        two_factor::confirm_setup(&state.inner, client.fingerprint(), &auth, &payload.code).await?;
    Ok(private(codes))
}

#[utoipa::path(
    post,
    path = "/api/v1/me/two-factor/recovery-codes",
    operation_id = "two_factor_renew_recovery_codes",
    tag = "two_factor",
    summary = "Renew recovery codes",
    description = "Replace all recovery codes. Requires credentials verified within ten minutes and a code. Returns the new codes exactly once.",
    security(("accessCookie" = [])),
    request_body = TwoFactorCodeRequest,
    responses(
        (status = 200, description = "Successful operation", body = RecoveryCodesResponse),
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
async fn renew_recovery_codes(
    State(state): State<AppState>,
    RecentAuthUser(auth): RecentAuthUser,
    headers: HeaderMap,
    peer: PeerAddress,
    Json(payload): Json<TwoFactorCodeRequest>,
) -> Result<Private<RecoveryCodesResponse>, AppError> {
    let client = enforce_limits(&state, &headers, peer, auth.user_id).await?;
    let codes =
        two_factor::renew_recovery_codes(&state.inner, client.fingerprint(), &auth, &payload.code)
            .await?;
    Ok(private(codes))
}

#[utoipa::path(
    post,
    path = "/api/v1/me/two-factor/disable",
    operation_id = "two_factor_disable",
    tag = "two_factor",
    summary = "Disable two-factor authentication",
    description = "Remove the second factor and all recovery codes. Requires credentials verified within ten minutes and a code.",
    security(("accessCookie" = [])),
    request_body = TwoFactorCodeRequest,
    responses(
        (status = 204, description = "Successful operation"),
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
async fn disable(
    State(state): State<AppState>,
    RecentAuthUser(auth): RecentAuthUser,
    headers: HeaderMap,
    peer: PeerAddress,
    Json(payload): Json<TwoFactorCodeRequest>,
) -> Result<StatusCode, AppError> {
    let client = enforce_limits(&state, &headers, peer, auth.user_id).await?;
    two_factor::disable(&state.inner, client.fingerprint(), &auth, &payload.code).await?;
    Ok(StatusCode::NO_CONTENT)
}
