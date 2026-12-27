//! Passkey flows through the complete HTTP stack with a database and a software authenticator.

use std::collections::BTreeMap;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use chrono::{Duration, NaiveDateTime, Utc};
use serde_json::{Value, json};
use tower::ServiceExt;

use crate::auth::middleware::AuthUser;
use crate::auth::oauth::{hash_secret, random_urlsafe_token};
use crate::config::{RateLimitConfig, RateLimitRule};
use crate::db::passkeys as db;
use crate::error::AppError;
use crate::models::passkey::MAX_PASSKEYS_PER_ACCOUNT;
use crate::routes::AppState;
use crate::services::passkeys;
use crate::services::rate_limit::RequestSecurity;
use crate::services::transfer_tests::{Fixture, value};
use crate::services::webauthn_test_support::{SoftAuthenticator, USER_PRESENT, encode};

pub(super) const PASSWORD: &str = "Sehr-langes-Heftroman-Passwort-42";

/// Create a fixture whose sign-in limits do not interfere, or `None` without a test database.
pub(super) async fn fixture() -> Option<Fixture> {
    std::env::var("DATABASE_URL").ok()?;
    let mut fixture = Fixture::new().await;
    let generous = RateLimitRule::new(10_000, 60);
    std::sync::Arc::get_mut(&mut fixture.state.inner)
        .unwrap()
        .request_security = RequestSecurity::new(
        RateLimitConfig {
            passkey_register: generous,
            passkey_login: generous,
            passkey_manage: generous,
            passkey_recovery: generous,
            two_factor: generous,
            feedback: generous,
            login_client: generous,
            login_account: generous,
            ..RateLimitConfig::default()
        },
        Vec::new(),
        "passkey-test-secret",
    );
    Some(fixture)
}

/// A browser with its own cookie jar.
#[derive(Clone)]
pub(super) struct Browser {
    state: AppState,
    pub(super) cookies: BTreeMap<String, String>,
}

impl Browser {
    pub(super) fn new(fixture: &Fixture) -> Self {
        Self {
            state: fixture.state.clone(),
            cookies: BTreeMap::new(),
        }
    }

