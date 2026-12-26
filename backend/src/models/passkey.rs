//! Request and response types for passkeys. Binary `WebAuthn` values travel as unpadded base64url.

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use validator::Validate;

pub const MAX_PASSKEYS_PER_ACCOUNT: usize = 20;
pub const MAX_PASSKEY_NAME_CHARS: usize = 80;

// Upper bounds before any decoding or parsing. Credential IDs and user handles follow the
// WebAuthn specification; the others leave ample room for attestation-free responses. The schema
// limits below are the same values in unpadded base64url.
pub const MAX_CREDENTIAL_ID_BYTES: usize = 1023;
pub const MAX_USER_HANDLE_BYTES: usize = 64;
pub const MAX_CLIENT_DATA_BYTES: usize = 4096;
pub const MAX_ATTESTATION_BYTES: usize = 16_384;
pub const MAX_AUTHENTICATOR_DATA_BYTES: usize = 4096;
pub const MAX_SIGNATURE_BYTES: usize = 1024;

#[derive(Debug, Deserialize, Validate, utoipa::ToSchema)]
#[schema(as = passkey::PasskeyRegistrationStartRequest)]
#[serde(deny_unknown_fields)]
pub struct PasskeyRegistrationStartRequest {
    #[validate(length(min = 2, max = 100, message = "Display name must be 2–100 characters"))]
    #[schema(min_length = 2, max_length = 100)]
    pub display_name: String,
    #[validate(
        email(message = "Invalid email format"),
        length(max = 254, message = "Invalid email format")
    )]
    #[schema(format = Email, max_length = 254)]
    pub email: String,
    pub privacy_consent: bool,
    #[validate(length(min = 1, max = 64, message = "Privacy policy version is required"))]
    #[schema(min_length = 1, max_length = 64)]
    pub privacy_policy_version: String,
}

/// Options for exactly one ceremony. The response also binds the ceremony to this browser with an
/// `HttpOnly` cookie.
#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = passkey::PasskeyCeremonyResponse)]
pub struct PasskeyCeremonyResponse {
    /// One-time secret; send it back together with the browser's response.
    pub ceremony_id: String,
    pub expires_in_seconds: i64,
    /// `PublicKeyCredentialCreationOptionsJSON` or `PublicKeyCredentialRequestOptionsJSON` as
    /// defined by the Web Authentication specification.
    #[schema(value_type = Object)]
    pub public_key: serde_json::Value,
}

#[derive(Debug, Clone, Deserialize, utoipa::ToSchema)]
#[schema(as = passkey::RegistrationCredential)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RegistrationCredential {
    #[schema(max_length = 1364)]
    pub raw_id: String,
    #[serde(rename = "type")]
    pub type_: String,
    pub response: AttestationResponse,
    #[serde(default)]
    pub client_extension_results: RegistrationExtensionResults,
}

#[derive(Debug, Clone, Deserialize, utoipa::ToSchema)]
#[schema(as = passkey::AttestationResponse)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AttestationResponse {
    #[schema(max_length = 21846)]
    pub attestation_object: String,
    #[serde(rename = "clientDataJSON")]
    #[schema(max_length = 5462)]
    pub client_data_json: String,
    /// Hints of the browser how the authenticator can be reached; unknown values are ignored.
    #[serde(default)]
    pub transports: Vec<String>,
}

#[derive(Debug, Clone, Default, Deserialize, utoipa::ToSchema)]
#[schema(as = passkey::RegistrationExtensionResults)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RegistrationExtensionResults {
    pub cred_props: Option<CredentialProperties>,
}

#[derive(Debug, Clone, Default, Deserialize, utoipa::ToSchema)]
#[schema(as = passkey::CredentialProperties)]
#[serde(deny_unknown_fields)]
pub struct CredentialProperties {
    /// `false` if the authenticator could not create a discoverable credential.
    pub rk: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, utoipa::ToSchema)]
#[schema(as = passkey::AuthenticationCredential)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AuthenticationCredential {
    #[schema(max_length = 1364)]
    pub raw_id: String,
    #[serde(rename = "type")]
    pub type_: String,
    pub response: AssertionResponse,
}

#[derive(Debug, Clone, Deserialize, utoipa::ToSchema)]
#[schema(as = passkey::AssertionResponse)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssertionResponse {
    #[schema(max_length = 5462)]
    pub authenticator_data: String,
    #[serde(rename = "clientDataJSON")]
    #[schema(max_length = 5462)]
    pub client_data_json: String,
    #[schema(max_length = 1366)]
    pub signature: String,
    #[schema(max_length = 86)]
    pub user_handle: Option<String>,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = passkey::PasskeyRegistrationFinishRequest)]
#[serde(deny_unknown_fields)]
pub struct PasskeyRegistrationFinishRequest {
    #[schema(min_length = 43, max_length = 43)]
    pub ceremony_id: String,
    pub credential: RegistrationCredential,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = passkey::PasskeyAuthenticationFinishRequest)]
#[serde(deny_unknown_fields)]
pub struct PasskeyAuthenticationFinishRequest {
    #[schema(min_length = 43, max_length = 43)]
    pub ceremony_id: String,
    pub credential: AuthenticationCredential,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = passkey::PasskeyAddFinishRequest)]
