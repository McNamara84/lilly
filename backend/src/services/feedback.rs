//! Accepts feedback and delivers it by mail to every administrator (UX-002).
//!
//! The text, contact data and client addresses never appear in logs.

use std::collections::BTreeMap;
use std::sync::Arc;

use chrono::{Duration, NaiveDateTime, TimeZone, Utc};
use chrono_tz::Europe::Berlin;
use webauthn_rs::prelude::Uuid;

use crate::db::feedback as db;
use crate::error::AppError;
use crate::models::feedback::{FeedbackCategory, FeedbackRequest, MAX_MESSAGE_CHARS};
use crate::models::user::normalize_email;
use crate::routes::AppStateInner;
use crate::services::email::{MailFailure, PreparedMail, html_escape};
use crate::services::transaction_retry::retry_transaction;

const MAX_ROUTE_CHARS: usize = 200;
const MAX_VERSION_CHARS: usize = 50;
const MAX_EMAIL_CHARS: usize = 254;
const WORKER_INTERVAL_SECONDS: u64 = 60;
/// Longer than the mail library waits for a server.
const LEASE_MINUTES: i64 = 5;
/// Waiting time after each failed attempt. There are no further automatic attempts afterwards.
const RETRY_MINUTES: [i64; 5] = [1, 5, 30, 120, 480];
const CONTENT_RETENTION_DAYS: i64 = 14;
const RECORD_RETENTION_DAYS: i64 = 30;

/// Checked input. Everything in here may be stored and sent.
#[derive(Debug, PartialEq, Eq)]
pub struct Feedback {
    key: String,
    message: String,
    category: Option<FeedbackCategory>,
    route: Option<String>,
    app_version: Option<String>,
    contact_email: Option<String>,
    reply_to_account: bool,
}

pub fn validate(request: FeedbackRequest, authenticated: bool) -> Result<Feedback, AppError> {
    let mut fields = BTreeMap::new();
    let key = Uuid::parse_str(&request.submission_id).map_or_else(
        |_| {
            fields.insert("submission_id".to_string(), "Must be a UUID".to_string());
            String::new()
        },
        |id| id.hyphenated().to_string(),
    );
    let message = clean_text(&request.message);
    if message.is_empty() {
        fields.insert("message".to_string(), "Must not be empty".to_string());
    } else if message.chars().count() > MAX_MESSAGE_CHARS {
        fields.insert(
            "message".to_string(),
            format!("Must not exceed {MAX_MESSAGE_CHARS} characters"),
        );
    }
    let route = request.route.filter(|route| !route.is_empty());
    if !route.as_deref().is_none_or(is_route_pattern) {
        fields.insert("route".to_string(), "Must be a route pattern".to_string());
    }
    let app_version = request.app_version.filter(|version| !version.is_empty());
    if !app_version.as_deref().is_none_or(is_version) {
        fields.insert("app_version".to_string(), "Must be a version".to_string());
    }
    let contact_email = match request.contact_email.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(_) if authenticated => {
            fields.insert(
                "contact_email".to_string(),
                "Signed-in people use reply_to_account".to_string(),
            );
            None
        }
        Some(email) => match normalize_email(email) {
            Ok(email) if email.len() <= MAX_EMAIL_CHARS => Some(email),
            _ => {
                fields.insert("contact_email".to_string(), "Invalid email".to_string());
                None
            }
        },
    };
    if !fields.is_empty() {
        return Err(AppError::Validation { fields });
    }
    Ok(Feedback {
        key,
        message,
        category: request.category,
        route,
        app_version,
        contact_email,
        reply_to_account: request.reply_to_account,
    })
}

/// Uniform line breaks and no control characters that could confuse a mail program.
pub(super) fn clean_text(text: &str) -> String {
    text.replace("\r\n", "\n")
        .replace('\r', "\n")
        .chars()
        .filter(|character| !character.is_control() || matches!(character, '\n' | '\t'))
        .collect::<String>()
        .trim()
        .to_string()
}

/// A pattern has no query string or fragment. Values in brackets are names, not contents.
fn is_route_pattern(route: &str) -> bool {
    route.starts_with('/')
        && route.len() <= MAX_ROUTE_CHARS
        && route.bytes().all(|byte| {
            byte.is_ascii_alphanumeric()
                || matches!(
                    byte,
                    b'/' | b'-' | b'_' | b'.' | b'[' | b']' | b'(' | b')' | b'='
                )
        })
}

fn is_version(version: &str) -> bool {
    version.len() <= MAX_VERSION_CHARS
        && version
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'+'))
}

