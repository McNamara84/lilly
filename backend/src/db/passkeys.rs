//! Queries for passkeys, their one-time ceremonies, recovery links and the security audit trail.

use chrono::NaiveDateTime;
use sqlx::{MySql, MySqlPool, Transaction};
use webauthn_rs::prelude::Uuid;

use crate::models::passkey::PasskeyResponse;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CeremonyKind {
    Register,
    Login,
    Add,
    Reauth,
    Recovery,
}

impl CeremonyKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Register => "register",
            Self::Login => "login",
            Self::Add => "add",
            Self::Reauth => "reauth",
            Self::Recovery => "recovery",
        }
    }
}

#[derive(Debug)]
pub struct NewCeremony<'a> {
    pub token_hash: &'a str,
    pub binding_hash: &'a str,
    pub kind: CeremonyKind,
    pub user_id: Option<u32>,
    pub session_version: Option<u32>,
    pub recovery_token_id: Option<u64>,
    pub state_json: &'a str,
    pub created_at: NaiveDateTime,
    pub expires_at: NaiveDateTime,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct CeremonyRow {
    pub id: u64,
    pub user_id: Option<u32>,
    pub session_version: Option<u32>,
    pub recovery_token_id: Option<u64>,
    pub state_json: Option<String>,
    pub consumed_at: Option<NaiveDateTime>,
    pub completed_credential_hash: Option<String>,
}

#[derive(Debug)]
pub enum ConsumedCeremony {
    /// This request is the only one that ever receives the server state.
    Ready {
        ceremony: CeremonyRow,
        state: String,
    },
    /// The ceremony already created the credential with this hash.
    Completed {
        user_id: Option<u32>,
        credential_hash: String,
    },
    /// Unknown, expired, already used, started by another browser, or of another kind.
    Unavailable,
}

/// A stored credential together with the account it belongs to.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct CredentialRow {
    pub id: u64,
    pub user_id: u32,
    pub user_handle: Option<Vec<u8>>,
    pub session_version: u32,
    pub credential_json: String,
}

