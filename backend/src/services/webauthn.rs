//! The only place that talks to the `WebAuthn` library.
//!
//! The library parses CBOR, COSE and authenticator data and verifies challenge, origin, RP ID hash,
//! flags, algorithm and signature. This module adds what LILLY requires on top of it: bounded strict
//! input decoding, discoverable credentials, no cross-origin contexts, versioned storage without
//! attestation data, and stable error categories that never carry credential material.

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use webauthn_rs::prelude::{
    Credential, DiscoverableAuthentication, ParsedAttestation, Passkey, PasskeyRegistration,
    PublicKeyCredential, RegisterPublicKeyCredential, Uuid, Webauthn, WebauthnBuilder,
    WebauthnError,
};
use webauthn_rs_proto::{
    AllowCredentials, AttestationFormat, AuthenticationExtensionsClientOutputs,
    AuthenticatorAssertionResponseRaw, AuthenticatorAttestationResponseRaw, AuthenticatorTransport,
    RegistrationExtensionsClientOutputs, ResidentKeyRequirement,
};

use crate::config::WebauthnConfig;
use crate::models::passkey::{
    AuthenticationCredential, MAX_ATTESTATION_BYTES, MAX_AUTHENTICATOR_DATA_BYTES,
    MAX_CLIENT_DATA_BYTES, MAX_CREDENTIAL_ID_BYTES, MAX_SIGNATURE_BYTES, MAX_USER_HANDLE_BYTES,
    RegistrationCredential,
};

/// Version of everything serialised from library types. A library upgrade that changes the format
/// needs a new version plus a conversion; unknown versions are refused instead of guessed.
const STORAGE_VERSION: u8 = 1;
const CREDENTIAL_TYPE: &str = "public-key";

/// Why a response was not accepted. The names are stable log categories; they contain neither
/// library messages nor values from the request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum VerificationError {
    #[error("malformed_response")]
    Malformed,
    #[error("ceremony_type_mismatch")]
    CeremonyType,
    #[error("challenge_mismatch")]
    Challenge,
    #[error("origin_mismatch")]
    Origin,
    #[error("cross_origin_context")]
    CrossOrigin,
    #[error("rp_id_mismatch")]
    RelyingPartyId,
    #[error("user_not_verified")]
    UserNotVerified,
    #[error("algorithm_not_allowed")]
    Algorithm,
    #[error("invalid_signature")]
    Signature,
    #[error("not_discoverable")]
    NotDiscoverable,
    #[error("already_registered")]
    AlreadyRegistered,
    /// The assertion itself was valid, but its signature counter did not increase.
    #[error("counter_anomaly")]
    CounterAnomaly,
    #[error("stored_data_unreadable")]
    StoredData,
    #[error("rejected")]
    Rejected,
}