/// Store the feedback and queue its mails. Returns `None` for a repeated request.
pub async fn submit(
    state: &AppStateInner,
    feedback: &Feedback,
    user_id: Option<u32>,
) -> Result<Option<u32>, AppError> {
    let unverified = db::unverified_admins(&state.pool).await?;
    if !unverified.is_empty() {
        tracing::warn!(
            user_ids = ?unverified,
            "Administrators without a verified email address do not receive feedback"
        );
    }
    let submission_id = retry_transaction("submit feedback", || async {
        let now = Utc::now().naive_utc();
        let mut transaction = state.pool.begin().await?;
        let submission = db::NewSubmission {
            key: &feedback.key,
            category: feedback.category.map(FeedbackCategory::as_str),
            message: &feedback.message,
            route: feedback.route.as_deref(),
            app_version: feedback.app_version.as_deref(),
            authenticated: user_id.is_some(),
            user_id: user_id.filter(|_| feedback.reply_to_account),
            contact_email: feedback.contact_email.as_deref(),
            created_at: now,
        };
        let Some(id) = db::insert_submission(&mut transaction, &submission).await? else {
            return Ok(None);
        };
        if db::insert_deliveries(&mut transaction, id, now).await? == 0 {
            tracing::error!("Feedback was rejected because no administrator can receive mail");
            return Err(AppError::ServiceUnavailable {
                message: "Feedback cannot be delivered right now".to_string(),
                code: "FEEDBACK_UNAVAILABLE".to_string(),
            });
        }
        transaction.commit().await?;
        Ok(Some(id))
    })
    .await?;
    if let Some(submission_id) = submission_id {
        tracing::info!(submission_id, "Feedback accepted");
    }
    Ok(submission_id)
}

/// Send the mails of one submission without letting the visitor wait for the mail server.
pub fn deliver_in_background(state: Arc<AppStateInner>, submission_id: u32) {
    tokio::spawn(async move {
        if let Err(error) = deliver_due(&state, Some(submission_id), Utc::now().naive_utc()).await {
            tracing::error!(submission_id, %error, "Feedback delivery was interrupted");
        }
    });
}

/// Send all due mails, or only those of one submission.
pub async fn deliver_due(
    state: &AppStateInner,
    submission_id: Option<u32>,
    now: NaiveDateTime,
) -> Result<(), AppError> {
    let lease_until = now + Duration::minutes(LEASE_MINUTES);
    while let Some(delivery) = retry_transaction("claim feedback mail", || async {
        Ok(db::claim_due(&state.pool, submission_id, now, lease_until).await?)
    })
    .await?
    {
        match send(state, &delivery).await {
            Ok(()) => {
                // Without this note the mail would be sent again when the lease ends.
                retry_transaction("note sent feedback mail", || async {
                    Ok(db::mark_sent(&state.pool, delivery.id, Utc::now().naive_utc()).await?)
                })
                .await?;
                tracing::info!(delivery_id = delivery.id, "Feedback mail sent");
                erase_content(state, delivery.submission_id, now).await?;
            }
            Err(failure) => {
                let next_attempt = failure
                    .retry
                    .then(|| next_attempt(delivery.attempts, now))
                    .flatten();
                db::mark_failure(&state.pool, delivery.id, failure.kind, next_attempt).await?;
                if next_attempt.is_some() {
                    tracing::warn!(
                        delivery_id = delivery.id,
                        attempts = delivery.attempts,
                        failure = failure.kind,
                        "Feedback mail failed and will be tried again"
                    );
                } else {
                    tracing::error!(
                        delivery_id = delivery.id,
                        attempts = delivery.attempts,
                        failure = failure.kind,
                        "Feedback mail failed permanently"
                    );
                }
            }
        }
    }
    Ok(())
}

async fn erase_content(
    state: &AppStateInner,
    submission_id: u32,
    now: NaiveDateTime,
) -> Result<u64, AppError> {
    let expired_before = now - Duration::days(CONTENT_RETENTION_DAYS);
    retry_transaction("erase feedback content", || async {
        Ok(db::erase_content(&state.pool, submission_id, expired_before).await?)
    })
    .await
}

struct DeliveryFailure {
    kind: &'static str,
    retry: bool,
}

impl DeliveryFailure {
    const fn permanent(kind: &'static str) -> Self {
        Self { kind, retry: false }
    }
}

impl From<MailFailure> for DeliveryFailure {
    fn from(failure: MailFailure) -> Self {
        Self {
            kind: failure.as_str(),
            retry: failure.is_temporary(),
        }
    }
}

fn next_attempt(attempts: u32, now: NaiveDateTime) -> Option<NaiveDateTime> {
    let index = usize::try_from(attempts).ok()?.checked_sub(1)?;
    RETRY_MINUTES
        .get(index)
        .map(|minutes| now + Duration::minutes(*minutes))
}

async fn send(
    state: &AppStateInner,
    delivery: &db::ClaimedDelivery,
) -> Result<(), DeliveryFailure> {
    let Some(message) = delivery.message.as_deref() else {
        return Err(DeliveryFailure::permanent("expired"));
    };
    let (Some(email), Some(name)) = (&delivery.recipient_email, &delivery.recipient_name) else {
        return Err(DeliveryFailure::permanent("recipient_unavailable"));
    };
    let mail = compose(delivery, message, &state.app_base_url);
    state.email_service.send_prepared(email, name, mail).await?;
    Ok(())
}

