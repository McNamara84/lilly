//! Optional second factor for sign-ins with a password (BN-006).
//!
//! Passkeys already verify the user on the device, and Google and GitHub apply their own rules, so
//! only the password asks for a code. All attempts for one account are serialised by the lock on
//! its row. Codes, secrets and recovery codes never reach a log or an audit event.

use chrono::{Duration, NaiveDateTime, Utc};
use qrcodegen::{QrCode, QrCodeEcc};
use sqlx::{MySql, Transaction};

use crate::auth::middleware::AuthUser;
use crate::auth::oauth::{hash_secret, random_urlsafe_token};
use crate::auth::totp::{self, SecretCipher};
use crate::db::passkeys::{self as accounts, AccountRow};
use crate::db::{two_factor as db, users};
use crate::error::AppError;
use crate::models::two_factor::{
    MAX_CODE_CHARS, QrCodeImage, RecoveryCodesResponse, TwoFactorSetupResponse,
    TwoFactorStatusResponse,
};
use crate::models::user::User;
use crate::routes::AppStateInner;
use crate::services::email::SecurityNotice;
use crate::services::passkeys::notify;
use crate::services::transaction_retry::retry_transaction;

/// Long enough to fetch the phone, short enough to limit pending sign-ins and unused secrets.
pub const CHALLENGE_TTL_SECONDS: i64 = 600;
const SETUP_TTL_SECONDS: i64 = 600;
/// Wrong codes per sign-in. Afterwards the password has to be entered again.
const MAX_FAILED_ATTEMPTS: u8 = 5;
const RECOVERY_CODE_COUNT: usize = 10;
/// 80 random bits: far beyond guessing, so a fast hash is sufficient for storage.
const RECOVERY_CODE_BYTES: usize = 10;
const RECOVERY_CODE_CHARS: usize = 16;
const ISSUER: &str = "LILLY";
/// Light border around a QR code that scanners rely on.
const QUIET_ZONE_MODULES: i32 = 4;

type Tx<'a> = Transaction<'a, MySql>;

fn code_invalid() -> AppError {
    AppError::BadRequestWithCode {
        message: "The code is wrong or was already used".to_string(),
        code: "TWO_FACTOR_CODE_INVALID".to_string(),
    }
}

fn challenge_invalid() -> AppError {
    AppError::BadRequestWithCode {
        message: "The sign-in expired. Please enter your password again.".to_string(),
        code: "TWO_FACTOR_CHALLENGE_INVALID".to_string(),
    }
}

fn setup_invalid() -> AppError {
    AppError::BadRequestWithCode {
        message: "The setup expired. Please start again.".to_string(),
        code: "TWO_FACTOR_SETUP_INVALID".to_string(),
    }
}

fn not_enabled() -> AppError {
    AppError::ConflictWithCode {
        message: "Two-factor authentication is not enabled".to_string(),
        code: "TWO_FACTOR_NOT_ENABLED".to_string(),
    }
}

fn session_ended() -> AppError {
    AppError::Unauthorized("Session has ended".to_string())
}

fn cipher(state: &AppStateInner) -> SecretCipher {
    SecretCipher::new(&state.jwt_secret)
}

fn unix_time(now: NaiveDateTime) -> u64 {
    now.and_utc().timestamp().try_into().unwrap_or_default()
}

// ---------------------------------------------------------------------------------------------
// Checking codes
// ---------------------------------------------------------------------------------------------

enum EnteredCode {
    Totp(String),
    /// Only the hash is needed; it is compared inside the database.
    Recovery(String),
}

