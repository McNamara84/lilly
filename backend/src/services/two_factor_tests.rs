//! The second factor through the complete HTTP stack with a database (BN-006).

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use serde_json::{Value, json};

use super::email::EmailService;
use super::passkey_tests::{
    Browser, PASSWORD, delete_user, events, fixture, passkey_account, with_password,
};
use super::smtp_test_support::MailServer;
use super::transfer_tests::Fixture;
use super::two_factor_reset::{self, ResetResult};
use crate::auth::totp::{self, PERIOD_SECONDS, Secret, SecretCipher};
use crate::config::{AppConfig, RateLimitConfig, RateLimitRule};
use crate::services::rate_limit::RequestSecurity;
use crate::services::webauthn_test_support::SoftAuthenticator;

const LOGIN: &str = "/api/v1/auth/login";
const LOGIN_CODE: &str = "/api/v1/auth/login/two-factor";
const STATUS: &str = "/api/v1/me/two-factor";
const SETUP: &str = "/api/v1/me/two-factor/setup";
const CONFIRM: &str = "/api/v1/me/two-factor/confirm";
const RECOVERY_CODES: &str = "/api/v1/me/two-factor/recovery-codes";
const DISABLE: &str = "/api/v1/me/two-factor/disable";
const REAUTH: &str = "/api/v1/auth/reauth/password";

fn code(value: &str) -> Value {
    json!({ "code": value })
}

fn current_step() -> u64 {
    u64::try_from(Utc::now().timestamp()).unwrap() / PERIOD_SECONDS
}

fn decode_secret(encoded: &str) -> Secret {
    let bits = encoded
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' => byte - b'A',
            _ => byte - b'2' + 26,
        })
        .flat_map(|value| (0..5).rev().map(move |bit| (value >> bit) & 1))
        .collect::<Vec<_>>();
    let bytes = bits
        .as_chunks::<8>()
        .0
        .iter()
        .map(|byte| byte.iter().fold(0, |value, bit| (value << 1) | bit))
        .collect::<Vec<u8>>();
    Secret::try_from(bytes).unwrap()
}

/// An authenticator app that always has a code the server has not seen yet.
struct App<'a> {
    fixture: &'a Fixture,
    user: u32,
    secret: Secret,
}

impl App<'_> {
    /// Forget the last used step instead of waiting half a minute for the next code.
    async fn code(&self) -> String {
        sqlx::query("UPDATE two_factor_credentials SET last_used_step = 0 WHERE user_id = ?")
            .bind(self.user)
            .execute(&self.fixture.state.inner.pool)
            .await
            .unwrap();
        totp::code_at_step(&self.secret, current_step())
    }

    /// Six digits that are not valid around the current time.
    fn wrong_code(&self) -> String {
        let step = current_step();
        let valid = (step - 2..=step + 3)
            .map(|step| totp::code_at_step(&self.secret, step))
            .collect::<Vec<_>>();
        (0..1_000_000)
            .map(|value: u32| format!("{value:06}"))
            .find(|candidate| !valid.contains(candidate))
            .unwrap()
    }
}

