//! Reports about comments and received trade ratings (CO-006, TA-008).

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};

pub const MAX_NOTE_CHARS: usize = 500;

#[derive(Debug, Clone, Copy, Deserialize, utoipa::ToSchema)]
#[schema(as = reports::CommentReportReason)]
#[serde(rename_all = "snake_case")]
pub enum CommentReportReason {
    Insult,
    Spam,
    PersonalData,
    Illegal,
    Spoiler,
    Other,
}

impl CommentReportReason {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Insult => "insult",
            Self::Spam => "spam",
            Self::PersonalData => "personal_data",
            Self::Illegal => "illegal",
            Self::Spoiler => "spoiler",
            Self::Other => "other",
        }
    }
}

#[derive(Debug, Clone, Copy, Deserialize, utoipa::ToSchema)]
#[schema(as = reports::RatingReportReason)]
#[serde(rename_all = "snake_case")]
pub enum RatingReportReason {
    /// The scores have nothing to do with this trade.
    Unrelated,
    Retaliation,
    /// The rating was used as a threat.
    Pressure,
    Mistake,
    Other,
}

impl RatingReportReason {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Unrelated => "unrelated",
            Self::Retaliation => "retaliation",
            Self::Pressure => "pressure",
            Self::Mistake => "mistake",
            Self::Other => "other",
        }
    }
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = reports::ReportCommentRequest)]
#[serde(deny_unknown_fields)]
pub struct ReportCommentRequest {
    pub reason: CommentReportReason,
    /// Optional explanation in plain text.
    #[serde(default)]
    #[schema(max_length = 500)]
    pub note: Option<String>,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = reports::ReportRatingRequest)]
#[serde(deny_unknown_fields)]
pub struct ReportRatingRequest {
    pub reason: RatingReportReason,
    /// Optional explanation in plain text.
    #[serde(default)]
    #[schema(max_length = 500)]
    pub note: Option<String>,
}

/// The decision of an administrator.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Removed,
    Dismissed,
}

impl Outcome {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Removed => "removed",
            Self::Dismissed => "dismissed",
        }
    }
}

/// All open reports together with the content they are about.
#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = reports::OpenReports)]
pub struct OpenReports {
    /// Number of all open reports, also of those beyond the returned ones.
    pub total: u32,
    /// Oldest first. Reports about the same content belong to one entry.
    pub entries: Vec<ReportedEntry>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = reports::ReportedEntry)]
pub struct ReportedEntry {
    pub content: ReportedContent,
    /// Oldest first, never empty. A decision about one of them closes all.
    pub reports: Vec<OpenReport>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = reports::ReportedContent)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ReportedContent {
    NovelComment(ReportedComment),
    TradeRating(ReportedRating),
}

#[derive(Debug, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[schema(as = reports::ReportedComment)]
pub struct ReportedComment {
    pub comment_id: u32,
    pub novel_id: u32,
    pub novel_title: String,
    /// An issue with this novel, preferably of the main edition.
    pub issue_id: u32,
    pub issue_number: u32,
    pub series_name: String,
    /// Current plain text; null once the author deleted the comment.
    pub text: Option<String>,
    /// Nobody else can read the comment, because its author is leaving or the series is hidden.
    pub hidden: bool,
}

/// A reported rating without the messages of the trade.
#[derive(Debug, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[schema(as = reports::ReportedRating)]
pub struct ReportedRating {
    pub trade_id: u32,
    #[schema(pattern = "^(proposed|accepted|cancelled|completed)$")]
    pub trade_status: String,
    #[schema(format = "local-date-time")]
    pub trade_completed_at: Option<NaiveDateTime>,
    /// The member who received and reported the rating.
    pub rated_name: String,
    pub rater_name: String,
    /// Null once the rating was withdrawn.
    pub scores: Option<ReportedScores>,
}

#[derive(Debug, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[schema(as = reports::ReportedScores)]
pub struct ReportedScores {
    #[schema(minimum = 1, maximum = 5)]
    pub reliability: u8,
    #[schema(minimum = 1, maximum = 5)]
    pub condition_accuracy: u8,
}

/// One open report. It does not name the member who sent it.
#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = reports::OpenReport)]
pub struct OpenReport {
    pub id: u32,
    #[schema(
        pattern = "^(insult|spam|personal_data|illegal|spoiler|unrelated|retaliation|pressure|mistake|other)$"
    )]
    pub reason: String,
    /// Plain text; never render it as markup.
    pub note: Option<String>,
    #[schema(format = "local-date-time")]
    pub created_at: NaiveDateTime,
    /// The content differs from what was reported.
    pub content_changed: bool,
}

/// What administrators decided about the ratings of one trade, seen by one participant.
#[derive(Debug, Clone, Default)]
pub struct RatingModeration {
    pub given_removed: bool,
    /// `open`, `dismissed` or `removed`.
    pub received_report: Option<String>,
}