// Independent columns, not states of one machine.
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct AccountRow {
    pub email: String,
    pub display_name: String,
    pub email_verified: bool,
    pub account_state: String,
    pub session_version: u32,
    pub has_password: bool,
    pub google: bool,
    pub github: bool,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct RecoveryTargetRow {
    pub id: u64,
    pub user_id: u32,
    pub email: String,
    pub display_name: String,
}

pub async fn insert_ceremony(
    pool: &MySqlPool,
    ceremony: &NewCeremony<'_>,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO passkey_ceremonies \
         (token_hash, binding_hash, kind, user_id, session_version, recovery_token_id, \
          state_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(ceremony.token_hash)
    .bind(ceremony.binding_hash)
    .bind(ceremony.kind.as_str())
    .bind(ceremony.user_id)
    .bind(ceremony.session_version)
    .bind(ceremony.recovery_token_id)
    .bind(ceremony.state_json)
    .bind(ceremony.created_at)
    .bind(ceremony.expires_at)
    .execute(pool)
    .await?;
    Ok(())
}

/// Take the state of a ceremony exactly once. The state is erased in the same transaction, before
/// any verification, so neither a failed nor a parallel request can use the challenge again.
pub async fn consume_ceremony(
    pool: &MySqlPool,
    token_hash: &str,
    binding_hash: &str,
    kind: CeremonyKind,
    now: NaiveDateTime,
) -> Result<ConsumedCeremony, sqlx::Error> {
    let mut transaction = pool.begin().await?;
    let ceremony = sqlx::query_as::<_, CeremonyRow>(
        "SELECT id, user_id, session_version, recovery_token_id, state_json, consumed_at, \
                completed_credential_hash \
         FROM passkey_ceremonies \
         WHERE token_hash = ? AND binding_hash = ? AND kind = ? AND expires_at > ? FOR UPDATE",
    )
    .bind(token_hash)
    .bind(binding_hash)
    .bind(kind.as_str())
    .bind(now)
    .fetch_optional(&mut *transaction)
    .await?;
    let Some(mut ceremony) = ceremony else {
        return Ok(ConsumedCeremony::Unavailable);
    };
    if let Some(credential_hash) = ceremony.completed_credential_hash.take() {
        return Ok(ConsumedCeremony::Completed {
            user_id: ceremony.user_id,
            credential_hash,
        });
    }
    let (None, Some(state)) = (ceremony.consumed_at, ceremony.state_json.take()) else {
        return Ok(ConsumedCeremony::Unavailable);
    };
    sqlx::query("UPDATE passkey_ceremonies SET consumed_at = ?, state_json = NULL WHERE id = ?")
        .bind(now)
        .bind(ceremony.id)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    Ok(ConsumedCeremony::Ready { ceremony, state })
}

/// Remember which credential a ceremony created, so its repetition stays harmless.
pub async fn complete_ceremony(
    transaction: &mut Transaction<'_, MySql>,
    ceremony_id: u64,
    credential_hash: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE passkey_ceremonies SET completed_credential_hash = ? WHERE id = ?")
        .bind(credential_hash)
        .bind(ceremony_id)
        .execute(&mut **transaction)
        .await?;
    Ok(())
}

pub async fn delete_user_ceremonies(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM passkey_ceremonies WHERE user_id = ? AND consumed_at IS NULL")
        .bind(user_id)
        .execute(&mut **transaction)
        .await?;
    Ok(())
}

/// Remove finished secrets and audit events beyond their retention.
pub async fn delete_expired(
    pool: &MySqlPool,
    now: NaiveDateTime,
    events_before: NaiveDateTime,
) -> Result<u64, sqlx::Error> {
    let ceremonies = sqlx::query("DELETE FROM passkey_ceremonies WHERE expires_at <= ?")
        .bind(now)
        .execute(pool)
        .await?
        .rows_affected();
    let tokens = sqlx::query("DELETE FROM passkey_recovery_tokens WHERE expires_at <= ?")
        .bind(now)
        .execute(pool)
        .await?
        .rows_affected();
    let events = sqlx::query("DELETE FROM security_events WHERE created_at < ?")
        .bind(events_before)
        .execute(pool)
        .await?
        .rows_affected();
    Ok(ceremonies + tokens + events)
}

/// Return the opaque handle of an account and assign one if this is its first passkey.
pub async fn ensure_user_handle(
    pool: &MySqlPool,
    user_id: u32,
    candidate: Uuid,
) -> Result<Uuid, sqlx::Error> {
    sqlx::query(
        "UPDATE users SET webauthn_user_handle = ? \
         WHERE id = ? AND webauthn_user_handle IS NULL",
    )
    .bind(candidate.as_bytes().as_slice())
    .bind(user_id)
    .execute(pool)
    .await?;
    let handle: Vec<u8> = sqlx::query_scalar("SELECT webauthn_user_handle FROM users WHERE id = ?")
        .bind(user_id)
        .fetch_one(pool)
        .await?;
    Uuid::from_slice(&handle).map_err(|error| sqlx::Error::Decode(Box::new(error)))
}

/// Create an unverified account whose only sign-in method is the passkey added afterwards.
#[allow(clippy::too_many_arguments)]
pub async fn insert_passkey_user(
    transaction: &mut Transaction<'_, MySql>,
    email: &str,
    display_name: &str,
    user_handle: Uuid,
    verification_token_hash: &str,
    verification_expires_at: NaiveDateTime,
    privacy_policy_version: &str,
    now: NaiveDateTime,
) -> Result<u32, sqlx::Error> {
    let result = sqlx::query(
        "INSERT INTO users (email, password_hash, display_name, verification_token, \
         verification_token_expires_at, privacy_consent_at, email_verified, webauthn_user_handle) \
         VALUES (?, NULL, ?, ?, ?, ?, FALSE, ?)",
    )
    .bind(email)
    .bind(display_name)
    .bind(verification_token_hash)
    .bind(verification_expires_at)
    .bind(now)
    .bind(user_handle.as_bytes().as_slice())
    .execute(&mut **transaction)
    .await?;
    let user_id = u32::try_from(result.last_insert_id())
        .map_err(|error| sqlx::Error::Decode(Box::new(error)))?;
    super::privacy_consents::insert_on_transaction(
        transaction,
        user_id,
        privacy_policy_version,
        now,
        "passkey",
    )
    .await?;
    Ok(user_id)
}

macro_rules! select_account {
    ($suffix:literal) => {
        concat!(
            "SELECT u.email, u.display_name, u.email_verified, u.account_state, \
                    u.session_version, (u.password_hash IS NOT NULL) AS has_password, \
                    EXISTS(SELECT 1 FROM oauth_identities oi \
                           WHERE oi.user_id = u.id AND oi.provider = 'google') AS google, \
                    EXISTS(SELECT 1 FROM oauth_identities oi \
                           WHERE oi.user_id = u.id AND oi.provider = 'github') AS github \
             FROM users u WHERE u.id = ?",
            $suffix
        )
    };
}

pub async fn find_account(
    pool: &MySqlPool,
    user_id: u32,
) -> Result<Option<AccountRow>, sqlx::Error> {
    sqlx::query_as(select_account!(""))
        .bind(user_id)
        .fetch_optional(pool)
        .await
}

/// Lock the account row. Everything that adds or removes a sign-in method starts here, so parallel
/// requests cannot remove the last one.
pub async fn lock_account(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
) -> Result<Option<AccountRow>, sqlx::Error> {
    sqlx::query_as(select_account!(" FOR UPDATE"))
        .bind(user_id)
        .fetch_optional(&mut **transaction)
        .await
}

pub async fn insert_credential(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
    credential_id: &[u8],
    credential_json: &str,
    name: &str,
    now: NaiveDateTime,
) -> Result<u64, sqlx::Error> {
    let result = sqlx::query(
        "INSERT INTO passkey_credentials \
         (user_id, credential_id, credential_json, name, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(user_id)
    .bind(credential_id)
    .bind(credential_json)
    .bind(name)
    .bind(now)
    .execute(&mut **transaction)
    .await?;
    Ok(result.last_insert_id())
}

/// The account that owns a credential ID, if any.
pub async fn find_credential_owner(
    transaction: &mut Transaction<'_, MySql>,
    credential_id: &[u8],
) -> Result<Option<u32>, sqlx::Error> {
    sqlx::query_scalar("SELECT user_id FROM passkey_credentials WHERE credential_id = ?")
        .bind(credential_id)
        .fetch_optional(&mut **transaction)
        .await
}

/// Lock a credential, so concurrent sign-ins update its signature counter one after the other.
pub async fn lock_credential(
    transaction: &mut Transaction<'_, MySql>,
    credential_id: &[u8],
) -> Result<Option<CredentialRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT pc.id, pc.user_id, \
                (SELECT u.webauthn_user_handle FROM users u WHERE u.id = pc.user_id) \
                    AS user_handle, \
                (SELECT u.session_version FROM users u WHERE u.id = pc.user_id) \
                    AS session_version, \
                pc.credential_json \
         FROM passkey_credentials pc WHERE pc.credential_id = ? FOR UPDATE",
    )
    .bind(credential_id)
    .fetch_optional(&mut **transaction)
    .await
}

