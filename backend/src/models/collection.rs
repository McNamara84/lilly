use serde::{Deserialize, Serialize};

use crate::models::series::{
    EditionSummary, IssueResponse, NovelSummary, SeriesResponse, true_by_default,
};
use validator::Validate;

// ---------------------------------------------------------------------------
// Database row model
// ---------------------------------------------------------------------------

#[derive(Debug, sqlx::FromRow)]
#[allow(dead_code)]
pub struct CollectionEntry {
    pub id: u32,
    pub user_id: u32,
    pub issue_id: u32,
    pub copy_number: u8,
    pub edition_specified: bool,
    pub condition_grade: Option<String>,
    pub status: String,
    pub notes: Option<String>,
    pub revision: u64,
    pub created_at: chrono::NaiveDateTime,
    pub updated_at: chrono::NaiveDateTime,
}

// ---------------------------------------------------------------------------
// Request DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize, Serialize, Validate, utoipa::ToSchema)]
#[schema(as = collection::AddCollectionEntryRequest)]
pub struct AddCollectionEntryRequest {
    /// Identity of a visible, imported issue.
    pub issue_id: u32,
    /// Required for owned/duplicate entries; optional for wanted entries.
    #[schema(pattern = "^Z[0-4]$")]
    pub condition_grade: Option<String>,
    /// Defaults to owned.
    #[schema(pattern = "^(owned|duplicate|wanted)$")]
    pub status: Option<String>,
    #[schema(max_length = 10000)]
    pub notes: Option<String>,
    /// Omit to allocate the next available copy number.
    pub copy_number: Option<u8>,
    /// False when the edition of a copy is unknown or a wish accepts any edition. The entry then
    /// refers to the issue that stands for all editions with the same novels. Defaults to false
    /// for wishes and to true otherwise. Ignored while the series has a single edition.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edition_specified: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Validate, utoipa::ToSchema)]
#[schema(as = collection::UpdateCollectionEntryRequest)]
pub struct UpdateCollectionEntryRequest {
    #[schema(pattern = "^Z[0-4]$")]
    pub condition_grade: Option<String>,
    #[schema(pattern = "^(owned|duplicate|wanted)$")]
    pub status: Option<String>,
    #[schema(max_length = 10000)]
    pub notes: Option<String>,
    /// Moves the entry to the issue of another edition with at least one common novel. It receives
    /// the smallest free copy number there and keeps photos, notes, and condition.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issue_id: Option<u32>,
    /// False when the edition of a copy is unknown or a wish accepts any edition. Defaults to
    /// true together with another issue.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edition_specified: Option<bool>,
    /// Optimistic concurrency revision; a stale revision produces a conflict.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_revision: Option<u64>,
}

#[derive(Debug, Clone, Deserialize, Serialize, utoipa::ToSchema)]
#[serde(tag = "operation", rename_all = "snake_case")]
#[schema(as = collection::CollectionSyncMutation)]
pub enum CollectionSyncMutation {
    Create {
        mutation_id: String,
        entry: AddCollectionEntryRequest,
    },
    Update {
        mutation_id: String,
        entry_id: u32,
        base_revision: u64,
        changes: UpdateCollectionEntryRequest,
    },
}

impl CollectionSyncMutation {
    pub fn mutation_id(&self) -> &str {
        match self {
            Self::Create { mutation_id, .. } | Self::Update { mutation_id, .. } => mutation_id,
        }
    }

    pub const fn operation(&self) -> &'static str {
        match self {
            Self::Create { .. } => "create",
            Self::Update { .. } => "update",
        }
    }
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = collection::CollectionSyncRequest)]
pub struct CollectionSyncRequest {
    #[schema(max_items = 100)]
    pub mutations: Vec<CollectionSyncMutation>,
}

