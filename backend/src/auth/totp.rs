//! Time-based one-time passwords (RFC 6238) and the encryption of their shared secrets.
//!
//! SHA-1, six digits and 30 seconds are the only parameters that every common authenticator app
//! supports.

use aws_lc_rs::{aead, hkdf, hmac};

pub const SECRET_BYTES: usize = 20;
pub const PERIOD_SECONDS: u64 = 30;
const DIGITS: u8 = 6;
/// Accept the neighbouring codes too, so small clock differences and slow typing do no harm.
const WINDOW_STEPS: u64 = 1;
const ENVELOPE_VERSION: u8 = 1;
const BASE32_ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

pub type Secret = [u8; SECRET_BYTES];

#[must_use]
pub fn generate_secret() -> Secret {
    use rand::RngExt;
    let mut secret = Secret::default();
    rand::rng().fill(&mut secret);
    secret
}

/// Unpadded RFC 4648 base32, as authenticator apps expect it.
#[must_use]
pub fn base32(bytes: &[u8]) -> String {
    let mut encoded = String::with_capacity(bytes.len().div_ceil(5) * 8);
    let (mut buffer, mut bits) = (0_u32, 0_u32);
    for byte in bytes {
        buffer = (buffer << 8) | u32::from(*byte);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            encoded.push(char::from(
                BASE32_ALPHABET[(buffer >> bits) as usize & 0x1f],
            ));
        }
        buffer &= (1 << bits) - 1;
    }
    if bits > 0 {
        encoded.push(char::from(
            BASE32_ALPHABET[(buffer << (5 - bits)) as usize & 0x1f],
        ));
    }
    encoded
}

/// The address that authenticator apps read from the QR code.
#[must_use]
pub fn setup_uri(secret: &Secret, issuer: &str, account: &str) -> String {
    let encode =
        |value: &str| url::form_urlencoded::byte_serialize(value.as_bytes()).collect::<String>();
    format!(
        "otpauth://totp/{issuer}:{account}?secret={secret}&issuer={issuer}\
         &algorithm=SHA1&digits={DIGITS}&period={PERIOD_SECONDS}",
        issuer = encode(issuer),
        account = encode(account),
        secret = base32(secret),
    )
}

#[must_use]
pub fn code_at_step(secret: &Secret, step: u64) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, secret);
    let tag = hmac::sign(&key, &step.to_be_bytes());
    let digest = tag.as_ref();
    let offset = usize::from(digest[digest.len() - 1] & 0x0f);
    let value = u32::from_be_bytes([
        digest[offset] & 0x7f,
        digest[offset + 1],
        digest[offset + 2],
        digest[offset + 3],
    ]);
    format!(
        "{:0width$}",
        value % 10_u32.pow(DIGITS.into()),
        width = DIGITS.into()
    )
}

/// Find the time step of a valid code. Steps up to `last_used_step` are rejected, so an observed
/// code cannot be used a second time.
#[must_use]
pub fn matching_step(
    secret: &Secret,
    code: &str,
    unix_time: u64,
    last_used_step: u64,
) -> Option<u64> {
    let current = unix_time / PERIOD_SECONDS;
    let mut matched = None;
    for step in current.saturating_sub(WINDOW_STEPS)..=current + WINDOW_STEPS {
        let expected = code_at_step(secret, step);
        let equal =
            aws_lc_rs::constant_time::verify_slices_are_equal(expected.as_bytes(), code.as_bytes())
                .is_ok();
        if equal && step > last_used_step {
            matched = Some(step);
        }
    }
    matched
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("the stored second factor cannot be read; was JWT_SECRET changed?")]
pub struct UnreadableSecret;

/// Encrypts shared secrets, so a copy of the database alone does not reveal valid codes.
pub struct SecretCipher(aead::RandomizedNonceKey);

impl SecretCipher {
    /// Derive an own key from the server secret. It is unrelated to the key that signs tokens.
    #[must_use]
    pub fn new(server_secret: &str) -> Self {
        let mut key = [0_u8; 32];
        hkdf::Salt::new(hkdf::HKDF_SHA256, b"lilly")
            .extract(server_secret.as_bytes())
            .expand(&[b"two-factor-secret-v1"], hkdf::HKDF_SHA256)
            .and_then(|output| output.fill(&mut key))
            .expect("the output length of HKDF-SHA256 is fixed");
        Self(
            aead::RandomizedNonceKey::new(&aead::AES_256_GCM, &key)
                .expect("the key length of AES-256-GCM is fixed"),
        )
    }

