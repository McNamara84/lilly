//! Queue of feedback mails to the administrators (UX-002).

use chrono::NaiveDateTime;
use sqlx::{MySql, MySqlPool, Transaction};

use crate::models::feedback::FailedFeedbackDelivery;

/// Who may receive feedback, both when it is submitted and when it is finally sent.
const ELIGIBLE_ADMIN: &str = "u.role = 'admin' AND u.account_state = 'active' AND u.email_verified";

#[derive(Debug)]
pub struct NewSubmission<'a> {
    pub key: &'a str,
    pub category: Option<&'a str>,
    pub message: &'a str,
    pub route: Option<&'a str>,
    pub app_version: Option<&'a str>,
    pub authenticated: bool,
    pub user_id: Option<u32>,
    pub contact_email: Option<&'a str>,
    pub created_at: NaiveDateTime,
}

/// One claimed mail with everything it contains.
#[derive(Debug, sqlx::FromRow)]
pub struct ClaimedDelivery {
    pub id: u32,
    pub submission_id: u32,
    pub submission_key: String,
    pub attempts: u32,
    pub category: Option<String>,
    pub message: Option<String>,
    pub route: Option<String>,
    pub app_version: Option<String>,
    pub authenticated: bool,
    pub created_at: NaiveDateTime,
    pub reply_email: Option<String>,
    /// NULL if the recipient is no longer an administrator who can receive mail.
    pub recipient_email: Option<String>,
    pub recipient_name: Option<String>,
}

/// Returns `None` if this submission already exists.
pub async fn insert_submission(
    transaction: &mut Transaction<'_, MySql>,
    submission: &NewSubmission<'_>,
) -> Result<Option<u32>, sqlx::Error> {
    let result = sqlx::query(
        "INSERT INTO feedback_submissions (submission_key, category, message, route, app_version, \
         authenticated, user_id, contact_email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(submission.key)
    .bind(submission.category)
    .bind(submission.message)
    .bind(submission.route)
    .bind(submission.app_version)
    .bind(submission.authenticated)
    .bind(submission.user_id)
    .bind(submission.contact_email)
    .bind(submission.created_at)
    .execute(&mut **transaction)
    .await;
    match result {
        Ok(result) => Ok(u32::try_from(result.last_insert_id()).ok()),
        Err(sqlx::Error::Database(error)) if error.is_unique_violation() => Ok(None),
        Err(error) => Err(error),
    }
}

/// Queue one mail per address for everyone who is an active administrator right now.
pub async fn insert_deliveries(
    transaction: &mut Transaction<'_, MySql>,
    submission_id: u32,
    now: NaiveDateTime,
) -> Result<u64, sqlx::Error> {
    let query = format!(
        "INSERT INTO feedback_deliveries (submission_id, recipient_id, next_attempt_at) \
         SELECT ?, MIN(u.id), ? FROM users u WHERE {ELIGIBLE_ADMIN} GROUP BY LOWER(TRIM(u.email))"
    );
    sqlx::query(sqlx::AssertSqlSafe(query))
        .bind(submission_id)
        .bind(now)
        .execute(&mut **transaction)
        .await
        .map(|result| result.rows_affected())
}

/// Active administrators who cannot be reached because their address is not verified.
pub async fn unverified_admins(pool: &MySqlPool) -> Result<Vec<u32>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT id FROM users WHERE role = 'admin' AND account_state = 'active' \
         AND NOT email_verified ORDER BY id",
    )
    .fetch_all(pool)
    .await
}

/// Take the next due mail. Raising `next_attempt_at` keeps other workers away while it is sent.
pub async fn claim_due(
    pool: &MySqlPool,
    submission_id: Option<u32>,
    now: NaiveDateTime,
    lease_until: NaiveDateTime,
) -> Result<Option<ClaimedDelivery>, sqlx::Error> {
    loop {
        let due: Option<(u32, u32)> = sqlx::query_as(
            "SELECT id, attempts FROM feedback_deliveries WHERE status = 'pending' \
             AND next_attempt_at <= ? AND (? IS NULL OR submission_id = ?) \
             ORDER BY next_attempt_at, id LIMIT 1",
        )
        .bind(now)
        .bind(submission_id)
        .bind(submission_id)
        .fetch_optional(pool)
        .await?;
        let Some((id, attempts)) = due else {
            return Ok(None);
        };
        let claimed = sqlx::query(
            "UPDATE feedback_deliveries SET attempts = attempts + 1, next_attempt_at = ? \
             WHERE id = ? AND status = 'pending' AND attempts = ? AND next_attempt_at <= ?",
        )
        .bind(lease_until)
        .bind(id)
        .bind(attempts)
        .bind(now)
        .execute(pool)
        .await?
        .rows_affected();
        if claimed == 1
            && let Some(delivery) = find_claimed(pool, id).await?
        {
            return Ok(Some(delivery));
        }
    }
}