    pub(super) async fn send(
        &mut self,
        method: &str,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let mut request = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::ORIGIN, "http://localhost");
        if !self.cookies.is_empty() {
            let cookies = self
                .cookies
                .iter()
                .map(|(name, value)| format!("{name}={value}"))
                .collect::<Vec<_>>()
                .join("; ");
            request = request.header(header::COOKIE, cookies);
        }
        let body = match body {
            Some(body) => {
                request = request.header(header::CONTENT_TYPE, "application/json");
                Body::from(body.to_string())
            }
            None => Body::empty(),
        };
        let response = crate::api::application(self.state.clone(), false)
            .oneshot(request.body(body).unwrap())
            .await
            .unwrap();
        for cookie in response.headers().get_all(header::SET_COOKIE) {
            let cookie = cookie.to_str().unwrap();
            let (name, value) = cookie.split(';').next().unwrap().split_once('=').unwrap();
            if cookie.contains("Max-Age=0") {
                self.cookies.remove(name);
            } else {
                self.cookies.insert(name.to_string(), value.to_string());
            }
        }
        let status = response.status();
        if status == StatusCode::NO_CONTENT {
            return (status, Value::Null);
        }
        (status, value(response).await)
    }

    pub(super) async fn post(&mut self, uri: &str, body: Value) -> (StatusCode, Value) {
        self.send("POST", uri, Some(body)).await
    }

    async fn start(&mut self, uri: &str) -> Value {
        let (status, body) = self.send("POST", uri, None).await;
        assert_eq!(status, StatusCode::OK, "{uri}: {body}");
        body
    }

    async fn start_registration(&mut self, email: &str) -> Value {
        let (status, body) = self
            .post(
                "/api/v1/auth/passkeys/register/start",
                registration_input(email),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    pub(super) async fn login_with(
        &mut self,
        authenticator: &SoftAuthenticator,
    ) -> (StatusCode, Value) {
        let ceremony = self.start("/api/v1/auth/passkeys/login/start").await;
        self.post(
            "/api/v1/auth/passkeys/login/finish",
            finish(&ceremony, &authenticator.get(&ceremony["public_key"])),
        )
        .await
    }

    /// Sign in with the password of a prepared account.
    pub(super) async fn login_with_password(&mut self, email: &str) {
        let (status, body) = self
            .post(
                "/api/v1/auth/login",
                json!({"email": email, "password": PASSWORD}),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    pub(super) async fn add(
        &mut self,
        authenticator: &mut SoftAuthenticator,
    ) -> (StatusCode, Value) {
        let ceremony = self.start("/api/v1/me/passkeys/start").await;
        self.post(
            "/api/v1/me/passkeys/finish",
            finish(&ceremony, &authenticator.create(&ceremony["public_key"])),
        )
        .await
    }

    async fn passkeys(&mut self) -> Value {
        let (status, body) = self.send("GET", "/api/v1/me/passkeys", None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    pub(super) async fn is_signed_in(&mut self) -> bool {
        self.send("GET", "/api/v1/auth/me", None).await.0 == StatusCode::OK
    }

    /// Age the credential check of the session beyond the limit for sensitive actions.
    pub(super) async fn make_session_stale(&mut self, user_id: u32) {
        let version: u32 = sqlx::query_scalar("SELECT session_version FROM users WHERE id = ?")
            .bind(user_id)
            .fetch_one(&self.state.inner.pool)
            .await
            .unwrap();
        let auth_time = usize::try_from((Utc::now() - Duration::seconds(601)).timestamp()).unwrap();
        let token = crate::auth::jwt::create_token_with_auth(
            user_id,
            "Stale",
            "user",
            &self.state.inner.jwt_secret,
            900,
            auth_time,
            version,
            false,
        )
        .unwrap();
        self.cookies.insert("access_token".to_string(), token);
    }
}

fn registration_input(email: &str) -> Value {
    json!({
        "display_name": "Passkey Sammler",
        "email": email,
        "privacy_consent": true,
        "privacy_policy_version": "test-v1",
    })
}

fn finish(ceremony: &Value, credential: &Value) -> Value {
    json!({"ceremony_id": ceremony["ceremony_id"], "credential": credential})
}

fn unique_email(label: &str) -> String {
    format!(
        "passkey-{label}-{}@example.test",
        crate::services::data_transfer::random_id()
    )
}

async fn user_id(fixture: &Fixture, email: &str) -> Option<u32> {
    sqlx::query_scalar("SELECT id FROM users WHERE email = ?")
        .bind(email)
        .fetch_optional(&fixture.state.inner.pool)
        .await
        .unwrap()
}

async fn verify_email(fixture: &Fixture, email: &str) -> u32 {
    let id = user_id(fixture, email).await.unwrap();
    crate::db::users::verify_user_email(&fixture.state.inner.pool, id)
        .await
        .unwrap();
    id
}

pub(super) async fn delete_user(fixture: &Fixture, id: u32) {
    sqlx::query("DELETE FROM users WHERE id = ?")
        .bind(id)
        .execute(&fixture.state.inner.pool)
        .await
        .unwrap();
}

pub(super) async fn events(fixture: &Fixture, id: u32) -> Vec<String> {
    sqlx::query_scalar("SELECT action FROM security_events WHERE user_id = ? ORDER BY id")
        .bind(id)
        .fetch_all(&fixture.state.inner.pool)
        .await
        .unwrap()
}

/// Give a fixture account a password and return its address.
pub(super) async fn with_password(fixture: &Fixture, id: u32) -> String {
    let hash = crate::auth::password::hash_password(PASSWORD).unwrap();
    sqlx::query("UPDATE users SET password_hash = ? WHERE id = ?")
        .bind(hash)
        .bind(id)
        .execute(&fixture.state.inner.pool)
        .await
        .unwrap();
    sqlx::query_scalar("SELECT email FROM users WHERE id = ?")
        .bind(id)
        .fetch_one(&fixture.state.inner.pool)
        .await
        .unwrap()
}

/// Register and verify a new account that has nothing but a passkey.
pub(super) async fn passkey_account(
    fixture: &Fixture,
    label: &str,
) -> (u32, String, SoftAuthenticator) {
    let email = unique_email(label);
    let mut browser = Browser::new(fixture);
    let mut authenticator = SoftAuthenticator::new();
    let ceremony = browser.start_registration(&email).await;
    let (status, body) = browser
        .post(
            "/api/v1/auth/passkeys/register/finish",
            finish(&ceremony, &authenticator.create(&ceremony["public_key"])),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id = verify_email(fixture, &email).await;
    (id, email, authenticator)
}

async fn issue_recovery(fixture: &Fixture, id: u32) -> String {
    let user = crate::db::users::find_user_by_id(&fixture.state.inner.pool, id)
        .await
        .unwrap()
        .unwrap();
    crate::services::passkeys::issue_recovery_token(&fixture.state.inner, &user, "test")
        .await
        .unwrap()
        .expect("the account must be eligible for recovery")
}

#[tokio::test]
async fn a_passkey_creates_one_account_that_signs_in_after_verification() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let pool = &fixture.state.inner.pool;
    let email = unique_email("register");
    let mut browser = Browser::new(&fixture);
    let mut authenticator = SoftAuthenticator::new();

    let ceremony = browser
        .start_registration(&format!("  {}", email.to_uppercase()))
        .await;
    assert_eq!(ceremony["public_key"]["user"]["name"], email);
    assert!(ceremony["expires_in_seconds"].as_i64().unwrap() > 0);
    assert!(
        user_id(&fixture, &email).await.is_none(),
        "start must not create an account"
    );

    let request = finish(&ceremony, &authenticator.create(&ceremony["public_key"]));
    for attempt in 0..2 {
        // The second request repeats the first, for example after a lost response.
        let (status, body) = browser
            .post("/api/v1/auth/passkeys/register/finish", request.clone())
            .await;
        assert_eq!(status, StatusCode::CREATED, "attempt {attempt}: {body}");
    }
    let id = user_id(&fixture, &email).await.unwrap();
    let (password, verified, handle): (Option<String>, bool, Vec<u8>) = sqlx::query_as(
        "SELECT password_hash, email_verified, webauthn_user_handle FROM users WHERE id = ?",
    )
    .bind(id)
    .fetch_one(pool)
    .await
    .unwrap();
    assert!(password.is_none() && !verified);
    assert_eq!(Some(handle), authenticator.user_handle);
    let consents: Vec<(String, String)> = sqlx::query_as(
        "SELECT registration_method, policy_version FROM privacy_consents WHERE user_id = ?",
    )
    .bind(id)
    .fetch_all(pool)
    .await
    .unwrap();
    assert_eq!(consents, [("passkey".to_string(), "test-v1".to_string())]);
    let state: Option<String> =
        sqlx::query_scalar("SELECT state_json FROM passkey_ceremonies WHERE token_hash = ?")
            .bind(hash_secret(ceremony["ceremony_id"].as_str().unwrap()))
            .fetch_one(pool)
            .await
            .unwrap();
    assert!(state.is_none(), "challenge and address must be erased");

    let (status, body) = browser.login_with(&authenticator).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "EMAIL_NOT_VERIFIED");
    assert!(!browser.cookies.contains_key("access_token"));

    verify_email(&fixture, &email).await;
    let (status, body) = browser.login_with(&authenticator).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(browser.is_signed_in().await);
    let list = browser.passkeys().await;
    assert_eq!(list["passkeys"].as_array().unwrap().len(), 1);
    assert!(
        list["passkeys"][0]["name"]
            .as_str()
            .unwrap()
            .starts_with("Passkey vom ")
    );
    assert!(list["passkeys"][0]["last_used_at"].is_string());
    assert_eq!(list["other_sign_in_method"], false);
    let serialized = list.to_string();
    assert!(!serialized.contains(&encode(&authenticator.credential_id)));
    assert_eq!(events(&fixture, id).await, ["passkey_registered"]);

    delete_user(&fixture, id).await;
    fixture.finish().await;
}

#[tokio::test]
async fn registration_does_not_reveal_existing_addresses() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let known = with_password(&fixture, fixture.owner).await;
    let unknown = unique_email("unknown");
    let mut answers = Vec::new();
    for email in [&known, &unknown] {
        let mut browser = Browser::new(&fixture);
        let mut authenticator = SoftAuthenticator::new();
        let ceremony = browser.start_registration(email).await;
        let mut shape = ceremony["public_key"].clone();
        shape["challenge"] = Value::Null;
        shape["user"] = Value::Null;
        let finished = browser
            .post(
                "/api/v1/auth/passkeys/register/finish",
                finish(&ceremony, &authenticator.create(&ceremony["public_key"])),
            )
            .await;
        // The passkey never reaches an account that already existed.
        if email == &known {
            let (status, _) = browser.login_with(&authenticator).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED);
        }
        answers.push((shape, finished));
    }
    assert_eq!(answers[0], answers[1]);
    let stored = db::stored_credentials(&fixture.state.inner.pool, fixture.owner)
        .await
        .unwrap();
    assert_eq!(stored.len(), 0);

    // A credential that is already in use fails the same way for both addresses.
    let (id, _, mut authenticator) = passkey_account(&fixture, "reuse").await;
    for email in [&known, &unique_email("fresh")] {
        let mut browser = Browser::new(&fixture);
        let ceremony = browser.start_registration(email).await;
        let (status, body) = browser
            .post(
                "/api/v1/auth/passkeys/register/finish",
                finish(&ceremony, &authenticator.create(&ceremony["public_key"])),
            )
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["code"], "PASSKEY_REJECTED");
    }
    delete_user(&fixture, id).await;
    let new_user = user_id(&fixture, &unknown).await.unwrap();
    delete_user(&fixture, new_user).await;
    fixture.finish().await;
}

#[tokio::test]
async fn registration_input_is_validated() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let mut browser = Browser::new(&fixture);
    let uri = "/api/v1/auth/passkeys/register/start";
    for (field, invalid) in [
        ("email", json!("not-an-address")),
        ("email", json!(format!("{}@example.test", "a".repeat(300)))),
        ("display_name", json!(" x ")),
        ("display_name", json!("Zeile\nzwei")),
        ("privacy_consent", json!(false)),
    ] {
        let mut input = registration_input("neu@example.test");
        input[field] = invalid;
        let (status, body) = browser.post(uri, input).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{field}: {body}");
        assert!(body["fields"][field].is_string(), "{field}: {body}");
    }
    let mut input = registration_input("neu@example.test");
    input["privacy_policy_version"] = json!("old");
    let (status, body) = browser.post(uri, input).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "PRIVACY_POLICY_CHANGED");
    let mut input = registration_input("neu@example.test");
    input["role"] = json!("admin");
    let (status, _) = browser.post(uri, input).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = browser
        .post(uri, json!({"padding": "x".repeat(70_000)}))
        .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    fixture.finish().await;
}

