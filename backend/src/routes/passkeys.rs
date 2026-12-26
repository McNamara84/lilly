//! HTTP endpoints for passkeys (BN-010, BN-011).

use axum::Json;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum_extra::extract::CookieJar;
use axum_extra::extract::cookie::{Cookie, SameSite};
use validator::Validate;

use super::AppState;
use super::auth::{clear_cookie, field_validation_error, register_validation_error};
use crate::auth::middleware::{AuthUser, RecentAuthUser};
use crate::auth::oauth::random_urlsafe_token;
use crate::error::AppError;
use crate::models::passkey::{
    PasskeyAddFinishRequest, PasskeyAuthenticationFinishRequest, PasskeyCeremonyResponse,
    PasskeyListResponse, PasskeyRecoveryFinishRequest, PasskeyRecoveryPasswordRequest,
    PasskeyRecoveryStartRequest, PasskeyRegistrationFinishRequest, PasskeyRegistrationStartRequest,
    PasskeyRenameRequest, PasskeyResponse,
};
use crate::models::user::{LoginResponse, MessageResponse, RegisterResponse, normalize_email};
use crate::services::passkeys::{self, CEREMONY_TTL_SECONDS, RegistrationRequest, Requester};
use crate::services::rate_limit::{ClientIdentity, PeerAddress, RateLimitPolicy};

/// Binds a ceremony to the browser that started it.
pub const CEREMONY_COOKIE: &str = "passkey_ceremony";
const CEREMONY_COOKIE_PATH: &str = "/api/v1";
/// Passkey responses are small; nothing legitimate comes close to this size.
const MAX_BODY_BYTES: usize = 64 * 1024;
const REGISTRATION_MESSAGE: &str =
    "Registration successful. Please check your email to verify your account.";

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(start_registration))
        .routes(utoipa_axum::routes!(finish_registration))
        .routes(utoipa_axum::routes!(start_login))
        .routes(utoipa_axum::routes!(finish_login))
        .routes(utoipa_axum::routes!(start_reauthentication))
        .routes(utoipa_axum::routes!(finish_reauthentication))
        .routes(utoipa_axum::routes!(start_recovery))
        .routes(utoipa_axum::routes!(finish_recovery))
        .routes(utoipa_axum::routes!(recover_with_password))
        .routes(utoipa_axum::routes!(list))
        .routes(utoipa_axum::routes!(start_addition))
        .routes(utoipa_axum::routes!(finish_addition))
        .routes(utoipa_axum::routes!(rename, remove))
        .routes(utoipa_axum::routes!(revoke_other_sessions))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
}

fn client(state: &AppState, headers: &HeaderMap, peer: PeerAddress) -> ClientIdentity {
    state
        .inner
        .request_security
        .client_identity(headers, peer.0)
}

/// The browser binding of earlier ceremonies. Several tabs share one value, so starting a sign-in
/// in one tab does not break a ceremony in another.
fn browser_binding(jar: &CookieJar) -> Option<String> {
    jar.get(CEREMONY_COOKIE)
        .map(|cookie| cookie.value().to_string())
        .filter(|value| {
            value.len() == 43
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        })
}

fn new_browser_binding(jar: &CookieJar) -> String {
    browser_binding(jar).unwrap_or_else(random_urlsafe_token)
}

/// Without the cookie the empty binding matches no ceremony, so the usual error applies.
fn existing_browser_binding(jar: &CookieJar) -> String {
    browser_binding(jar).unwrap_or_default()
}

fn ceremony_response(
    state: &AppState,
    jar: CookieJar,
    binding: String,
    ceremony: PasskeyCeremonyResponse,
) -> Response {
    let cookie = Cookie::build((CEREMONY_COOKIE, binding))
        .path(CEREMONY_COOKIE_PATH)
        .http_only(true)
        .same_site(SameSite::Strict)
        .secure(state.inner.cookie_secure)
        .max_age(time::Duration::seconds(CEREMONY_TTL_SECONDS))
        .build();
    (
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        jar.add(cookie),
        Json(ceremony),
    )
        .into_response()
}