fn category_label(category: Option<&str>) -> Option<&'static str> {
    match category? {
        "bug" => Some("Fehler"),
        "idea" => Some("Idee"),
        "usability" => Some("Bedienbarkeit"),
        _ => Some("Sonstiges"),
    }
}

/// The subject and all headers come from fixed texts, never from the message.
fn compose(delivery: &db::ClaimedDelivery, message: &str, base_url: &str) -> PreparedMail {
    let category = category_label(delivery.category.as_deref());
    let sent_at = Berlin
        .from_utc_datetime(&delivery.created_at)
        .format("%d.%m.%Y, %H:%M Uhr")
        .to_string();
    let facts = [
        ("Kategorie", category.unwrap_or("ohne Angabe")),
        ("Eingegangen", &sent_at),
        ("Bereich", delivery.route.as_deref().unwrap_or("unbekannt")),
        (
            "App-Version",
            delivery.app_version.as_deref().unwrap_or("unbekannt"),
        ),
        (
            "Angemeldet",
            if delivery.authenticated { "ja" } else { "nein" },
        ),
        (
            "Antwort",
            delivery.reply_email.as_deref().unwrap_or("nicht gewünscht"),
        ),
    ];
    let intro = "über den Feedback-Dialog von LILLY ist eine Nachricht eingegangen.";
    let warning =
        "Der Text stammt von außen und ist nicht geprüft. Öffne Links darin nur mit Vorsicht.";
    let fact_lines = facts
        .iter()
        .map(|(label, value)| format!("{label}: {value}"))
        .collect::<Vec<_>>()
        .join("\n");
    let fact_rows = facts
        .iter()
        .map(|(label, value)| format!("<li>{label}: {}</li>", html_escape(value)))
        .collect::<Vec<_>>()
        .join("\n");
    // The address of the server makes the ID unique. A repeated attempt keeps the same ID, so mail
    // programs can recognize a duplicate.
    let host = base_url.split("://").last().unwrap_or("lilly");
    let host = host.split(['/', ':']).next().unwrap_or("lilly");
    PreparedMail {
        subject: category.map_or_else(
            || "LILLY-Feedback".to_string(),
            |category| format!("LILLY-Feedback: {category}"),
        ),
        text: format!(
            "Hallo,\n\n{intro}\n\n{fact_lines}\n\nNachricht:\n\n{message}\n\n--\n{warning}\n"
        ),
        html: format!(
            r#"<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"></head>
<body style="font-family: Inter, sans-serif; color: #1a1a1a;">
<p>Hallo,</p>
<p>{intro}</p>
<ul>{fact_rows}</ul>
<h2>Nachricht</h2>
<p style="white-space: pre-wrap;">{}</p>
<hr>
<p style="font-size: 12px; color: #888;">{warning}</p>
</body>
</html>"#,
            html_escape(message)
        ),
        message_id: format!(
            "<feedback-{}-{}@{host}>",
            delivery.submission_key, delivery.id
        ),
        reply_to: delivery.reply_email.clone(),
    }
}

/// Queue a failed mail again on request of an administrator.
pub async fn retry(state: &Arc<AppStateInner>, delivery_id: u32) -> Result<(), AppError> {
    let submission_id = db::retry_failed(&state.pool, delivery_id, Utc::now().naive_utc())
        .await?
        .ok_or_else(|| AppError::ConflictWithCode {
            message: "This mail cannot be sent again".to_string(),
            code: "FEEDBACK_NOT_RETRYABLE".to_string(),
        })?;
    deliver_in_background(state.clone(), submission_id);
    Ok(())
}

/// Apply the retention periods.
pub async fn cleanup(state: &AppStateInner, now: NaiveDateTime) -> Result<u64, AppError> {
    let expired_before = now - Duration::days(CONTENT_RETENTION_DAYS);
    let mut erased = 0;
    for submission_id in db::erasable(&state.pool, expired_before).await? {
        erased += erase_content(state, submission_id, now).await?;
    }
    let deleted =
        db::delete_records(&state.pool, now - Duration::days(RECORD_RETENTION_DAYS)).await?;
    Ok(erased + deleted)
}

pub fn spawn_worker(state: Arc<AppStateInner>) {
    tokio::spawn(async move {
        let mut interval =
            tokio::time::interval(std::time::Duration::from_secs(WORKER_INTERVAL_SECONDS));
        loop {
            interval.tick().await;
            let now = Utc::now().naive_utc();
            if let Err(error) = deliver_due(&state, None, now).await {
                tracing::error!(%error, "Feedback delivery was interrupted");
            }
            match cleanup(&state, now).await {
                Ok(0) => {}
                Ok(removed) => tracing::debug!(removed, "Expired feedback removed"),
                Err(error) => tracing::error!(%error, "Feedback cleanup failed"),
            }
        }
    });
}