#[tokio::test]
async fn ceremonies_are_bound_to_browser_kind_time_and_a_single_use() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let pool = &fixture.state.inner.pool;
    let (id, _, authenticator) = passkey_account(&fixture, "ceremony").await;
    let uri = "/api/v1/auth/passkeys/login/finish";
    let expect_invalid = |(status, body): (StatusCode, Value), case: &str| {
        assert_eq!(status, StatusCode::BAD_REQUEST, "{case}: {body}");
        assert_eq!(body["code"], "PASSKEY_CEREMONY_INVALID", "{case}");
    };

    // Another browser does not even use up the ceremony.
    let mut browser = Browser::new(&fixture);
    let ceremony = browser.start("/api/v1/auth/passkeys/login/start").await;
    let request = finish(&ceremony, &authenticator.get(&ceremony["public_key"]));
    let mut stranger = Browser::new(&fixture);
    expect_invalid(stranger.post(uri, request.clone()).await, "without cookie");
    stranger.start("/api/v1/auth/passkeys/login/start").await;
    expect_invalid(stranger.post(uri, request.clone()).await, "other cookie");
    let (status, body) = browser.post(uri, request.clone()).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    expect_invalid(browser.post(uri, request).await, "replay");

    // A failed verification uses up the challenge as well.
    let mut browser = Browser::new(&fixture);
    let ceremony = browser.start("/api/v1/auth/passkeys/login/start").await;
    let valid = finish(&ceremony, &authenticator.get(&ceremony["public_key"]));
    let mut forged = valid.clone();
    forged["credential"]["response"]["signature"] = json!(encode(&[1; 70]));
    let (status, _) = browser.post(uri, forged).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    expect_invalid(browser.post(uri, valid).await, "after a failure");

    // Several tabs of one browser can run ceremonies side by side.
    let first = browser.start("/api/v1/auth/passkeys/login/start").await;
    let second = browser.start("/api/v1/auth/passkeys/login/start").await;
    for ceremony in [&first, &second] {
        let request = finish(ceremony, &authenticator.get(&ceremony["public_key"]));
        assert_eq!(browser.post(uri, request).await.0, StatusCode::OK);
    }

    // Another kind of ceremony cannot be finished as a sign-in.
    let ceremony = browser.start_registration(&unique_email("kind")).await;
    let request = finish(&ceremony, &authenticator.get(&ceremony["public_key"]));
    expect_invalid(browser.post(uri, request).await, "other kind");

    let ceremony = browser.start("/api/v1/auth/passkeys/login/start").await;
    sqlx::query("UPDATE passkey_ceremonies SET expires_at = ? WHERE token_hash = ?")
        .bind(Utc::now().naive_utc() - Duration::seconds(1))
        .bind(hash_secret(ceremony["ceremony_id"].as_str().unwrap()))
        .execute(pool)
        .await
        .unwrap();
    let request = finish(&ceremony, &authenticator.get(&ceremony["public_key"]));
    expect_invalid(browser.post(uri, request).await, "expired");

    // State written by an unknown version is refused.
    let ceremony = browser.start("/api/v1/auth/passkeys/login/start").await;
    sqlx::query(
        "UPDATE passkey_ceremonies SET state_json = '{\"version\":99}' WHERE token_hash = ?",
    )
    .bind(hash_secret(ceremony["ceremony_id"].as_str().unwrap()))
    .execute(pool)
    .await
    .unwrap();
    let request = finish(&ceremony, &authenticator.get(&ceremony["public_key"]));
    expect_invalid(browser.post(uri, request).await, "unknown version");

    delete_user(&fixture, id).await;
    fixture.finish().await;
}