/// Sign in, enable the second factor and return the app with the recovery codes.
async fn enable<'a>(
    fixture: &'a Fixture,
    browser: &mut Browser,
    user: u32,
) -> (App<'a>, Vec<String>) {
    let (status, setup) = browser.post(SETUP, json!({})).await;
    assert_eq!(status, StatusCode::OK, "{setup}");
    let secret = decode_secret(setup["secret"].as_str().unwrap());
    let first_code = totp::code_at_step(&secret, current_step());
    let (status, body) = browser.post(CONFIRM, code(&first_code)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let codes = serde_json::from_value(body["recovery_codes"].clone()).unwrap();
    (
        App {
            fixture,
            user,
            secret,
        },
        codes,
    )
}

/// Enter the password and stop in front of the second factor.
async fn enter_password(browser: &mut Browser, email: &str) {
    let (status, body) = browser
        .post(LOGIN, json!({"email": email, "password": PASSWORD}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["two_factor_required"], true);
    assert_eq!(
        browser.cookies.keys().collect::<Vec<_>>(),
        ["two_factor_challenge"],
        "a password alone must not create a session"
    );
    assert!(!browser.is_signed_in().await);
}

async fn status(browser: &mut Browser) -> Value {
    let (status, body) = browser.send("GET", STATUS, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

#[tokio::test]
async fn setup_needs_a_confirmed_code_and_then_protects_the_password() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let initial = status(&mut browser).await;
    assert_eq!(
        initial,
        json!({"enabled": false, "enabled_at": null, "recovery_codes_left": 0, "password_sign_in": true})
    );

    // An unconfirmed secret changes nothing, so a failed scan cannot lock anyone out.
    let (code_status, setup) = browser.post(SETUP, json!({})).await;
    assert_eq!(code_status, StatusCode::OK);
    assert!(
        setup["otpauth_uri"]
            .as_str()
            .unwrap()
            .starts_with("otpauth://totp/LILLY:")
    );
    assert!(setup["qr_code"]["size"].as_i64().unwrap() > 20);
    let secret = decode_secret(setup["secret"].as_str().unwrap());
    for wrong in ["", "12345", "no code", "ABCD-EFGH-IJKL-MNOP"] {
        let (code_status, body) = browser.post(CONFIRM, code(wrong)).await;
        assert_eq!(code_status, StatusCode::BAD_REQUEST, "{wrong}");
        assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID");
    }
    let mut other_browser = Browser::new(&fixture);
    other_browser.login_with_password(&email).await;
    assert_eq!(status(&mut browser).await["enabled"], false);

    let first_code = totp::code_at_step(&secret, current_step());
    let (code_status, body) = browser.post(CONFIRM, code(&first_code)).await;
    assert_eq!(code_status, StatusCode::OK, "{body}");
    assert_eq!(body["recovery_codes"].as_array().unwrap().len(), 10);
    let enabled = status(&mut browser).await;
    assert_eq!(enabled["enabled"], true);
    assert_eq!(enabled["recovery_codes_left"], 10);
    let (code_status, body) = browser.post(CONFIRM, code(&first_code)).await;
    assert_eq!(code_status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "TWO_FACTOR_SETUP_INVALID");

    let app = App {
        fixture: &fixture,
        user: fixture.owner,
        secret,
    };
    let mut stranger = Browser::new(&fixture);
    enter_password(&mut stranger, &email).await;
    let (code_status, body) = stranger.post(LOGIN_CODE, code(&app.wrong_code())).await;
    assert_eq!(code_status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID");
    assert!(!stranger.is_signed_in().await);
    let (code_status, body) = stranger.post(LOGIN_CODE, code(&app.code().await)).await;
    assert_eq!(code_status, StatusCode::OK, "{body}");
    assert_eq!(body["two_factor_required"], false);
    assert!(stranger.is_signed_in().await);
    assert!(!stranger.cookies.contains_key("two_factor_challenge"));

    // Accounts without the second factor are not affected.
    let other = with_password(&fixture, fixture.other).await;
    let mut plain = Browser::new(&fixture);
    plain.login_with_password(&other).await;
    assert!(plain.is_signed_in().await);
    assert_eq!(
        events(&fixture, fixture.owner).await,
        ["two_factor_enabled", "two_factor_failed"]
    );
    fixture.finish().await;
}

#[tokio::test]
async fn codes_and_sign_ins_work_only_once() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let (app, _) = enable(&fixture, &mut browser, fixture.owner).await;

    let mut first = Browser::new(&fixture);
    enter_password(&mut first, &email).await;
    let mut second = Browser::new(&fixture);
    enter_password(&mut second, &email).await;
    let used = app.code().await;
    let finished = first.clone();
    let (code_status, _) = first.post(LOGIN_CODE, code(&used)).await;
    assert_eq!(code_status, StatusCode::OK);

    // An observed code cannot be used by someone else within its lifetime.
    let (code_status, body) = second.post(LOGIN_CODE, code(&used)).await;
    assert_eq!(code_status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID");
    // The finished sign-in cannot be repeated with a stolen challenge cookie either.
    let mut replay = finished;
    let (code_status, body) = replay.post(LOGIN_CODE, code(&app.code().await)).await;
    assert_eq!(code_status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "TWO_FACTOR_CHALLENGE_INVALID");

    // Two parallel requests with the same code: exactly one of them creates a session.
    let mut left = Browser::new(&fixture);
    enter_password(&mut left, &email).await;
    let mut right = Browser::new(&fixture);
    enter_password(&mut right, &email).await;
    let shared = app.code().await;
    let (left, right) = tokio::join!(
        left.post(LOGIN_CODE, code(&shared)),
        right.post(LOGIN_CODE, code(&shared))
    );
    let mut results = [left.0, right.0];
    results.sort_unstable();
    assert_eq!(results, [StatusCode::OK, StatusCode::BAD_REQUEST]);
    fixture.finish().await;
}

#[tokio::test]
async fn a_challenge_ends_after_five_wrong_codes_expiry_and_a_password_reset() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let pool = &fixture.state.inner.pool;
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let (app, recovery_codes) = enable(&fixture, &mut browser, fixture.owner).await;

    let mut guessing = Browser::new(&fixture);
    enter_password(&mut guessing, &email).await;
    for _ in 0..5 {
        let (_, body) = guessing.post(LOGIN_CODE, code(&app.wrong_code())).await;
        assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID");
    }
    let (_, body) = guessing.post(LOGIN_CODE, code(&app.code().await)).await;
    assert_eq!(body["code"], "TWO_FACTOR_CHALLENGE_INVALID");

    let mut slow = Browser::new(&fixture);
    enter_password(&mut slow, &email).await;
    sqlx::query("UPDATE two_factor_challenges SET expires_at = ? WHERE user_id = ?")
        .bind(Utc::now().naive_utc() - Duration::seconds(1))
        .bind(fixture.owner)
        .execute(pool)
        .await
        .unwrap();
    let (_, body) = slow.post(LOGIN_CODE, code(&app.code().await)).await;
    assert_eq!(body["code"], "TWO_FACTOR_CHALLENGE_INVALID");
    crate::db::two_factor::delete_expired(pool, Utc::now().naive_utc())
        .await
        .unwrap();
    let expired: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM two_factor_challenges WHERE user_id = ? AND expires_at <= ?",
    )
    .bind(fixture.owner)
    .bind(Utc::now().naive_utc())
    .fetch_one(pool)
    .await
    .unwrap();
    assert_eq!(expired, 0);

    // Whoever knew the old password must not finish a sign-in after the reset.
    let mut intruder = Browser::new(&fixture);
    enter_password(&mut intruder, &email).await;
    sqlx::query("UPDATE users SET session_version = session_version + 1 WHERE id = ?")
        .bind(fixture.owner)
        .execute(pool)
        .await
        .unwrap();
    let (_, body) = intruder
        .post(LOGIN_CODE, code(recovery_codes.first().unwrap()))
        .await;
    assert_eq!(body["code"], "TWO_FACTOR_CHALLENGE_INVALID");
    assert!(!intruder.is_signed_in().await);

    // Without any pending sign-in the answer is the same.
    let (code_status, body) = Browser::new(&fixture)
        .post(LOGIN_CODE, code("123456"))
        .await;
    assert_eq!(code_status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "TWO_FACTOR_CHALLENGE_INVALID");
    fixture.finish().await;
}

#[tokio::test]
async fn recovery_codes_are_hashed_single_use_and_renewable() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let pool = &fixture.state.inner.pool;
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let (app, codes) = enable(&fixture, &mut browser, fixture.owner).await;

    let stored: Vec<String> =
        sqlx::query_scalar("SELECT code_hash FROM two_factor_recovery_codes WHERE user_id = ?")
            .bind(fixture.owner)
            .fetch_all(pool)
            .await
            .unwrap();
    assert_eq!(stored.len(), 10);
    assert!(
        codes
            .iter()
            .all(|code| !stored.contains(code) && !stored.contains(&code.replace('-', "")))
    );

    let mut recovering = Browser::new(&fixture);
    enter_password(&mut recovering, &email).await;
    let (code_status, body) = recovering
        .post(LOGIN_CODE, code(&codes[0].to_lowercase()))
        .await;
    assert_eq!(code_status, StatusCode::OK, "{body}");
    assert_eq!(status(&mut recovering).await["recovery_codes_left"], 9);
    let mut again = Browser::new(&fixture);
    enter_password(&mut again, &email).await;
    let (_, body) = again.post(LOGIN_CODE, code(&codes[0])).await;
    assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID");

    let (_, body) = recovering
        .post(RECOVERY_CODES, code(&app.wrong_code()))
        .await;
    assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID");
    let (code_status, body) = recovering
        .post(RECOVERY_CODES, code(&app.code().await))
        .await;
    assert_eq!(code_status, StatusCode::OK, "{body}");
    let renewed: Vec<String> = serde_json::from_value(body["recovery_codes"].clone()).unwrap();
    assert_eq!(status(&mut recovering).await["recovery_codes_left"], 10);
    let (_, body) = again.post(LOGIN_CODE, code(&codes[1])).await;
    assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID");
    let (code_status, _) = again.post(LOGIN_CODE, code(&renewed[1])).await;
    assert_eq!(code_status, StatusCode::OK);

    // Recovery codes do not depend on the key, so they help even if the server secret changed.
    sqlx::query("UPDATE two_factor_credentials SET secret_encrypted = ? WHERE user_id = ?")
        .bind(SecretCipher::new("another-secret").seal(fixture.owner, &app.secret))
        .bind(fixture.owner)
        .execute(pool)
        .await
        .unwrap();
    let mut rotated = Browser::new(&fixture);
    enter_password(&mut rotated, &email).await;
    let (_, body) = rotated.post(LOGIN_CODE, code(&app.code().await)).await;
    assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID");
    let (code_status, _) = rotated.post(LOGIN_CODE, code(&renewed[2])).await;
    assert_eq!(code_status, StatusCode::OK);
    fixture.finish().await;
}

#[tokio::test]
async fn replacing_and_disabling_need_recent_authentication_and_a_code() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let (app, codes) = enable(&fixture, &mut browser, fixture.owner).await;

    let mut stale = browser.clone();
    stale.make_session_stale(fixture.owner).await;
    for (uri, body) in [
        (SETUP, json!({"current_code": app.code().await})),
        (RECOVERY_CODES, code(&app.code().await)),
        (DISABLE, code(&app.code().await)),
    ] {
        let (code_status, body) = stale.post(uri, body).await;
        assert_eq!(code_status, StatusCode::FORBIDDEN, "{uri}");
        assert_eq!(body["code"], "RECENT_AUTH_REQUIRED");
    }
    for body in [json!({}), json!({"current_code": app.wrong_code()})] {
        let (code_status, body) = browser.post(SETUP, body).await;
        assert_eq!(code_status, StatusCode::BAD_REQUEST);
        assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID");
    }
    let (code_status, _) = browser.post(DISABLE, code(&app.wrong_code())).await;
    assert_eq!(code_status, StatusCode::BAD_REQUEST);

    // The old app keeps working until the new one is confirmed.
    let (code_status, setup) = browser
        .post(SETUP, json!({"current_code": app.code().await}))
        .await;
    assert_eq!(code_status, StatusCode::OK, "{setup}");
    let mut login = Browser::new(&fixture);
    enter_password(&mut login, &email).await;
    let (code_status, _) = login.post(LOGIN_CODE, code(&app.code().await)).await;
    assert_eq!(code_status, StatusCode::OK);
    let replacement = App {
        fixture: &fixture,
        user: fixture.owner,
        secret: decode_secret(setup["secret"].as_str().unwrap()),
    };
    // Another session cannot confirm a setup after this one was ended.
    let first_code = totp::code_at_step(&replacement.secret, current_step());
    let (code_status, body) = browser.post(CONFIRM, code(&first_code)).await;
    assert_eq!(code_status, StatusCode::OK, "{body}");
    let mut login = Browser::new(&fixture);
    enter_password(&mut login, &email).await;
    let (_, body) = login.post(LOGIN_CODE, code(&app.code().await)).await;
    assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID");
    let (_, body) = login.post(LOGIN_CODE, code(&codes[3])).await;
    assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID", "old recovery code");

    let (code_status, _) = browser.post(DISABLE, code(&replacement.code().await)).await;
    assert_eq!(code_status, StatusCode::NO_CONTENT);
    // A sign-in that still waited for a code has to start again with the password.
    let (_, body) = login.post(LOGIN_CODE, code("123456")).await;
    assert_eq!(body["code"], "TWO_FACTOR_CHALLENGE_INVALID");
    let mut plain = Browser::new(&fixture);
    plain.login_with_password(&email).await;
    assert!(plain.is_signed_in().await);
    let (code_status, body) = browser.post(DISABLE, code("123456")).await;
    assert_eq!(code_status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "TWO_FACTOR_NOT_ENABLED");
    let events = events(&fixture, fixture.owner).await;
    for expected in [
        "two_factor_enabled",
        "two_factor_replaced",
        "two_factor_disabled",
    ] {
        assert!(events.iter().any(|event| event == expected), "{expected}");
    }
    fixture.finish().await;
}

