//! Queries for the optional second factor, its recovery codes and pending sign-ins.

use chrono::NaiveDateTime;
use sqlx::{MySql, MySqlPool, Transaction};

#[derive(Debug, sqlx::FromRow)]
pub struct CredentialRow {
    pub secret_encrypted: Vec<u8>,
    pub last_used_step: u64,
}

#[derive(Debug, sqlx::FromRow)]
pub struct SetupRow {
    pub session_version: u32,
    pub secret_encrypted: Vec<u8>,
}

#[derive(Debug, sqlx::FromRow)]
pub struct ChallengeRow {
    pub id: u64,
    pub session_version: u32,
    pub failed_attempts: u8,
}

/// When the second factor was enabled, or `None` for accounts without it.
pub async fn enabled_at(
    pool: &MySqlPool,
    user_id: u32,
) -> Result<Option<NaiveDateTime>, sqlx::Error> {
    sqlx::query_scalar("SELECT enabled_at FROM two_factor_credentials WHERE user_id = ?")
        .bind(user_id)
        .fetch_optional(pool)
        .await
}

pub async fn unused_recovery_codes<'e, E: sqlx::Executor<'e, Database = MySql>>(
    executor: E,
    user_id: u32,
) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT COUNT(*) FROM two_factor_recovery_codes WHERE user_id = ? AND used_at IS NULL",
    )
    .bind(user_id)
    .fetch_one(executor)
    .await
}

/// The active second factor. The caller holds the lock on the account, which serialises all
/// attempts for one account.
pub async fn find_credential(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
) -> Result<Option<CredentialRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT secret_encrypted, last_used_step FROM two_factor_credentials \
         WHERE user_id = ? FOR UPDATE",
    )
    .bind(user_id)
    .fetch_optional(&mut **transaction)
    .await
}

pub async fn record_used_step(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
    step: u64,
) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE two_factor_credentials SET last_used_step = ? WHERE user_id = ?")
        .bind(step)
        .bind(user_id)
        .execute(&mut **transaction)
        .await?;
    Ok(())
}

/// Use up a recovery code. Returns `false` for unknown and already used codes.
pub async fn use_recovery_code(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
    code_hash: &str,
    now: NaiveDateTime,
) -> Result<bool, sqlx::Error> {
    Ok(sqlx::query(
        "UPDATE two_factor_recovery_codes SET used_at = ? \
         WHERE user_id = ? AND code_hash = ? AND used_at IS NULL",
    )
    .bind(now)
    .bind(user_id)
    .bind(code_hash)
    .execute(&mut **transaction)
    .await?
    .rows_affected()
        == 1)
}

pub async fn replace_recovery_codes(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
    code_hashes: &[String],
) -> Result<(), sqlx::Error> {
    delete_recovery_codes(transaction, user_id).await?;
    for code_hash in code_hashes {
        sqlx::query("INSERT INTO two_factor_recovery_codes (user_id, code_hash) VALUES (?, ?)")
            .bind(user_id)
            .bind(code_hash)
            .execute(&mut **transaction)
            .await?;
    }
    Ok(())
}

async fn delete_recovery_codes(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM two_factor_recovery_codes WHERE user_id = ?")
        .bind(user_id)
        .execute(&mut **transaction)
        .await?;
    Ok(())
}

pub async fn store_setup(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
    session_version: u32,
    secret_encrypted: &[u8],
    expires_at: NaiveDateTime,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "REPLACE INTO two_factor_setups \
         (user_id, session_version, secret_encrypted, expires_at) VALUES (?, ?, ?, ?)",
    )
    .bind(user_id)
    .bind(session_version)
    .bind(secret_encrypted)
    .bind(expires_at)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

pub async fn find_setup(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
    now: NaiveDateTime,
) -> Result<Option<SetupRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT session_version, secret_encrypted FROM two_factor_setups \
         WHERE user_id = ? AND expires_at > ? FOR UPDATE",
    )
    .bind(user_id)
    .bind(now)
    .fetch_optional(&mut **transaction)
    .await
}

/// Activate a confirmed secret. A previous second factor stops working at the same moment.
pub async fn activate(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
    secret_encrypted: &[u8],
    used_step: u64,
    now: NaiveDateTime,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "REPLACE INTO two_factor_credentials \
         (user_id, secret_encrypted, last_used_step, enabled_at) VALUES (?, ?, ?, ?)",
    )
    .bind(user_id)
    .bind(secret_encrypted)
    .bind(used_step)
    .bind(now)
    .execute(&mut **transaction)
    .await?;
    delete_pending(transaction, user_id).await
}

/// Remove the second factor with everything that belongs to it.
pub async fn delete_all(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM two_factor_credentials WHERE user_id = ?")
        .bind(user_id)
        .execute(&mut **transaction)
        .await?;
    delete_recovery_codes(transaction, user_id).await?;
    delete_pending(transaction, user_id).await
}

/// Remove unfinished setups and sign-ins of an account.
pub async fn delete_pending(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM two_factor_setups WHERE user_id = ?")
        .bind(user_id)
        .execute(&mut **transaction)
        .await?;
    sqlx::query("DELETE FROM two_factor_challenges WHERE user_id = ?")
        .bind(user_id)
        .execute(&mut **transaction)
        .await?;
    Ok(())
}

pub async fn insert_challenge(
    pool: &MySqlPool,
    token_hash: &str,
    user_id: u32,
    session_version: u32,
    expires_at: NaiveDateTime,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO two_factor_challenges (token_hash, user_id, session_version, expires_at) \
         VALUES (?, ?, ?, ?)",
    )
    .bind(token_hash)
    .bind(user_id)
    .bind(session_version)
    .bind(expires_at)
    .execute(pool)
    .await?;
    Ok(())
}

/// The account of a pending sign-in, read without a lock because the account is locked first.
pub async fn find_challenge_owner(
    pool: &MySqlPool,
    token_hash: &str,
    now: NaiveDateTime,
) -> Result<Option<u32>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT user_id FROM two_factor_challenges WHERE token_hash = ? AND expires_at > ?",
    )
    .bind(token_hash)
    .bind(now)
    .fetch_optional(pool)
    .await
}

pub async fn lock_challenge(
    transaction: &mut Transaction<'_, MySql>,
    token_hash: &str,
    user_id: u32,
) -> Result<Option<ChallengeRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, session_version, failed_attempts FROM two_factor_challenges \
         WHERE token_hash = ? AND user_id = ? FOR UPDATE",
    )
    .bind(token_hash)
    .bind(user_id)
    .fetch_optional(&mut **transaction)
    .await
}

pub async fn count_failed_attempt(
    transaction: &mut Transaction<'_, MySql>,
    id: u64,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE two_factor_challenges SET failed_attempts = failed_attempts + 1 WHERE id = ?",
    )
    .bind(id)
    .execute(&mut **transaction)
    .await?;
    Ok(())
}

pub async fn delete_challenge(
    transaction: &mut Transaction<'_, MySql>,
    id: u64,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM two_factor_challenges WHERE id = ?")
        .bind(id)
        .execute(&mut **transaction)
        .await?;
    Ok(())
}

pub async fn delete_expired(pool: &MySqlPool, now: NaiveDateTime) -> Result<u64, sqlx::Error> {
    let setups = sqlx::query("DELETE FROM two_factor_setups WHERE expires_at <= ?")
        .bind(now)
        .execute(pool)
        .await?
        .rows_affected();
    let challenges = sqlx::query("DELETE FROM two_factor_challenges WHERE expires_at <= ?")
        .bind(now)
        .execute(pool)
        .await?
        .rows_affected();
    Ok(setups + challenges)
}