#[tokio::test]
async fn parallel_requests_consume_a_ceremony_once() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let (id, _, authenticator) = passkey_account(&fixture, "parallel").await;
    let mut browser = Browser::new(&fixture);
    let ceremony = browser.start("/api/v1/auth/passkeys/login/start").await;
    let request = finish(&ceremony, &authenticator.get(&ceremony["public_key"]));
    let mut handles = Vec::new();
    for _ in 0..5 {
        let (mut browser, request) = (browser.clone(), request.clone());
        handles.push(tokio::spawn(async move {
            browser
                .post("/api/v1/auth/passkeys/login/finish", request)
                .await
                .0
        }));
    }
    let mut statuses = Vec::new();
    for handle in handles {
        statuses.push(handle.await.unwrap());
    }
    statuses.sort();
    assert_eq!(statuses[0], StatusCode::OK);
    assert!(
        statuses[1..]
            .iter()
            .all(|status| *status == StatusCode::BAD_REQUEST)
    );

    // Two registrations with the same address: one account, both answers alike.
    let email = unique_email("race");
    let mut handles = Vec::new();
    for _ in 0..2 {
        let mut browser = Browser::new(&fixture);
        let mut authenticator = SoftAuthenticator::new();
        let ceremony = browser.start_registration(&email).await;
        let request = finish(&ceremony, &authenticator.create(&ceremony["public_key"]));
        handles.push(tokio::spawn(async move {
            browser
                .post("/api/v1/auth/passkeys/register/finish", request)
                .await
        }));
    }
    for handle in handles {
        let (status, body) = handle.await.unwrap();
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let new_user = user_id(&fixture, &email).await.unwrap();
    let stored = db::stored_credentials(&fixture.state.inner.pool, new_user)
        .await
        .unwrap();
    assert_eq!(stored.len(), 1);
    delete_user(&fixture, new_user).await;
    delete_user(&fixture, id).await;
    fixture.finish().await;
}

#[tokio::test]
async fn sign_in_needs_matching_credential_handle_and_counter() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let (first, _, mut authenticator) = passkey_account(&fixture, "first").await;
    let (second, _, other) = passkey_account(&fixture, "second").await;
    let mut browser = Browser::new(&fixture);

    let own_handle = authenticator.user_handle.clone();
    for handle in [None, other.user_handle.clone(), Some(vec![0; 16])] {
        authenticator.user_handle = handle;
        let (status, _) = browser.login_with(&authenticator).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
    }
    authenticator.user_handle = own_handle;
    let mut unknown = SoftAuthenticator::new();
    unknown.user_handle = Some(vec![3; 16]);
    let (status, unknown_answer) = browser.login_with(&unknown).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    authenticator.counter = 5;
    assert_eq!(browser.login_with(&authenticator).await.0, StatusCode::OK);
    let mut browser = Browser::new(&fixture);
    let (status, answer) = browser.login_with(&authenticator).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(answer, unknown_answer, "the reason stays on the server");
    assert_eq!(
        events(&fixture, first).await,
        ["passkey_registered", "passkey_counter_anomaly"]
    );
    // One anomaly does not lock the account.
    authenticator.counter = 6;
    assert_eq!(browser.login_with(&authenticator).await.0, StatusCode::OK);

    delete_user(&fixture, first).await;
    delete_user(&fixture, second).await;
    fixture.finish().await;
}

#[tokio::test]
async fn existing_accounts_manage_their_passkeys() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let list = browser.passkeys().await;
    assert_eq!(list["passkeys"], json!([]));
    assert_eq!(list["other_sign_in_method"], true);
    assert_eq!(list["max_passkeys"], MAX_PASSKEYS_PER_ACCOUNT);

    let mut laptop = SoftAuthenticator::new();
    let ceremony = browser.start("/api/v1/me/passkeys/start").await;
    let mut request = finish(&ceremony, &laptop.create(&ceremony["public_key"]));
    request["name"] = json!("  Mein Laptop ");
    let (status, added) = browser
        .post("/api/v1/me/passkeys/finish", request.clone())
        .await;
    assert_eq!(status, StatusCode::CREATED, "{added}");
    assert_eq!(added["name"], "Mein Laptop");
    assert!(added["last_used_at"].is_null());
    let (status, repeated) = browser.post("/api/v1/me/passkeys/finish", request).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(repeated, added);

    // Known authenticators are excluded and all passkeys share one opaque handle.
    let ceremony = browser.start("/api/v1/me/passkeys/start").await;
    assert_eq!(
        ceremony["public_key"]["excludeCredentials"][0]["id"],
        encode(&laptop.credential_id)
    );
    let mut phone = SoftAuthenticator::new();
    let (status, _) = browser.add(&mut phone).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(laptop.user_handle, phone.user_handle);

    let id = added["id"].as_u64().unwrap();
    let uri = format!("/api/v1/me/passkeys/{id}");
    let (status, renamed) = browser
        .send("PATCH", &uri, Some(json!({"name": " Altes Notebook "})))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(renamed["name"], "Altes Notebook");
    let (status, body) = browser
        .send("PATCH", &uri, Some(json!({"name": "   "})))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["fields"]["name"].is_string());

    let mut signed_in = Browser::new(&fixture);
    assert_eq!(signed_in.login_with(&laptop).await.0, StatusCode::OK);
    for _ in 0..2 {
        assert_eq!(
            browser.send("DELETE", &uri, None).await.0,
            StatusCode::NO_CONTENT
        );
    }
    assert_eq!(
        signed_in.login_with(&laptop).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(signed_in.login_with(&phone).await.0, StatusCode::OK);
    assert_eq!(
        events(&fixture, fixture.owner).await,
        ["passkey_added", "passkey_added", "passkey_removed"]
    );
    fixture.finish().await;
}

#[tokio::test]
async fn passkeys_of_others_are_invisible() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let (victim, _, authenticator) = passkey_account(&fixture, "victim").await;
    let mut owner = Browser::new(&fixture);
    assert_eq!(owner.login_with(&authenticator).await.0, StatusCode::OK);
    let id = owner.passkeys().await["passkeys"][0]["id"]
        .as_u64()
        .unwrap();

    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let mut answers = Vec::new();
    for id in [id, u64::MAX / 4] {
        let uri = format!("/api/v1/me/passkeys/{id}");
        answers.push((
            browser
                .send("PATCH", &uri, Some(json!({"name": "Fremd"})))
                .await,
            browser.send("DELETE", &uri, None).await,
        ));
    }
    assert_eq!(
        answers[0], answers[1],
        "foreign and missing must look alike"
    );
    assert_eq!(answers[0].0.0, StatusCode::NOT_FOUND);
    assert_eq!(answers[0].1.0, StatusCode::NO_CONTENT);
    assert_eq!(
        owner.passkeys().await["passkeys"].as_array().unwrap().len(),
        1
    );

    // A credential of another account can neither be added nor used to confirm an action.
    let mut foreign = SoftAuthenticator::new();
    let (status, _) = browser.add(&mut foreign).await;
    assert_eq!(status, StatusCode::CREATED);
    let ceremony = browser.start("/api/v1/auth/reauth/passkey/start").await;
    let (status, _) = browser
        .post(
            "/api/v1/auth/reauth/passkey/finish",
            finish(&ceremony, &authenticator.get(&ceremony["public_key"])),
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let mut stolen = SoftAuthenticator::new();
    stolen
        .credential_id
        .clone_from(&authenticator.credential_id);
    let (status, body) = browser.add(&mut stolen).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "PASSKEY_REJECTED");

    delete_user(&fixture, victim).await;
    fixture.finish().await;
}