#[tokio::test]
async fn a_password_alone_does_not_confirm_sensitive_actions() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let (app, codes) = enable(&fixture, &mut browser, fixture.owner).await;
    for uri in [
        "/api/v1/me/reauthentication/options",
        "/api/v1/me/account-deletion/options",
    ] {
        let (code_status, options) = browser.send("GET", uri, None).await;
        assert_eq!(code_status, StatusCode::OK);
        assert_eq!(options["two_factor"], true, "{uri}");
    }

    browser.make_session_stale(fixture.owner).await;
    for missing in [json!(null), json!("  ")] {
        let (code_status, body) = browser
            .post(REAUTH, json!({"password": PASSWORD, "code": missing}))
            .await;
        assert_eq!(code_status, StatusCode::BAD_REQUEST);
        assert_eq!(body["code"], "TWO_FACTOR_CODE_REQUIRED");
    }
    let (_, body) = browser
        .post(
            REAUTH,
            json!({"password": PASSWORD, "code": app.wrong_code()}),
        )
        .await;
    assert_eq!(body["code"], "TWO_FACTOR_CODE_INVALID");
    let (code_status, _) = browser
        .post(REAUTH, json!({"password": "wrong", "code": codes[0]}))
        .await;
    assert_eq!(code_status, StatusCode::UNAUTHORIZED);
    assert_eq!(status(&mut browser).await["recovery_codes_left"], 10);
    let (code_status, body) = browser
        .post(REAUTH, json!({"password": PASSWORD, "code": codes[0]}))
        .await;
    assert_eq!(code_status, StatusCode::OK, "{body}");
    let (code_status, _) = browser.post(DISABLE, code(&app.code().await)).await;
    assert_eq!(code_status, StatusCode::NO_CONTENT);

    let (code_status, _) = browser.post(REAUTH, json!({"password": PASSWORD})).await;
    assert_eq!(code_status, StatusCode::OK);
    fixture.finish().await;
}