    /// The account is authenticated too: a secret copied to another account cannot be opened.
    #[must_use]
    pub fn seal(&self, user_id: u32, secret: &Secret) -> Vec<u8> {
        let mut ciphertext = secret.to_vec();
        let nonce = self
            .0
            .seal_in_place_append_tag(aead::Aad::from(user_id.to_be_bytes()), &mut ciphertext)
            .expect("a secret is far below the size limit of AES-GCM");
        [
            &[ENVELOPE_VERSION],
            nonce.as_ref().as_slice(),
            ciphertext.as_slice(),
        ]
        .concat()
    }

    pub fn open(&self, user_id: u32, envelope: &[u8]) -> Result<Secret, UnreadableSecret> {
        let (version, rest) = envelope.split_first().ok_or(UnreadableSecret)?;
        let (nonce, ciphertext) = rest
            .split_first_chunk::<{ aead::NONCE_LEN }>()
            .filter(|_| *version == ENVELOPE_VERSION)
            .ok_or(UnreadableSecret)?;
        let mut buffer = ciphertext.to_vec();
        self.0
            .open_in_place(
                aead::Nonce::assume_unique_for_key(*nonce),
                aead::Aad::from(user_id.to_be_bytes()),
                &mut buffer,
            )
            .ok()
            .and_then(|plaintext| Secret::try_from(&*plaintext).ok())
            .ok_or(UnreadableSecret)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The shared secret of the test vectors in RFC 6238, appendix B.
    const RFC_SECRET: &Secret = b"12345678901234567890";

    #[test]
    fn codes_match_the_rfc_6238_test_vectors() {
        // The specification lists eight digits; six-digit codes are their last six digits.
        for (time, code) in [
            (59, "287082"),
            (1_111_111_109, "081804"),
            (1_111_111_111, "050471"),
            (1_234_567_890, "005924"),
            (2_000_000_000, "279037"),
            (20_000_000_000, "353130"),
        ] {
            assert_eq!(code_at_step(RFC_SECRET, time / PERIOD_SECONDS), code);
        }
    }

    #[test]
    fn base32_matches_the_rfc_4648_test_vectors_without_padding() {
        for (input, encoded) in [
            ("", ""),
            ("f", "MY"),
            ("fo", "MZXQ"),
            ("foo", "MZXW6"),
            ("foob", "MZXW6YQ"),
            ("fooba", "MZXW6YTB"),
            ("foobar", "MZXW6YTBOI"),
        ] {
            assert_eq!(base32(input.as_bytes()), encoded);
        }
        assert_eq!(base32(&generate_secret()).len(), 32);
        assert_ne!(generate_secret(), generate_secret());
    }

    #[test]
    fn neighbouring_codes_are_accepted_once_and_older_ones_never() {
        let now = 1_111_111_111;
        let step = now / PERIOD_SECONDS;
        for accepted in [step - 1, step, step + 1] {
            let code = code_at_step(RFC_SECRET, accepted);
            assert_eq!(matching_step(RFC_SECRET, &code, now, 0), Some(accepted));
            assert_eq!(matching_step(RFC_SECRET, &code, now, accepted), None);
        }
        for rejected in [step - 2, step + 2] {
            let code = code_at_step(RFC_SECRET, rejected);
            assert_eq!(matching_step(RFC_SECRET, &code, now, 0), None);
        }
        for malformed in ["", "05047", "0504711", "abcdef"] {
            assert_eq!(matching_step(RFC_SECRET, malformed, now, 0), None);
        }
    }

    #[test]
    fn the_setup_uri_escapes_the_account() {
        assert_eq!(
            setup_uri(RFC_SECRET, "LILLY", "a+b&c@example.test"),
            format!(
                "otpauth://totp/LILLY:a%2Bb%26c%40example.test\
                 ?secret={}&issuer=LILLY&algorithm=SHA1&digits=6&period=30",
                base32(RFC_SECRET)
            )
        );
    }

    #[test]
    fn sealed_secrets_open_only_for_the_same_account_and_server() {
        let cipher = SecretCipher::new("server-secret");
        let secret = generate_secret();
        let sealed = cipher.seal(7, &secret);
        assert_eq!(cipher.open(7, &sealed), Ok(secret));
        assert_ne!(sealed, cipher.seal(7, &secret), "nonces must not repeat");
        assert!(!sealed.windows(SECRET_BYTES).any(|part| part == secret));

        assert_eq!(cipher.open(8, &sealed), Err(UnreadableSecret));
        assert_eq!(
            SecretCipher::new("other-secret").open(7, &sealed),
            Err(UnreadableSecret)
        );
        let mut tampered = sealed.clone();
        *tampered.last_mut().unwrap() ^= 1;
        let mut future_version = sealed.clone();
        future_version[0] = 2;
        for broken in [&tampered, &future_version, &sealed[..5].to_vec(), &vec![]] {
            assert_eq!(cipher.open(7, broken), Err(UnreadableSecret));
        }
    }
}
