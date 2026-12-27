//! Passkey ceremonies, management and recovery (NFR-SEC-005, BN-010, BN-011).
//!
//! Every ceremony is stored on the server, bound to one browser, short-lived and usable exactly
//! once. Failures are logged by category only; responses never reveal whether an account exists.

use std::sync::Arc;

use chrono::{Duration, NaiveDateTime, Utc};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use webauthn_rs::prelude::{DiscoverableAuthentication, PasskeyRegistration, Uuid};

use crate::auth::middleware::AuthUser;
use crate::auth::oauth::{hash_secret, random_urlsafe_token};
use crate::db::passkeys::{self as db, AccountRow, CeremonyKind, CeremonyRow, ConsumedCeremony};
use crate::db::users;
use crate::error::AppError;
use crate::models::oauth::OAuthProvider;
use crate::models::passkey::{
    AuthenticationCredential, MAX_PASSKEYS_PER_ACCOUNT, PasskeyCeremonyResponse,
    PasskeyListResponse, PasskeyResponse, RegistrationCredential, default_name, normalize_name,
};
use crate::models::user::User;
use crate::routes::AppStateInner;
use crate::services::email::SecurityNotice;
use crate::services::transaction_retry::retry_transaction;
use crate::services::webauthn::{
    ParsedAuthentication, ParsedRegistration, RelyingParty, VerificationError, VerifiedCredential,
    decode_stored, encode_stored, random_user_handle,
};

/// Long enough to choose a device and scan a QR code, short enough to limit pending challenges.
pub const CEREMONY_TTL_SECONDS: i64 = 600;
const VERIFICATION_TTL_HOURS: i64 = 24;
const EVENT_RETENTION_DAYS: i64 = 180;
const CLEANUP_INTERVAL_SECONDS: u64 = 600;

/// Who sent a request: the browser that started the ceremony and the keyed client fingerprint.
#[derive(Debug, Clone, Copy)]
pub struct Requester<'a> {
    pub browser_binding: &'a str,
    pub fingerprint: &'a str,
}

/// Verified registration input. It is stored with the ceremony and erased on consumption.
#[derive(Debug, Serialize, Deserialize)]
struct PendingRegistration {
    ceremony: PasskeyRegistration,
    email: String,
    display_name: String,
    user_handle: Uuid,
    privacy_policy_version: String,
}

pub struct RegistrationRequest<'a> {
    pub email: &'a str,
    pub display_name: &'a str,
    pub privacy_policy_version: &'a str,
}

// ---------------------------------------------------------------------------------------------
// Shared ceremony handling
// ---------------------------------------------------------------------------------------------

fn relying_party(state: &AppStateInner) -> Result<&RelyingParty, AppError> {
    state
        .passkeys
        .as_ref()
        .ok_or_else(|| AppError::ConflictWithCode {
            message: "Passkeys are not enabled on this server".to_string(),
            code: "PASSKEYS_UNAVAILABLE".to_string(),
        })
}

fn ceremony_invalid() -> AppError {
    AppError::BadRequestWithCode {
        message: "The passkey request expired or was already used. Please start again.".to_string(),
        code: "PASSKEY_CEREMONY_INVALID".to_string(),
    }
}

fn internal(error: VerificationError) -> AppError {
    AppError::InternalError(anyhow::anyhow!("Passkey processing failed: {error}"))
}

fn log_rejection(kind: CeremonyKind, reason: impl std::fmt::Display) {
    tracing::warn!(ceremony = kind.as_str(), %reason, "Passkey response rejected");
}

fn registration_error(kind: CeremonyKind, error: VerificationError) -> AppError {
    log_rejection(kind, error);
    let (message, code) = match error {
        VerificationError::NotDiscoverable => (
            "This device cannot store a passkey that works without an email address",
            "PASSKEY_NOT_DISCOVERABLE",
        ),
        VerificationError::UserNotVerified => (
            "The device did not confirm the user with a PIN or biometrics",
            "PASSKEY_USER_NOT_VERIFIED",
        ),
        _ => (
            "The passkey could not be verified. Please try again.",
            "PASSKEY_REJECTED",
        ),
    };
    AppError::BadRequestWithCode {
        message: message.to_string(),
        code: code.to_string(),
    }
}

/// Only for passkeys of the same account. Anyone else must not learn that a passkey exists.
fn already_registered() -> AppError {
    AppError::ConflictWithCode {
        message: "This passkey is already registered for your account".to_string(),
        code: "PASSKEY_ALREADY_REGISTERED".to_string(),
    }
}

fn authentication_failed() -> AppError {
    AppError::Unauthorized("Passkey verification failed".to_string())
}

fn credential_hash(credential_id: &[u8]) -> String {
    hex::encode(Sha256::digest(credential_id))
}

#[derive(Default)]
struct CeremonyOwner {
    user_id: Option<u32>,
    session_version: Option<u32>,
    recovery_token_id: Option<u64>,
}