pub async fn update_credential(
    transaction: &mut Transaction<'_, MySql>,
    id: u64,
    credential_json: &str,
    last_used_at: Option<NaiveDateTime>,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE passkey_credentials \
         SET credential_json = ?, last_used_at = COALESCE(?, last_used_at) WHERE id = ?",
    )
    .bind(credential_json)
    .bind(last_used_at)
    .bind(id)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

/// Stored credentials of an account for exclude and allow lists.
pub async fn stored_credentials(
    pool: &MySqlPool,
    user_id: u32,
) -> Result<Vec<(Vec<u8>, String)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT credential_id, credential_json FROM passkey_credentials \
         WHERE user_id = ? ORDER BY id",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
}

pub async fn list(pool: &MySqlPool, user_id: u32) -> Result<Vec<PasskeyResponse>, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, name, created_at, last_used_at FROM passkey_credentials \
         WHERE user_id = ? ORDER BY COALESCE(last_used_at, created_at) DESC, id DESC",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
}

pub async fn find(
    pool: &MySqlPool,
    user_id: u32,
    id: u64,
) -> Result<Option<PasskeyResponse>, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, name, created_at, last_used_at FROM passkey_credentials \
         WHERE id = ? AND user_id = ?",
    )
    .bind(id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
}

pub async fn find_id_by_credential(
    pool: &MySqlPool,
    user_id: u32,
    credential_id: &[u8],
) -> Result<Option<u64>, sqlx::Error> {
    sqlx::query_scalar("SELECT id FROM passkey_credentials WHERE credential_id = ? AND user_id = ?")
        .bind(credential_id)
        .bind(user_id)
        .fetch_optional(pool)
        .await
}

pub async fn credential_ids(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
) -> Result<Vec<u64>, sqlx::Error> {
    sqlx::query_scalar("SELECT id FROM passkey_credentials WHERE user_id = ? ORDER BY id")
        .bind(user_id)
        .fetch_all(&mut **transaction)
        .await
}

