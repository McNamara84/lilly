use lilly_importer_adapters::{LogoBackdrop, SeriesLogo, series_logo};
use serde::{Deserialize, Serialize};

#[derive(Debug, sqlx::FromRow)]
#[allow(dead_code)]
pub struct Series {
    pub id: u32,
    pub name: String,
    pub slug: String,
    pub publisher: Option<String>,
    pub genre: Option<String>,
    pub frequency: Option<String>,
    pub total_issues: Option<u32>,
    pub status: String,
    pub active: bool,
    pub source_key: Option<String>,
    pub source_record_id: Option<String>,
    pub source_url: Option<String>,
    pub created_at: chrono::NaiveDateTime,
    pub updated_at: chrono::NaiveDateTime,
}

#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[allow(dead_code)]
#[schema(as = series::SeriesResponse)]
pub struct SeriesResponse {
    pub id: u32,
    pub name: String,
    pub slug: String,
    pub publisher: Option<String>,
    pub genre: Option<String>,
    pub frequency: Option<String>,
    /// Known number of issues; null as long as it is unknown.
    pub total_issues: Option<u32>,
    /// Publication status: ongoing, completed as planned, or discontinued.
    #[schema(pattern = "^(running|completed|cancelled)$")]
    pub status: String,
    pub active: bool,
    pub source_key: Option<String>,
    pub source_record_id: Option<String>,
    pub source_url: Option<String>,
    /// Locally stored brand logo; `null` when the series has none.
    pub logo: Option<SeriesLogoResponse>,
    /// Published editions, starting with the main edition. Most series have only this one.
    pub active_editions: Vec<SeriesEdition>,
}

