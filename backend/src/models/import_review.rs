use chrono::{NaiveDate, NaiveDateTime};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[schema(as = import_review::ReviewItem)]
pub struct ReviewItem {
    pub id: u32,
    pub job_id: u32,
    pub edition_key: String,
    /// Distinguishes equal numbers of several editions.
    pub edition_name: String,
    pub issue_id: Option<u32>,
    pub issue_number: u32,
    /// Last number of an issue that carries several.
    pub issue_number_end: Option<u32>,
    pub outcome: String,
    pub severity: String,
    pub stage: Option<String>,
    pub message: Option<String>,
    pub source_key: String,
    pub source_record_id: Option<String>,
    pub source_url: Option<String>,
    pub title: Option<String>,
    pub authors: Vec<String>,
    pub cover_artists: Vec<String>,
    pub published_at: Option<NaiveDate>,
    pub part_number: Option<u32>,
    pub part_total: Option<u32>,
    pub cycle: Option<String>,
    pub cover_status: String,
    pub cover_reason: Option<String>,
    pub cover_local_path: Option<String>,
    #[schema(format = "local-date-time")]
    pub processed_at: Option<NaiveDateTime>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[schema(as = import_review::PaginatedReviewItems)]
pub struct PaginatedReviewItems {
    pub items: Vec<ReviewItem>,
    pub total: u32,
    pub page: u32,
    pub per_page: u32,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[schema(as = import_review::ReviewOutcomeCounts)]
pub struct ReviewOutcomeCounts {
    pub total: u32,
    pub not_processed: u32,
    pub created: u32,
    pub updated: u32,
    pub unchanged: u32,
    pub skipped: u32,
    pub failed: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[schema(as = import_review::EligibilityReason)]
pub struct EligibilityReason {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[schema(as = import_review::ActivationEligibility)]
pub struct ActivationEligibility {
    pub eligible: bool,
    pub requires_acknowledgement: bool,
    pub reasons: Vec<EligibilityReason>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[schema(as = import_review::ReferenceCheck)]
pub struct ReferenceCheck {
    pub issue_number: u32,
    pub expected_title: String,
    pub expected_authors: Vec<String>,
    pub expected_published_at: NaiveDate,
    pub status: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow, PartialEq, Eq, utoipa::ToSchema)]
#[schema(as = import_review::PublicationEvent)]
pub struct PublicationEvent {
    pub id: u32,
    pub series_id: u32,
    pub edition_key: String,
    pub import_job_id: Option<u32>,
    pub actor_user_id: Option<u32>,
    pub action: String,
    pub decision: Option<String>,
    pub warning_count: u32,
    pub blocking_count: u32,
    #[schema(format = "local-date-time")]
    pub created_at: NaiveDateTime,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[schema(as = import_review::ReviewSummary)]
pub struct ReviewSummary {
    pub job_id: u32,
    pub series_id: u32,
    pub edition_name: String,
    pub series_name: String,
    pub series_slug: String,
    pub series_active: bool,
    pub job_status: String,
    pub outcomes: ReviewOutcomeCounts,
    pub warning_count: u32,
    pub blocking_count: u32,
    pub eligibility: ActivationEligibility,
    pub reference_checks: Vec<ReferenceCheck>,
    pub sample_issue_numbers: Vec<u32>,
    pub last_publication_event: Option<PublicationEvent>,
    /// Further editions of this import. All other fields describe the main edition.
    pub editions: Vec<EditionReview>,
}

/// Review of an edition that administrators release on its own.
#[derive(Debug, Clone, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[schema(as = import_review::EditionReview)]
pub struct EditionReview {
    pub key: String,
    pub name: String,
    /// How collectors recognise a copy.
    pub identification: Option<String>,
    pub source_url: Option<String>,
    pub active: bool,
    pub outcomes: ReviewOutcomeCounts,
    pub warning_count: u32,
    pub blocking_count: u32,
    pub eligibility: ActivationEligibility,
    pub sample_issue_numbers: Vec<u32>,
    pub last_publication_event: Option<PublicationEvent>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
#[schema(as = import_review::ActivateImportRequest)]
pub struct ActivateImportRequest {
    #[serde(default)]
    pub acknowledge_warnings: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[schema(as = import_review::ActivationResponse)]
pub struct ActivationResponse {
    pub series_id: u32,
    pub active: bool,
    pub event: Option<PublicationEvent>,
}