async fn store_ceremony<T: Serialize>(
    state: &AppStateInner,
    requester: Requester<'_>,
    kind: CeremonyKind,
    owner: CeremonyOwner,
    public_key: serde_json::Value,
    server_state: &T,
) -> Result<PasskeyCeremonyResponse, AppError> {
    let now = Utc::now().naive_utc();
    if let Err(error) = cleanup(&state.pool, now).await {
        tracing::warn!(%error, "Failed to clean expired passkey ceremonies");
    }
    let ceremony_id = random_urlsafe_token();
    db::insert_ceremony(
        &state.pool,
        &db::NewCeremony {
            token_hash: &hash_secret(&ceremony_id),
            binding_hash: &hash_secret(requester.browser_binding),
            kind,
            user_id: owner.user_id,
            session_version: owner.session_version,
            recovery_token_id: owner.recovery_token_id,
            state_json: &encode_stored(server_state).map_err(internal)?,
            created_at: now,
            expires_at: now + Duration::seconds(CEREMONY_TTL_SECONDS),
        },
    )
    .await?;
    Ok(PasskeyCeremonyResponse {
        ceremony_id,
        expires_in_seconds: CEREMONY_TTL_SECONDS,
        public_key,
    })
}

enum Consumed<T> {
    Fresh(CeremonyRow, T),
    /// The same credential was already accepted by this ceremony.
    Repeated {
        user_id: Option<u32>,
    },
}

