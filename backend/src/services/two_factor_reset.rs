//! Resets a lost second factor from the command line (BN-012).
//!
//! There is deliberately no HTTP endpoint: only people with access to the server can do this, after
//! they checked the identity of the member as described in docs/server-deployment.md.

use chrono::Utc;
use sqlx::MySqlPool;

use super::email::{EmailService, SecurityNotice};
use super::transaction_retry::retry_transaction;
use crate::db::{passkeys as accounts, two_factor};
use crate::error::AppError;

/// Differs from `two_factor_disabled`, which the member does with a valid code.
const RESET_EVENT: &str = "two_factor_reset_by_operator";
/// There is no client address behind a command.
const EVENT_ORIGIN: &str = "command-line";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResetResult {
    Reset { user_id: u32, notified: bool },
    UserNotFound,
    NoSecondFactor { user_id: u32 },
    AccountLeaving { user_id: u32 },
}

/// Remove the second factor of one account and end its sessions. Password, passkeys and linked
/// providers stay. A failed notice does not undo the reset, because the member still needs it.
pub async fn reset(
    pool: &MySqlPool,
    mail: &EmailService,
    base_url: &str,
    email: &str,
) -> Result<ResetResult, AppError> {
    let account = retry_transaction("reset second factor", || async {
        let mut transaction = pool.begin().await?;
        let user_id: Option<u32> = sqlx::query_scalar("SELECT id FROM users WHERE email = ?")
            .bind(email)
            .fetch_optional(&mut *transaction)
            .await?;
        let account = match user_id {
            Some(user_id) => accounts::lock_account(&mut transaction, user_id)
                .await?
                .map(|account| (user_id, account)),
            None => None,
        };
        let Some((user_id, account)) = account else {
            return Ok(Err(ResetResult::UserNotFound));
        };
        if account.account_state != "active" {
            return Ok(Err(ResetResult::AccountLeaving { user_id }));
        }
        if two_factor::find_credential(&mut transaction, user_id)
            .await?
            .is_none()
        {
            return Ok(Err(ResetResult::NoSecondFactor { user_id }));
        }
        two_factor::delete_all(&mut transaction, user_id).await?;
        accounts::revoke_sessions(&mut transaction, user_id).await?;
        accounts::insert_event(
            &mut *transaction,
            user_id,
            RESET_EVENT,
            EVENT_ORIGIN,
            Utc::now().naive_utc(),
        )
        .await?;
        transaction.commit().await?;
        Ok(Ok((user_id, account)))
    })
    .await?;
    let (user_id, account) = match account {
        Ok(account) => account,
        Err(unchanged) => return Ok(unchanged),
    };
    tracing::info!(user_id, "Second factor reset on the command line");
    let notice = mail
        .send_security_notice(
            &account.email,
            &account.display_name,
            SecurityNotice::TwoFactorReset,
            base_url,
        )
        .await;
    if notice.is_err() {
        tracing::error!(user_id, "The notice about the reset could not be sent");
    }
    Ok(ResetResult::Reset {
        user_id,
        notified: notice.is_ok() && mail.delivers(),
    })
}
