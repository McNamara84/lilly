//! Request and response types for feedback to the administrators (UX-002).

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};

pub const MAX_MESSAGE_CHARS: usize = 4_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, utoipa::ToSchema)]
#[schema(as = feedback::FeedbackCategory)]
#[serde(rename_all = "snake_case")]
pub enum FeedbackCategory {
    Bug,
    Idea,
    Usability,
    Other,
}

impl FeedbackCategory {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Bug => "bug",
            Self::Idea => "idea",
            Self::Usability => "usability",
            Self::Other => "other",
        }
    }
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = feedback::FeedbackRequest)]
#[serde(deny_unknown_fields)]
pub struct FeedbackRequest {
    /// Random UUID per message. Repeating a request with the same ID sends nothing twice.
    #[schema(format = "uuid")]
    pub submission_id: String,
    #[schema(min_length = 1, max_length = 4000)]
    pub message: String,
    #[serde(default)]
    pub category: Option<FeedbackCategory>,
    /// Pattern of the current route such as `/series/[slug]`, never the actual address.
    #[serde(default)]
    #[schema(max_length = 200)]
    pub route: Option<String>,
    #[serde(default)]
    #[schema(max_length = 50)]
    pub app_version: Option<String>,
    /// Voluntary address for a reply. Only for people without a session.
    #[serde(default)]
    #[schema(max_length = 254)]
    pub contact_email: Option<String>,
    /// Signed-in people decide whether administrators may reply to their verified address.
    #[serde(default)]
    pub reply_to_account: bool,
    /// Trap for automated submissions. People never see this field.
    #[serde(default)]
    pub website: String,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = feedback::FeedbackResponse)]
pub struct FeedbackResponse {
    pub message: String,
}

/// A mail that needs attention. Neither the message nor addresses are part of it.
#[derive(Debug, Serialize, sqlx::FromRow, utoipa::ToSchema)]
#[schema(as = feedback::FailedFeedbackDelivery)]
pub struct FailedFeedbackDelivery {
    pub id: u32,
    pub recipient_name: String,
    #[schema(pattern = "^(bug|idea|usability|other)$")]
    pub category: Option<String>,
    /// Kind of the last failure.
    #[schema(
        pattern = "^(not_configured|address_invalid|rejected|unreachable|recipient_unavailable|expired)$"
    )]
    pub failure: Option<String>,
    pub attempts: u32,
    /// False once the content was erased.
    pub retryable: bool,
    #[serde(serialize_with = "super::serde_datetime::serialize_utc_naive")]
    pub submitted_at: NaiveDateTime,
}