#[derive(Debug, Deserialize, Default, utoipa::ToSchema, utoipa::IntoParams)]
#[schema(as = collection::CollectionQueryParams)]
#[into_params(parameter_in = Query)]
pub struct CollectionQueryParams {
    pub series_slug: Option<String>,
    pub issue_id: Option<u32>,
    /// Extends `issue_id` to the issues of all editions that share a novel with it.
    #[serde(default)]
    pub any_edition: bool,
    /// Key of a published edition of the series in `series_slug`. Keeps the entries that certainly
    /// belong to this edition. Together with `status=missing`, it lists the issues of this edition
    /// without a copy of their own; otherwise a copy of any edition is enough.
    pub edition: Option<String>,
    pub status: Option<String>,
    pub issue_number: Option<u32>,
    pub condition: Option<String>,
    pub title: Option<String>,
    pub author: Option<String>,
    pub condition_min: Option<String>,
    pub condition_max: Option<String>,
    pub sort: Option<String>,
    pub sort_dir: Option<String>,
    pub q: Option<String>,
    #[serde(default = "default_page")]
    pub page: u32,
    #[serde(default = "default_per_page")]
    pub per_page: u32,
}

const fn default_page() -> u32 {
    1
}
const fn default_per_page() -> u32 {
    50
}

// ---------------------------------------------------------------------------
// Response DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize, Serialize, utoipa::ToSchema)]
#[schema(as = collection::CollectionEntryResponse)]
pub struct CollectionEntryResponse {
    pub id: u32,
    pub issue_id: u32,
    /// Edition of the issue. Null only in repeated results of offline changes that were
    /// applied before editions existed.
    pub edition: Option<EditionSummary>,
    pub issue_number: u32,
    /// Last number of an issue that carries several, such as a double issue; otherwise null.
    pub issue_number_end: Option<u32>,
    pub title: String,
    /// Stories in the issue, in printed order.
    #[serde(default)]
    pub novels: Vec<NovelSummary>,
    pub series_id: u32,
    pub series_name: String,
    pub series_slug: String,
    pub cover_url: Option<String>,
    pub cover_local_path: Option<String>,
    /// Edition or earlier publication whose cover stands in for the missing cover of this issue.
    pub cover_edition: Option<String>,
    pub copy_number: Option<u8>,
    /// False when the edition of a copy is unknown, a wish accepts any edition, or an issue is
    /// missing in every edition. True for an issue that is missing in the requested edition.
    #[serde(default = "true_by_default")]
    #[schema(required = true)]
    pub edition_specified: bool,
    pub condition_grade: Option<String>,
    pub status: String,
    pub notes: Option<String>,
    pub revision: Option<u64>,
    #[schema(format = "local-date-time")]
    pub created_at: Option<chrono::NaiveDateTime>,
    #[schema(format = "local-date-time")]
    pub updated_at: Option<chrono::NaiveDateTime>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = collection::OfflineCollectionSnapshotResponse)]
pub struct OfflineCollectionSnapshotResponse {
    pub schema_version: u8,
    pub snapshot_version: String,
    pub user_id: u32,
    pub generated_at: chrono::DateTime<chrono::Utc>,
    pub series: Vec<SeriesResponse>,
    pub issues: Vec<IssueResponse>,
    pub collection_entries: Vec<CollectionEntryResponse>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
#[schema(as = collection::CollectionSyncStatus)]
pub enum CollectionSyncStatus {
    Applied,
    AlreadyApplied,
    Conflict,
    Rejected,
}

#[derive(Debug, Clone, Deserialize, Serialize, utoipa::ToSchema)]
#[schema(as = collection::CollectionSyncResult)]
pub struct CollectionSyncResult {
    pub mutation_id: String,
    pub status: CollectionSyncStatus,
    pub entry: Option<CollectionEntryResponse>,
    pub error: Option<String>,
    pub code: Option<String>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = collection::CollectionSyncResponse)]
pub struct CollectionSyncResponse {
    pub results: Vec<CollectionSyncResult>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = collection::PaginatedCollectionResponse)]
pub struct PaginatedCollectionResponse {
    pub data: Vec<CollectionEntryResponse>,
    pub page: u32,
    pub per_page: u32,
    pub total: u32,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = collection::CollectionStatsResponse)]
