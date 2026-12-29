//! Feedback from the HTTP request to the mail server (UX-002).

use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use chrono::{Duration, Utc};
use serde_json::{Value, json};
use sqlx::MySqlPool;
use tower::ServiceExt;
use webauthn_rs::prelude::Uuid;

use super::feedback::{cleanup, deliver_due};
use super::passkey_tests::{Browser, fixture, with_password};
use super::smtp_test_support::{MailServer, ReceivedMail};
use super::transfer_tests::Fixture;
use crate::config::{RateLimitConfig, RateLimitRule};
use crate::models::admin_warning::SetupWarning;
use crate::services::rate_limit::RequestSecurity;
use crate::services::transaction_retry::retry_transaction;

const FEEDBACK: &str = "/api/v1/feedback";

struct Setup {
    fixture: Fixture,
    server: MailServer,
    /// Addresses of two administrators of this test. The shared database may contain more.
    admins: [String; 2],
}

impl Setup {
    async fn new() -> Option<Self> {
        let mut fixture = fixture().await?;
        let (server, email_service) = MailServer::start().await;
        let state = Arc::get_mut(&mut fixture.state.inner).unwrap();
        state.email_service = email_service;
        state.setup_warnings = vec![SetupWarning::ImprintMissing, SetupWarning::PasskeysDisabled];
        sqlx::query("UPDATE users SET role = 'admin' WHERE id = ?")
            .bind(fixture.other)
            .execute(&fixture.state.inner.pool)
            .await
            .unwrap();
        let admins = [
            email_of(&fixture, fixture.admin).await,
            email_of(&fixture, fixture.other).await,
        ];
        Some(Self {
            fixture,
            server,
            admins,
        })
    }

    fn pool(&self) -> &MySqlPool {
        &self.fixture.state.inner.pool
    }

