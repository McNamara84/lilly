//! Problems that need an administrator (UX-002, DI-012).

use chrono::NaiveDateTime;
use serde::Serialize;

use super::feedback::FailedFeedbackDelivery;

/// Something the operator should complete in the configuration of this installation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
#[schema(as = admin::SetupWarning)]
pub enum SetupWarning {
    /// The required details of the legal notice are missing.
    ImprintMissing,
    /// No relying party is configured, so nobody can use passkeys.
    PasskeysDisabled,
    /// The environment still sets the privacy policy version, which belongs to the release.
    PrivacyVersionIgnored,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = admin::AdminWarnings)]
pub struct AdminWarnings {
    /// Incomplete or outdated settings of this installation.
    pub setup: Vec<SetupWarning>,
    /// Feedback mails that were not delivered, newest first.
    pub feedback_deliveries: Vec<FailedFeedbackDelivery>,
    /// Published series whose latest import failed or found an incomplete source.
    pub series: Vec<SeriesWarning>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = admin::SeriesWarning)]
pub struct SeriesWarning {
    pub series_name: String,
    pub series_slug: String,
    pub import_job_id: u32,
    /// The import stopped before it could check the source.
    pub import_failed: bool,
    pub error_message: Option<String>,
    pub findings: Vec<SeriesFinding>,
    #[serde(serialize_with = "super::serde_datetime::serialize_utc_naive")]
    pub checked_at: NaiveDateTime,
}

/// One result of the completeness audit.
#[derive(Debug, Serialize, sqlx::FromRow, utoipa::ToSchema)]
#[schema(as = admin::SeriesFinding)]
pub struct SeriesFinding {
    /// Missing if the series has only one published edition.
    pub edition_name: Option<String>,
    #[schema(
        pattern = "^(gap|duplicate|malformed_value|missing_date|unsupported_structure|outdated|unknown_novel|missing_source)$"
    )]
    pub code: String,
    #[schema(pattern = "^(warning|blocking)$")]
    pub severity: String,
    pub message: String,
}