pub struct CollectionStatsResponse {
    pub total_issues: Option<u32>,
    pub total_physical_owned: u32,
    pub total_owned: u32,
    pub total_duplicate: u32,
    pub total_wanted: u32,
    pub overall_progress_percent: Option<f64>,
    pub series_stats: Vec<SeriesStatsEntry>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = collection::SeriesStatsEntry)]
pub struct SeriesStatsEntry {
    pub series_id: u32,
    pub series_name: String,
    pub series_slug: String,
    pub total_in_series: Option<u32>,
    pub owned_count: u32,
    pub duplicate_count: u32,
    pub wanted_count: u32,
    pub progress_percent: Option<f64>,
    /// Editions of which the user owns at least one copy. Always empty for a series with a single
    /// published edition.
    pub editions: Vec<EditionStatsEntry>,
    /// Copies of unknown edition. They count towards the series, but not towards an edition.
    pub unknown_edition_copies: u32,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = collection::EditionStatsEntry)]
pub struct EditionStatsEntry {
    /// Stable identity within the series and value of the `edition` query parameter.
    pub key: String,
    pub name: String,
    pub is_main: bool,
    pub total_in_edition: u32,
    /// Issues of this edition with at least one copy that certainly belongs to it.
    pub owned_count: u32,
    pub progress_percent: Option<f64>,
}

// ---------------------------------------------------------------------------
// Joined DB row for list queries
// ---------------------------------------------------------------------------

#[derive(Debug, sqlx::FromRow)]
#[allow(dead_code)]
pub struct CollectionEntryRow {
    pub id: u32,
    pub user_id: u32,
    pub issue_id: u32,
    pub copy_number: u8,
    pub edition_specified: bool,
    pub condition_grade: Option<String>,
    pub status: String,
    pub notes: Option<String>,
    pub revision: u64,
    pub created_at: chrono::NaiveDateTime,
    pub updated_at: chrono::NaiveDateTime,
    #[sqlx(flatten)]
    pub edition: EditionSummary,
    pub issue_number: u32,
    pub issue_number_end: Option<u32>,
    pub title: String,
    pub novels: sqlx::types::Json<Vec<NovelSummary>>,
    pub cover_url: Option<String>,
    pub cover_local_path: Option<String>,
    /// Edition or earlier publication whose cover stands in for the missing cover of this issue.
    pub cover_edition: Option<String>,
    pub series_id: u32,
    pub series_name: String,
    pub series_slug: String,
}