/// People copy codes with spaces, dashes and in lower case.
fn parse_code(input: &str) -> Option<EnteredCode> {
    if input.chars().count() > MAX_CODE_CHARS {
        return None;
    }
    let code = input
        .chars()
        .filter(|character| !character.is_whitespace() && *character != '-')
        .collect::<String>()
        .to_ascii_uppercase();
    if code.len() == 6 && code.bytes().all(|byte| byte.is_ascii_digit()) {
        Some(EnteredCode::Totp(code))
    } else if code.len() == RECOVERY_CODE_CHARS
        && code.bytes().all(|byte| byte.is_ascii_alphanumeric())
    {
        Some(EnteredCode::Recovery(hash_secret(&code)))
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CodeCheck {
    NotEnabled,
    Rejected,
    Totp,
    RecoveryCode,
}

/// Check and use up a code. The caller holds the lock on the account and commits.
async fn check_code(
    state: &AppStateInner,
    transaction: &mut Tx<'_>,
    user_id: u32,
    input: &str,
    now: NaiveDateTime,
) -> Result<CodeCheck, AppError> {
    let Some(credential) = db::find_credential(transaction, user_id).await? else {
        return Ok(CodeCheck::NotEnabled);
    };
    match parse_code(input) {
        Some(EnteredCode::Totp(code)) => {
            let secret = match cipher(state).open(user_id, &credential.secret_encrypted) {
                Ok(secret) => secret,
                Err(error) => {
                    // Recovery codes do not depend on the key and still work.
                    tracing::error!(user_id, %error, "Second factor is unusable");
                    return Ok(CodeCheck::Rejected);
                }
            };
            let Some(step) =
                totp::matching_step(&secret, &code, unix_time(now), credential.last_used_step)
            else {
                return Ok(CodeCheck::Rejected);
            };
            db::record_used_step(transaction, user_id, step).await?;
            Ok(CodeCheck::Totp)
        }
        Some(EnteredCode::Recovery(hash))
            if db::use_recovery_code(transaction, user_id, &hash, now).await? =>
        {
            Ok(CodeCheck::RecoveryCode)
        }
        _ => Ok(CodeCheck::Rejected),
    }
}

async fn record(
    transaction: &mut Tx<'_>,
    user_id: u32,
    action: &str,
    fingerprint: &str,
    now: NaiveDateTime,
) -> Result<(), AppError> {
    accounts::insert_event(&mut **transaction, user_id, action, fingerprint, now).await?;
    Ok(())
}

/// Lock the account of a signed-in user and make sure that the session still exists.
async fn lock_session_account(
    transaction: &mut Tx<'_>,
    auth: &AuthUser,
) -> Result<AccountRow, AppError> {
    accounts::lock_account(transaction, auth.user_id)
        .await?
        .filter(|account| {
            account.account_state == "active" && account.session_version == auth.session_version
        })
        .ok_or_else(session_ended)
}

/// What a signed-in user may do with a valid code.
#[derive(Clone, Copy)]
enum ProtectedAction<'a> {
    Confirm,
    StoreSetup { sealed_secret: &'a [u8] },
    RenewRecoveryCodes { hashes: &'a [String] },
    Disable,
}

impl ProtectedAction<'_> {
    async fn apply(
        self,
        transaction: &mut Tx<'_>,
        fingerprint: &str,
        auth: &AuthUser,
        now: NaiveDateTime,
    ) -> Result<(), AppError> {
        let action = match self {
            Self::Confirm => return Ok(()),
            Self::StoreSetup { sealed_secret } => {
                return store_setup(transaction, auth, sealed_secret, now).await;
            }
            Self::RenewRecoveryCodes { hashes } => {
                db::replace_recovery_codes(transaction, auth.user_id, hashes).await?;
                "two_factor_recovery_codes_renewed"
            }
            Self::Disable => {
                db::delete_all(transaction, auth.user_id).await?;
                "two_factor_disabled"
            }
        };
        record(transaction, auth.user_id, action, fingerprint, now).await
    }
}

async fn store_setup(
    transaction: &mut Tx<'_>,
    auth: &AuthUser,
    sealed_secret: &[u8],
    now: NaiveDateTime,
) -> Result<(), AppError> {
    db::store_setup(
        transaction,
        auth.user_id,
        auth.session_version,
        sealed_secret,
        now + Duration::seconds(SETUP_TTL_SECONDS),
    )
    .await?;
    Ok(())
}

/// Run an action that needs a valid code. A rejected code changes nothing but the audit trail.
async fn with_code(
    state: &AppStateInner,
    fingerprint: &str,
    auth: &AuthUser,
    code: &str,
    action: ProtectedAction<'_>,
) -> Result<AccountRow, AppError> {
    let (check, account) = retry_transaction("check second factor", || async {
        let now = Utc::now().naive_utc();
        let mut transaction = state.pool.begin().await?;
        let account = lock_session_account(&mut transaction, auth).await?;
        let check = check_code(state, &mut transaction, auth.user_id, code, now).await?;
        match check {
            CodeCheck::NotEnabled => return Err(not_enabled()),
            CodeCheck::Rejected => {
                record(
                    &mut transaction,
                    auth.user_id,
                    "two_factor_failed",
                    fingerprint,
                    now,
                )
                .await?;
            }
            CodeCheck::Totp | CodeCheck::RecoveryCode => {
                if check == CodeCheck::RecoveryCode {
                    record(
                        &mut transaction,
                        auth.user_id,
                        "two_factor_recovery_code_used",
                        fingerprint,
                        now,
                    )
                    .await?;
                }
                action
                    .apply(&mut transaction, fingerprint, auth, now)
                    .await?;
            }
        }
        transaction.commit().await?;
        Ok((check, account))
    })
    .await?;
    match check {
        CodeCheck::NotEnabled | CodeCheck::Rejected => return Err(code_invalid()),
        CodeCheck::Totp => {}
        CodeCheck::RecoveryCode => notify(state, &account, SecurityNotice::RecoveryCodeUsed),
    }
    Ok(account)
}

// ---------------------------------------------------------------------------------------------
// Settings of the own account
// ---------------------------------------------------------------------------------------------

pub async fn is_enabled(state: &AppStateInner, user_id: u32) -> Result<bool, AppError> {
    Ok(db::enabled_at(&state.pool, user_id).await?.is_some())
}

pub async fn status(
    state: &AppStateInner,
    user_id: u32,
) -> Result<TwoFactorStatusResponse, AppError> {
    let account = accounts::find_account(&state.pool, user_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Account not found".to_string()))?;
    let enabled_at = db::enabled_at(&state.pool, user_id).await?;
    Ok(TwoFactorStatusResponse {
        enabled: enabled_at.is_some(),
        enabled_at,
        recovery_codes_left: db::unused_recovery_codes(&state.pool, user_id).await?,
        password_sign_in: account.has_password,
    })
}

/// Create a secret for the authenticator app. An existing second factor stays active until the new
/// one is confirmed, and replacing it needs one of its codes.
pub async fn start_setup(
    state: &AppStateInner,
    fingerprint: &str,
    auth: &AuthUser,
    current_code: Option<&str>,
) -> Result<TwoFactorSetupResponse, AppError> {
    let secret = totp::generate_secret();
    let sealed = cipher(state).seal(auth.user_id, &secret);
    let account = if is_enabled(state, auth.user_id).await? {
        with_code(
            state,
            fingerprint,
            auth,
            current_code.unwrap_or_default(),
            ProtectedAction::StoreSetup {
                sealed_secret: &sealed,
            },
        )
        .await?
    } else {
        retry_transaction("start two-factor setup", || async {
            let mut transaction = state.pool.begin().await?;
            let account = lock_session_account(&mut transaction, auth).await?;
            if !account.has_password {
                return Err(AppError::ConflictWithCode {
                    message: "This account has no password that a second factor could protect"
                        .to_string(),
                    code: "TWO_FACTOR_PASSWORD_REQUIRED".to_string(),
                });
            }
            // Enabled by a parallel request: replacing it needs a code after all.
            if db::find_credential(&mut transaction, auth.user_id)
                .await?
                .is_some()
            {
                return Err(code_invalid());
            }
            store_setup(&mut transaction, auth, &sealed, Utc::now().naive_utc()).await?;
            transaction.commit().await?;
            Ok(account)
        })
        .await?
    };
    let otpauth_uri = totp::setup_uri(&secret, ISSUER, &account.email);
    Ok(TwoFactorSetupResponse {
        secret: totp::base32(&secret),
        qr_code: qr_code(&otpauth_uri)?,
        otpauth_uri,
        expires_in_seconds: SETUP_TTL_SECONDS,
    })
}

fn qr_code(content: &str) -> Result<QrCodeImage, AppError> {
    use std::fmt::Write;
    let code = QrCode::encode_text(content, QrCodeEcc::Medium)
        .map_err(|error| AppError::InternalError(anyhow::anyhow!("QR code: {error}")))?;
    let mut path = String::new();
    for y in 0..code.size() {
        for x in (0..code.size()).filter(|x| code.get_module(*x, y)) {
            let (x, y) = (x + QUIET_ZONE_MODULES, y + QUIET_ZONE_MODULES);
            // Writing to a string cannot fail.
            let _ = write!(path, "M{x} {y}h1v1h-1z");
        }
    }
    Ok(QrCodeImage {
        size: code.size() + 2 * QUIET_ZONE_MODULES,
        path,
    })
}

/// Readable groups of four; the separators are optional when a code is entered.
fn generate_recovery_codes() -> Vec<String> {
    use rand::RngExt;
    (0..RECOVERY_CODE_COUNT)
        .map(|_| {
            let mut bytes = [0_u8; RECOVERY_CODE_BYTES];
            rand::rng().fill(&mut bytes);
            let code = totp::base32(&bytes);
            [&code[..4], &code[4..8], &code[8..12], &code[12..]].join("-")
        })
        .collect()
}

fn hash_recovery_codes(codes: &[String]) -> Vec<String> {
    codes
        .iter()
        .map(|code| hash_secret(&code.replace('-', "")))
        .collect()
}

/// Activate the new secret after its first valid code and hand out fresh recovery codes.
pub async fn confirm_setup(
    state: &AppStateInner,
    fingerprint: &str,
    auth: &AuthUser,
    code: &str,
) -> Result<RecoveryCodesResponse, AppError> {
    let recovery_codes = generate_recovery_codes();
    let hashes = hash_recovery_codes(&recovery_codes);
    let account = retry_transaction("confirm two-factor setup", || async {
        let now = Utc::now().naive_utc();
        let mut transaction = state.pool.begin().await?;
        let account = lock_session_account(&mut transaction, auth).await?;
        let setup = db::find_setup(&mut transaction, auth.user_id, now)
            .await?
            .filter(|setup| setup.session_version == auth.session_version)
            .ok_or_else(setup_invalid)?;
        let secret = cipher(state)
            .open(auth.user_id, &setup.secret_encrypted)
            .map_err(|_| setup_invalid())?;
        let step = match parse_code(code) {
            Some(EnteredCode::Totp(code)) => totp::matching_step(&secret, &code, unix_time(now), 0),
            _ => None,
        }
        .ok_or_else(code_invalid)?;
        let replaced = db::find_credential(&mut transaction, auth.user_id)
            .await?
            .is_some();
        db::activate(
            &mut transaction,
            auth.user_id,
            &setup.secret_encrypted,
            step,
            now,
        )
        .await?;
        db::replace_recovery_codes(&mut transaction, auth.user_id, &hashes).await?;
        let action = if replaced {
            "two_factor_replaced"
        } else {
            "two_factor_enabled"
        };
        record(&mut transaction, auth.user_id, action, fingerprint, now).await?;
        transaction.commit().await?;
        Ok(account)
    })
    .await?;
    notify(state, &account, SecurityNotice::TwoFactorEnabled);
    Ok(RecoveryCodesResponse { recovery_codes })
}

/// Replace all recovery codes, for example after some of them were used.
pub async fn renew_recovery_codes(
    state: &AppStateInner,
    fingerprint: &str,
    auth: &AuthUser,
    code: &str,
) -> Result<RecoveryCodesResponse, AppError> {
    let recovery_codes = generate_recovery_codes();
    let hashes = hash_recovery_codes(&recovery_codes);
    let action = ProtectedAction::RenewRecoveryCodes { hashes: &hashes };
    let account = with_code(state, fingerprint, auth, code, action).await?;
    notify(state, &account, SecurityNotice::RecoveryCodesRenewed);
    Ok(RecoveryCodesResponse { recovery_codes })
}

pub async fn disable(
    state: &AppStateInner,
    fingerprint: &str,
    auth: &AuthUser,
    code: &str,
) -> Result<(), AppError> {
    let account = with_code(state, fingerprint, auth, code, ProtectedAction::Disable).await?;
    notify(state, &account, SecurityNotice::TwoFactorDisabled);
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Sign-in and confirmation of a sensitive action
// ---------------------------------------------------------------------------------------------

/// Remember that the password was correct. The returned token belongs into an `HttpOnly` cookie;
/// it is no session and only allows to enter a code.
pub async fn start_challenge(state: &AppStateInner, user: &User) -> Result<String, AppError> {
    let token = random_urlsafe_token();
    let expires_at = Utc::now().naive_utc() + Duration::seconds(CHALLENGE_TTL_SECONDS);
    db::insert_challenge(
        &state.pool,
        &hash_secret(&token),
        user.id,
        user.session_version,
        expires_at,
    )
    .await?;
    Ok(token)
}

/// The account of a pending sign-in, for a rate limit that new challenges cannot evade.
pub async fn challenge_owner(state: &AppStateInner, token: &str) -> Result<u32, AppError> {
    db::find_challenge_owner(&state.pool, &hash_secret(token), Utc::now().naive_utc())
        .await?
        .ok_or_else(challenge_invalid)
}

enum ChallengeOutcome {
    Accepted {
        account: AccountRow,
        session_version: u32,
        recovery_code: bool,
    },
    WrongCode,
    Unavailable,
}

/// Finish a sign-in with the second factor. Returns the account as of the password check: if its
/// sessions were ended in between, for example by a password reset, no new session can be issued.
pub async fn finish_challenge(
    state: &AppStateInner,
    fingerprint: &str,
    user_id: u32,
    token: &str,
    code: &str,
) -> Result<User, AppError> {
    let token_hash = hash_secret(token);
    let outcome = retry_transaction("verify second factor", || async {
        let now = Utc::now().naive_utc();
        let mut transaction = state.pool.begin().await?;
        let Some(account) = accounts::lock_account(&mut transaction, user_id).await? else {
            return Ok(ChallengeOutcome::Unavailable);
        };
        let Some(challenge) = db::lock_challenge(&mut transaction, &token_hash, user_id).await?
        else {
            return Ok(ChallengeOutcome::Unavailable);
        };
        let outcome = if challenge.session_version == account.session_version {
            match check_code(state, &mut transaction, user_id, code, now).await? {
                check @ (CodeCheck::Totp | CodeCheck::RecoveryCode) => ChallengeOutcome::Accepted {
                    session_version: challenge.session_version,
                    account,
                    recovery_code: check == CodeCheck::RecoveryCode,
                },
                CodeCheck::Rejected => ChallengeOutcome::WrongCode,
                // Disabled in another browser meanwhile: the password has to be entered again.
                CodeCheck::NotEnabled => ChallengeOutcome::Unavailable,
            }
        } else {
            ChallengeOutcome::Unavailable
        };
        match &outcome {
            ChallengeOutcome::WrongCode => {
                record(
                    &mut transaction,
                    user_id,
                    "two_factor_failed",
                    fingerprint,
                    now,
                )
                .await?;
                if challenge.failed_attempts + 1 < MAX_FAILED_ATTEMPTS {
                    db::count_failed_attempt(&mut transaction, challenge.id).await?;
                } else {
                    db::delete_challenge(&mut transaction, challenge.id).await?;
                }
            }
            ChallengeOutcome::Accepted { recovery_code, .. } => {
                if *recovery_code {
                    record(
                        &mut transaction,
                        user_id,
                        "two_factor_recovery_code_used",
                        fingerprint,
                        now,
                    )
                    .await?;
                }
                db::delete_challenge(&mut transaction, challenge.id).await?;
            }
            ChallengeOutcome::Unavailable => {
                db::delete_challenge(&mut transaction, challenge.id).await?;
            }
        }
        transaction.commit().await?;
        Ok(outcome)
    })
    .await?;
    match outcome {
        ChallengeOutcome::Accepted {
            account,
            session_version,
            recovery_code,
        } => {
            if recovery_code {
                notify(state, &account, SecurityNotice::RecoveryCodeUsed);
            }
            let user = users::find_user_by_id(&state.pool, user_id)
                .await?
                .ok_or_else(challenge_invalid)?;
            Ok(User {
                session_version,
                ..user
            })
        }
        ChallengeOutcome::WrongCode => {
            tracing::warn!(user_id, "Second factor rejected");
            Err(code_invalid())
        }
        ChallengeOutcome::Unavailable => Err(challenge_invalid()),
    }
}

/// The password alone must not confirm a sensitive action of a protected account either.
pub async fn verify_reauthentication(
    state: &AppStateInner,
    fingerprint: &str,
    auth: &AuthUser,
    code: Option<&str>,
) -> Result<(), AppError> {
    if !is_enabled(state, auth.user_id).await? {
        return Ok(());
    }
    let Some(code) = code.map(str::trim).filter(|code| !code.is_empty()) else {
        return Err(AppError::BadRequestWithCode {
            message: "Please also enter a code of your second factor".to_string(),
            code: "TWO_FACTOR_CODE_REQUIRED".to_string(),
        });
    };
    match with_code(state, fingerprint, auth, code, ProtectedAction::Confirm).await {
        Ok(_) => Ok(()),
        // Disabled by a parallel request, so the password is sufficient again.
        Err(AppError::ConflictWithCode { code, .. }) if code == "TWO_FACTOR_NOT_ENABLED" => Ok(()),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_recognised_however_people_copy_them() {
        for input in ["123456", " 123 456 ", "123-456"] {
            assert!(
                matches!(parse_code(input), Some(EnteredCode::Totp(code)) if code == "123456"),
                "{input}"
            );
        }
        let expected = hash_secret("ABCDEFGHIJKLMNOP");
        for input in [
            "ABCD-EFGH-IJKL-MNOP",
            "abcdefghijklmnop",
            "abcd efgh ijkl mnop",
        ] {
            assert!(
                matches!(parse_code(input), Some(EnteredCode::Recovery(hash)) if hash == expected),
                "{input}"
            );
        }
        for input in [
            "",
            "12345",
            "1234567",
            "١٢٣٤٥٦",
            "ABCD-EFGH-IJKL",
            "ABCD-EFGH-IJKL-MNÖP",
            &"1".repeat(MAX_CODE_CHARS + 1),
        ] {
            assert!(parse_code(input).is_none(), "{input}");
        }
    }

    #[test]
    fn recovery_codes_are_unique_readable_and_hashed_without_separators() {
        let codes = generate_recovery_codes();
        let unique = codes.iter().collect::<std::collections::BTreeSet<_>>();
        assert_eq!(unique.len(), RECOVERY_CODE_COUNT);
        for (code, hash) in codes.iter().zip(hash_recovery_codes(&codes)) {
            assert_eq!(code.len(), RECOVERY_CODE_CHARS + 3);
            assert!(
                matches!(parse_code(code), Some(EnteredCode::Recovery(parsed)) if parsed == hash)
            );
        }
    }

    #[test]
    fn the_qr_code_is_one_path_inside_a_quiet_zone() {
        let image = qr_code("otpauth://totp/LILLY:a%40example.test?secret=ABC").unwrap();
        // Version 4 has 33 modules; the finder pattern starts right after the quiet zone.
        assert_eq!(image.size, 33 + 2 * QUIET_ZONE_MODULES);
        assert!(image.path.starts_with("M4 4h1v1h-1z"));
        assert!(
            image
                .path
                .chars()
                .all(|character| character.is_ascii_digit() || "Mhvz- ".contains(character))
        );
        assert!(qr_code(&"x".repeat(5_000)).is_err());
    }
}