/// An edition whose issues everybody can browse.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, sqlx::FromRow, utoipa::ToSchema)]
#[schema(as = series::SeriesEdition)]
pub struct SeriesEdition {
    /// Stable identity within the series and value of the `edition` query parameter.
    #[sqlx(rename = "edition_key")]
    pub key: String,
    pub name: String,
    /// The edition that defines the size of the series.
    pub is_main: bool,
    /// How collectors recognise the edition, for example a green border.
    pub identification: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[schema(as = series::SeriesLogoResponse)]
pub struct SeriesLogoResponse {
    /// Path of a 640×256 pixel image on the application's own origin.
    pub asset_path: String,
    pub backdrop: SeriesLogoBackdrop,
}

/// Background on which the logo stays legible in every application theme.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
#[schema(as = series::SeriesLogoBackdrop)]
pub enum SeriesLogoBackdrop {
    Dark,
    Light,
}

impl From<&SeriesLogo> for SeriesLogoResponse {
    fn from(logo: &SeriesLogo) -> Self {
        Self {
            asset_path: logo.asset_path.to_string(),
            backdrop: match logo.backdrop {
                LogoBackdrop::Dark => SeriesLogoBackdrop::Dark,
                LogoBackdrop::Light => SeriesLogoBackdrop::Light,
            },
        }
    }
}

// Rows provide the fields through `db::editions::edition_columns!`.
/// The edition an issue belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, sqlx::FromRow, utoipa::ToSchema)]
#[schema(as = series::EditionSummary)]
pub struct EditionSummary {
    #[sqlx(rename = "edition_id")]
    pub id: u32,
    /// Stable identity within the series; the name can change.
    #[sqlx(rename = "edition_key")]
    pub key: String,
    #[sqlx(rename = "edition_name")]
    pub name: String,
    /// The edition that defines the size of the series.
    #[sqlx(rename = "edition_is_main")]
    #[serde(default = "true_by_default")]
    #[schema(required = true)]
    pub is_main: bool,
    /// The series has no other active edition, so its name distinguishes nothing.
    #[sqlx(rename = "edition_is_only")]
    #[serde(default = "true_by_default")]
    #[schema(required = true)]
    pub is_only: bool,
}

/// Stored results of offline changes can come from a time when every series had one edition and
/// every entry referred to it.
pub(super) const fn true_by_default() -> bool {
    true
}

#[cfg(test)]
impl EditionSummary {
    /// The edition of a series that has only one.
    pub(crate) fn only() -> Self {
        Self {
            id: 1,
            key: "1".to_string(),
            name: "1. Auflage".to_string(),
            is_main: true,
            is_only: true,
        }
    }
}

/// An issue in which a novel appeared, together with its edition.
#[derive(Debug, Clone, Serialize, sqlx::FromRow, utoipa::ToSchema)]
#[schema(as = series::IssueEdition)]
pub struct IssueEdition {
    pub issue_id: u32,
    #[sqlx(flatten)]
    pub edition: EditionSummary,
    /// How collectors recognise the edition, for example a green border.
    pub identification: Option<String>,
    #[allow(clippy::struct_field_names)]
    pub issue_number: u32,
    /// Last number of an issue that carries several, such as a double issue; otherwise null.
    #[allow(clippy::struct_field_names)]
    pub issue_number_end: Option<u32>,
    /// Contents in printed order. A double issue contains more than its counterparts.
    #[schema(value_type = Vec<u32>)]
    pub novel_ids: sqlx::types::Json<Vec<u32>>,
}

/// A story, independent of the editions in which it appeared.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, utoipa::ToSchema)]
#[schema(as = series::NovelSummary)]
pub struct NovelSummary {
    pub id: u32,
    pub title: String,
}

#[derive(Debug, sqlx::FromRow)]
#[allow(dead_code)]
pub struct Issue {
    pub id: u32,
    pub series_id: u32,
    #[sqlx(flatten)]
    pub edition: EditionSummary,
    #[allow(clippy::struct_field_names)]
    pub issue_number: u32,
    #[allow(clippy::struct_field_names)]
    pub issue_number_end: Option<u32>,
    pub title: String,
    pub published_at: Option<chrono::NaiveDate>,
    pub part_number: Option<u32>,
    pub part_total: Option<u32>,
    pub cycle: Option<String>,
    pub cover_url: Option<String>,
    pub cover_local_path: Option<String>,
    /// Edition or earlier publication whose cover stands in for the missing cover of this issue.
    pub cover_edition: Option<String>,
    pub cover_source_file: Option<String>,
    pub cover_source_sha1: Option<String>,
    pub cover_source_updated_at: Option<chrono::NaiveDateTime>,
    pub source_key: Option<String>,
    pub source_record_id: Option<String>,
    pub source_wiki_url: Option<String>,
    pub metadata_synced_at: Option<chrono::NaiveDateTime>,
    pub created_at: chrono::NaiveDateTime,
}

#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[allow(dead_code)]
#[schema(as = series::IssueResponse)]
pub struct IssueResponse {
    pub id: u32,
    pub series_id: u32,
    pub edition: EditionSummary,
    /// Number within the edition. The same number can exist in every edition of a series.
    #[allow(clippy::struct_field_names)]
    pub issue_number: u32,
    /// Last number of an issue that carries several, such as a double issue; otherwise null.
    #[allow(clippy::struct_field_names)]
    pub issue_number_end: Option<u32>,
    /// Stories in the issue, in printed order.
    pub novels: Vec<NovelSummary>,
    /// Visible issues that share a novel with this one, including the issue itself, starting
    /// with the main edition. Empty when there is no other issue to choose from.
    pub editions: Vec<IssueEdition>,
    pub title: String,
    pub authors: Vec<String>,
    pub published_at: Option<chrono::NaiveDate>,
    pub part_number: Option<u32>,
    pub part_total: Option<u32>,
    pub cycle: Option<String>,
    pub cover_artists: Vec<String>,
    pub keywords: Vec<String>,
    pub notes: Vec<String>,
    pub cover_url: Option<String>,
    pub cover_local_path: Option<String>,
    /// Edition or earlier publication whose cover stands in for the missing cover of this issue.
    pub cover_edition: Option<String>,
    pub source_key: Option<String>,
    pub source_record_id: Option<String>,
    pub source_wiki_url: Option<String>,
}

/// Enough to name another issue and to link to it.
#[derive(Debug, PartialEq, Eq, Serialize, sqlx::FromRow, utoipa::ToSchema)]
#[schema(as = series::IssueNeighbour)]
pub struct IssueNeighbour {
    pub id: u32,
    #[allow(clippy::struct_field_names)]
    pub issue_number: u32,
    #[allow(clippy::struct_field_names)]
    pub issue_number_end: Option<u32>,
}

/// Only for the single issue, so that lists and the offline copy stay as they are.
#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = series::IssueDetailResponse)]
pub struct IssueDetailResponse {
    #[serde(flatten)]
    pub issue: IssueResponse,
    /// The issue before this one in the same edition; null for the first one.
    pub previous: Option<IssueNeighbour>,
    /// The issue after this one in the same edition; null for the last one.
    pub next: Option<IssueNeighbour>,
}

#[derive(Debug, sqlx::FromRow)]
#[allow(dead_code)]
pub struct ImportJob {
    pub id: u32,
    pub series_id: u32,
    pub adapter_name: String,
    pub source_key: Option<String>,
    pub trigger_type: String,
    pub scheduled_for: Option<chrono::NaiveDateTime>,
    pub status: String,
    pub total_issues: u32,
    pub imported_issues: u32,
    pub created_issues: u32,
    pub updated_issues: u32,
    pub unchanged_issues: u32,
    pub skipped_issues: u32,
    pub failed_issues: u32,
    pub error_message: Option<String>,
    pub started_by: Option<u32>,
    pub started_at: Option<chrono::NaiveDateTime>,
    pub completed_at: Option<chrono::NaiveDateTime>,
    pub created_at: chrono::NaiveDateTime,
    pub updated_at: chrono::NaiveDateTime,
    pub cancel_requested_at: Option<chrono::NaiveDateTime>,
    pub cancel_requested_by: Option<u32>,
    pub retry_of_job_id: Option<u32>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[allow(dead_code)]
#[schema(as = series::ImportJobResponse)]
pub struct ImportJobResponse {
    pub id: u32,
    pub series_id: u32,
    pub series_slug: String,
    pub adapter_name: String,
    pub source_key: Option<String>,
    pub trigger_type: String,
    #[schema(format = "local-date-time")]
    pub scheduled_for: Option<chrono::NaiveDateTime>,
    pub status: String,
    pub total_issues: u32,
    pub imported_issues: u32,
    pub created_issues: u32,
    pub updated_issues: u32,
    pub unchanged_issues: u32,
    pub skipped_issues: u32,
    pub failed_issues: u32,
    pub error_message: Option<String>,
    pub started_by: Option<u32>,
    #[schema(format = "local-date-time")]
    pub started_at: Option<chrono::NaiveDateTime>,
    #[schema(format = "local-date-time")]
    pub completed_at: Option<chrono::NaiveDateTime>,
    #[schema(format = "local-date-time")]
    pub created_at: chrono::NaiveDateTime,
    #[schema(format = "local-date-time")]
    pub updated_at: chrono::NaiveDateTime,
    #[schema(format = "local-date-time")]
    pub cancel_requested_at: Option<chrono::NaiveDateTime>,
    pub cancel_requested_by: Option<u32>,
    pub retry_of_job_id: Option<u32>,
}

#[derive(Debug, Serialize, sqlx::FromRow, utoipa::ToSchema)]
#[schema(as = series::ImportJobError)]
pub struct ImportJobError {
    pub id: u32,
    pub job_id: u32,
    pub source_key: String,
    pub edition_key: String,
    /// Distinguishes equal numbers of several editions.
    pub edition_name: String,
    pub issue_number: Option<u32>,
    pub source_record_id: Option<String>,
    pub stage: String,
    pub severity: String,
    pub code: String,
    pub message: String,
    #[schema(format = "local-date-time")]
    pub created_at: chrono::NaiveDateTime,
}

impl SeriesResponse {
    pub fn new(s: &Series, active_editions: Vec<SeriesEdition>) -> Self {
        Self {
            id: s.id,
            name: s.name.clone(),
            slug: s.slug.clone(),
            publisher: s.publisher.clone(),
            genre: s.genre.clone(),
            frequency: s.frequency.clone(),
            total_issues: s.total_issues,
            status: s.status.clone(),
            active: s.active,
            source_key: s.source_key.clone(),
            source_record_id: s.source_record_id.clone(),
            source_url: s.source_url.clone(),
            logo: series_logo(&s.slug).map(SeriesLogoResponse::from),
            active_editions,
        }
    }
}

impl IssueResponse {
    /// Build an `IssueResponse` from an `Issue` row plus its related data.
    pub fn from_issue_with_relations(
        i: &Issue,
        novels: Vec<NovelSummary>,
        editions: Vec<IssueEdition>,
        authors: Vec<String>,
        cover_artists: Vec<String>,
        keywords: Vec<String>,
        notes: Vec<String>,
    ) -> Self {
        Self {
            id: i.id,
            series_id: i.series_id,
            edition: i.edition.clone(),
            issue_number: i.issue_number,
            issue_number_end: i.issue_number_end,
            novels,
            editions,
            title: i.title.clone(),
            authors,
            published_at: i.published_at,
            part_number: i.part_number,
            part_total: i.part_total,
            cycle: i.cycle.clone(),
            cover_artists,
            keywords,
            notes,
            cover_url: i.cover_url.clone(),
            cover_local_path: i.cover_local_path.clone(),
            cover_edition: i.cover_edition.clone(),
            source_key: i.source_key.clone(),
            source_record_id: i.source_record_id.clone(),
            source_wiki_url: i.source_wiki_url.clone(),
        }
    }
}

impl ImportJobResponse {
    pub fn from_job_with_slug(j: &ImportJob, series_slug: String) -> Self {
        Self {
            id: j.id,
            series_id: j.series_id,
            series_slug,
            adapter_name: j.adapter_name.clone(),
            source_key: j.source_key.clone(),
            trigger_type: j.trigger_type.clone(),
            scheduled_for: j.scheduled_for,
            status: j.status.clone(),
            total_issues: j.total_issues,
            imported_issues: j.imported_issues,
            created_issues: j.created_issues,
            updated_issues: j.updated_issues,
            unchanged_issues: j.unchanged_issues,
            skipped_issues: j.skipped_issues,
            failed_issues: j.failed_issues,
            error_message: j.error_message.clone(),
            started_by: j.started_by,
            started_at: j.started_at,
            completed_at: j.completed_at,
            created_at: j.created_at,
            updated_at: j.updated_at,
            cancel_requested_at: j.cancel_requested_at,
            cancel_requested_by: j.cancel_requested_by,
            retry_of_job_id: j.retry_of_job_id,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_series_response_from_series() {
        let series = Series {
            id: 1,
            name: "Maddrax".to_string(),
            slug: "maddrax".to_string(),
            publisher: Some("Bastei Lübbe".to_string()),
            genre: Some("Science Fiction".to_string()),
            frequency: Some("weekly".to_string()),
            total_issues: Some(620),
            status: "running".to_string(),
            active: true,
            source_key: Some("maddraxikon".to_string()),
            source_record_id: Some("Hauptseite".to_string()),
            source_url: Some("https://maddraxikon.de".to_string()),
            created_at: chrono::NaiveDateTime::default(),
            updated_at: chrono::NaiveDateTime::default(),
        };
        let resp = SeriesResponse::new(&series, Vec::new());
        assert_eq!(resp.id, 1);
        assert_eq!(resp.name, "Maddrax");
        assert_eq!(resp.slug, "maddrax");
        assert_eq!(
            serde_json::to_value(&resp).unwrap()["logo"],
            serde_json::json!({
                "asset_path": "/series-logos/maddrax.webp",
                "backdrop": "dark"
            })
        );
        assert!(resp.active);
    }

    #[test]
    fn test_issue_response_from_issue() {
        let issue = Issue {
            id: 1,
            series_id: 1,
            edition: EditionSummary {
                id: 3,
                key: "2".to_string(),
                name: "2. Auflage".to_string(),
                is_main: false,
                is_only: false,
            },
            issue_number: 42,
            issue_number_end: Some(43),
            title: "Die Welt bricht auseinander".to_string(),
            published_at: None,
            part_number: Some(1),
            part_total: Some(2),
            cycle: Some("Zyklus 3".to_string()),
            cover_url: None,
            cover_local_path: None,
            cover_edition: None,
            cover_source_file: None,
            cover_source_sha1: None,
            cover_source_updated_at: None,
            source_key: Some("maddraxikon".to_string()),
            source_record_id: Some("Quelle:MX42".to_string()),
            source_wiki_url: None,
            metadata_synced_at: None,
            created_at: chrono::NaiveDateTime::default(),
        };
        let resp = IssueResponse::from_issue_with_relations(
            &issue,
            vec![NovelSummary {
                id: 7,
                title: "Die Welt bricht auseinander".to_string(),
            }],
            Vec::new(),
            vec!["Jo Zybell".to_string()],
            vec!["Koveck".to_string()],
            vec!["Erde".to_string(), "Parallelwelt".to_string()],
            vec!["Jubiläumsausgabe".to_string()],
        );
        assert_eq!(resp.issue_number, 42);
        assert_eq!(resp.issue_number_end, Some(43));
        assert_eq!(resp.edition.key, "2");
        assert_eq!(resp.novels[0].id, 7);
        assert_eq!(resp.title, "Die Welt bricht auseinander");
        assert_eq!(resp.authors, vec!["Jo Zybell"]);
        assert_eq!(resp.cover_artists, vec!["Koveck"]);
        assert_eq!(resp.keywords, vec!["Erde", "Parallelwelt"]);
        assert_eq!(resp.notes, vec!["Jubiläumsausgabe"]);
        assert_eq!(resp.part_number, Some(1));
        assert_eq!(resp.part_total, Some(2));
    }

    #[test]
    fn test_import_job_response_from_job() {
        let job = ImportJob {
            id: 1,
            series_id: 1,
            adapter_name: "maddrax".to_string(),
            source_key: Some("maddraxikon".to_string()),
            trigger_type: "manual".to_string(),
            scheduled_for: None,
            status: "running".to_string(),
            total_issues: 620,
            imported_issues: 150,
            created_issues: 100,
            updated_issues: 50,
            unchanged_issues: 0,
            skipped_issues: 0,
            failed_issues: 0,
            error_message: None,
            started_by: Some(1),
            started_at: Some(chrono::NaiveDateTime::default()),
            completed_at: None,
            created_at: chrono::NaiveDateTime::default(),
            updated_at: chrono::NaiveDateTime::default(),
            cancel_requested_at: None,
            cancel_requested_by: None,
            retry_of_job_id: None,
        };
        let resp = ImportJobResponse::from_job_with_slug(&job, "maddrax".to_string());
        assert_eq!(resp.adapter_name, "maddrax");
        assert_eq!(resp.series_slug, "maddrax");
        assert_eq!(resp.total_issues, 620);
        assert_eq!(resp.imported_issues, 150);
    }

    #[test]
    fn test_series_response_serialization() {
        let resp = SeriesResponse {
            id: 1,
            name: "Test".to_string(),
            slug: "test".to_string(),
            publisher: None,
            genre: None,
            frequency: None,
            total_issues: None,
            status: "running".to_string(),
            active: false,
            source_key: None,
            source_record_id: None,
            source_url: None,
            logo: None,
            active_editions: Vec::new(),
        };
        let json = serde_json::to_value(&resp).unwrap();
        assert_eq!(json["id"], 1);
        assert_eq!(json["active"], false);
        assert!(json["logo"].is_null());
    }

    #[test]
    fn logo_backdrops_are_exposed_as_lowercase_values() {
        let logo = SeriesLogo {
            series_slug: "example",
            asset_path: "/series-logos/example.webp",
            source_url: "https://example.test/logo.png",
            backdrop: LogoBackdrop::Light,
            variant: None,
        };
        assert_eq!(
            serde_json::to_value(SeriesLogoResponse::from(&logo)).unwrap(),
            serde_json::json!({
                "asset_path": "/series-logos/example.webp",
                "backdrop": "light"
            })
        );
    }
}