pub async fn rename(
    pool: &MySqlPool,
    user_id: u32,
    id: u64,
    name: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE passkey_credentials SET name = ? WHERE id = ? AND user_id = ?")
        .bind(name)
        .bind(id)
        .bind(user_id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn delete(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
    id: u64,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM passkey_credentials WHERE id = ? AND user_id = ?")
        .bind(id)
        .bind(user_id)
        .execute(&mut **transaction)
        .await?;
    Ok(())
}

/// Remove all passkeys of an account except `keep`.
pub async fn delete_others(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
    keep: Option<u64>,
) -> Result<u64, sqlx::Error> {
    Ok(
        sqlx::query("DELETE FROM passkey_credentials WHERE user_id = ? AND id <> COALESCE(?, 0)")
            .bind(user_id)
            .bind(keep)
            .execute(&mut **transaction)
            .await?
            .rows_affected(),
    )
}

/// Issue a recovery link. Older links of the account stop working.
pub async fn replace_recovery_token(
    pool: &MySqlPool,
    user_id: u32,
    token_hash: &str,
    created_at: NaiveDateTime,
    expires_at: NaiveDateTime,
) -> Result<(), sqlx::Error> {
    let mut transaction = pool.begin().await?;
    sqlx::query("SELECT id FROM users WHERE id = ? FOR UPDATE")
        .bind(user_id)
        .fetch_one(&mut *transaction)
        .await?;
    delete_recovery_tokens(&mut transaction, user_id).await?;
    sqlx::query(
        "INSERT INTO passkey_recovery_tokens (user_id, token_hash, created_at, expires_at) \
         VALUES (?, ?, ?, ?)",
    )
    .bind(user_id)
    .bind(token_hash)
    .bind(created_at)
    .bind(expires_at)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await
}

/// Remove recovery links. Ceremonies started from them are removed with them.
pub async fn delete_recovery_tokens(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM passkey_recovery_tokens WHERE user_id = ?")
        .bind(user_id)
        .execute(&mut **transaction)
        .await?;
    Ok(())
}

pub async fn find_recovery_target(
    pool: &MySqlPool,
    token_hash: &str,
    now: NaiveDateTime,
) -> Result<Option<RecoveryTargetRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT rt.id, rt.user_id, u.email, u.display_name \
         FROM passkey_recovery_tokens rt JOIN users u ON u.id = rt.user_id \
         WHERE rt.token_hash = ? AND rt.used_at IS NULL AND rt.expires_at > ? \
           AND u.email_verified = TRUE AND u.account_state = 'active'",
    )
    .bind(token_hash)
    .bind(now)
    .fetch_optional(pool)
    .await
}

/// Mark a recovery link as used. Returns `false` if another request was faster.
pub async fn use_recovery_token(
    transaction: &mut Transaction<'_, MySql>,
    id: u64,
    user_id: u32,
    now: NaiveDateTime,
) -> Result<bool, sqlx::Error> {
    Ok(sqlx::query(
        "UPDATE passkey_recovery_tokens SET used_at = ? \
         WHERE id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?",
    )
    .bind(now)
    .bind(id)
    .bind(user_id)
    .bind(now)
    .execute(&mut **transaction)
    .await?
    .rows_affected()
        == 1)
}

pub async fn set_password(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
    password_hash: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE users SET password_hash = ? WHERE id = ?")
        .bind(password_hash)
        .bind(user_id)
        .execute(&mut **transaction)
        .await?;
    Ok(())
}

/// End every session of an account: access tokens carry the old version, refresh tokens are revoked.
pub async fn revoke_sessions(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE users SET session_version = session_version + 1 WHERE id = ?")
        .bind(user_id)
        .execute(&mut **transaction)
        .await?;
    sqlx::query("UPDATE refresh_tokens SET revoked = TRUE WHERE user_id = ? AND revoked = FALSE")
        .bind(user_id)
        .execute(&mut **transaction)
        .await?;
    Ok(())
}

pub async fn insert_event<'e, E: sqlx::Executor<'e, Database = MySql>>(
    executor: E,
    user_id: u32,
    action: &str,
    client_fingerprint: &str,
    now: NaiveDateTime,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO security_events (user_id, action, client_fingerprint, created_at) \
         VALUES (?, ?, ?, ?)",
    )
    .bind(user_id)
    .bind(action)
    .bind(client_fingerprint)
    .bind(now)
    .execute(executor)
    .await?;
    Ok(())
}