#[tokio::test]
async fn passkeys_need_no_code_and_accounts_without_password_cannot_enable_one() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let (id, _, authenticator) = passkey_account(&fixture, "two-factor").await;
    let mut browser = Browser::new(&fixture);
    let (code_status, _) = browser.login_with(&authenticator).await;
    assert_eq!(code_status, StatusCode::OK);
    assert_eq!(status(&mut browser).await["password_sign_in"], false);
    let (code_status, body) = browser.post(SETUP, json!({})).await;
    assert_eq!(code_status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "TWO_FACTOR_PASSWORD_REQUIRED");
    delete_user(&fixture, id).await;

    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let mut authenticator = SoftAuthenticator::new();
    let (code_status, body) = browser.add(&mut authenticator).await;
    assert_eq!(code_status, StatusCode::CREATED, "{body}");
    enable(&fixture, &mut browser, fixture.owner).await;
    let mut with_passkey = Browser::new(&fixture);
    let (code_status, body) = with_passkey.login_with(&authenticator).await;
    assert_eq!(code_status, StatusCode::OK);
    assert_eq!(body["two_factor_required"], false);
    assert!(with_passkey.is_signed_in().await);
    fixture.finish().await;
}

#[tokio::test]
async fn a_scheduled_deletion_can_only_be_cancelled_with_the_second_factor() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let (app, _) = enable(&fixture, &mut browser, fixture.owner).await;
    let mut pending = Browser::new(&fixture);
    enter_password(&mut pending, &email).await;
    crate::services::account_erasure::schedule(
        &fixture.state.inner.pool,
        fixture.owner,
        Utc::now().naive_utc(),
    )
    .await
    .unwrap();
    let (_, body) = pending.post(LOGIN_CODE, code(&app.code().await)).await;
    assert_eq!(body["code"], "TWO_FACTOR_CHALLENGE_INVALID");

    let mut owner = Browser::new(&fixture);
    enter_password(&mut owner, &email).await;
    let (code_status, body) = owner.post(LOGIN_CODE, code(&app.code().await)).await;
    assert_eq!(code_status, StatusCode::OK, "{body}");
    assert_eq!(body["account_state"], "pending_deletion");
    fixture.finish().await;
}

