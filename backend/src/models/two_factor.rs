//! Request and response types for the optional second factor (BN-006).

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};

/// Longer than every valid code, including separators. Anything beyond is rejected unread.
pub const MAX_CODE_CHARS: usize = 32;

/// A code from the authenticator app or one of the recovery codes.
#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = two_factor::TwoFactorCodeRequest)]
#[serde(deny_unknown_fields)]
pub struct TwoFactorCodeRequest {
    #[schema(min_length = 1, max_length = 32)]
    pub code: String,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = two_factor::TwoFactorSetupRequest)]
#[serde(deny_unknown_fields)]
pub struct TwoFactorSetupRequest {
    /// Required if a second factor is already active and shall be replaced.
    #[serde(default)]
    #[schema(min_length = 1, max_length = 32)]
    pub current_code: Option<String>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = two_factor::TwoFactorStatusResponse)]
pub struct TwoFactorStatusResponse {
    pub enabled: bool,
    #[serde(serialize_with = "super::serde_datetime::serialize_optional_utc_naive")]
    pub enabled_at: Option<NaiveDateTime>,
    pub recovery_codes_left: i64,
    /// The second factor protects the password. Accounts without a password cannot enable it.
    pub password_sign_in: bool,
}

/// The new secret. It is shown exactly once and active only after a code was confirmed.
#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = two_factor::TwoFactorSetupResponse)]
pub struct TwoFactorSetupResponse {
    /// Base32 for typing it into an app by hand.
    pub secret: String,
    pub otpauth_uri: String,
    pub qr_code: QrCodeImage,
    pub expires_in_seconds: i64,
}

/// A QR code as one SVG path, so the browser needs neither a library nor a third party to draw it.
#[derive(Debug, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[schema(as = two_factor::QrCodeImage)]
pub struct QrCodeImage {
    /// Width and height in modules, including the quiet zone.
    pub size: i32,
    pub path: String,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = two_factor::RecoveryCodesResponse)]
pub struct RecoveryCodesResponse {
    /// Shown exactly once. LILLY stores only hashes.
    pub recovery_codes: Vec<String>,
}