/// The page explains these cases, so each needs its own code.
#[tokio::test]
async fn rejected_passkeys_name_the_reason() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let (id, _, mut authenticator) = passkey_account(&fixture, "reason").await;
    let mut browser = Browser::new(&fixture);
    assert_eq!(browser.login_with(&authenticator).await.0, StatusCode::OK);

    let mut temporary = SoftAuthenticator::new();
    temporary.discoverable = Some(false);
    let (status, body) = browser.add(&mut temporary).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "PASSKEY_NOT_DISCOVERABLE");

    let mut unverified = SoftAuthenticator::new();
    unverified.flags = USER_PRESENT;
    let (status, body) = browser.add(&mut unverified).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "PASSKEY_USER_NOT_VERIFIED");

    // An authenticator that ignores the list of excluded credentials.
    let (status, body) = browser.add(&mut authenticator).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "PASSKEY_ALREADY_REGISTERED");
    assert_eq!(
        browser.passkeys().await["passkeys"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    // A new account cannot claim it either, and is not told whose it is.
    let email = unique_email("claim");
    let mut claimant = SoftAuthenticator::new();
    claimant
        .credential_id
        .clone_from(&authenticator.credential_id);
    let mut visitor = Browser::new(&fixture);
    let ceremony = visitor.start_registration(&email).await;
    let (status, body) = visitor
        .post(
            "/api/v1/auth/passkeys/register/finish",
            finish(&ceremony, &claimant.create(&ceremony["public_key"])),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "PASSKEY_REJECTED");
    assert_eq!(user_id(&fixture, &email).await, None);
    assert_eq!(browser.login_with(&authenticator).await.0, StatusCode::OK);

    // A recovery may use the same passkey, but only to replace the stored one.
    let token = issue_recovery(&fixture, id).await;
    for (remove_existing, expected) in [(false, StatusCode::CONFLICT), (true, StatusCode::OK)] {
        let (_, ceremony) = visitor
            .post(
                "/api/v1/auth/passkeys/recovery/start",
                json!({"token": token}),
            )
            .await;
        let mut request = finish(&ceremony, &authenticator.create(&ceremony["public_key"]));
        request["remove_existing"] = json!(remove_existing);
        let (status, body) = visitor
            .post("/api/v1/auth/passkeys/recovery/finish", request)
            .await;
        assert_eq!(status, expected, "{body}");
    }
    assert_eq!(visitor.login_with(&authenticator).await.0, StatusCode::OK);

    delete_user(&fixture, id).await;
    fixture.finish().await;
}

#[tokio::test]
async fn management_requires_sign_in_and_recent_confirmation() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let mut anonymous = Browser::new(&fixture);
    for (method, uri) in [
        ("GET", "/api/v1/me/passkeys"),
        ("POST", "/api/v1/me/passkeys/start"),
        ("DELETE", "/api/v1/me/passkeys/1"),
        ("POST", "/api/v1/me/sessions/revoke-others"),
        ("POST", "/api/v1/auth/reauth/passkey/start"),
    ] {
        let (status, _) = anonymous.send(method, uri, None).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{method} {uri}");
    }

    let (id, _, mut authenticator) = passkey_account(&fixture, "recent").await;
    let mut browser = Browser::new(&fixture);
    assert_eq!(browser.login_with(&authenticator).await.0, StatusCode::OK);
    browser.make_session_stale(id).await;
    for (method, uri) in [
        ("POST", "/api/v1/me/passkeys/start"),
        ("DELETE", "/api/v1/me/passkeys/1"),
    ] {
        let (status, body) = browser.send(method, uri, None).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["code"], "RECENT_AUTH_REQUIRED");
    }
    for uri in [
        "/api/v1/me/account-deletion/options",
        "/api/v1/me/reauthentication/options",
    ] {
        let (_, options) = browser.send("GET", uri, None).await;
        assert_eq!(options["passkey"], true, "{uri}");
        assert_eq!(options["password"], false, "{uri}");
        assert_eq!(options["recent_authentication"], false, "{uri}");
    }

    // Some security keys omit the handle if the server names the credential.
    authenticator.user_handle = None;
    let ceremony = browser.start("/api/v1/auth/reauth/passkey/start").await;
    assert_eq!(
        ceremony["public_key"]["allowCredentials"][0]["id"],
        encode(&authenticator.credential_id)
    );
    let (status, body) = browser
        .post(
            "/api/v1/auth/reauth/passkey/finish",
            finish(&ceremony, &authenticator.get(&ceremony["public_key"])),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    browser.start("/api/v1/me/passkeys/start").await;

    let email = with_password(&fixture, fixture.owner).await;
    let mut without_passkey = Browser::new(&fixture);
    without_passkey.login_with_password(&email).await;
    let (status, body) = without_passkey
        .send("POST", "/api/v1/auth/reauth/passkey/start", None)
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "REAUTH_METHOD_UNAVAILABLE");

    delete_user(&fixture, id).await;
    fixture.finish().await;
}

#[tokio::test]
async fn an_ended_session_cannot_finish_its_ceremonies() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let mut other = Browser::new(&fixture);
    other.login_with_password(&email).await;
    let mut authenticator = SoftAuthenticator::new();
    let ceremony = browser.start("/api/v1/me/passkeys/start").await;
    let request = finish(&ceremony, &authenticator.create(&ceremony["public_key"]));

    let (status, body) = other
        .send("POST", "/api/v1/me/sessions/revoke-others", None)
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(other.is_signed_in().await);
    assert!(!browser.is_signed_in().await);
    let refreshed = browser.send("POST", "/api/v1/auth/refresh", None).await;
    assert_eq!(refreshed.0, StatusCode::UNAUTHORIZED);
    assert_eq!(
        other.send("POST", "/api/v1/auth/refresh", None).await.0,
        StatusCode::OK
    );

    // Even a new session of the same browser does not continue the old ceremony.
    browser.login_with_password(&email).await;
    let (status, body) = browser.post("/api/v1/me/passkeys/finish", request).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "PASSKEY_CEREMONY_INVALID");
    assert_eq!(events(&fixture, fixture.owner).await, ["sessions_revoked"]);
    fixture.finish().await;
}