impl From<&CollectionEntryRow> for CollectionEntryResponse {
    fn from(r: &CollectionEntryRow) -> Self {
        Self {
            id: r.id,
            issue_id: r.issue_id,
            edition: Some(r.edition.clone()),
            issue_number: r.issue_number,
            issue_number_end: r.issue_number_end,
            title: r.title.clone(),
            novels: r.novels.0.clone(),
            series_id: r.series_id,
            series_name: r.series_name.clone(),
            series_slug: r.series_slug.clone(),
            cover_url: r.cover_url.clone(),
            cover_local_path: r.cover_local_path.clone(),
            cover_edition: r.cover_edition.clone(),
            copy_number: Some(r.copy_number),
            edition_specified: r.edition_specified,
            condition_grade: r.condition_grade.clone(),
            status: r.status.clone(),
            notes: r.notes.clone(),
            revision: Some(r.revision),
            created_at: Some(r.created_at),
            updated_at: Some(r.updated_at),
        }
    }
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

const VALID_CONDITION_GRADES: &[&str] = &["Z0", "Z1", "Z2", "Z3", "Z4"];
const VALID_STATUSES: &[&str] = &["owned", "duplicate", "wanted"];
const VALID_COLLECTION_SORTS: &[&str] = &[
    "series",
    "issue_number",
    "condition",
    "title",
    "author",
    "added",
];
const VALID_SORT_DIRECTIONS: &[&str] = &["asc", "desc"];
pub const MAX_COLLECTION_NOTE_LENGTH: usize = 10_000;
pub const MAX_SYNC_MUTATIONS: usize = 100;

pub fn validate_mutation_id(mutation_id: &str) -> Result<(), String> {
    let bytes = mutation_id.as_bytes();
    if bytes.len() != 36 {
        return Err("mutation_id must be a UUID".to_string());
    }

    for (index, byte) in bytes.iter().enumerate() {
        if matches!(index, 8 | 13 | 18 | 23) {
            if *byte != b'-' {
                return Err("mutation_id must be a UUID".to_string());
            }
        } else if !byte.is_ascii_hexdigit() {
            return Err("mutation_id must be a UUID".to_string());
        }
    }

    Ok(())
}

pub fn validate_condition_grade(grade: &str) -> Result<(), String> {
    if VALID_CONDITION_GRADES.contains(&grade) {
        Ok(())
    } else {
        Err(format!(
            "Invalid condition grade '{grade}'. Must be one of: Z0, Z1, Z2, Z3, Z4"
        ))
    }
}

pub fn validate_status(status: &str) -> Result<(), String> {
    if VALID_STATUSES.contains(&status) {
        Ok(())
    } else {
        Err(format!(
            "Invalid status '{status}'. Must be one of: owned, duplicate, wanted"
        ))
    }
}

pub fn validate_status_condition(
    status: &str,
    condition_grade: Option<&str>,
) -> Result<(), String> {
    validate_status(status)?;

    if let Some(grade) = condition_grade {
        validate_condition_grade(grade)?;
    }

    if status != "wanted" && condition_grade.is_none() {
        return Err(format!(
            "condition_grade is required when status is '{status}'"
        ));
    }

    Ok(())
}

/// Validate and normalize a personal collection note without changing its
/// meaningful whitespace. Empty or whitespace-only notes are stored as NULL.
pub fn normalize_collection_note(note: Option<&str>) -> Result<Option<&str>, String> {
    let Some(note) = note else {
        return Ok(None);
    };

    if note.chars().count() > MAX_COLLECTION_NOTE_LENGTH {
        return Err(format!(
            "Collection notes must not exceed {MAX_COLLECTION_NOTE_LENGTH} characters"
        ));
    }

    if note.trim().is_empty() {
        Ok(None)
    } else {
        Ok(Some(note))
    }
}

pub fn validate_collection_sort(sort: &str) -> Result<(), String> {
    if VALID_COLLECTION_SORTS.contains(&sort) {
        Ok(())
    } else {
        Err(format!(
            "Invalid sort field '{sort}'. Must be one of: series, issue_number, condition, title, author, added"
        ))
    }
}

pub fn validate_sort_direction(direction: &str) -> Result<(), String> {
    if VALID_SORT_DIRECTIONS.contains(&direction) {
        Ok(())
    } else {
        Err(format!(
            "Invalid sort direction '{direction}'. Must be one of: asc, desc"
        ))
    }
}

pub fn validate_missing_collection_sort(sort: &str) -> Result<(), String> {
    if matches!(sort, "condition" | "added") {
        Err(format!(
            "Sort field '{sort}' cannot be used with status=missing"
        ))
    } else {
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_condition_grade_valid() {
        for grade in VALID_CONDITION_GRADES {
            assert!(validate_condition_grade(grade).is_ok());
        }
    }

    #[test]
    fn test_validate_condition_grade_invalid() {
        assert!(validate_condition_grade("Z6").is_err());
        assert!(validate_condition_grade("Z5").is_err());
        assert!(validate_condition_grade("").is_err());
        assert!(validate_condition_grade("z0").is_err());
    }

    #[test]
    fn test_validate_status_valid() {
        for status in VALID_STATUSES {
            assert!(validate_status(status).is_ok());
        }
    }

    #[test]
    fn test_validate_status_invalid() {
        assert!(validate_status("sold").is_err());
        assert!(validate_status("").is_err());
        assert!(validate_status("missing").is_err());
    }

    #[test]
    fn test_validate_status_condition_accepts_valid_combinations() {
        assert!(validate_status_condition("owned", Some("Z0")).is_ok());
        assert!(validate_status_condition("duplicate", Some("Z4")).is_ok());
        assert!(validate_status_condition("wanted", None).is_ok());
        assert!(validate_status_condition("wanted", Some("Z2")).is_ok());
    }

    #[test]
    fn test_validate_status_condition_rejects_invalid_combinations() {
        assert!(validate_status_condition("owned", None).is_err());
        assert!(validate_status_condition("duplicate", None).is_err());
        assert!(validate_status_condition("wanted", Some("Z5")).is_err());
        assert!(validate_status_condition("missing", None).is_err());
    }

    #[test]
    fn test_normalize_collection_note_preserves_unicode_and_line_breaks() {
        let note = "  Erste Zeile\r\nZweite Zeile 🟡  ";
        assert_eq!(normalize_collection_note(Some(note)), Ok(Some(note)));
    }

    #[test]
    fn test_normalize_collection_note_turns_blank_text_into_none() {
        assert_eq!(normalize_collection_note(Some(" \n\t ")), Ok(None));
        assert_eq!(normalize_collection_note(None), Ok(None));
    }

    #[test]
    fn test_normalize_collection_note_counts_unicode_characters() {
        let valid = "ä".repeat(MAX_COLLECTION_NOTE_LENGTH);
        assert!(normalize_collection_note(Some(&valid)).is_ok());

        let invalid = "🟡".repeat(MAX_COLLECTION_NOTE_LENGTH + 1);
        assert!(normalize_collection_note(Some(&invalid)).is_err());
    }

    #[test]
    fn test_validate_collection_sort() {
        for sort in VALID_COLLECTION_SORTS {
            assert!(validate_collection_sort(sort).is_ok());
        }
        assert!(validate_collection_sort("publisher").is_err());
        assert!(validate_collection_sort("").is_err());
    }

    #[test]
    fn test_validate_sort_direction() {
        for direction in VALID_SORT_DIRECTIONS {
            assert!(validate_sort_direction(direction).is_ok());
        }
        assert!(validate_sort_direction("sideways").is_err());
        assert!(validate_sort_direction("").is_err());
    }

    #[test]
    fn test_validate_missing_collection_sort() {
        for sort in ["series", "issue_number", "title", "author"] {
            assert!(validate_missing_collection_sort(sort).is_ok());
        }
        assert!(validate_missing_collection_sort("condition").is_err());
        assert!(validate_missing_collection_sort("added").is_err());
    }

    #[test]
    fn test_collection_entry_response_from_row() {
        let row = CollectionEntryRow {
            id: 1,
            user_id: 10,
            issue_id: 100,
            copy_number: 1,
            edition_specified: true,
            condition_grade: Some("Z2".to_string()),
            status: "owned".to_string(),
            notes: Some("Nice copy".to_string()),
            revision: 7,
            created_at: chrono::NaiveDateTime::default(),
            updated_at: chrono::NaiveDateTime::default(),
            edition: EditionSummary {
                id: 3,
                key: "2".to_string(),
                name: "2. Auflage".to_string(),
                is_main: false,
                is_only: false,
            },
            issue_number: 42,
            issue_number_end: Some(43),
            title: "Test Issue".to_string(),
            novels: sqlx::types::Json(vec![NovelSummary {
                id: 7,
                title: "Test Novel".to_string(),
            }]),
            cover_url: Some("http://example.com/cover.jpg".to_string()),
            cover_local_path: None,
            cover_edition: None,
            series_id: 5,
            series_name: "Test Series".to_string(),
            series_slug: "test-series".to_string(),
        };

        let response = CollectionEntryResponse::from(&row);
        assert_eq!(response.id, 1);
        assert_eq!(response.issue_number, 42);
        assert_eq!(response.issue_number_end, Some(43));
        assert_eq!(response.edition.as_ref().unwrap().name, "2. Auflage");
        assert_eq!(response.novels[0].title, "Test Novel");
        assert_eq!(response.condition_grade, Some("Z2".to_string()));
        assert_eq!(response.status, "owned");
        assert_eq!(response.series_slug, "test-series");
        assert_eq!(response.notes, Some("Nice copy".to_string()));
        assert_eq!(response.copy_number, Some(1));
        assert!(response.edition_specified);
        assert_eq!(response.revision, Some(7));
        assert!(response.created_at.is_some());
        assert!(response.updated_at.is_some());
    }

    /// Receipts of offline changes keep the response of their time.
    #[test]
    fn stored_results_from_before_editions_stay_readable() {
        let result: CollectionSyncResult = serde_json::from_str(
            r#"{
                "mutation_id": "18b89e92-36d8-4e12-a5c2-6f79a78fb929",
                "status": "applied",
                "entry": {
                    "id": 1, "issue_id": 2, "issue_number": 3, "title": "Title",
                    "series_id": 4, "series_name": "Series", "series_slug": "series",
                    "cover_url": null, "cover_local_path": null, "copy_number": 1,
                    "edition_label": null, "condition_grade": "Z1", "status": "owned",
                    "notes": null, "revision": 1, "created_at": null, "updated_at": null
                },
                "error": null,
                "code": null
            }"#,
        )
        .unwrap();
        let entry = result.entry.unwrap();
        assert_eq!(entry.edition, None);
        assert_eq!(entry.issue_number_end, None);
        assert_eq!(entry.novels, [] as [NovelSummary; 0]);
    }

    #[test]
    fn test_default_query_params() {
        let params: CollectionQueryParams = serde_json::from_str(r"{}").unwrap();
        assert_eq!(params.page, 1);
        assert_eq!(params.per_page, 50);
        assert!(params.series_slug.is_none());
        assert!(params.status.is_none());
    }

    #[test]
    fn test_add_request_deserialization() {
        let json = r#"{"issue_id": 42, "condition_grade": "Z1"}"#;
        let req: AddCollectionEntryRequest = serde_json::from_str(json).unwrap();
        assert_eq!(req.issue_id, 42);
        assert_eq!(req.condition_grade.as_deref(), Some("Z1"));
        assert!(req.status.is_none());
        assert!(req.copy_number.is_none());
    }

    #[test]
    fn test_update_request_all_none() {
        let json = r"{}";
        let req: UpdateCollectionEntryRequest = serde_json::from_str(json).unwrap();
        assert!(req.condition_grade.is_none());
        assert!(req.status.is_none());
        assert!(req.notes.is_none());
    }

    #[test]
    fn mutation_id_accepts_uuid_shape_and_rejects_other_values() {
        assert!(validate_mutation_id("18b89e92-36d8-4e12-a5c2-6f79a78fb929").is_ok());
        assert!(validate_mutation_id("18B89E92-36D8-4E12-A5C2-6F79A78FB929").is_ok());
        assert!(validate_mutation_id("not-a-uuid").is_err());
        assert!(validate_mutation_id("18b89e9236d84e12a5c26f79a78fb9290000").is_err());
        assert!(validate_mutation_id("18b89e92_36d8-4e12-a5c2-6f79a78fb929").is_err());
    }

    #[test]
    fn sync_mutation_exposes_stable_identity_and_operation() {
        let mutation: CollectionSyncMutation = serde_json::from_str(
            r#"{
                "operation": "update",
                "mutation_id": "18b89e92-36d8-4e12-a5c2-6f79a78fb929",
                "entry_id": 42,
                "base_revision": 3,
                "changes": {"condition_grade": "Z2"}
            }"#,
        )
        .unwrap();
        assert_eq!(
            mutation.mutation_id(),
            "18b89e92-36d8-4e12-a5c2-6f79a78fb929"
        );
        assert_eq!(mutation.operation(), "update");
    }
}
