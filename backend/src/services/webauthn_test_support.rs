//! A software authenticator for tests. It produces real attestation and assertion responses and can
//! be told to misbehave in every way the server has to reject.

use aws_lc_rs::rand::SystemRandom;
use aws_lc_rs::signature::{ECDSA_P256_SHA256_ASN1_SIGNING, EcdsaKeyPair, KeyPair};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::config::WebauthnConfig;
use crate::services::webauthn::RelyingParty;

pub(crate) const RP_ID: &str = "localhost";
pub(crate) const ORIGIN: &str = "http://localhost";

pub(crate) const USER_PRESENT: u8 = 0x01;
pub(crate) const USER_VERIFIED: u8 = 0x04;
pub(crate) const BACKUP_ELIGIBLE: u8 = 0x08;
pub(crate) const BACKED_UP: u8 = 0x10;
const ATTESTED_CREDENTIAL: u8 = 0x40;

pub(crate) fn relying_party() -> RelyingParty {
    RelyingParty::new(&WebauthnConfig {
        rp_id: RP_ID.to_string(),
        rp_name: "LILLY".to_string(),
        allowed_origins: vec![url::Url::parse(ORIGIN).unwrap()],
    })
    .unwrap()
}

pub(crate) fn encode(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

pub(crate) fn decode(value: &str) -> Vec<u8> {
    URL_SAFE_NO_PAD.decode(value).unwrap()
}

/// One credential of one authenticator. The public fields describe the next response and may be
/// changed to simulate a faulty or hostile client.
pub(crate) struct SoftAuthenticator {
    key: EcdsaKeyPair,
    pub(crate) credential_id: Vec<u8>,
    pub(crate) user_handle: Option<Vec<u8>>,
    pub(crate) counter: u32,
    pub(crate) flags: u8,
    pub(crate) origin: String,
    pub(crate) rp_id: String,
    pub(crate) client_data_type: Option<&'static str>,
    pub(crate) extra_client_data: Value,
    pub(crate) discoverable: Option<bool>,
    pub(crate) algorithm: i8,
}

impl SoftAuthenticator {
    pub(crate) fn new() -> Self {
        let pkcs8 =
            EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &SystemRandom::new())
                .unwrap();
        let mut credential_id = [0_u8; 32];
        rand::RngExt::fill(&mut rand::rng(), &mut credential_id);
        Self::with_key(
            EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8.as_ref()).unwrap(),
            credential_id.to_vec(),
        )
    }

    /// The same credential in every run, matching the recorded one in the storage format test.
    pub(crate) fn recorded() -> Self {
        let mut public_key = vec![0x04];
        public_key.extend(decode("b_A7lJJBzh2t1DUZ5pYOCoW0GmmgXDKBA6orzhWUyhY"));
        public_key.extend(decode("PE91OlW_AdxT9sCwx-7ni0DG_30lqW4igrmJzvccFEo"));
        Self::with_key(
            EcdsaKeyPair::from_private_key_and_public_key(
                &ECDSA_P256_SHA256_ASN1_SIGNING,
                &[1; 32],
                &public_key,
            )
            .unwrap(),
            vec![2; 32],
        )
    }

    fn with_key(key: EcdsaKeyPair, credential_id: Vec<u8>) -> Self {
        Self {
            key,
            credential_id,
            user_handle: None,
            counter: 0,
            flags: USER_PRESENT | USER_VERIFIED | BACKUP_ELIGIBLE | BACKED_UP,
            origin: ORIGIN.to_string(),
            rp_id: RP_ID.to_string(),
            client_data_type: None,
            extra_client_data: json!({}),
            discoverable: Some(true),
            algorithm: -7,
        }
    }

    fn client_data(&self, type_: &str, challenge: &Value) -> Vec<u8> {
        let mut data = json!({
            "type": self.client_data_type.unwrap_or(type_),
            "challenge": challenge,
            "origin": self.origin,
            "crossOrigin": false,
        });
        for (key, value) in self.extra_client_data.as_object().unwrap() {
            data[key] = value.clone();
        }
        serde_json::to_vec(&data).unwrap()
    }

    fn authenticator_data(&self, flags: u8) -> Vec<u8> {
        let mut data = Sha256::digest(self.rp_id.as_bytes()).to_vec();
        data.push(flags);
        data.extend(self.counter.to_be_bytes());
        data
    }

    fn cose_key(&self) -> Vec<u8> {
        let point = self.key.public_key().as_ref();
        // {1: 2, 3: algorithm, -1: 1, -2: x, -3: y}
        let algorithm = u8::try_from(-1 - i16::from(self.algorithm)).unwrap();
        assert!(algorithm < 24, "only one-byte algorithm identifiers");
        let mut key = vec![0xa5, 0x01, 0x02, 0x03, 0x20 | algorithm, 0x20, 0x01];
        key.extend([0x21, 0x58, 32]);
        key.extend(&point[1..33]);
        key.extend([0x22, 0x58, 32]);
        key.extend(&point[33..65]);
        key
    }

    /// Answer `navigator.credentials.create()` for the given options.
    pub(crate) fn create(&mut self, options: &Value) -> Value {
        if self.user_handle.is_none() {
            self.user_handle = Some(decode(options["user"]["id"].as_str().unwrap()));
        }
        let mut data = self.authenticator_data(self.flags | ATTESTED_CREDENTIAL);
        data.extend([0; 16]);
        data.extend(
            u16::try_from(self.credential_id.len())
                .unwrap()
                .to_be_bytes(),
        );
        data.extend(&self.credential_id);
        data.extend(self.cose_key());
        // {"fmt": "none", "attStmt": {}, "authData": data}
        let mut attestation = vec![0xa3, 0x63];
        attestation.extend(b"fmt");
        attestation.push(0x64);
        attestation.extend(b"none");
        attestation.push(0x67);
        attestation.extend(b"attStmt");
        attestation.extend([0xa0, 0x68]);
        attestation.extend(b"authData");
        attestation.push(0x59);
        attestation.extend(u16::try_from(data.len()).unwrap().to_be_bytes());
        attestation.extend(&data);
        json!({
            "rawId": encode(&self.credential_id),
            "type": "public-key",
            "response": {
                "attestationObject": encode(&attestation),
                "clientDataJSON": encode(&self.client_data("webauthn.create", &options["challenge"])),
                "transports": ["internal", "hybrid", "future-transport"],
            },
            "clientExtensionResults": {"credProps": {"rk": self.discoverable}},
        })
    }

    /// Answer `navigator.credentials.get()` for the given options.
    pub(crate) fn get(&self, options: &Value) -> Value {
        let data = self.authenticator_data(self.flags);
        let client_data = self.client_data("webauthn.get", &options["challenge"]);
        let mut signed = data.clone();
        signed.extend(Sha256::digest(&client_data));
        let signature = self.key.sign(&SystemRandom::new(), &signed).unwrap();
        json!({
            "rawId": encode(&self.credential_id),
            "type": "public-key",
            "response": {
                "authenticatorData": encode(&data),
                "clientDataJSON": encode(&client_data),
                "signature": encode(signature.as_ref()),
                "userHandle": self.user_handle.as_deref().map(encode),
            },
        })
    }
}