#[tokio::test]
async fn guessing_is_limited_per_account_across_browsers() {
    let Some(mut fixture) = fixture().await else {
        return;
    };
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let secret = {
        let (app, _) = enable(&fixture, &mut browser, fixture.owner).await;
        app.secret
    };
    drop(browser);
    std::sync::Arc::get_mut(&mut fixture.state.inner)
        .unwrap()
        .request_security = RequestSecurity::new(
        RateLimitConfig {
            two_factor: RateLimitRule::new(3, 900),
            ..RateLimitConfig::default()
        },
        Vec::new(),
        "two-factor-test-secret",
    );
    let app = App {
        fixture: &fixture,
        user: fixture.owner,
        secret,
    };
    for _ in 0..3 {
        let mut guessing = Browser::new(&fixture);
        enter_password(&mut guessing, &email).await;
        let (code_status, _) = guessing.post(LOGIN_CODE, code(&app.wrong_code())).await;
        assert_eq!(code_status, StatusCode::BAD_REQUEST);
    }
    let mut guessing = Browser::new(&fixture);
    enter_password(&mut guessing, &email).await;
    let (code_status, body) = guessing.post(LOGIN_CODE, code(&app.code().await)).await;
    assert_eq!(code_status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["code"], "RATE_LIMITED");
    fixture.finish().await;
}