    /// Wait until the background task handled all mails of the submission.
    async fn settle(&self, key: &str) {
        for _ in 0..200 {
            let running: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM feedback_deliveries d JOIN feedback_submissions s \
                 ON s.id = d.submission_id WHERE s.submission_key = ? \
                 AND d.status = 'pending' AND d.failure IS NULL",
            )
            .bind(key)
            .fetch_one(self.pool())
            .await
            .unwrap();
            if running == 0 {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        panic!("the feedback mails were not handled in time");
    }

    async fn submission(&self, key: &str) -> Option<(u32, Option<String>, Option<u32>)> {
        sqlx::query_as(
            "SELECT id, message, user_id FROM feedback_submissions WHERE submission_key = ?",
        )
        .bind(key)
        .fetch_optional(self.pool())
        .await
        .unwrap()
    }

    /// State of the mail to one recipient: ID, status, attempts and kind of failure.
    async fn delivery(&self, key: &str, recipient: u32) -> (u32, String, u32, Option<String>) {
        sqlx::query_as(
            "SELECT d.id, CAST(d.status AS CHAR), d.attempts, d.failure FROM feedback_deliveries d \
             JOIN feedback_submissions s ON s.id = d.submission_id \
             WHERE s.submission_key = ? AND d.recipient_id = ?",
        )
        .bind(key)
        .bind(recipient)
        .fetch_one(self.pool())
        .await
        .unwrap()
    }

    /// Forget the mails to administrators of other tests, whose accounts can end at any time.
    async fn keep_own_deliveries(&self, submission: u32) {
        retry_transaction("delete foreign test mails", || async {
            sqlx::query(
                "DELETE FROM feedback_deliveries WHERE submission_id = ? \
                 AND recipient_id NOT IN (?, ?)",
            )
            .bind(submission)
            .bind(self.fixture.admin)
            .bind(self.fixture.other)
            .execute(self.pool())
            .await?;
            Ok(())
        })
        .await
        .unwrap();
    }

    async fn finish(self, keys: &[&str]) {
        for key in keys {
            retry_transaction("delete test feedback", || async {
                sqlx::query("DELETE FROM feedback_submissions WHERE submission_key = ?")
                    .bind(key)
                    .execute(self.pool())
                    .await?;
                Ok(())
            })
            .await
            .unwrap();
        }
        self.fixture.finish().await;
    }
}

async fn email_of(fixture: &Fixture, user: u32) -> String {
    sqlx::query_scalar("SELECT email FROM users WHERE id = ?")
        .bind(user)
        .fetch_one(&fixture.state.inner.pool)
        .await
        .unwrap()
}

fn key() -> String {
    Uuid::new_v4().hyphenated().to_string()
}

fn request(key: &str, extra: Value) -> Value {
    let mut request = json!({"submission_id": key, "message": "Die Suche ist toll"});
    if let (Some(request), Value::Object(extra)) = (request.as_object_mut(), extra) {
        request.extend(extra);
    }
    request
}

/// Header lines and the decoded text of both formats.
fn parts(mail: &ReceivedMail) -> (String, String) {
    let (headers, body) = mail.raw.split_once("\n\n").unwrap();
    let mut bytes = Vec::new();
    let mut rest = body.replace("=\n", "").into_bytes().into_iter();
    while let Some(byte) = rest.next() {
        if byte == b'=' {
            let code = [rest.next().unwrap(), rest.next().unwrap()];
            match u8::from_str_radix(std::str::from_utf8(&code).unwrap(), 16) {
                Ok(decoded) => bytes.push(decoded),
                Err(_) => bytes.extend([b'=', code[0], code[1]]),
            }
        } else {
            bytes.push(byte);
        }
    }
    (
        headers.to_string(),
        String::from_utf8_lossy(&bytes).into_owned(),
    )
}

#[tokio::test]
async fn guests_reach_every_active_administrator_in_a_separate_mail() {
    let Some(setup) = Setup::new().await else {
        return;
    };
    let pool = setup.pool();
    let mut excluded = Vec::new();
    for (label, state, verified) in [
        ("deleted", "pending_deletion", true),
        ("new", "active", false),
    ] {
        let email = format!("feedback-{label}-{}@example.test", key());
        sqlx::query("INSERT INTO users (email, display_name, role, account_state, email_verified) VALUES (?, 'Admin', 'admin', ?, ?)")
            .bind(&email).bind(state).bind(verified).execute(pool).await.unwrap();
        excluded.push(email);
    }
    let key = key();
    let message =
        "Größe <script>alert(1)</script> & \"mehr\"\r\nBcc: victim@example.test\u{0} Ende";
    let body = request(
        &key,
        json!({
            "message": message,
            "category": "bug",
            "route": "/series/[slug]",
            "app_version": "1.0.0a",
            "contact_email": " Guest@Example.test "
        }),
    );
    let mut guest = Browser::new(&setup.fixture);
    let (status, answer) = guest.post(FEEDBACK, body.clone()).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{answer}");
    assert_eq!(answer, json!({"message": "Feedback accepted"}));
    setup.settle(&key).await;

    let mut message_ids = Vec::new();
    for (admin, other) in [(0, 1), (1, 0)] {
        let mails = setup.server.mails_to(&setup.admins[admin]);
        assert_eq!(mails.len(), 1);
        assert_eq!(mails[0].recipients.len(), 1);
        let (headers, text) = parts(&mails[0]);
        assert!(!mails[0].raw.contains(&setup.admins[other]));
        assert!(headers.contains("Subject: LILLY-Feedback: Fehler"));
        assert!(headers.contains("Reply-To: guest@example.test"));
        assert!(
            !headers
                .lines()
                .any(|line| line.to_lowercase().starts_with("bcc"))
        );
        assert!(headers.contains("multipart/alternative"));
        assert!(text.contains("Größe <script>alert(1)</script> & \"mehr\""));
        assert!(
            text.contains("Größe &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;mehr&quot;")
        );
        assert!(text.contains("Bcc: victim@example.test Ende"));
        for fact in [
            "Kategorie: Fehler",
            "Bereich: /series/[slug]",
            "App-Version: 1.0.0a",
            "Angemeldet: nein",
            "Antwort: guest@example.test",
        ] {
            assert!(text.contains(fact), "{fact}");
        }
        message_ids.extend(
            headers
                .lines()
                .find(|line| line.starts_with("Message-ID: <feedback-"))
                .map(str::to_string),
        );
    }
    message_ids.dedup();
    assert_eq!(message_ids.len(), 2);
    for email in &excluded {
        assert!(setup.server.mails_to(email).is_empty());
    }

    // The content is not kept longer than necessary, and a repetition sends nothing twice.
    let (submission, _, _) = setup.submission(&key).await.unwrap();
    setup.keep_own_deliveries(submission).await;
    let state = &setup.fixture.state.inner;
    cleanup(state, Utc::now().naive_utc()).await.unwrap();
    let (_, stored, user) = setup.submission(&key).await.unwrap();
    assert_eq!((stored, user), (None, None));
    assert_eq!(guest.post(FEEDBACK, body).await.0, StatusCode::ACCEPTED);
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    assert_eq!(setup.server.mails_to(&setup.admins[0]).len(), 1);
    for email in excluded {
        sqlx::query("DELETE FROM users WHERE email = ?")
            .bind(email)
            .execute(pool)
            .await
            .unwrap();
    }
    setup.finish(&[&key]).await;
}

#[tokio::test]
async fn signed_in_people_decide_about_their_address() {
    let Some(setup) = Setup::new().await else {
        return;
    };
    let email = with_password(&setup.fixture, setup.fixture.owner).await;
    let mut browser = Browser::new(&setup.fixture);
    browser.login_with_password(&email).await;
    let keys = [key(), key(), key()];

    let (status, _) = browser.post(FEEDBACK, request(&keys[0], json!({}))).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    setup.settle(&keys[0]).await;
    let mails = setup.server.mails_to(&setup.admins[0]);
    let (headers, text) = parts(&mails[0]);
    assert!(headers.contains("Subject: LILLY-Feedback\n"));
    assert!(!headers.contains("Reply-To"));
    assert!(text.contains("Angemeldet: ja"));
    assert!(text.contains("Antwort: nicht gewünscht"));
    assert!(!mails[0].raw.contains(&email));

    let (status, _) = browser
        .post(
            FEEDBACK,
            request(
                &keys[1],
                json!({"reply_to_account": true, "category": "idea"}),
            ),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    setup.settle(&keys[1]).await;
    let mails = setup.server.mails_to(&setup.admins[0]);
    let (headers, _) = parts(&mails[1]);
    assert!(headers.contains(&format!("Reply-To: {email}")), "{headers}");

    let (status, body) = browser
        .post(
            FEEDBACK,
            request(&keys[2], json!({"contact_email": "other@example.test"})),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["fields"]["contact_email"].is_string());
    let mut signed_out = Browser::new(&setup.fixture);
    let (status, body) = signed_out
        .post(
            FEEDBACK,
            request(&keys[2], json!({"reply_to_account": true})),
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["code"], "SESSION_REQUIRED");
    assert!(setup.submission(&keys[2]).await.is_none());
    setup.finish(&[&keys[0], &keys[1]]).await;
}

#[tokio::test]
async fn failed_mails_are_repeated_without_duplicates_and_visible_to_administrators() {
    let Some(setup) = Setup::new().await else {
        return;
    };
    let pool = setup.pool();
    let state = &setup.fixture.state.inner;
    let [busy, unknown] = &setup.admins;
    setup.server.refuse(busy, "450 Mailbox busy");
    setup.server.refuse(unknown, "550 No such user");
    let key = key();
    let mut guest = Browser::new(&setup.fixture);
    let (status, answer) = guest.post(FEEDBACK, request(&key, json!({}))).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(answer, json!({"message": "Feedback accepted"}));
    setup.settle(&key).await;
    let (submission, stored, _) = setup.submission(&key).await.unwrap();
    assert!(stored.is_some(), "unsent content must be kept");
    setup.keep_own_deliveries(submission).await;

    let (_, status, attempts, failure) = setup.delivery(&key, setup.fixture.admin).await;
    assert_eq!((status.as_str(), attempts), ("pending", 1));
    assert_eq!(failure.as_deref(), Some("unreachable"));
    let (rejected, status, _, failure) = setup.delivery(&key, setup.fixture.other).await;
    assert_eq!(status, "failed");
    assert_eq!(failure.as_deref(), Some("rejected"));

    // Not before the waiting time is over, then once, even with two workers.
    setup.server.accept_everyone();
    let now = Utc::now().naive_utc();
    deliver_due(state, Some(submission), now).await.unwrap();
    assert!(setup.server.mails_to(busy).is_empty());
    let later = now + Duration::minutes(2);
    let (first, second) = tokio::join!(
        deliver_due(state, Some(submission), later),
        deliver_due(state, Some(submission), later)
    );
    first.unwrap();
    second.unwrap();
    assert_eq!(setup.server.mails_to(busy).len(), 1);
    assert!(setup.server.mails_to(unknown).is_empty());

    let failed = crate::db::feedback::failed_deliveries(pool, 100)
        .await
        .unwrap();
    let entry = failed.iter().find(|entry| entry.id == rejected).unwrap();
    assert!(entry.retryable);
    let retry = format!("/api/v1/admin/feedback-deliveries/{rejected}/retry");
    assert_eq!(
        guest.send("POST", &retry, None).await.0,
        StatusCode::UNAUTHORIZED
    );
    let member = with_password(&setup.fixture, setup.fixture.owner).await;
    let mut browser = Browser::new(&setup.fixture);
    browser.login_with_password(&member).await;
    assert_eq!(
        browser.send("POST", &retry, None).await.0,
        StatusCode::FORBIDDEN
    );
    let warnings = "/api/v1/admin/warnings";
    let (status, _) = browser.send("GET", warnings, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let admin = with_password(&setup.fixture, setup.fixture.admin).await;
    let mut browser = Browser::new(&setup.fixture);
    browser.login_with_password(&admin).await;
    let (status, body) = browser.send("GET", warnings, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["setup"],
        json!(["imprint_missing", "passkeys_disabled"])
    );
    let deliveries = body["feedback_deliveries"].as_array().unwrap();
    let delivery = deliveries
        .iter()
        .find(|delivery| delivery["id"] == rejected)
        .unwrap();
    assert_eq!(delivery["failure"], "rejected");
    assert!(!body.to_string().contains("Die Suche ist toll"));
    assert!(!body.to_string().contains(unknown.as_str()));
    assert_eq!(
        browser.send("POST", &retry, None).await.0,
        StatusCode::NO_CONTENT
    );
    // The last successful mail erases the content without waiting for the cleanup.
    let mut kept = true;
    for _ in 0..200 {
        kept = setup.submission(&key).await.unwrap().1.is_some();
        if !kept {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    assert!(!kept);
    assert_eq!(setup.delivery(&key, setup.fixture.other).await.1, "sent");
    assert_eq!(setup.server.mails_to(unknown).len(), 1);
    assert_eq!(setup.server.mails_to(busy).len(), 1);
    let (status, body) = browser.send("POST", &retry, None).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "FEEDBACK_NOT_RETRYABLE");
    setup.finish(&[&key]).await;
}

#[tokio::test]
async fn automatic_attempts_end_and_former_administrators_get_nothing() {
    let Some(setup) = Setup::new().await else {
        return;
    };
    let state = &setup.fixture.state.inner;
    setup.server.refuse(&setup.admins[0], "450 Mailbox busy");
    setup.server.refuse(&setup.admins[1], "450 Mailbox busy");
    let key = key();
    let mut guest = Browser::new(&setup.fixture);
    guest.post(FEEDBACK, request(&key, json!({}))).await;
    setup.settle(&key).await;
    let (submission, _, _) = setup.submission(&key).await.unwrap();
    sqlx::query("UPDATE users SET role = 'user' WHERE id = ?")
        .bind(setup.fixture.other)
        .execute(setup.pool())
        .await
        .unwrap();
    let mut now = Utc::now().naive_utc();
    for _ in 0..8 {
        now += Duration::hours(9);
        deliver_due(state, Some(submission), now).await.unwrap();
    }
    let (_, status, attempts, failure) = setup.delivery(&key, setup.fixture.admin).await;
    assert_eq!((status.as_str(), attempts), ("failed", 6));
    assert_eq!(failure.as_deref(), Some("unreachable"));
    let (_, status, attempts, failure) = setup.delivery(&key, setup.fixture.other).await;
    assert_eq!((status.as_str(), attempts), ("failed", 2));
    assert_eq!(failure.as_deref(), Some("recipient_unavailable"));
    setup.finish(&[&key]).await;
}

#[tokio::test]
async fn content_and_records_are_removed_in_time_and_with_the_account() {
    let Some(setup) = Setup::new().await else {
        return;
    };
    let state = &setup.fixture.state.inner;
    let pool = setup.pool();
    setup.server.refuse("@", "450 Mailbox busy");
    let email = with_password(&setup.fixture, setup.fixture.owner).await;
    let mut browser = Browser::new(&setup.fixture);
    browser.login_with_password(&email).await;
    let keys = [key(), key()];
    for key in &keys {
        browser
            .post(FEEDBACK, request(key, json!({"reply_to_account": true})))
            .await;
        setup.settle(key).await;
        assert!(setup.submission(key).await.unwrap().2.is_some());
    }
    let age = |days: i64| {
        sqlx::query("UPDATE feedback_submissions SET created_at = ? WHERE submission_key = ?")
            .bind(Utc::now().naive_utc() - Duration::days(days))
            .bind(keys[0].clone())
            .execute(pool)
    };
    age(15).await.unwrap();
    cleanup(state, Utc::now().naive_utc()).await.unwrap();
    let (submission, stored, user) = setup.submission(&keys[0]).await.unwrap();
    assert_eq!((stored, user), (None, None));
    deliver_due(
        state,
        Some(submission),
        Utc::now().naive_utc() + Duration::hours(1),
    )
    .await
    .unwrap();
    let (id, status, _, failure) = setup.delivery(&keys[0], setup.fixture.admin).await;
    assert_eq!(
        (status.as_str(), failure.as_deref()),
        ("failed", Some("expired"))
    );
    let error = super::feedback::retry(state, id).await.unwrap_err();
    assert!(matches!(
        error,
        crate::error::AppError::ConflictWithCode { .. }
    ));
    age(31).await.unwrap();
    cleanup(state, Utc::now().naive_utc()).await.unwrap();
    assert!(setup.submission(&keys[0]).await.is_none());

    assert!(setup.submission(&keys[1]).await.unwrap().1.is_some());
    sqlx::query("DELETE FROM users WHERE id = ?")
        .bind(setup.fixture.owner)
        .execute(pool)
        .await
        .unwrap();
    assert!(setup.submission(&keys[1]).await.is_none());
    setup.finish(&[]).await;
}

#[tokio::test]
async fn invalid_automated_and_foreign_requests_store_nothing() {
    let Some(setup) = Setup::new().await else {
        return;
    };
    let mut guest = Browser::new(&setup.fixture);
    let key = key();
    for (field, value) in [
        ("message", json!(" \r\n\u{0} ")),
        ("message", json!("x".repeat(4_001))),
        ("submission_id", json!("1")),
        ("route", json!("/shared?token=secret")),
        ("route", json!("https://example.test")),
        ("app_version", json!("1.0 <b>")),
        (
            "contact_email",
            json!("a@example.test\r\nBcc: b@example.test"),
        ),
        ("contact_email", json!("kein-konto")),
    ] {
        let (status, body) = guest
            .post(FEEDBACK, request(&key, json!({ field: value })))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{field}: {body}");
        assert!(body["fields"][field].is_string(), "{field}: {body}");
    }
    for extra in [json!({"category": "spam"}), json!({"recipient": "x"})] {
        let (status, _) = guest.post(FEEDBACK, request(&key, extra)).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    }
    let (status, _) = guest
        .post(
            FEEDBACK,
            request(&key, json!({"message": "x".repeat(70_000)})),
        )
        .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);

    let (status, answer) = guest
        .post(
            FEEDBACK,
            request(&key, json!({"website": "https://spam.test"})),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(answer, json!({"message": "Feedback accepted"}));

    let foreign = Request::builder()
        .method("POST")
        .uri(FEEDBACK)
        .header(header::ORIGIN, "https://evil.test")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(request(&key, json!({})).to_string()))
        .unwrap();
    let response = crate::api::application(setup.fixture.state.clone(), false)
        .oneshot(foreign)
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert!(setup.submission(&key).await.is_none());

    // The longest message is accepted in the largest encoding.
    let longest = request(&key, json!({"message": "🧛".repeat(4_000)}));
    assert_eq!(guest.post(FEEDBACK, longest).await.0, StatusCode::ACCEPTED);
    setup.settle(&key).await;
    setup.finish(&[&key]).await;
}

#[tokio::test]
async fn without_a_reachable_administrator_nothing_is_stored() {
    let Some(mut setup) = Setup::new().await else {
        return;
    };
    // An empty temporary table hides the accounts from this one connection only, so tests that
    // run at the same time keep their administrators.
    let lonely = sqlx::mysql::MySqlPoolOptions::new()
        .max_connections(1)
        .connect_with((*setup.pool().connect_options()).clone())
        .await
        .unwrap();
    sqlx::query(
        "CREATE TEMPORARY TABLE users (id INT UNSIGNED NOT NULL PRIMARY KEY, \
         email VARCHAR(255) NOT NULL, role VARCHAR(20) NOT NULL, \
         account_state VARCHAR(20) NOT NULL, email_verified BOOLEAN NOT NULL)",
    )
    .execute(&lonely)
    .await
    .unwrap();
    let state = Arc::get_mut(&mut setup.fixture.state.inner).unwrap();
    let pool = std::mem::replace(&mut state.pool, lonely);
    let key = key();
    let mut guest = Browser::new(&setup.fixture);
    let (status, body) = guest.post(FEEDBACK, request(&key, json!({}))).await;
    drop(guest);
    Arc::get_mut(&mut setup.fixture.state.inner).unwrap().pool = pool;

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
    assert_eq!(body["code"], "FEEDBACK_UNAVAILABLE");
    assert!(setup.submission(&key).await.is_none());
    setup.finish(&[]).await;
}

#[tokio::test]
async fn few_messages_per_person_are_accepted() {
    let Some(mut setup) = Setup::new().await else {
        return;
    };
    Arc::get_mut(&mut setup.fixture.state.inner)
        .unwrap()
        .request_security = RequestSecurity::new(
        RateLimitConfig {
            feedback: RateLimitRule::new(2, 3_600),
            ..RateLimitConfig::default()
        },
        Vec::new(),
        "feedback-test-secret",
    );
    let email = with_password(&setup.fixture, setup.fixture.owner).await;
    let mut member = Browser::new(&setup.fixture);
    member.login_with_password(&email).await;
    let mut keys = Vec::new();
    for mut browser in [Browser::new(&setup.fixture), member] {
        // Typing errors do not count.
        for _ in 0..3 {
            let body = request(&key(), json!({"message": ""}));
            assert_eq!(
                browser.post(FEEDBACK, body).await.0,
                StatusCode::BAD_REQUEST
            );
        }
        for _ in 0..2 {
            let key = key();
            let (status, _) = browser.post(FEEDBACK, request(&key, json!({}))).await;
            assert_eq!(status, StatusCode::ACCEPTED);
            keys.push(key);
        }
        let (status, body) = browser.post(FEEDBACK, request(&key(), json!({}))).await;
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
        assert!(body["retry_after_seconds"].as_u64().unwrap() > 0);
    }
    for key in &keys {
        setup.settle(key).await;
    }
    let keys = keys.iter().map(String::as_str).collect::<Vec<_>>();
    setup.finish(&keys).await;
}