#[tokio::test]
async fn a_password_reset_ends_every_session_at_once() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let email = with_password(&fixture, fixture.owner).await;
    let mut intruder = Browser::new(&fixture);
    intruder.login_with_password(&email).await;
    let mut authenticator = SoftAuthenticator::new();
    let ceremony = intruder.start("/api/v1/me/passkeys/start").await;
    let request = finish(&ceremony, &authenticator.create(&ceremony["public_key"]));

    let token = random_urlsafe_token();
    let now = Utc::now().naive_utc();
    crate::db::password_reset_tokens::replace_active_token(
        &fixture.state.inner.pool,
        fixture.owner,
        &hash_secret(&token),
        now,
        now + Duration::hours(1),
    )
    .await
    .unwrap();
    let password = "Quartz-Meadow-58-Lantern!";
    let mut owner = Browser::new(&fixture);
    let (status, body) = owner
        .post(
            "/api/v1/auth/password-reset/confirm",
            json!({"token": token, "password": password, "password_confirmation": password}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // The unexpired access token neither renews itself nor adds a passkey.
    assert!(!intruder.is_signed_in().await);
    let (status, _) = intruder
        .send("POST", "/api/v1/me/sessions/revoke-others", None)
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = intruder.post("/api/v1/me/passkeys/finish", request).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let pending: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM passkey_ceremonies WHERE user_id = ?")
            .bind(fixture.owner)
            .fetch_one(&fixture.state.inner.pool)
            .await
            .unwrap();
    assert_eq!(pending, 0);
    fixture.finish().await;
}

/// Requests that were already accepted while another request ended all sessions.
#[tokio::test]
async fn a_session_that_ended_meanwhile_is_not_renewed() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let pool = &fixture.state.inner.pool;
    let outdated = AuthUser {
        user_id: fixture.owner,
        display_name: "Outdated".to_string(),
        role: "user".to_string(),
        auth_time: 0,
        session_version: 0,
    };
    let renewed = passkeys::revoke_all_sessions(&fixture.state.inner, "client", &outdated)
        .await
        .unwrap();
    assert_eq!(renewed.session_version, 1);
    assert!(matches!(
        passkeys::revoke_all_sessions(&fixture.state.inner, "client", &outdated).await,
        Err(AppError::Unauthorized(_))
    ));

    let now = Utc::now().naive_utc();
    for (version, expected) in [(0, false), (1, true)] {
        let stored = crate::db::refresh_tokens::store_refresh_token(
            pool,
            fixture.owner,
            version,
            &hash_secret(&random_urlsafe_token()),
            now + Duration::hours(1),
            now,
        )
        .await
        .unwrap();
        assert_eq!(stored, expected, "version {version}");
    }
    fixture.finish().await;
}

#[tokio::test]
async fn ending_other_sessions_keeps_the_age_of_the_credential_check() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    browser.make_session_stale(fixture.owner).await;
    let (status, _) = browser
        .send("POST", "/api/v1/me/sessions/revoke-others", None)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(browser.is_signed_in().await);
    let (status, body) = browser
        .send("POST", "/api/v1/me/passkeys/start", None)
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "RECENT_AUTH_REQUIRED");
    fixture.finish().await;
}

#[tokio::test]
async fn the_last_sign_in_method_is_protected() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let (id, _, authenticator) = passkey_account(&fixture, "last").await;
    // A linked provider that is switched off on this server does not count.
    sqlx::query(
        "INSERT INTO oauth_identities (user_id, provider, provider_subject) VALUES (?, 'google', ?)",
    )
    .bind(id)
    .bind(crate::services::data_transfer::random_id())
    .execute(&fixture.state.inner.pool)
    .await
    .unwrap();
    let mut browser = Browser::new(&fixture);
    assert_eq!(browser.login_with(&authenticator).await.0, StatusCode::OK);
    let list = browser.passkeys().await;
    assert_eq!(list["other_sign_in_method"], false);
    let first = list["passkeys"][0]["id"].as_u64().unwrap();
    let (status, body) = browser
        .send("DELETE", &format!("/api/v1/me/passkeys/{first}"), None)
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "LAST_SIGN_IN_METHOD");

    // Removing both at the same time leaves one of them.
    let (_, second) = browser.add(&mut SoftAuthenticator::new()).await;
    let mut handles = Vec::new();
    for passkey in [first, second["id"].as_u64().unwrap()] {
        let mut browser = browser.clone();
        handles.push(tokio::spawn(async move {
            browser
                .send("DELETE", &format!("/api/v1/me/passkeys/{passkey}"), None)
                .await
                .0
        }));
    }
    let mut statuses = Vec::new();
    for handle in handles {
        statuses.push(handle.await.unwrap());
    }
    statuses.sort();
    assert_eq!(statuses, [StatusCode::NO_CONTENT, StatusCode::CONFLICT]);
    assert_eq!(
        browser.passkeys().await["passkeys"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    delete_user(&fixture, id).await;
    fixture.finish().await;
}

#[tokio::test]
async fn the_number_of_passkeys_is_limited() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let pool = &fixture.state.inner.pool;
    let email = with_password(&fixture, fixture.owner).await;
    let mut browser = Browser::new(&fixture);
    browser.login_with_password(&email).await;
    let ceremony = browser.start("/api/v1/me/passkeys/start").await;
    let mut transaction = pool.begin().await.unwrap();
    for index in 0..MAX_PASSKEYS_PER_ACCOUNT {
        let mut credential_id = vec![0; 32];
        rand::RngExt::fill(&mut rand::rng(), credential_id.as_mut_slice());
        db::insert_credential(
            &mut transaction,
            fixture.owner,
            &credential_id,
            "{}",
            &format!("Passkey {index}"),
            Utc::now().naive_utc(),
        )
        .await
        .unwrap();
    }
    transaction.commit().await.unwrap();
    let (status, body) = browser
        .send("POST", "/api/v1/me/passkeys/start", None)
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "PASSKEY_LIMIT_REACHED");
    let mut authenticator = SoftAuthenticator::new();
    let (status, body) = browser
        .post(
            "/api/v1/me/passkeys/finish",
            finish(&ceremony, &authenticator.create(&ceremony["public_key"])),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "PASSKEY_LIMIT_REACHED");
    fixture.finish().await;
}