#[tokio::test]
async fn an_operator_resets_a_lost_second_factor() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let pool = &fixture.state.inner.pool;
    let (server, mail) = MailServer::start().await;
    let base_url = "https://lilly.test";
    let reset = |email: String| {
        let mail = mail.clone();
        async move {
            two_factor_reset::reset(pool, &mail, base_url, &email)
                .await
                .unwrap()
        }
    };
    let user_id = fixture.owner;
    let email = with_password(&fixture, user_id).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;

    // Nothing to reset: the session stays and nobody gets a mail.
    assert_eq!(
        reset("nobody@example.org".to_string()).await,
        ResetResult::UserNotFound
    );
    assert_eq!(
        reset(email.clone()).await,
        ResetResult::NoSecondFactor { user_id }
    );
    let (app, codes) = enable(&fixture, &mut browser, user_id).await;
    set_state(&fixture, user_id, "pending_deletion").await;
    assert_eq!(
        reset(email.clone()).await,
        ResetResult::AccountLeaving { user_id }
    );
    set_state(&fixture, user_id, "active").await;
    assert_eq!(status(&mut browser).await["enabled"], true);
    assert!(server.mails_to(&email).is_empty());

    // A started replacement and a sign-in that waits for its code end as well.
    let (setup_status, _) = browser
        .post(SETUP, json!({"current_code": app.code().await}))
        .await;
    assert_eq!(setup_status, StatusCode::OK);
    let mut waiting = Browser::new(&fixture);
    enter_password(&mut waiting, &email).await;
    assert_eq!(
        reset(email.clone()).await,
        ResetResult::Reset {
            user_id,
            notified: true
        }
    );
    assert!(!browser.is_signed_in().await);
    let (code_status, body) = waiting.post(LOGIN_CODE, code(&codes[0])).await;
    assert_eq!(code_status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "TWO_FACTOR_CHALLENGE_INVALID");
    for table in [
        "SELECT COUNT(*) FROM two_factor_credentials WHERE user_id = ?",
        "SELECT COUNT(*) FROM two_factor_setups WHERE user_id = ?",
        "SELECT COUNT(*) FROM two_factor_recovery_codes WHERE user_id = ?",
        "SELECT COUNT(*) FROM two_factor_challenges WHERE user_id = ?",
        "SELECT COUNT(*) FROM refresh_tokens WHERE user_id = ? AND revoked = FALSE",
    ] {
        let left: i64 = sqlx::query_scalar(table)
            .bind(user_id)
            .fetch_one(pool)
            .await
            .unwrap();
        assert_eq!(left, 0, "{table}");
    }
    let mails = server.mails_to(&email);
    assert_eq!(mails.len(), 1);
    assert!(mails[0].raw.contains("https://lilly.test/forgot-password"));
    let recorded = events(&fixture, user_id).await;
    assert_eq!(recorded.last().unwrap(), "two_factor_reset_by_operator");
    assert!(!recorded.iter().any(|event| event == "two_factor_disabled"));

    // The unchanged password is enough again, and a new app can be set up.
    let mut again = Browser::new(&fixture);
    again.login_with_password(&email).await;
    assert!(again.is_signed_in().await);
    enable(&fixture, &mut again, user_id).await;
    let mut login = Browser::new(&fixture);
    enter_password(&mut login, &email).await;

    // Without a delivered mail the reset still counts, but the operator learns about it.
    let address_part = email.split('@').next().unwrap().to_string();
    server.refuse(&address_part, "550 5.1.1 Unknown recipient");
    let without_notice = ResetResult::Reset {
        user_id,
        notified: false,
    };
    assert_eq!(reset(email.clone()).await, without_notice);
    let mut again = Browser::new(&fixture);
    again.login_with_password(&email).await;
    enable(&fixture, &mut again, user_id).await;
    let log_only = EmailService::Log {
        from: "noreply@lilly.app".to_string(),
    };
    assert_eq!(
        two_factor_reset::reset(pool, &log_only, base_url, &email)
            .await
            .unwrap(),
        without_notice
    );
    fixture.finish().await;
}