/// Take the server state exactly once, before the response is verified.
async fn consume<T: DeserializeOwned>(
    state: &AppStateInner,
    requester: Requester<'_>,
    kind: CeremonyKind,
    ceremony_id: &str,
    credential_id: &[u8],
) -> Result<Consumed<T>, AppError> {
    let token_hash = hash_secret(ceremony_id);
    let binding_hash = hash_secret(requester.browser_binding);
    let now = Utc::now().naive_utc();
    let consumed = retry_transaction("consume passkey ceremony", || async {
        Ok(db::consume_ceremony(&state.pool, &token_hash, &binding_hash, kind, now).await?)
    })
    .await?;
    match consumed {
        ConsumedCeremony::Ready {
            ceremony,
            state: stored,
        } => {
            // Only possible if LILLY was updated in the middle of a ceremony.
            let server_state = decode_stored(&stored).map_err(|error| {
                log_rejection(kind, error);
                ceremony_invalid()
            })?;
            Ok(Consumed::Fresh(ceremony, server_state))
        }
        ConsumedCeremony::Completed {
            user_id,
            credential_hash: completed,
        } if completed == credential_hash(credential_id) => Ok(Consumed::Repeated { user_id }),
        ConsumedCeremony::Completed { .. } | ConsumedCeremony::Unavailable => {
            log_rejection(kind, "ceremony_unavailable");
            Err(ceremony_invalid())
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Registration of a new account (BN-010)
// ---------------------------------------------------------------------------------------------

/// Start a registration. Existing addresses get exactly the same kind of answer.
pub async fn start_registration(
    state: &AppStateInner,
    requester: Requester<'_>,
    request: &RegistrationRequest<'_>,
) -> Result<PasskeyCeremonyResponse, AppError> {
    let user_handle = random_user_handle();
    let (public_key, ceremony) = relying_party(state)?
        .start_registration(user_handle, request.email, request.display_name, Vec::new())
        .map_err(internal)?;
    store_ceremony(
        state,
        requester,
        CeremonyKind::Register,
        CeremonyOwner::default(),
        public_key,
        &PendingRegistration {
            ceremony,
            email: request.email.to_string(),
            display_name: request.display_name.to_string(),
            user_handle,
            privacy_policy_version: request.privacy_policy_version.to_string(),
        },
    )
    .await
}

enum RegistrationOutcome {
    Created,
    AddressInUse,
    CredentialInUse,
}

/// Verify a new passkey and create exactly one unverified account with it.
pub async fn finish_registration(
    state: &AppStateInner,
    requester: Requester<'_>,
    ceremony_id: &str,
    credential: &RegistrationCredential,
) -> Result<(), AppError> {
    const KIND: CeremonyKind = CeremonyKind::Register;
    let relying_party = relying_party(state)?;
    let response =
        ParsedRegistration::parse(credential).map_err(|error| registration_error(KIND, error))?;
    let (ceremony, pending) = match consume::<PendingRegistration>(
        state,
        requester,
        KIND,
        ceremony_id,
        response.credential_id(),
    )
    .await?
    {
        Consumed::Fresh(ceremony, pending) => (ceremony, pending),
        Consumed::Repeated { .. } => return Ok(()),
    };
    let verified = relying_party
        .finish_registration(&response, &pending.ceremony)
        .map_err(|error| registration_error(KIND, error))?;

    let verification_token = random_urlsafe_token();
    let verification_token_hash = hash_secret(&verification_token);
    let now = Utc::now().naive_utc();
    let outcome = retry_transaction("register with passkey", || {
        create_account(
            state,
            requester,
            &ceremony,
            &pending,
            &verified,
            &verification_token_hash,
            now,
        )
    })
    .await?;
    match outcome {
        RegistrationOutcome::Created => {
            // Sent in the background, so the response time does not reveal whether the address was
            // already in use.
            let mail = state.email_service.clone();
            let base_url = state.app_base_url.clone();
            tokio::spawn(async move {
                if let Err(error) = mail
                    .send_verification_email(
                        &pending.email,
                        &pending.display_name,
                        &verification_token,
                        &base_url,
                    )
                    .await
                {
                    tracing::error!(%error, "Failed to send verification email");
                }
            });
            Ok(())
        }
        RegistrationOutcome::AddressInUse => Ok(()),
        RegistrationOutcome::CredentialInUse => Err(registration_error(
            KIND,
            VerificationError::AlreadyRegistered,
        )),
    }
}

async fn create_account(
    state: &AppStateInner,
    requester: Requester<'_>,
    ceremony: &CeremonyRow,
    pending: &PendingRegistration,
    verified: &VerifiedCredential,
    verification_token_hash: &str,
    now: NaiveDateTime,
) -> Result<RegistrationOutcome, AppError> {
    let mut transaction = state.pool.begin().await?;
    // Checked first: a reused credential must fail the same way for known and unknown addresses.
    if db::find_credential_owner(&mut transaction, &verified.credential_id)
        .await?
        .is_some()
    {
        return Ok(RegistrationOutcome::CredentialInUse);
    }
    let created = db::insert_passkey_user(
        &mut transaction,
        &pending.email,
        &pending.display_name,
        pending.user_handle,
        verification_token_hash,
        now + Duration::hours(VERIFICATION_TTL_HOURS),
        &pending.privacy_policy_version,
        now,
    )
    .await;
    let outcome = match created {
        Ok(user_id) => {
            match db::insert_credential(
                &mut transaction,
                user_id,
                &verified.credential_id,
                &verified.credential_json,
                &default_name(now),
                now,
            )
            .await
            {
                Ok(_) => {}
                Err(error) if is_unique_violation(&error) => {
                    return Ok(RegistrationOutcome::CredentialInUse);
                }
                Err(error) => return Err(error.into()),
            }
            db::insert_event(
                &mut *transaction,
                user_id,
                "passkey_registered",
                requester.fingerprint,
                now,
            )
            .await?;
            RegistrationOutcome::Created
        }
        Err(error) if is_unique_violation(&error) => RegistrationOutcome::AddressInUse,
        Err(error) => return Err(error.into()),
    };
    db::complete_ceremony(
        &mut transaction,
        ceremony.id,
        &credential_hash(&verified.credential_id),
    )
    .await?;
    transaction.commit().await?;
    Ok(outcome)
}

fn is_unique_violation(error: &sqlx::Error) -> bool {
    matches!(error, sqlx::Error::Database(error) if error.is_unique_violation())
}

// ---------------------------------------------------------------------------------------------
// Sign-in and confirmation of a sensitive action
// ---------------------------------------------------------------------------------------------

/// Start a sign-in without an email address.
pub async fn start_login(
    state: &AppStateInner,
    requester: Requester<'_>,
) -> Result<PasskeyCeremonyResponse, AppError> {
    let (public_key, ceremony) = relying_party(state)?
        .start_authentication(&[])
        .map_err(internal)?;
    store_ceremony(
        state,
        requester,
        CeremonyKind::Login,
        CeremonyOwner::default(),
        public_key,
        &ceremony,
    )
    .await
}

/// Verify a sign-in and return the account of the passkey. The caller decides what an unverified
/// or deactivated account may do.
pub async fn finish_login(
    state: &AppStateInner,
    requester: Requester<'_>,
    ceremony_id: &str,
    credential: &AuthenticationCredential,
) -> Result<User, AppError> {
    verify_assertion(state, requester, ceremony_id, credential, None).await
}

/// Start the confirmation of a sensitive action with a passkey of the signed-in account.
pub async fn start_reauthentication(
    state: &AppStateInner,
    requester: Requester<'_>,
    auth: &AuthUser,
) -> Result<PasskeyCeremonyResponse, AppError> {
    let relying_party = relying_party(state)?;
    let stored = db::stored_credentials(&state.pool, auth.user_id)
        .await?
        .into_iter()
        .map(|(_, json)| json)
        .collect::<Vec<_>>();
    if stored.is_empty() {
        return Err(AppError::ConflictWithCode {
            message: "Passkey reauthentication is not available for this account".to_string(),
            code: "REAUTH_METHOD_UNAVAILABLE".to_string(),
        });
    }
    let (public_key, ceremony) = relying_party
        .start_authentication(&stored)
        .map_err(internal)?;
    store_ceremony(
        state,
        requester,
        CeremonyKind::Reauth,
        CeremonyOwner {
            user_id: Some(auth.user_id),
            session_version: Some(auth.session_version),
            recovery_token_id: None,
        },
        public_key,
        &ceremony,
    )
    .await
}

pub async fn finish_reauthentication(
    state: &AppStateInner,
    requester: Requester<'_>,
    auth: &AuthUser,
    ceremony_id: &str,
    credential: &AuthenticationCredential,
) -> Result<User, AppError> {
    verify_assertion(state, requester, ceremony_id, credential, Some(auth)).await
}

enum AssertionOutcome {
    Accepted {
        user_id: u32,
        session_version: u32,
    },
    Rejected(VerificationError),
    UnknownCredential,
    AccountMismatch,
    /// The signature is valid, but the counter suggests a second copy of the key.
    CounterAnomaly(u32),
}

/// Returns the account as of the verification: if its sessions are ended afterwards, for example by
/// a recovery, no new session can be issued for it.
async fn verify_assertion(
    state: &AppStateInner,
    requester: Requester<'_>,
    ceremony_id: &str,
    credential: &AuthenticationCredential,
    session: Option<&AuthUser>,
) -> Result<User, AppError> {
    let kind = if session.is_some() {
        CeremonyKind::Reauth
    } else {
        CeremonyKind::Login
    };
    let relying_party = relying_party(state)?;
    let response = ParsedAuthentication::parse(credential).map_err(|error| {
        log_rejection(kind, error);
        authentication_failed()
    })?;
    let Consumed::Fresh(ceremony, server_state) = consume::<DiscoverableAuthentication>(
        state,
        requester,
        kind,
        ceremony_id,
        response.credential_id(),
    )
    .await?
    else {
        return Err(ceremony_invalid());
    };
    if let Some(session) = session {
        require_same_session(&ceremony, session)?;
    }

    let now = Utc::now().naive_utc();
    let outcome = retry_transaction("verify passkey assertion", || {
        check_credential(
            state,
            relying_party,
            &response,
            server_state.clone(),
            ceremony.user_id,
            now,
        )
    })
    .await?;
    match outcome {
        AssertionOutcome::Accepted {
            user_id,
            session_version,
        } => {
            let user = users::find_user_by_id(&state.pool, user_id)
                .await?
                .ok_or_else(authentication_failed)?;
            return Ok(User {
                session_version: session.map_or(session_version, |auth| auth.session_version),
                ..user
            });
        }
        AssertionOutcome::Rejected(error) => log_rejection(kind, error),
        AssertionOutcome::UnknownCredential => log_rejection(kind, "unknown_credential"),
        AssertionOutcome::AccountMismatch => log_rejection(kind, "account_mismatch"),
        AssertionOutcome::CounterAnomaly(user_id) => {
            // Not treated as proof of an attack: this attempt fails, the account stays usable.
            tracing::warn!(user_id, "Passkey signature counter did not increase");
            db::insert_event(
                &state.pool,
                user_id,
                "passkey_counter_anomaly",
                requester.fingerprint,
                now,
            )
            .await?;
        }
    }
    Err(authentication_failed())
}

async fn check_credential(
    state: &AppStateInner,
    relying_party: &RelyingParty,
    response: &ParsedAuthentication,
    server_state: DiscoverableAuthentication,
    expected_user: Option<u32>,
    now: NaiveDateTime,
) -> Result<AssertionOutcome, AppError> {
    let mut transaction = state.pool.begin().await?;
    let Some(stored) = db::lock_credential(&mut transaction, response.credential_id()).await?
    else {
        return Ok(AssertionOutcome::UnknownCredential);
    };
    // Credential, user handle and (for a confirmation) the session must name the same account.
    // Authenticators may omit the handle only if the server listed the allowed credentials.
    let handle_matches = match response.user_handle() {
        Some(handle) => stored.user_handle.as_deref() == Some(handle.as_bytes().as_slice()),
        None => expected_user.is_some(),
    };
    if !handle_matches || expected_user.is_some_and(|user_id| user_id != stored.user_id) {
        return Ok(AssertionOutcome::AccountMismatch);
    }
    let updated = match relying_party.finish_authentication(
        response,
        server_state,
        &stored.credential_json,
    ) {
        Ok(updated) => updated,
        Err(VerificationError::CounterAnomaly) => {
            return Ok(AssertionOutcome::CounterAnomaly(stored.user_id));
        }
        Err(error) => return Ok(AssertionOutcome::Rejected(error)),
    };
    db::update_credential(&mut transaction, stored.id, &updated, Some(now)).await?;
    transaction.commit().await?;
    Ok(AssertionOutcome::Accepted {
        user_id: stored.user_id,
        session_version: stored.session_version,
    })
}

/// A ceremony of a signed-in user ends with the session that started it.
fn require_same_session(ceremony: &CeremonyRow, session: &AuthUser) -> Result<(), AppError> {
    if ceremony.user_id == Some(session.user_id)
        && ceremony.session_version == Some(session.session_version)
    {
        Ok(())
    } else {
        Err(ceremony_invalid())
    }
}

// ---------------------------------------------------------------------------------------------
// Management of the own passkeys (BN-011)
// ---------------------------------------------------------------------------------------------

/// Whether the account can sign in without any passkey. Providers count only while enabled.
fn has_other_method(state: &AppStateInner, account: &AccountRow) -> bool {
    account.has_password
        || (account.google && state.oauth_service.is_enabled(OAuthProvider::Google))
        || (account.github && state.oauth_service.is_enabled(OAuthProvider::GitHub))
}

pub async fn list(state: &AppStateInner, user_id: u32) -> Result<PasskeyListResponse, AppError> {
    let account = db::find_account(&state.pool, user_id)
        .await?
        .ok_or_else(account_missing)?;
    Ok(PasskeyListResponse {
        passkeys: db::list(&state.pool, user_id).await?,
        other_sign_in_method: has_other_method(state, &account),
        max_passkeys: MAX_PASSKEYS_PER_ACCOUNT,
    })
}

fn account_missing() -> AppError {
    AppError::NotFound("Account not found".to_string())
}

fn limit_reached() -> AppError {
    AppError::ConflictWithCode {
        message: format!("An account can have at most {MAX_PASSKEYS_PER_ACCOUNT} passkeys"),
        code: "PASSKEY_LIMIT_REACHED".to_string(),
    }
}

/// Start adding a passkey to an existing account.
pub async fn start_addition(
    state: &AppStateInner,
    requester: Requester<'_>,
    auth: &AuthUser,
) -> Result<PasskeyCeremonyResponse, AppError> {
    let user = users::find_user_by_id(&state.pool, auth.user_id)
        .await?
        .ok_or_else(account_missing)?;
    let (public_key, ceremony) =
        account_registration(state, user.id, &user.email, &user.display_name, true).await?;
    store_ceremony(
        state,
        requester,
        CeremonyKind::Add,
        CeremonyOwner {
            user_id: Some(auth.user_id),
            session_version: Some(auth.session_version),
            recovery_token_id: None,
        },
        public_key,
        &ceremony,
    )
    .await
}

/// Registration options for an existing account. When `adding`, authenticators that already hold one
/// of its passkeys are excluded. A recovery may replace a passkey that no longer works.
async fn account_registration(
    state: &AppStateInner,
    user_id: u32,
    email: &str,
    display_name: &str,
    adding: bool,
) -> Result<(serde_json::Value, PasskeyRegistration), AppError> {
    let relying_party = relying_party(state)?;
    let existing = if adding {
        db::stored_credentials(&state.pool, user_id).await?
    } else {
        Vec::new()
    };
    if existing.len() >= MAX_PASSKEYS_PER_ACCOUNT {
        return Err(limit_reached());
    }
    let handle = db::ensure_user_handle(&state.pool, user_id, random_user_handle()).await?;
    relying_party
        .start_registration(
            handle,
            email,
            display_name,
            existing.into_iter().map(|(id, _)| id).collect(),
        )
        .map_err(internal)
}

pub async fn finish_addition(
    state: &AppStateInner,
    requester: Requester<'_>,
    auth: &AuthUser,
    ceremony_id: &str,
    credential: &RegistrationCredential,
    name: Option<&str>,
) -> Result<PasskeyResponse, AppError> {
    const KIND: CeremonyKind = CeremonyKind::Add;
    let relying_party = relying_party(state)?;
    let now = Utc::now().naive_utc();
    let name = match name.map(str::trim).filter(|name| !name.is_empty()) {
        Some(name) => validated_name(name)?,
        None => default_name(now),
    };
    let response =
        ParsedRegistration::parse(credential).map_err(|error| registration_error(KIND, error))?;
    let (ceremony, server_state) = match consume::<PasskeyRegistration>(
        state,
        requester,
        KIND,
        ceremony_id,
        response.credential_id(),
    )
    .await?
    {
        Consumed::Fresh(ceremony, server_state) => (ceremony, server_state),
        Consumed::Repeated { user_id } if user_id == Some(auth.user_id) => {
            let id = db::find_id_by_credential(&state.pool, auth.user_id, response.credential_id())
                .await?
                .ok_or_else(ceremony_invalid)?;
            return find(state, auth.user_id, id).await;
        }
        Consumed::Repeated { .. } => return Err(ceremony_invalid()),
    };
    require_same_session(&ceremony, auth)?;
    // The library rejects excluded credentials too, but reports a wrong algorithm.
    if db::find_id_by_credential(&state.pool, auth.user_id, response.credential_id())
        .await?
        .is_some()
    {
        return Err(already_registered());
    }
    let verified = relying_party
        .finish_registration(&response, &server_state)
        .map_err(|error| registration_error(KIND, error))?;

    let (id, account) = retry_transaction("add passkey", || async {
        let mut transaction = state.pool.begin().await?;
        let account = db::lock_account(&mut transaction, auth.user_id)
            .await?
            .ok_or_else(account_missing)?;
        if account.account_state != "active" || account.session_version != auth.session_version {
            return Err(ceremony_invalid());
        }
        let count = db::credential_ids(&mut transaction, auth.user_id)
            .await?
            .len();
        if count >= MAX_PASSKEYS_PER_ACCOUNT {
            return Err(limit_reached());
        }
        let id =
            store_credential(&mut transaction, KIND, auth.user_id, &verified, &name, now).await?;
        db::insert_event(
            &mut *transaction,
            auth.user_id,
            "passkey_added",
            requester.fingerprint,
            now,
        )
        .await?;
        db::complete_ceremony(
            &mut transaction,
            ceremony.id,
            &credential_hash(&verified.credential_id),
        )
        .await?;
        transaction.commit().await?;
        Ok((id, account))
    })
    .await?;
    notify(state, &account, SecurityNotice::PasskeyAdded);
    find(state, auth.user_id, id).await
}

/// Insert a verified credential and turn a duplicate into the matching error.
async fn store_credential(
    transaction: &mut sqlx::Transaction<'_, sqlx::MySql>,
    kind: CeremonyKind,
    user_id: u32,
    verified: &VerifiedCredential,
    name: &str,
    now: NaiveDateTime,
) -> Result<u64, AppError> {
    match db::insert_credential(
        transaction,
        user_id,
        &verified.credential_id,
        &verified.credential_json,
        name,
        now,
    )
    .await
    {
        Ok(id) => Ok(id),
        Err(error) if is_unique_violation(&error) => {
            let owner = db::find_credential_owner(transaction, &verified.credential_id).await?;
            if owner == Some(user_id) {
                Err(already_registered())
            } else {
                Err(registration_error(
                    kind,
                    VerificationError::AlreadyRegistered,
                ))
            }
        }
        Err(error) => Err(error.into()),
    }
}

fn validated_name(name: &str) -> Result<String, AppError> {
    normalize_name(name).map_err(|message| AppError::Validation {
        fields: std::collections::BTreeMap::from([("name".to_string(), message.to_string())]),
    })
}

async fn find(state: &AppStateInner, user_id: u32, id: u64) -> Result<PasskeyResponse, AppError> {
    db::find(&state.pool, user_id, id)
        .await?
        .ok_or_else(|| AppError::NotFound("Passkey not found".to_string()))
}

pub async fn rename(
    state: &AppStateInner,
    user_id: u32,
    id: u64,
    name: &str,
) -> Result<PasskeyResponse, AppError> {
    let name = validated_name(name)?;
    db::rename(&state.pool, user_id, id, &name).await?;
    find(state, user_id, id).await
}

/// Remove a passkey. Unknown, foreign and already removed passkeys look the same to the caller.
pub async fn remove(
    state: &AppStateInner,
    fingerprint: &str,
    user_id: u32,
    id: u64,
) -> Result<(), AppError> {
    let now = Utc::now().naive_utc();
    let removed = retry_transaction("remove passkey", || async {
        let mut transaction = state.pool.begin().await?;
        let account = db::lock_account(&mut transaction, user_id)
            .await?
            .ok_or_else(account_missing)?;
        let ids = db::credential_ids(&mut transaction, user_id).await?;
        if !ids.contains(&id) {
            return Ok(None);
        }
        if ids.len() == 1 && !has_other_method(state, &account) {
            return Err(AppError::ConflictWithCode {
                message: "The last sign-in method of an account cannot be removed".to_string(),
                code: "LAST_SIGN_IN_METHOD".to_string(),
            });
        }
        db::delete(&mut transaction, user_id, id).await?;
        db::insert_event(
            &mut *transaction,
            user_id,
            "passkey_removed",
            fingerprint,
            now,
        )
        .await?;
        transaction.commit().await?;
        Ok(Some(account))
    })
    .await?;
    if let Some(account) = removed {
        notify(state, &account, SecurityNotice::PasskeyRemoved);
    }
    Ok(())
}

/// End all sessions of the account. The caller issues a new one for the current browser.
pub async fn revoke_all_sessions(
    state: &AppStateInner,
    fingerprint: &str,
    auth: &AuthUser,
) -> Result<User, AppError> {
    let user_id = auth.user_id;
    let now = Utc::now().naive_utc();
    retry_transaction("revoke sessions", || async {
        let mut transaction = state.pool.begin().await?;
        let account = db::lock_account(&mut transaction, user_id)
            .await?
            .ok_or_else(account_missing)?;
        // A session that was ended while this request waited must not come back to life.
        if account.session_version != auth.session_version {
            return Err(AppError::Unauthorized("Session has ended".to_string()));
        }
        db::revoke_sessions(&mut transaction, user_id).await?;
        db::delete_user_ceremonies(&mut transaction, user_id).await?;
        db::insert_event(
            &mut *transaction,
            user_id,
            "sessions_revoked",
            fingerprint,
            now,
        )
        .await?;
        transaction.commit().await?;
        Ok(())
    })
    .await?;
    let user = users::find_user_by_id(&state.pool, user_id)
        .await?
        .ok_or_else(account_missing)?;
    Ok(User {
        session_version: auth.session_version + 1,
        ..user
    })
}

// ---------------------------------------------------------------------------------------------
// Recovery without a password (BN-011)
// ---------------------------------------------------------------------------------------------

/// Issue a single-use recovery link for an account that signs in with passkeys but has no
/// password. Returns `None` for every other account.
pub async fn issue_recovery_token(
    state: &AppStateInner,
    user: &User,
    fingerprint: &str,
) -> Result<Option<String>, AppError> {
    if !user.is_active() || !user.email_verified || user.password_hash.is_some() {
        return Ok(None);
    }
    if db::stored_credentials(&state.pool, user.id)
        .await?
        .is_empty()
    {
        return Ok(None);
    }
    let token = random_urlsafe_token();
    let token_hash = hash_secret(&token);
    let now = Utc::now().naive_utc();
    let expires_at = now + Duration::seconds(state.password_reset_ttl_seconds.cast_signed());
    retry_transaction("issue passkey recovery link", || async {
        Ok(db::replace_recovery_token(&state.pool, user.id, &token_hash, now, expires_at).await?)
    })
    .await?;
    db::insert_event(&state.pool, user.id, "recovery_requested", fingerprint, now).await?;
    Ok(Some(token))
}

fn recovery_invalid() -> AppError {
    AppError::BadRequestWithCode {
        message: "The recovery link is invalid or expired.".to_string(),
        code: "PASSKEY_RECOVERY_INVALID".to_string(),
    }
}

async fn recovery_target(
    state: &AppStateInner,
    token: &str,
) -> Result<db::RecoveryTargetRow, AppError> {
    db::find_recovery_target(&state.pool, &hash_secret(token), Utc::now().naive_utc())
        .await?
        .ok_or_else(recovery_invalid)
}

/// Start the registration of a replacement passkey. The link stays usable until it succeeds.
pub async fn start_recovery(
    state: &AppStateInner,
    requester: Requester<'_>,
    token: &str,
) -> Result<PasskeyCeremonyResponse, AppError> {
    let target = recovery_target(state, token).await?;
    let (public_key, ceremony) = account_registration(
        state,
        target.user_id,
        &target.email,
        &target.display_name,
        false,
    )
    .await?;
    store_ceremony(
        state,
        requester,
        CeremonyKind::Recovery,
        CeremonyOwner {
            user_id: Some(target.user_id),
            session_version: None,
            recovery_token_id: Some(target.id),
        },
        public_key,
        &ceremony,
    )
    .await
}

pub async fn finish_recovery(
    state: &AppStateInner,
    requester: Requester<'_>,
    ceremony_id: &str,
    credential: &RegistrationCredential,
    remove_existing: bool,
) -> Result<(), AppError> {
    const KIND: CeremonyKind = CeremonyKind::Recovery;
    let relying_party = relying_party(state)?;
    let response =
        ParsedRegistration::parse(credential).map_err(|error| registration_error(KIND, error))?;
    let (ceremony, server_state) = match consume::<PasskeyRegistration>(
        state,
        requester,
        KIND,
        ceremony_id,
        response.credential_id(),
    )
    .await?
    {
        Consumed::Fresh(ceremony, server_state) => (ceremony, server_state),
        Consumed::Repeated { .. } => return Ok(()),
    };
    let (Some(user_id), Some(token_id)) = (ceremony.user_id, ceremony.recovery_token_id) else {
        return Err(ceremony_invalid());
    };
    let verified = relying_party
        .finish_registration(&response, &server_state)
        .map_err(|error| registration_error(KIND, error))?;
    let now = Utc::now().naive_utc();
    let account = retry_transaction("recover with new passkey", || async {
        let mut transaction = state.pool.begin().await?;
        let account = begin_recovery(&mut transaction, token_id, user_id, now).await?;
        if remove_existing {
            db::delete_others(&mut transaction, user_id, None).await?;
        } else if db::credential_ids(&mut transaction, user_id).await?.len()
            >= MAX_PASSKEYS_PER_ACCOUNT
        {
            return Err(limit_reached());
        }
        store_credential(
            &mut transaction,
            KIND,
            user_id,
            &verified,
            &default_name(now),
            now,
        )
        .await?;
        complete_recovery(&mut transaction, requester, user_id, "passkey", now).await?;
        db::complete_ceremony(
            &mut transaction,
            ceremony.id,
            &credential_hash(&verified.credential_id),
        )
        .await?;
        transaction.commit().await?;
        Ok(account)
    })
    .await?;
    notify(state, &account, SecurityNotice::AccountRecovered);
    Ok(())
}

/// Set a password instead of a new passkey, for people without a suitable device at hand.
pub async fn recover_with_password(
    state: &AppStateInner,
    requester: Requester<'_>,
    token: &str,
    password: &str,
    remove_existing: bool,
) -> Result<(), AppError> {
    let target = recovery_target(state, token).await?;
    crate::auth::password::validate_password_strength(
        password,
        &target.email,
        &target.display_name,
    )
    .map_err(|message| AppError::Validation {
        fields: std::collections::BTreeMap::from([("password".to_string(), message.to_string())]),
    })?;
    let password_hash = crate::auth::password::hash_password(password).map_err(|error| {
        AppError::InternalError(anyhow::anyhow!("Password hashing failed: {error}"))
    })?;
    let now = Utc::now().naive_utc();
    let account = retry_transaction("recover with password", || async {
        let mut transaction = state.pool.begin().await?;
        let account = begin_recovery(&mut transaction, target.id, target.user_id, now).await?;
        db::set_password(&mut transaction, target.user_id, &password_hash).await?;
        if remove_existing {
            db::delete_others(&mut transaction, target.user_id, None).await?;
        }
        complete_recovery(&mut transaction, requester, target.user_id, "password", now).await?;
        transaction.commit().await?;
        Ok(account)
    })
    .await?;
    notify(state, &account, SecurityNotice::AccountRecovered);
    Ok(())
}

/// Lock the account and use up the link; both paths share the same single-use guarantee.
async fn begin_recovery(
    transaction: &mut sqlx::Transaction<'_, sqlx::MySql>,
    token_id: u64,
    user_id: u32,
    now: NaiveDateTime,
) -> Result<AccountRow, AppError> {
    let account = db::lock_account(transaction, user_id)
        .await?
        .filter(|account| account.account_state == "active" && account.email_verified)
        .ok_or_else(recovery_invalid)?;
    if !db::use_recovery_token(transaction, token_id, user_id, now).await? {
        return Err(recovery_invalid());
    }
    Ok(account)
}

/// End all sessions and pending ceremonies, so an intruder does not keep access.
async fn complete_recovery(
    transaction: &mut sqlx::Transaction<'_, sqlx::MySql>,
    requester: Requester<'_>,
    user_id: u32,
    method: &str,
    now: NaiveDateTime,
) -> Result<(), AppError> {
    db::revoke_sessions(transaction, user_id).await?;
    db::delete_user_ceremonies(transaction, user_id).await?;
    db::insert_event(
        &mut **transaction,
        user_id,
        &format!("recovered_with_{method}"),
        requester.fingerprint,
        now,
    )
    .await?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Notifications and cleanup
// ---------------------------------------------------------------------------------------------

/// Tell the account owner about a changed sign-in method. Delivery never blocks or fails the
/// change itself.
pub(crate) fn notify(state: &AppStateInner, account: &AccountRow, notice: SecurityNotice) {
    let mail = state.email_service.clone();
    let base_url = state.app_base_url.clone();
    let (email, display_name) = (account.email.clone(), account.display_name.clone());
    tokio::spawn(async move {
        if let Err(error) = mail
            .send_security_notice(&email, &display_name, notice, &base_url)
            .await
        {
            tracing::error!(%error, "Failed to send security notice");
        }
    });
}

async fn cleanup(pool: &sqlx::MySqlPool, now: NaiveDateTime) -> Result<u64, sqlx::Error> {
    let passkeys =
        db::delete_expired(pool, now, now - Duration::days(EVENT_RETENTION_DAYS)).await?;
    Ok(passkeys + crate::db::two_factor::delete_expired(pool, now).await?)
}

/// Remove expired ceremonies, recovery links, unfinished two-factor steps and old audit events,
/// also without any new traffic.
pub fn spawn_worker(state: Arc<AppStateInner>) {
    tokio::spawn(async move {
        let mut interval =
            tokio::time::interval(std::time::Duration::from_secs(CLEANUP_INTERVAL_SECONDS));
        loop {
            interval.tick().await;
            match cleanup(&state.pool, Utc::now().naive_utc()).await {
                Ok(0) => {}
                Ok(removed) => tracing::debug!(removed, "Expired sign-in data removed"),
                Err(error) => tracing::error!(%error, "Sign-in data cleanup failed"),
            }
        }
    });
}