impl From<WebauthnError> for VerificationError {
    fn from(error: WebauthnError) -> Self {
        match error {
            WebauthnError::InvalidClientDataType => Self::CeremonyType,
            WebauthnError::MismatchedChallenge => Self::Challenge,
            WebauthnError::InvalidRPOrigin => Self::Origin,
            WebauthnError::CredentialCrossOrigin => Self::CrossOrigin,
            WebauthnError::InvalidRPIDHash => Self::RelyingPartyId,
            WebauthnError::UserNotPresent | WebauthnError::UserNotVerified => Self::UserNotVerified,
            WebauthnError::CredentialAlteredAlgFromRequest
            | WebauthnError::CredentialInsecureCryptography
            | WebauthnError::COSEKeyInvalidAlgorithm
            | WebauthnError::COSEKeyEDUnsupported => Self::Algorithm,
            WebauthnError::AuthenticationFailure | WebauthnError::SignatureInvalid => {
                Self::Signature
            }
            WebauthnError::CredentialExcludedFromRequest => Self::AlreadyRegistered,
            WebauthnError::CredentialPossibleCompromise => Self::CounterAnomaly,
            WebauthnError::ParseCBORFailure(_)
            | WebauthnError::ParseJSONFailure(_)
            | WebauthnError::ParseNOMFailure
            | WebauthnError::ParseInsufficientBytesAvailable => Self::Malformed,
            _ => Self::Rejected,
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Versioned<T> {
    version: u8,
    data: T,
}

/// Serialise library state together with its format version.
pub fn encode_stored<T: Serialize>(data: &T) -> Result<String, VerificationError> {
    serde_json::to_string(&Versioned {
        version: STORAGE_VERSION,
        data,
    })
    .map_err(|_| VerificationError::StoredData)
}

pub fn decode_stored<T: DeserializeOwned>(json: &str) -> Result<T, VerificationError> {
    // Read the version first: a later format need not match the current structure.
    let stored: Versioned<Value> =
        serde_json::from_str(json).map_err(|_| VerificationError::StoredData)?;
    if stored.version != STORAGE_VERSION {
        return Err(VerificationError::StoredData);
    }
    serde_json::from_value(stored.data).map_err(|_| VerificationError::StoredData)
}

/// Decode canonical unpadded base64url with a limit that applies before decoding.
fn decode(value: &str, min: usize, max: usize) -> Result<Vec<u8>, VerificationError> {
    if value.len() > (max * 4).div_ceil(3) {
        return Err(VerificationError::Malformed);
    }
    URL_SAFE_NO_PAD
        .decode(value)
        .ok()
        .filter(|bytes| (min..=max).contains(&bytes.len()))
        .ok_or(VerificationError::Malformed)
}

/// Client data members that the library does not check for assertions.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EmbeddingContext {
    cross_origin: Option<bool>,
    top_origin: Option<Value>,
}

fn reject_cross_origin(client_data: &[u8]) -> Result<(), VerificationError> {
    let context: EmbeddingContext =
        serde_json::from_slice(client_data).map_err(|_| VerificationError::Malformed)?;
    if context.cross_origin == Some(true) || context.top_origin.is_some() {
        return Err(VerificationError::CrossOrigin);
    }
    Ok(())
}

/// Transports are unverified hints for the browser. Values this version does not know are dropped.
fn known_transports(values: &[String]) -> Vec<AuthenticatorTransport> {
    values
        .iter()
        .take(8)
        .filter_map(|value| serde_json::from_value(Value::String(value.clone())).ok())
        .filter(|transport| *transport != AuthenticatorTransport::Unknown)
        .collect()
}

/// A structurally valid registration response, decoded but not yet verified.
#[derive(Debug)]
pub struct ParsedRegistration(RegisterPublicKeyCredential);

impl ParsedRegistration {
    pub fn parse(credential: &RegistrationCredential) -> Result<Self, VerificationError> {
        if credential.type_ != CREDENTIAL_TYPE {
            return Err(VerificationError::Malformed);
        }
        let raw_id = decode(&credential.raw_id, 1, MAX_CREDENTIAL_ID_BYTES)?;
        let client_data = decode(
            &credential.response.client_data_json,
            1,
            MAX_CLIENT_DATA_BYTES,
        )?;
        let attestation_object = decode(
            &credential.response.attestation_object,
            1,
            MAX_ATTESTATION_BYTES,
        )?;
        reject_cross_origin(&client_data)?;
        // The client reports this property itself, so it cannot be verified. Clients that do not
        // report it are accepted: the options already demanded a discoverable credential.
        let discoverable = credential
            .client_extension_results
            .cred_props
            .as_ref()
            .and_then(|properties| properties.rk);
        if discoverable == Some(false) {
            return Err(VerificationError::NotDiscoverable);
        }
        Ok(Self(RegisterPublicKeyCredential {
            id: credential.raw_id.clone(),
            raw_id,
            response: AuthenticatorAttestationResponseRaw {
                attestation_object,
                client_data_json: client_data,
                transports: Some(known_transports(&credential.response.transports)),
            },
            type_: credential.type_.clone(),
            extensions: RegistrationExtensionsClientOutputs::default(),
        }))
    }

    pub fn credential_id(&self) -> &[u8] {
        &self.0.raw_id
    }
}

/// A structurally valid sign-in response, decoded but not yet verified.
#[derive(Debug)]
pub struct ParsedAuthentication {
    credential: PublicKeyCredential,
    user_handle: Option<Uuid>,
}

impl ParsedAuthentication {
    pub fn parse(credential: &AuthenticationCredential) -> Result<Self, VerificationError> {
        if credential.type_ != CREDENTIAL_TYPE {
            return Err(VerificationError::Malformed);
        }
        let raw_id = decode(&credential.raw_id, 1, MAX_CREDENTIAL_ID_BYTES)?;
        let response = &credential.response;
        let user_handle = response
            .user_handle
            .as_deref()
            .map(|value| decode(value, 1, MAX_USER_HANDLE_BYTES))
            .transpose()?;
        let client_data = decode(&response.client_data_json, 1, MAX_CLIENT_DATA_BYTES)?;
        // RP ID hash, flags and counter are always present.
        let authenticator_data = decode(
            &response.authenticator_data,
            37,
            MAX_AUTHENTICATOR_DATA_BYTES,
        )?;
        let signature = decode(&response.signature, 1, MAX_SIGNATURE_BYTES)?;
        reject_cross_origin(&client_data)?;
        Ok(Self {
            user_handle: user_handle
                .as_deref()
                .map(Uuid::from_slice)
                .transpose()
                .map_err(|_| VerificationError::Malformed)?,
            credential: PublicKeyCredential {
                id: credential.raw_id.clone(),
                raw_id,
                response: AuthenticatorAssertionResponseRaw {
                    authenticator_data,
                    client_data_json: client_data,
                    signature,
                    user_handle,
                },
                extensions: AuthenticationExtensionsClientOutputs::default(),
                type_: credential.type_.clone(),
            },
        })
    }

    pub fn credential_id(&self) -> &[u8] {
        &self.credential.raw_id
    }

    /// The account handle stored in the authenticator, if it returned one.
    pub fn user_handle(&self) -> Option<Uuid> {
        self.user_handle
    }
}

/// A verified new credential, ready to be stored.
#[derive(Debug)]
pub struct VerifiedCredential {
    pub credential_id: Vec<u8>,
    pub credential_json: String,
}

pub struct RelyingParty {
    webauthn: Webauthn,
}

impl RelyingParty {
    /// The configuration was validated at startup; the library repeats its own consistency checks.
    pub fn new(config: &WebauthnConfig) -> anyhow::Result<Self> {
        let [first, others @ ..] = config.allowed_origins.as_slice() else {
            anyhow::bail!("WebAuthn needs at least one allowed origin");
        };
        let mut builder = WebauthnBuilder::new(&config.rp_id, first)?.rp_name(&config.rp_name);
        for origin in others {
            builder = builder.append_allowed_origin(origin);
        }
        Ok(Self {
            webauthn: builder.build()?,
        })
    }

    /// Options and server state for a new discoverable credential with user verification.
    /// Attestation is not requested and no authenticator or provider is preferred.
    pub fn start_registration(
        &self,
        user_handle: Uuid,
        account_name: &str,
        display_name: &str,
        existing: Vec<Vec<u8>>,
    ) -> Result<(Value, PasskeyRegistration), VerificationError> {
        let (mut challenge, state) = self.webauthn.start_passkey_registration(
            user_handle,
            account_name,
            display_name,
            Some(existing),
        )?;
        // The library only prefers discoverable credentials. Signing in without an email address
        // depends on them, so the options demand one.
        if let Some(selection) = &mut challenge.public_key.authenticator_selection {
            selection.resident_key = Some(ResidentKeyRequirement::Required);
            selection.require_resident_key = true;
        }
        Ok((options(&challenge.public_key)?, state))
    }

    pub fn finish_registration(
        &self,
        response: &ParsedRegistration,
        state: &PasskeyRegistration,
    ) -> Result<VerifiedCredential, VerificationError> {
        let passkey = self
            .webauthn
            .finish_passkey_registration(&response.0, state)?;
        // The library trusts the ID inside the authenticator data; both must describe one key.
        if passkey.cred_id().as_slice() != response.credential_id() {
            return Err(VerificationError::Malformed);
        }
        // Some clients attach attestation statements unasked. They can identify a device model, so
        // they are dropped before anything is stored.
        let mut credential = Credential::from(passkey);
        credential.attestation = ParsedAttestation::default();
        credential.attestation_format = AttestationFormat::None;
        // The library keeps transports only with a trusted attestation. As a hint they are useful
        // anyway: they spare the user from being asked for the wrong kind of device.
        credential
            .transports
            .clone_from(&response.0.response.transports);
        Ok(VerifiedCredential {
            credential_id: credential.cred_id.clone(),
            credential_json: encode_stored(&Passkey::from(credential))?,
        })
    }

    /// Options and server state for a sign-in. Without `allowed` credentials the browser offers
    /// every passkey it knows for this installation.
    pub fn start_authentication(
        &self,
        allowed: &[String],
    ) -> Result<(Value, DiscoverableAuthentication), VerificationError> {
        let (mut challenge, state) = self.webauthn.start_discoverable_authentication()?;
        challenge.public_key.allow_credentials = allowed
            .iter()
            .map(|stored| {
                let credential = Credential::from(decode_stored::<Passkey>(stored)?);
                Ok(AllowCredentials {
                    type_: CREDENTIAL_TYPE.to_string(),
                    id: credential.cred_id,
                    transports: credential.transports,
                })
            })
            .collect::<Result<_, VerificationError>>()?;
        Ok((options(&challenge.public_key)?, state))
    }

    /// Verify an assertion against the stored credential and return its updated stored form.
    pub fn finish_authentication(
        &self,
        response: &ParsedAuthentication,
        state: DiscoverableAuthentication,
        stored: &str,
    ) -> Result<String, VerificationError> {
        let mut passkey: Passkey = decode_stored(stored)?;
        let result = self.webauthn.finish_discoverable_authentication_v2(
            &response.credential,
            state,
            &passkey,
        )?;
        if !result.user_verified() {
            return Err(VerificationError::UserNotVerified);
        }
        passkey
            .update_credential(&result)
            .ok_or(VerificationError::Rejected)?;
        encode_stored(&passkey)
    }
}

fn options<T: Serialize>(public_key: &T) -> Result<Value, VerificationError> {
    serde_json::to_value(public_key).map_err(|_| VerificationError::Rejected)
}

/// A new random account handle. It carries no information about the account.
#[must_use]
pub fn random_user_handle() -> Uuid {
    use rand::RngExt as _;
    let mut bytes = [0_u8; 16];
    rand::rng().fill(&mut bytes);
    Uuid::from_bytes(bytes)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::services::webauthn_test_support::{
        BACKED_UP, BACKUP_ELIGIBLE, SoftAuthenticator, USER_PRESENT, USER_VERIFIED, decode as raw,
        encode, relying_party,
    };

    const HANDLE: Uuid = Uuid::from_bytes([7; 16]);
    const RECORDED_CREDENTIAL: &str = r#"{"version": 1, "data": {"cred": {
        "cred_id": "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI",
        "cred": {"type_": "ES256", "key": {"EC_EC2": {
            "curve": "SECP256R1",
            "x": "b_A7lJJBzh2t1DUZ5pYOCoW0GmmgXDKBA6orzhWUyhY",
            "y": "PE91OlW_AdxT9sCwx-7ni0DG_30lqW4igrmJzvccFEo"
        }}},
        "counter": 0,
        "transports": ["internal", "hybrid"],
        "user_verified": true,
        "backup_eligible": true,
        "backup_state": true,
        "registration_policy": "required",
        "extensions": {
            "cred_protect": "Ignored",
            "hmac_create_secret": "NotRequested",
            "appid": "NotRequested",
            "cred_props": "Ignored"
        },
        "attestation": {"data": "None", "metadata": "None"},
        "attestation_format": "none"
    }}}"#;

    fn register(
        relying_party: &RelyingParty,
        authenticator: &mut SoftAuthenticator,
    ) -> Result<VerifiedCredential, VerificationError> {
        let (options, state) = relying_party
            .start_registration(HANDLE, "sammler@example.test", "Sammler", Vec::new())
            .unwrap();
        finish_registration(relying_party, authenticator.create(&options), &state)
    }

    fn finish_registration(
        relying_party: &RelyingParty,
        response: Value,
        state: &PasskeyRegistration,
    ) -> Result<VerifiedCredential, VerificationError> {
        let credential: RegistrationCredential = serde_json::from_value(response).unwrap();
        relying_party.finish_registration(&ParsedRegistration::parse(&credential)?, state)
    }

    fn authenticate(
        relying_party: &RelyingParty,
        authenticator: &SoftAuthenticator,
        stored: &str,
    ) -> Result<String, VerificationError> {
        let (options, state) = relying_party.start_authentication(&[]).unwrap();
        finish_authentication(relying_party, authenticator.get(&options), state, stored)
    }

    fn finish_authentication(
        relying_party: &RelyingParty,
        response: Value,
        state: DiscoverableAuthentication,
        stored: &str,
    ) -> Result<String, VerificationError> {
        let credential: AuthenticationCredential = serde_json::from_value(response).unwrap();
        relying_party.finish_authentication(
            &ParsedAuthentication::parse(&credential)?,
            state,
            stored,
        )
    }

    #[test]
    fn registration_demands_a_discoverable_verified_credential() {
        let (options, _) = relying_party()
            .start_registration(
                HANDLE,
                "sammler@example.test",
                "Sammler",
                vec![vec![1, 2, 3]],
            )
            .unwrap();
        assert_eq!(options["rp"], json!({"id": "localhost", "name": "LILLY"}));
        assert_eq!(options["user"]["id"], encode(&[7; 16]));
        assert_eq!(options["user"]["name"], "sammler@example.test");
        assert_eq!(options["user"]["displayName"], "Sammler");
        assert_eq!(options["attestation"], "none");
        let selection = &options["authenticatorSelection"];
        assert_eq!(selection["residentKey"], "required");
        assert_eq!(selection["requireResidentKey"], true);
        assert_eq!(selection["userVerification"], "required");
        assert!(selection["authenticatorAttachment"].is_null());
        assert_eq!(options["excludeCredentials"][0]["id"], encode(&[1, 2, 3]));
        assert!(raw(options["challenge"].as_str().unwrap()).len() >= 32);
        let algorithms = options["pubKeyCredParams"].as_array().unwrap();
        assert!(algorithms.iter().any(|entry| entry["alg"] == -7));
        assert!(algorithms.iter().any(|entry| entry["alg"] == -257));
    }

    #[test]
    fn authentication_offers_every_passkey_or_only_the_allowed_ones() {
        let relying_party = relying_party();
        let (first, _) = relying_party.start_authentication(&[]).unwrap();
        let (second, _) = relying_party.start_authentication(&[]).unwrap();
        assert_eq!(first["rpId"], "localhost");
        assert_eq!(first["userVerification"], "required");
        assert_eq!(first["allowCredentials"], json!([]));
        assert_ne!(first["challenge"], second["challenge"]);

        let mut authenticator = SoftAuthenticator::new();
        let stored = register(&relying_party, &mut authenticator).unwrap();
        let (options, _) = relying_party
            .start_authentication(&[stored.credential_json])
            .unwrap();
        let allowed = &options["allowCredentials"][0];
        assert_eq!(allowed["id"], encode(&authenticator.credential_id));
        assert_eq!(allowed["type"], "public-key");
        // Unknown transports are dropped, known ones help the browser to choose.
        assert_eq!(allowed["transports"], json!(["internal", "hybrid"]));
    }

    #[test]
    fn a_registered_credential_signs_in() {
        let relying_party = relying_party();
        let mut authenticator = SoftAuthenticator::new();
        let stored = register(&relying_party, &mut authenticator).unwrap();
        assert_eq!(stored.credential_id, authenticator.credential_id);
        assert_eq!(
            serde_json::from_str::<Value>(&stored.credential_json).unwrap()["version"],
            STORAGE_VERSION
        );
        // Counters that always stay zero are normal for synchronised passkeys.
        let stored = authenticate(&relying_party, &authenticator, &stored.credential_json).unwrap();
        authenticate(&relying_party, &authenticator, &stored).unwrap();
    }

    #[test]
    fn clients_may_omit_the_discoverable_property_but_not_deny_it() {
        let relying_party = relying_party();
        let mut authenticator = SoftAuthenticator::new();
        authenticator.discoverable = None;
        assert!(register(&relying_party, &mut authenticator).is_ok());
        authenticator.discoverable = Some(false);
        assert_eq!(
            register(&relying_party, &mut authenticator).unwrap_err(),
            VerificationError::NotDiscoverable
        );
    }

    type Fault = (fn(&mut SoftAuthenticator), VerificationError);

    const FAULTS: [Fault; 11] = [
        (
            |a| a.origin = "https://evil.example".into(),
            VerificationError::Origin,
        ),
        (
            |a| a.origin = "http://localhost:81".into(),
            VerificationError::Origin,
        ),
        (
            |a| a.origin = "https://localhost".into(),
            VerificationError::Origin,
        ),
        (
            |a| a.origin = "http://sub.localhost".into(),
            VerificationError::Origin,
        ),
        (
            |a| a.rp_id = "evil.example".into(),
            VerificationError::RelyingPartyId,
        ),
        (
            |a| a.flags = USER_PRESENT,
            VerificationError::UserNotVerified,
        ),
        (
            |a| a.flags = USER_VERIFIED,
            VerificationError::UserNotVerified,
        ),
        (
            |a| a.client_data_type = Some("payment.get"),
            VerificationError::CeremonyType,
        ),
        (
            |a| a.extra_client_data = json!({"crossOrigin": true}),
            VerificationError::CrossOrigin,
        ),
        (
            |a| a.extra_client_data = json!({"topOrigin": "https://evil.example"}),
            VerificationError::CrossOrigin,
        ),
        (
            |a| a.extra_client_data = json!({"challenge": encode(&[0; 32])}),
            VerificationError::Challenge,
        ),
    ];

    #[test]
    fn faulty_registrations_are_rejected() {
        let relying_party = relying_party();
        for (index, (fault, expected)) in FAULTS.into_iter().enumerate() {
            let mut authenticator = SoftAuthenticator::new();
            fault(&mut authenticator);
            assert_eq!(
                register(&relying_party, &mut authenticator).unwrap_err(),
                expected,
                "fault {index}"
            );
        }
        // An assertion cannot be used as a registration.
        let mut authenticator = SoftAuthenticator::new();
        authenticator.client_data_type = Some("webauthn.get");
        assert_eq!(
            register(&relying_party, &mut authenticator).unwrap_err(),
            VerificationError::CeremonyType
        );
    }

    #[test]
    fn faulty_sign_ins_are_rejected() {
        let relying_party = relying_party();
        for (index, (fault, expected)) in FAULTS.into_iter().enumerate() {
            let mut authenticator = SoftAuthenticator::new();
            let stored = register(&relying_party, &mut authenticator).unwrap();
            fault(&mut authenticator);
            assert_eq!(
                authenticate(&relying_party, &authenticator, &stored.credential_json).unwrap_err(),
                expected,
                "fault {index}"
            );
        }
    }

    #[test]
    fn algorithms_that_were_not_offered_are_rejected() {
        let relying_party = relying_party();
        for algorithm in [-8, -1, -24] {
            let mut authenticator = SoftAuthenticator::new();
            authenticator.algorithm = algorithm;
            assert!(
                register(&relying_party, &mut authenticator).is_err(),
                "{algorithm}"
            );
        }
    }

    #[test]
    fn responses_of_other_ceremonies_and_keys_are_rejected() {
        let relying_party = relying_party();
        let mut authenticator = SoftAuthenticator::new();
        let (options, state) = relying_party
            .start_registration(HANDLE, "a@example.test", "A", Vec::new())
            .unwrap();
        let (_, other_state) = relying_party
            .start_registration(HANDLE, "a@example.test", "A", Vec::new())
            .unwrap();
        let response = authenticator.create(&options);
        assert_eq!(
            finish_registration(&relying_party, response.clone(), &other_state).unwrap_err(),
            VerificationError::Challenge
        );
        let stored = finish_registration(&relying_party, response.clone(), &state).unwrap();

        // The ID next to the response must name the key inside it.
        let mut renamed = response;
        renamed["rawId"] = json!(encode(&[9; 32]));
        assert_eq!(
            finish_registration(&relying_party, renamed, &state).unwrap_err(),
            VerificationError::Malformed
        );

        // A different key behind the same credential ID fails on the signature.
        let mut impostor = SoftAuthenticator::new();
        impostor.credential_id = authenticator.credential_id.clone();
        assert_eq!(
            authenticate(&relying_party, &impostor, &stored.credential_json).unwrap_err(),
            VerificationError::Signature
        );
    }

    #[test]
    fn excluded_credentials_cannot_be_registered_again() {
        let relying_party = relying_party();
        let mut authenticator = SoftAuthenticator::new();
        let (options, state) = relying_party
            .start_registration(
                HANDLE,
                "a@example.test",
                "A",
                vec![authenticator.credential_id.clone()],
            )
            .unwrap();
        assert!(
            finish_registration(&relying_party, authenticator.create(&options), &state).is_err()
        );
    }

    #[test]
    fn signature_counters_must_increase_once_they_are_used() {
        let relying_party = relying_party();
        let mut authenticator = SoftAuthenticator::new();
        authenticator.counter = 5;
        authenticator.flags = USER_PRESENT | USER_VERIFIED;
        let stored = register(&relying_party, &mut authenticator).unwrap();
        authenticator.counter = 7;
        let stored = authenticate(&relying_party, &authenticator, &stored.credential_json).unwrap();
        for counter in [7, 6, 0] {
            authenticator.counter = counter;
            assert_eq!(
                authenticate(&relying_party, &authenticator, &stored).unwrap_err(),
                VerificationError::CounterAnomaly,
                "{counter}"
            );
        }
        authenticator.counter = 8;
        authenticate(&relying_party, &authenticator, &stored).unwrap();
    }

    #[test]
    fn backup_state_is_updated_but_impossible_flags_are_rejected() {
        let relying_party = relying_party();
        let mut authenticator = SoftAuthenticator::new();
        authenticator.flags = USER_PRESENT | USER_VERIFIED | BACKUP_ELIGIBLE;
        let stored = register(&relying_party, &mut authenticator).unwrap();
        let backed_up =
            |json: &str| Credential::from(decode_stored::<Passkey>(json).unwrap()).backup_state;
        assert!(!backed_up(&stored.credential_json));
        authenticator.flags |= BACKED_UP;
        let stored = authenticate(&relying_party, &authenticator, &stored.credential_json).unwrap();
        assert!(backed_up(&stored));

        authenticator.flags = USER_PRESENT | USER_VERIFIED | BACKED_UP;
        assert!(authenticate(&relying_party, &authenticator, &stored).is_err());
        assert!(register(&relying_party, &mut SoftAuthenticator::new()).is_ok());
    }

    #[test]
    fn oversized_and_non_canonical_input_is_rejected_before_verification() {
        let relying_party = relying_party();
        let mut authenticator = SoftAuthenticator::new();
        let (options, _) = relying_party
            .start_registration(HANDLE, "a@example.test", "A", Vec::new())
            .unwrap();
        let registration = authenticator.create(&options);
        let (options, _) = relying_party.start_authentication(&[]).unwrap();
        let assertion = authenticator.get(&options);

        let parse_registration = |response: &Value| {
            ParsedRegistration::parse(&serde_json::from_value(response.clone()).unwrap())
                .map(|_| ())
        };
        let parse_assertion = |response: &Value| {
            ParsedAuthentication::parse(&serde_json::from_value(response.clone()).unwrap())
                .map(|_| ())
        };
        parse_registration(&registration).unwrap();
        parse_assertion(&assertion).unwrap();

        let invalid = [
            String::new(),
            "AA==".to_string(),
            "A+/A".to_string(),
            "AAB".to_string(),
            " AAA".to_string(),
            "A".repeat(200_000),
        ];
        for value in &invalid {
            for pointer in [
                "/rawId",
                "/response/attestationObject",
                "/response/clientDataJSON",
            ] {
                let mut response = registration.clone();
                *response.pointer_mut(pointer).unwrap() = json!(value);
                assert_eq!(
                    parse_registration(&response),
                    Err(VerificationError::Malformed),
                    "{pointer}: {value:.10}"
                );
            }
            for pointer in [
                "/rawId",
                "/response/authenticatorData",
                "/response/clientDataJSON",
                "/response/signature",
                "/response/userHandle",
            ] {
                let mut response = assertion.clone();
                *response.pointer_mut(pointer).unwrap() = json!(value);
                assert_eq!(
                    parse_assertion(&response),
                    Err(VerificationError::Malformed),
                    "{pointer}: {value:.10}"
                );
            }
        }
        for type_ in ["", "password", "Public-Key"] {
            let (mut first, mut second) = (registration.clone(), assertion.clone());
            first["type"] = json!(type_);
            second["type"] = json!(type_);
            assert_eq!(
                parse_registration(&first),
                Err(VerificationError::Malformed)
            );
            assert_eq!(parse_assertion(&second), Err(VerificationError::Malformed));
        }
        // LILLY only issues 16-byte handles.
        let mut response = assertion;
        response["response"]["userHandle"] = json!(encode(&[1; 15]));
        assert_eq!(
            parse_assertion(&response),
            Err(VerificationError::Malformed)
        );
    }

    /// Structured mutations of valid responses: no input may panic or be accepted.
    #[test]
    fn mutated_binary_data_is_never_accepted() {
        let relying_party = relying_party();
        let mut authenticator = SoftAuthenticator::new();
        let (options, state) = relying_party
            .start_registration(HANDLE, "a@example.test", "A", Vec::new())
            .unwrap();
        let registration = authenticator.create(&options);
        let stored = finish_registration(&relying_party, registration.clone(), &state)
            .unwrap()
            .credential_json;
        let attestation = raw(registration["response"]["attestationObject"]
            .as_str()
            .unwrap());
        for length in 1..attestation.len() {
            let mut response = registration.clone();
            response["response"]["attestationObject"] = json!(encode(&attestation[..length]));
            assert!(finish_registration(&relying_party, response, &state).is_err());
        }
        for index in 0..attestation.len() {
            for value in [0x00, 0x5b, 0x7f, 0x9f, 0xbf, 0xff] {
                let mut mutated = attestation.clone();
                mutated[index] = value;
                let mut response = registration.clone();
                response["response"]["attestationObject"] = json!(encode(&mutated));
                // Without attestation some bytes, such as the AAGUID, are not protected. The
                // parser only has to stay in control.
                let _ = finish_registration(&relying_party, response, &state);
            }
        }

        let (options, state) = relying_party.start_authentication(&[]).unwrap();
        let assertion = authenticator.get(&options);
        for field in ["authenticatorData", "signature", "clientDataJSON"] {
            let original = raw(assertion["response"][field].as_str().unwrap());
            for index in 0..original.len() {
                let mut mutated = original.clone();
                mutated[index] ^= 0x01;
                let mut response = assertion.clone();
                response["response"][field] = json!(encode(&mutated));
                assert!(
                    finish_authentication(&relying_party, response, state.clone(), &stored)
                        .is_err(),
                    "{field}[{index}]"
                );
            }
        }
        finish_authentication(&relying_party, assertion, state, &stored).unwrap();
    }

    #[test]
    fn stored_data_of_unknown_versions_is_refused() {
        let encoded = encode_stored(&json!({"key": "value"})).unwrap();
        assert_eq!(
            decode_stored::<Value>(&encoded).unwrap(),
            json!({"key": "value"})
        );
        for invalid in [
            "",
            "{}",
            r#"{"version":2,"data":{}}"#,
            r#"{"version":0,"data":{}}"#,
            r#"{"data":{}}"#,
        ] {
            assert_eq!(
                decode_stored::<Value>(invalid),
                Err(VerificationError::StoredData)
            );
        }
        assert_eq!(
            decode_stored::<Passkey>(&encoded).unwrap_err(),
            VerificationError::StoredData
        );
    }

    /// Production databases and their backups contain this format. When this test fails after a
    /// library update, stored passkeys need a new storage version and a conversion.
    #[test]
    fn credentials_stored_by_earlier_releases_still_work() {
        let relying_party = relying_party();
        let mut authenticator = SoftAuthenticator::recorded();
        let stored = register(&relying_party, &mut authenticator).unwrap();
        let recorded: Value = serde_json::from_str(RECORDED_CREDENTIAL).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&stored.credential_json).unwrap(),
            recorded
        );
        authenticate(&relying_party, &authenticator, RECORDED_CREDENTIAL).unwrap();
    }

    #[test]
    fn ceremony_state_survives_storage() {
        let relying_party = relying_party();
        let mut authenticator = SoftAuthenticator::new();
        let (options, state) = relying_party
            .start_registration(HANDLE, "a@example.test", "A", Vec::new())
            .unwrap();
        let state = decode_stored(&encode_stored(&state).unwrap()).unwrap();
        let stored =
            finish_registration(&relying_party, authenticator.create(&options), &state).unwrap();
        let (options, state) = relying_party.start_authentication(&[]).unwrap();
        let state = decode_stored(&encode_stored(&state).unwrap()).unwrap();
        finish_authentication(
            &relying_party,
            authenticator.get(&options),
            state,
            &stored.credential_json,
        )
        .unwrap();
    }

    #[test]
    fn relying_party_needs_an_origin_that_fits() {
        let config = |origins: &[&str]| WebauthnConfig {
            rp_id: "lilly.example.org".to_string(),
            rp_name: "LILLY".to_string(),
            allowed_origins: origins
                .iter()
                .map(|origin| url::Url::parse(origin).unwrap())
                .collect(),
        };
        assert!(RelyingParty::new(&config(&[])).is_err());
        assert!(RelyingParty::new(&config(&["https://other.example.org"])).is_err());
        assert!(RelyingParty::new(&config(&["https://lilly.example.org"])).is_ok());
    }

    #[test]
    fn user_handles_are_random() {
        assert_ne!(random_user_handle(), random_user_handle());
    }
}