#[tokio::test]
async fn a_reset_keeps_passkeys_and_other_accounts() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let pool = &fixture.state.inner.pool;
    let mut emails = Vec::new();
    for user in [fixture.owner, fixture.other] {
        let email = with_password(&fixture, user).await;
        let mut browser = Browser::new(&fixture);
        browser.login_with_password(&email).await;
        enable(&fixture, &mut browser, user).await;
        emails.push((email, browser));
    }
    for sql in [
        "INSERT INTO passkey_credentials
             (user_id, credential_id, credential_json, name, created_at)
         VALUES (?, 'reset-test', '{}', 'Kept', UTC_TIMESTAMP(6))",
        "INSERT INTO oauth_identities (user_id, provider, provider_subject)
         VALUES (?, 'google', 'reset-test')",
    ] {
        sqlx::query(sql)
            .bind(fixture.owner)
            .execute(pool)
            .await
            .unwrap();
    }
    // The command itself, which ends with a different code for every outcome. Without SMTP it cannot
    // tell the member, so the operator has to do it.
    let config = |database_url: String| {
        AppConfig::from_lookup(move |key| match key {
            "DATABASE_URL" => Some(database_url.clone()),
            "JWT_SECRET" => Some("test-jwt-secret".to_string()),
            _ => None,
        })
    };
    let working = config(std::env::var("DATABASE_URL").unwrap());
    for (config, email, exit_code) in [
        (&config("no database".to_string()), emails[0].0.as_str(), 1),
        (&working, "no address", 2),
        (&working, "nobody@example.org", 3),
        (&working, &emails[0].0, 7),
        (&working, &emails[0].0, 5),
    ] {
        assert_eq!(
            crate::run_two_factor_reset(config, email).await,
            exit_code,
            "{email}"
        );
    }
    let kept: i64 = sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM passkey_credentials WHERE user_id = ?)
              + (SELECT COUNT(*) FROM oauth_identities WHERE user_id = ?)",
    )
    .bind(fixture.owner)
    .bind(fixture.owner)
    .fetch_one(pool)
    .await
    .unwrap();
    assert_eq!(kept, 2);
    // The other account keeps its second factor and its session.
    assert_eq!(status(&mut emails[1].1).await["enabled"], true);
    fixture.finish().await;
}

async fn set_state(fixture: &Fixture, user: u32, state: &str) {
    sqlx::query("UPDATE users SET account_state = ? WHERE id = ?")
        .bind(state)
        .bind(user)
        .execute(&fixture.state.inner.pool)
        .await
        .unwrap();
}