async fn find_claimed(pool: &MySqlPool, id: u32) -> Result<Option<ClaimedDelivery>, sqlx::Error> {
    let query = format!(
        "SELECT d.id, d.submission_id, s.submission_key, d.attempts, s.category, s.message, \
         s.route, s.app_version, s.authenticated, s.created_at, \
         COALESCE(s.contact_email, sender.email) AS reply_email, \
         u.email AS recipient_email, u.display_name AS recipient_name \
         FROM feedback_deliveries d JOIN feedback_submissions s ON s.id = d.submission_id \
         LEFT JOIN users u ON u.id = d.recipient_id AND {ELIGIBLE_ADMIN} \
         LEFT JOIN users sender ON sender.id = s.user_id AND sender.account_state = 'active' \
         AND sender.email_verified WHERE d.id = ?"
    );
    sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(id)
        .fetch_optional(pool)
        .await
}

pub async fn mark_sent(pool: &MySqlPool, id: u32, now: NaiveDateTime) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE feedback_deliveries SET status = 'sent', sent_at = ?, failure = NULL WHERE id = ?",
    )
    .bind(now)
    .bind(id)
    .execute(pool)
    .await?;
    Ok(())
}

/// Without a next attempt the mail stays visible as failed.
pub async fn mark_failure(
    pool: &MySqlPool,
    id: u32,
    failure: &str,
    next_attempt: Option<NaiveDateTime>,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE feedback_deliveries SET status = IF(? IS NULL, 'failed', 'pending'), failure = ?, \
         next_attempt_at = COALESCE(?, next_attempt_at) WHERE id = ? AND status = 'pending'",
    )
    .bind(next_attempt)
    .bind(failure)
    .bind(next_attempt)
    .bind(id)
    .execute(pool)
    .await?;
    Ok(())
}

/// Queue a failed mail again. Returns the submission if its content still exists.
pub async fn retry_failed(
    pool: &MySqlPool,
    id: u32,
    now: NaiveDateTime,
) -> Result<Option<u32>, sqlx::Error> {
    let updated = sqlx::query(
        "UPDATE feedback_deliveries d JOIN feedback_submissions s ON s.id = d.submission_id \
         SET d.status = 'pending', d.attempts = 0, d.next_attempt_at = ? \
         WHERE d.id = ? AND d.status = 'failed' AND s.message IS NOT NULL",
    )
    .bind(now)
    .bind(id)
    .execute(pool)
    .await?
    .rows_affected();
    if updated == 0 {
        return Ok(None);
    }
    sqlx::query_scalar("SELECT submission_id FROM feedback_deliveries WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await
}

pub async fn failed_deliveries(
    pool: &MySqlPool,
    limit: u32,
) -> Result<Vec<FailedFeedbackDelivery>, sqlx::Error> {
    sqlx::query_as(
        "SELECT d.id, u.display_name AS recipient_name, s.category, d.failure, d.attempts, \
         s.message IS NOT NULL AS retryable, s.created_at AS submitted_at \
         FROM feedback_deliveries d JOIN feedback_submissions s ON s.id = d.submission_id \
         JOIN users u ON u.id = d.recipient_id WHERE d.status = 'failed' \
         ORDER BY s.created_at DESC, d.id LIMIT ?",
    )
    .bind(limit)
    .fetch_all(pool)
    .await
}

/// Submissions whose text and addresses no mail needs any more. Read without locks, so that the
/// regular cleanup does not hold up new feedback.
pub async fn erasable(
    pool: &MySqlPool,
    expired_before: NaiveDateTime,
) -> Result<Vec<u32>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT s.id FROM feedback_submissions s WHERE s.message IS NOT NULL \
         AND (s.created_at < ? OR NOT EXISTS (SELECT 1 FROM feedback_deliveries d \
         WHERE d.submission_id = s.id AND d.status <> 'sent'))",
    )
    .bind(expired_before)
    .fetch_all(pool)
    .await
}

/// Erase text and addresses of one submission unless a mail still needs them.
pub async fn erase_content(
    pool: &MySqlPool,
    submission_id: u32,
    expired_before: NaiveDateTime,
) -> Result<u64, sqlx::Error> {
    sqlx::query(
        "UPDATE feedback_submissions s SET s.message = NULL, s.contact_email = NULL, \
         s.user_id = NULL WHERE s.id = ? AND s.message IS NOT NULL \
         AND (s.created_at < ? OR NOT EXISTS (SELECT 1 FROM feedback_deliveries d \
         WHERE d.submission_id = s.id AND d.status <> 'sent'))",
    )
    .bind(submission_id)
    .bind(expired_before)
    .execute(pool)
    .await
    .map(|result| result.rows_affected())
}

pub async fn delete_records(
    pool: &MySqlPool,
    created_before: NaiveDateTime,
) -> Result<u64, sqlx::Error> {
    sqlx::query("DELETE FROM feedback_submissions WHERE created_at < ?")
        .bind(created_before)
        .execute(pool)
        .await
        .map(|result| result.rows_affected())
}