#[serde(deny_unknown_fields)]
pub struct PasskeyAddFinishRequest {
    #[schema(min_length = 43, max_length = 43)]
    pub ceremony_id: String,
    pub credential: RegistrationCredential,
    /// Without a name the passkey is named after the current date.
    #[schema(max_length = 80)]
    pub name: Option<String>,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = passkey::PasskeyRenameRequest)]
#[serde(deny_unknown_fields)]
pub struct PasskeyRenameRequest {
    #[schema(min_length = 1, max_length = 80)]
    pub name: String,
}

#[derive(Debug, Deserialize, Validate, utoipa::ToSchema)]
#[schema(as = passkey::PasskeyRecoveryStartRequest)]
#[serde(deny_unknown_fields)]
pub struct PasskeyRecoveryStartRequest {
    #[validate(length(min = 43, max = 128, message = "Recovery token is invalid"))]
    #[schema(min_length = 43, max_length = 128)]
    pub token: String,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = passkey::PasskeyRecoveryFinishRequest)]
#[serde(deny_unknown_fields)]
pub struct PasskeyRecoveryFinishRequest {
    #[schema(min_length = 43, max_length = 43)]
    pub ceremony_id: String,
    pub credential: RegistrationCredential,
    /// Also removes every passkey the account had before.
    pub remove_existing: bool,
}

#[derive(Debug, Deserialize, Validate, utoipa::ToSchema)]
#[schema(as = passkey::PasskeyRecoveryPasswordRequest)]
#[serde(deny_unknown_fields)]
pub struct PasskeyRecoveryPasswordRequest {
    #[validate(length(min = 43, max = 128, message = "Recovery token is invalid"))]
    #[schema(min_length = 43, max_length = 128)]
    pub token: String,
    #[validate(length(min = 8, max = 128, message = "Password must be 8–128 characters"))]
    #[schema(min_length = 8, max_length = 128)]
    pub password: String,
    pub password_confirmation: String,
    /// Also removes every passkey the account had before.
    pub remove_existing: bool,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow, utoipa::ToSchema)]
#[schema(as = passkey::PasskeyResponse)]
pub struct PasskeyResponse {
    pub id: u64,
    pub name: String,
    #[serde(serialize_with = "super::serde_datetime::serialize_utc_naive")]
    pub created_at: NaiveDateTime,
    #[serde(serialize_with = "super::serde_datetime::serialize_optional_utc_naive")]
    pub last_used_at: Option<NaiveDateTime>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = passkey::PasskeyListResponse)]
pub struct PasskeyListResponse {
    /// Recently used or created passkeys first.
    pub passkeys: Vec<PasskeyResponse>,
    /// Whether the account can also sign in with a password or an enabled provider. Without one the
    /// last passkey cannot be removed.
    pub other_sign_in_method: bool,
    pub max_passkeys: usize,
}

/// Trim and validate a passkey name chosen by the user.
pub fn normalize_name(name: &str) -> Result<String, &'static str> {
    let name = name.trim();
    let length = name.chars().count();
    if length == 0 || length > MAX_PASSKEY_NAME_CHARS {
        return Err("Name must be 1–80 characters");
    }
    if name.chars().any(char::is_control) {
        return Err("Name must not contain control characters");
    }
    Ok(name.to_string())
}

/// A neutral name: LILLY cannot reliably know the device or provider behind a passkey.
#[must_use]
pub fn default_name(now: NaiveDateTime) -> String {
    let local = now.and_utc().with_timezone(&chrono_tz::Europe::Berlin);
    format!("Passkey vom {}", local.format("%d.%m.%Y"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_trimmed_and_limited() {
        assert_eq!(normalize_name("  Mein Laptop ").unwrap(), "Mein Laptop");
        assert_eq!(normalize_name(&"ä".repeat(80)).unwrap().chars().count(), 80);
        for invalid in ["", "   ", "Zeile\nzwei", &"a".repeat(81)] {
            assert!(normalize_name(invalid).is_err(), "{invalid:?}");
        }
    }

    #[test]
    fn default_name_uses_the_german_calendar_day() {
        let late_evening = chrono::NaiveDate::from_ymd_opt(2026, 8, 15)
            .unwrap()
            .and_hms_opt(22, 30, 0)
            .unwrap();
        assert_eq!(default_name(late_evening), "Passkey vom 16.08.2026");
    }

    #[test]
    fn unexpected_account_fields_are_rejected() {
        for field in ["email", "user_id", "role"] {
            let mut body = serde_json::json!({
                "ceremony_id": "c",
                "credential": {
                    "rawId": "AA",
                    "type": "public-key",
                    "response": {
                        "authenticatorData": "AA",
                        "clientDataJSON": "AA",
                        "signature": "AA",
                        "userHandle": null
                    }
                }
            });
            assert!(
                serde_json::from_value::<PasskeyAuthenticationFinishRequest>(body.clone()).is_ok()
            );
            body[field] = serde_json::json!("admin");
            assert!(serde_json::from_value::<PasskeyAuthenticationFinishRequest>(body).is_err());
        }
    }
}