fn signed_out(jar: CookieJar) -> CookieJar {
    jar.add(clear_cookie("access_token", "/api"))
        .add(clear_cookie("refresh_token", "/api/v1/auth"))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/passkeys/register/start",
    operation_id = "passkeys_start_registration",
    tag = "passkeys",
    summary = "Start passkey registration",
    description = "Create options for the passkey of a new account. Requires versioned privacy consent. The answer does not reveal whether the address is already in use.",
    security(()),
    request_body = PasskeyRegistrationStartRequest,
    responses(
        (status = 200, description = "Successful operation", body = PasskeyCeremonyResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn start_registration(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
    Json(mut payload): Json<PasskeyRegistrationStartRequest>,
) -> Result<Response, AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::PasskeyRegister, &client)
        .await?;
    payload.email = normalize_email(&payload.email)
        .map_err(|message| field_validation_error("email", message))?;
    payload.display_name = payload.display_name.trim().to_string();
    payload
        .validate()
        .map_err(|errors| register_validation_error(&errors))?;
    if payload.display_name.chars().any(char::is_control) {
        return Err(field_validation_error(
            "display_name",
            "Display name must not contain control characters",
        ));
    }
    if !payload.privacy_consent {
        return Err(field_validation_error(
            "privacy_consent",
            "Privacy consent is required",
        ));
    }
    if payload.privacy_policy_version != state.inner.privacy_policy_version {
        return Err(AppError::ConflictWithCode {
            message: "Privacy policy changed; please review it again".to_string(),
            code: "PRIVACY_POLICY_CHANGED".to_string(),
        });
    }
    let binding = new_browser_binding(&jar);
    let ceremony = passkeys::start_registration(
        &state.inner,
        Requester {
            browser_binding: &binding,
            fingerprint: client.fingerprint(),
        },
        &RegistrationRequest {
            email: &payload.email,
            display_name: &payload.display_name,
            privacy_policy_version: &payload.privacy_policy_version,
        },
    )
    .await?;
    Ok(ceremony_response(&state, jar, binding, ceremony))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/passkeys/register/finish",
    operation_id = "passkeys_finish_registration",
    tag = "passkeys",
    summary = "Finish passkey registration",
    description = "Verify the new passkey and create one unverified account. Repeating a successful request with the same passkey has no further effect. The answer does not reveal whether the address is already in use.",
    security(("passkeyCeremonyCookie" = [])),
    request_body = PasskeyRegistrationFinishRequest,
    responses(
        (status = 201, description = "Successful operation", body = RegisterResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn finish_registration(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
    Json(payload): Json<PasskeyRegistrationFinishRequest>,
) -> Result<(StatusCode, Json<RegisterResponse>), AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::PasskeyRegister, &client)
        .await?;
    passkeys::finish_registration(
        &state.inner,
        Requester {
            browser_binding: &existing_browser_binding(&jar),
            fingerprint: client.fingerprint(),
        },
        &payload.ceremony_id,
        &payload.credential,
    )
    .await?;
    Ok((
        StatusCode::CREATED,
        Json(RegisterResponse {
            message: REGISTRATION_MESSAGE.to_string(),
        }),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/passkeys/login/start",
    operation_id = "passkeys_start_login",
    tag = "passkeys",
    summary = "Start passkey sign-in",
    description = "Create options for a sign-in without an email address. The options are the same for everyone and contain no account data.",
    security(()),
    responses(
        (status = 200, description = "Successful operation", body = PasskeyCeremonyResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn start_login(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
) -> Result<Response, AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::PasskeyLogin, &client)
        .await?;
    let binding = new_browser_binding(&jar);
    let ceremony = passkeys::start_login(
        &state.inner,
        Requester {
            browser_binding: &binding,
            fingerprint: client.fingerprint(),
        },
    )
    .await?;
    Ok(ceremony_response(&state, jar, binding, ceremony))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/passkeys/login/finish",
    operation_id = "passkeys_finish_login",
    tag = "passkeys",
    summary = "Finish passkey sign-in",
    description = "Verify the passkey and issue the ordinary session. Unverified addresses and accounts scheduled for deletion are handled as with a password.",
    security(("passkeyCeremonyCookie" = [])),
    request_body = PasskeyAuthenticationFinishRequest,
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
    Json(payload): Json<PasskeyAuthenticationFinishRequest>,
) -> Result<(CookieJar, Json<LoginResponse>), AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::PasskeyLogin, &client)
        .await?;
    let user = passkeys::finish_login(
        &state.inner,
        Requester {
            browser_binding: &existing_browser_binding(&jar),
            fingerprint: client.fingerprint(),
        },
        &payload.ceremony_id,
        &payload.credential,
    )
    .await?;
    super::auth::complete_sign_in(&state, jar, &user).await
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/reauth/passkey/start",
    operation_id = "passkeys_start_reauthentication",
    tag = "passkeys",
    summary = "Start passkey reauthentication",
    description = "Create options that allow only the passkeys of the signed-in account.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = PasskeyCeremonyResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn start_reauthentication(
    State(state): State<AppState>,
    auth: AuthUser,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
) -> Result<Response, AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::Reauth, &client)
        .await?;
    security
        .enforce_user(RateLimitPolicy::Reauth, auth.user_id)
        .await?;
    let binding = new_browser_binding(&jar);
    let ceremony = passkeys::start_reauthentication(
        &state.inner,
        Requester {
            browser_binding: &binding,
            fingerprint: client.fingerprint(),
        },
        &auth,
    )
    .await?;
    Ok(ceremony_response(&state, jar, binding, ceremony))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/reauth/passkey/finish",
    operation_id = "passkeys_finish_reauthentication",
    tag = "passkeys",
    summary = "Finish passkey reauthentication",
    description = "Verify a passkey of the signed-in account and renew the time of credential verification.",
    security(("accessCookie" = [], "passkeyCeremonyCookie" = [])),
    request_body = PasskeyAuthenticationFinishRequest,
    responses(
        (status = 200, description = "Successful operation", body = MessageResponse),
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
async fn finish_reauthentication(
    State(state): State<AppState>,
    auth: AuthUser,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
    Json(payload): Json<PasskeyAuthenticationFinishRequest>,
) -> Result<(CookieJar, Json<MessageResponse>), AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::Reauth, &client)
        .await?;
    security
        .enforce_user(RateLimitPolicy::Reauth, auth.user_id)
        .await?;
    let user = passkeys::finish_reauthentication(
        &state.inner,
        Requester {
            browser_binding: &existing_browser_binding(&jar),
            fingerprint: client.fingerprint(),
        },
        &auth,
        &payload.ceremony_id,
        &payload.credential,
    )
    .await?;
    let jar = super::auth::authenticated_jar(&state, jar, &user).await?;
    Ok((
        jar,
        Json(MessageResponse {
            message: "Reauthentication successful".to_string(),
        }),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/passkeys/recovery/start",
    operation_id = "passkeys_start_recovery",
    tag = "passkeys",
    summary = "Start passkey recovery",
    description = "Create options for a replacement passkey with a valid recovery link. The link is not used up yet.",
    security(()),
    request_body = PasskeyRecoveryStartRequest,
    responses(
        (status = 200, description = "Successful operation", body = PasskeyCeremonyResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn start_recovery(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
    Json(payload): Json<PasskeyRecoveryStartRequest>,
) -> Result<Response, AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::PasskeyRecovery, &client)
        .await?;
    payload
        .validate()
        .map_err(|errors| register_validation_error(&errors))?;
    security
        .enforce_token(RateLimitPolicy::PasskeyRecovery, &payload.token)
        .await?;
    let binding = new_browser_binding(&jar);
    let ceremony = passkeys::start_recovery(
        &state.inner,
        Requester {
            browser_binding: &binding,
            fingerprint: client.fingerprint(),
        },
        &payload.token,
    )
    .await?;
    Ok(ceremony_response(&state, jar, binding, ceremony))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/passkeys/recovery/finish",
    operation_id = "passkeys_finish_recovery",
    tag = "passkeys",
    summary = "Finish passkey recovery",
    description = "Verify the replacement passkey, use up the recovery link and end all sessions of the account.",
    security(("passkeyCeremonyCookie" = [])),
    request_body = PasskeyRecoveryFinishRequest,
    responses(
        (status = 200, description = "Successful operation", body = MessageResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn finish_recovery(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
    Json(payload): Json<PasskeyRecoveryFinishRequest>,
) -> Result<(CookieJar, Json<MessageResponse>), AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::PasskeyRecovery, &client)
        .await?;
    passkeys::finish_recovery(
        &state.inner,
        Requester {
            browser_binding: &existing_browser_binding(&jar),
            fingerprint: client.fingerprint(),
        },
        &payload.ceremony_id,
        &payload.credential,
        payload.remove_existing,
    )
    .await?;
    Ok((
        signed_out(jar),
        Json(MessageResponse {
            message: "Access restored. Please sign in again.".to_string(),
        }),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/passkeys/recovery/password",
    operation_id = "passkeys_recover_with_password",
    tag = "passkeys",
    summary = "Recover with password",
    description = "Set a password with a valid recovery link, use up the link and end all sessions of the account.",
    security(()),
    request_body = PasskeyRecoveryPasswordRequest,
    responses(
        (status = 200, description = "Successful operation", body = MessageResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn recover_with_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
    Json(payload): Json<PasskeyRecoveryPasswordRequest>,
) -> Result<(CookieJar, Json<MessageResponse>), AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::PasskeyRecovery, &client)
        .await?;
    payload
        .validate()
        .map_err(|errors| register_validation_error(&errors))?;
    security
        .enforce_token(RateLimitPolicy::PasskeyRecovery, &payload.token)
        .await?;
    if payload.password != payload.password_confirmation {
        return Err(field_validation_error(
            "password_confirmation",
            "Passwords do not match",
        ));
    }
    passkeys::recover_with_password(
        &state.inner,
        Requester {
            browser_binding: &existing_browser_binding(&jar),
            fingerprint: client.fingerprint(),
        },
        &payload.token,
        &payload.password,
        payload.remove_existing,
    )
    .await?;
    Ok((
        signed_out(jar),
        Json(MessageResponse {
            message: "Access restored. Please sign in again.".to_string(),
        }),
    ))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/passkeys",
    operation_id = "passkeys_list",
    tag = "passkeys",
    summary = "List passkeys",
    description = "List the names and dates of the own passkeys. Key material and credential identifiers are never returned.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = PasskeyListResponse),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Json<PasskeyListResponse>, AppError> {
    Ok(Json(passkeys::list(&state.inner, auth.user_id).await?))
}

#[utoipa::path(
    post,
    path = "/api/v1/me/passkeys/start",
    operation_id = "passkeys_start_addition",
    tag = "passkeys",
    summary = "Start adding a passkey",
    description = "Create options for a further passkey of the signed-in account. Requires credentials verified within ten minutes.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = PasskeyCeremonyResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 409, description = "State conflict", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn start_addition(
    State(state): State<AppState>,
    RecentAuthUser(auth): RecentAuthUser,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
) -> Result<Response, AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::PasskeyManage, &client)
        .await?;
    security
        .enforce_user(RateLimitPolicy::PasskeyManage, auth.user_id)
        .await?;
    let binding = new_browser_binding(&jar);
    let ceremony = passkeys::start_addition(
        &state.inner,
        Requester {
            browser_binding: &binding,
            fingerprint: client.fingerprint(),
        },
        &auth,
    )
    .await?;
    Ok(ceremony_response(&state, jar, binding, ceremony))
}

#[utoipa::path(
    post,
    path = "/api/v1/me/passkeys/finish",
    operation_id = "passkeys_finish_addition",
    tag = "passkeys",
    summary = "Finish adding a passkey",
    description = "Verify and store the passkey. The ceremony must have been started by the same session.",
    security(("accessCookie" = [], "passkeyCeremonyCookie" = [])),
    request_body = PasskeyAddFinishRequest,
    responses(
        (status = 201, description = "Successful operation", body = PasskeyResponse),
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
async fn finish_addition(
    State(state): State<AppState>,
    auth: AuthUser,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
    Json(payload): Json<PasskeyAddFinishRequest>,
) -> Result<(StatusCode, Json<PasskeyResponse>), AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::PasskeyManage, &client)
        .await?;
    security
        .enforce_user(RateLimitPolicy::PasskeyManage, auth.user_id)
        .await?;
    let passkey = passkeys::finish_addition(
        &state.inner,
        Requester {
            browser_binding: &existing_browser_binding(&jar),
            fingerprint: client.fingerprint(),
        },
        &auth,
        &payload.ceremony_id,
        &payload.credential,
        payload.name.as_deref(),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(passkey)))
}

#[utoipa::path(
    patch,
    path = "/api/v1/me/passkeys/{id}",
    operation_id = "passkeys_rename",
    tag = "passkeys",
    summary = "Rename passkey",
    description = "Change the name of an own passkey.",
    security(("accessCookie" = [])),
    params(("id" = u64, Path, description = "Passkey ID")),
    request_body = PasskeyRenameRequest,
    responses(
        (status = 200, description = "Successful operation", body = PasskeyResponse),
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
async fn rename(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<u64>,
    Json(payload): Json<PasskeyRenameRequest>,
) -> Result<Json<PasskeyResponse>, AppError> {
    state
        .inner
        .request_security
        .enforce_user(RateLimitPolicy::PasskeyManage, auth.user_id)
        .await?;
    Ok(Json(
        passkeys::rename(&state.inner, auth.user_id, id, &payload.name).await?,
    ))
}

#[utoipa::path(
    delete,
    path = "/api/v1/me/passkeys/{id}",
    operation_id = "passkeys_remove",
    tag = "passkeys",
    summary = "Remove passkey",
    description = "Remove an own passkey. Requires credentials verified within ten minutes. The last usable sign-in method is protected. Unknown and already removed passkeys succeed as well.",
    security(("accessCookie" = [])),
    params(("id" = u64, Path, description = "Passkey ID")),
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
async fn remove(
    State(state): State<AppState>,
    RecentAuthUser(auth): RecentAuthUser,
    headers: HeaderMap,
    peer: PeerAddress,
    Path(id): Path<u64>,
) -> Result<StatusCode, AppError> {
    let client = client(&state, &headers, peer);
    state
        .inner
        .request_security
        .enforce_user(RateLimitPolicy::PasskeyManage, auth.user_id)
        .await?;
    passkeys::remove(&state.inner, client.fingerprint(), auth.user_id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/me/sessions/revoke-others",
    operation_id = "passkeys_revoke_other_sessions",
    tag = "passkeys",
    summary = "End other sessions",
    description = "End every session of the account except the current one. Does not renew the time of credential verification.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = MessageResponse),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn revoke_other_sessions(
    State(state): State<AppState>,
    auth: AuthUser,
    headers: HeaderMap,
    peer: PeerAddress,
    jar: CookieJar,
) -> Result<(CookieJar, Json<MessageResponse>), AppError> {
    let client = client(&state, &headers, peer);
    let security = &state.inner.request_security;
    security
        .enforce_client(RateLimitPolicy::PasskeyManage, &client)
        .await?;
    security
        .enforce_user(RateLimitPolicy::PasskeyManage, auth.user_id)
        .await?;
    let user = passkeys::revoke_all_sessions(&state.inner, client.fingerprint(), &auth).await?;
    let authenticated_at = i64::try_from(auth.auth_time)
        .ok()
        .and_then(|seconds| chrono::DateTime::from_timestamp(seconds, 0))
        .unwrap_or_default()
        .naive_utc();
    let jar = super::auth::authenticated_jar_at(&state, jar, &user, authenticated_at).await?;
    Ok((
        jar,
        Json(MessageResponse {
            message: "All other sessions were ended".to_string(),
        }),
    ))
}