#[tokio::test]
async fn accounts_scheduled_for_deletion_only_get_the_way_back() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let (id, _, authenticator) = passkey_account(&fixture, "deletion").await;
    let mut browser = Browser::new(&fixture);
    assert_eq!(browser.login_with(&authenticator).await.0, StatusCode::OK);
    issue_recovery(&fixture, id).await;
    let (status, body) = browser
        .post(
            "/api/v1/me/account-deletion",
            json!({"confirmation": crate::models::account_erasure::ACCOUNT_DELETION_CONFIRMATION}),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    let leftovers: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM passkey_recovery_tokens WHERE user_id = ?")
            .bind(id)
            .fetch_one(&fixture.state.inner.pool)
            .await
            .unwrap();
    assert_eq!(leftovers, 0);

    let mut browser = Browser::new(&fixture);
    let (status, body) = browser.login_with(&authenticator).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["account_state"], "pending_deletion");
    assert!(!browser.cookies.contains_key("access_token"));
    let (status, _) = browser
        .send("DELETE", "/api/v1/me/account-deletion", None)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(browser.is_signed_in().await);

    delete_user(&fixture, id).await;
    fixture.finish().await;
}

#[tokio::test]
async fn a_recovery_link_replaces_lost_passkeys_once() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let (id, _, lost) = passkey_account(&fixture, "recovery").await;
    let mut old_session = Browser::new(&fixture);
    assert_eq!(old_session.login_with(&lost).await.0, StatusCode::OK);
    let outdated = issue_recovery(&fixture, id).await;
    let token = issue_recovery(&fixture, id).await;

    let start = "/api/v1/auth/passkeys/recovery/start";
    let mut browser = Browser::new(&fixture);
    for invalid in [outdated.as_str(), &"x".repeat(43)] {
        let (status, body) = browser.post(start, json!({"token": invalid})).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["code"], "PASSKEY_RECOVERY_INVALID");
    }
    let (status, _) = browser.post(start, json!({"token": "short"})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Cancelling in the browser keeps the link usable.
    let (status, _) = browser.post(start, json!({"token": token})).await;
    assert_eq!(status, StatusCode::OK);
    let (_, second) = browser.post(start, json!({"token": token})).await;
    let (_, third) = browser.post(start, json!({"token": token})).await;
    let mut replacement = SoftAuthenticator::new();
    let mut request = finish(&second, &replacement.create(&second["public_key"]));
    request["remove_existing"] = json!(true);
    for _ in 0..2 {
        let (status, body) = browser
            .post("/api/v1/auth/passkeys/recovery/finish", request.clone())
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    assert!(
        !browser.cookies.contains_key("access_token"),
        "a fresh sign-in is required"
    );
    assert!(!old_session.is_signed_in().await);
    assert_eq!(browser.login_with(&lost).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(browser.login_with(&replacement).await.0, StatusCode::OK);

    // The device may replace a broken passkey: nothing is excluded.
    assert!(
        second["public_key"]["excludeCredentials"]
            .as_array()
            .is_none_or(Vec::is_empty)
    );

    // Neither the link nor another ceremony started with it works again.
    let (status, _) = browser.post(start, json!({"token": token})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let mut late = finish(
        &third,
        &SoftAuthenticator::new().create(&third["public_key"]),
    );
    late["remove_existing"] = json!(false);
    let (status, _) = browser
        .post("/api/v1/auth/passkeys/recovery/finish", late)
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        events(&fixture, id).await,
        [
            "passkey_registered",
            "recovery_requested",
            "recovery_requested",
            "recovered_with_passkey"
        ]
    );
    delete_user(&fixture, id).await;
    fixture.finish().await;
}

#[tokio::test]
async fn recovery_can_set_a_password_and_keep_passkeys() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let (id, email, authenticator) = passkey_account(&fixture, "password").await;
    let token = issue_recovery(&fixture, id).await;
    let mut browser = Browser::new(&fixture);
    let uri = "/api/v1/auth/passkeys/recovery/password";
    let input = |password: &str, confirmation: &str| {
        json!({
            "token": token,
            "password": password,
            "password_confirmation": confirmation,
            "remove_existing": false,
        })
    };
    let mistyped = format!("{PASSWORD}?");
    let (status, body) = browser.post(uri, input(PASSWORD, &mistyped)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["fields"]["password_confirmation"].is_string());
    let (status, body) = browser.post(uri, input("password", "password")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["fields"]["password"].is_string());
    let (status, body) = browser.post(uri, input(PASSWORD, PASSWORD)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = browser.post(uri, input(PASSWORD, PASSWORD)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "PASSKEY_RECOVERY_INVALID");

    browser.login_with_password(&email).await;
    assert_eq!(browser.login_with(&authenticator).await.0, StatusCode::OK);
    assert_eq!(browser.passkeys().await["other_sign_in_method"], true);
    delete_user(&fixture, id).await;
    fixture.finish().await;
}

#[tokio::test]
async fn recovery_is_requested_without_revealing_the_account_type() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let pool = &fixture.state.inner.pool;
    let (id, email, _) = passkey_account(&fixture, "request").await;
    let mut browser = Browser::new(&fixture);
    let mut answers = Vec::new();
    for address in [email, unique_email("nobody")] {
        answers.push(
            browser
                .post(
                    "/api/v1/auth/password-reset/request",
                    json!({"email": address}),
                )
                .await,
        );
    }
    assert_eq!(answers[0].0, StatusCode::OK);
    assert_eq!(answers[0], answers[1]);
    // The link is created in the background.
    tokio::time::timeout(std::time::Duration::from_secs(20), async {
        loop {
            let issued: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM passkey_recovery_tokens WHERE user_id = ?",
            )
            .bind(id)
            .fetch_one(pool)
            .await
            .unwrap();
            if issued == 1 {
                break;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("a recovery link must be issued");

    // Accounts without passkeys, with a password or without a verified address get no such link.
    with_password(&fixture, fixture.owner).await;
    for user in [fixture.owner, fixture.other] {
        let user = crate::db::users::find_user_by_id(pool, user)
            .await
            .unwrap()
            .unwrap();
        let token =
            crate::services::passkeys::issue_recovery_token(&fixture.state.inner, &user, "test")
                .await
                .unwrap();
        assert!(token.is_none());
    }
    delete_user(&fixture, id).await;
    fixture.finish().await;
}

#[tokio::test]
async fn expired_data_is_removed() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let pool = &fixture.state.inner.pool;
    let now = Utc::now().naive_utc();
    let old = now - Duration::days(181);
    let token = |label: &str| hash_secret(&format!("{label}-{}", fixture.slug));
    for (label, expires_at) in [
        ("old", now - Duration::seconds(1)),
        ("new", now + Duration::hours(1)),
    ] {
        let hash = token(label);
        db::insert_ceremony(
            pool,
            &db::NewCeremony {
                token_hash: &hash,
                binding_hash: &hash,
                kind: db::CeremonyKind::Login,
                user_id: None,
                session_version: None,
                recovery_token_id: None,
                state_json: "{}",
                created_at: now,
                expires_at,
            },
        )
        .await
        .unwrap();
    }
    db::replace_recovery_token(pool, fixture.owner, &token("old"), old, old)
        .await
        .unwrap();
    for (action, at) in [("old_event", old), ("new_event", now)] {
        db::insert_event(pool, fixture.owner, action, "fingerprint", at)
            .await
            .unwrap();
    }
    db::delete_expired(pool, now, now - Duration::days(180))
        .await
        .unwrap();
    let ceremonies: Vec<String> =
        sqlx::query_scalar("SELECT token_hash FROM passkey_ceremonies WHERE token_hash IN (?, ?)")
            .bind(token("old"))
            .bind(token("new"))
            .fetch_all(pool)
            .await
            .unwrap();
    assert_eq!(ceremonies, [token("new")]);
    let tokens: Vec<NaiveDateTime> =
        sqlx::query_scalar("SELECT expires_at FROM passkey_recovery_tokens WHERE user_id = ?")
            .bind(fixture.owner)
            .fetch_all(pool)
            .await
            .unwrap();
    assert_eq!(tokens.len(), 0);
    assert_eq!(events(&fixture, fixture.owner).await, ["new_event"]);
    fixture.finish().await;
}

#[tokio::test]
async fn servers_without_a_relying_party_keep_the_other_methods() {
    let Some(mut fixture) = fixture().await else {
        return;
    };
    let (id, _, authenticator) = passkey_account(&fixture, "disabled").await;
    let token = issue_recovery(&fixture, id).await;
    // Mails are sent in the background and may still hold the state for a moment.
    tokio::time::timeout(std::time::Duration::from_secs(20), async {
        while std::sync::Arc::get_mut(&mut fixture.state.inner).is_none() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    std::sync::Arc::get_mut(&mut fixture.state.inner)
        .unwrap()
        .passkeys = None;

    let mut browser = Browser::new(&fixture);
    let (_, options) = browser.send("GET", "/api/v1/auth/options", None).await;
    assert_eq!(options["passkeys"], false);
    for (uri, body) in [
        ("/api/v1/auth/passkeys/login/start", None),
        (
            "/api/v1/auth/passkeys/register/start",
            Some(registration_input("neu@example.test")),
        ),
        (
            "/api/v1/auth/passkeys/recovery/start",
            Some(json!({"token": token})),
        ),
        (
            "/api/v1/auth/passkeys/login/finish",
            Some(finish(
                &json!({"ceremony_id": "x"}),
                &authenticator.get(&json!({"challenge": "AAAA"})),
            )),
        ),
    ] {
        let (status, body) = browser.send("POST", uri, body).await;
        assert_eq!(status, StatusCode::CONFLICT, "{uri}");
        assert_eq!(body["code"], "PASSKEYS_UNAVAILABLE");
    }
    // The password path of the recovery link does not depend on passkeys.
    let (status, body) = browser
        .post(
            "/api/v1/auth/passkeys/recovery/password",
            json!({
                "token": token,
                "password": PASSWORD,
                "password_confirmation": PASSWORD,
                "remove_existing": true,
            }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    delete_user(&fixture, id).await;
    fixture.finish().await;
}

#[tokio::test]
async fn passkey_requests_are_rate_limited_and_same_origin() {
    if std::env::var("DATABASE_URL").is_err() {
        return;
    }
    let fixture = Fixture::new().await;
    let mut browser = Browser::new(&fixture);
    let limit = RateLimitConfig::default().passkey_register.max_requests;
    for _ in 0..limit {
        browser.start_registration("limit@example.test").await;
    }
    let (status, body) = browser
        .post(
            "/api/v1/auth/passkeys/register/start",
            registration_input("limit@example.test"),
        )
        .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["code"], "RATE_LIMITED");

    let response = crate::api::application(fixture.state.clone(), false)
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/passkeys/login/start")
                .header(header::ORIGIN, "https://evil.example")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert!(response.headers().get(header::SET_COOKIE).is_none());

    let response = crate::api::application(fixture.state.clone(), false)
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/passkeys/login/start")
                .header(header::ORIGIN, "http://localhost")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let cookie = response.headers()[header::SET_COOKIE].to_str().unwrap();
    for attribute in [
        "passkey_ceremony=",
        "HttpOnly",
        "SameSite=Strict",
        "Path=/api/v1",
    ] {
        assert!(cookie.contains(attribute), "{cookie}");
    }
    fixture.finish().await;
}

#[tokio::test]
async fn cross_origin_reads_follow_the_same_allowlist_as_writes() {
    let Some(mut fixture) = fixture().await else {
        return;
    };
    let allowed_origin = async |fixture: &Fixture, origin: &str| {
        crate::api::application(fixture.state.clone(), false)
            .oneshot(
                Request::builder()
                    .uri("/api/v1/auth/options")
                    .header(header::ORIGIN, origin)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap()
            .headers()
            .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
            .map(|value| value.to_str().unwrap().to_string())
    };
    let development = "http://localhost:5173";
    assert_eq!(
        allowed_origin(&fixture, development).await.as_deref(),
        Some(development)
    );
    let state = std::sync::Arc::get_mut(&mut fixture.state.inner).unwrap();
    state.cookie_secure = true;
    state.app_base_url = "https://lilly.test".to_string();
    assert!(allowed_origin(&fixture, development).await.is_none());
    assert_eq!(
        allowed_origin(&fixture, "https://lilly.test")
            .await
            .as_deref(),
        Some("https://lilly.test")
    );
    fixture.finish().await;
}
