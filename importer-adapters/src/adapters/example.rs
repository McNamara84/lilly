//! Smallest complete import module, usable as a template for a new series.
//!
//! It serves a few fixed issues without any network access, and two further editions that
//! cover every case an edition plan can describe. CI runs it through the shared contract,
//! the registry, the import service with `MariaDB`, and the admin interface in the browser
//! tests. Production never registers it.

use async_trait::async_trait;
use chrono::{Days, NaiveDate};
use lilly_importer_core::{
    AdapterError, CoverData, CoverFetchResult, CoverIdentity, EditionException, EditionNovel,
    EditionPlan, EditionSection, IssueData, NovelData, ReferenceRecord, SeriesData, SeriesStatus,
    SourceDescriptor, SourceReference, WikiAdapter,
};

const ISSUE_COUNT: u32 = 4;
const AUTHOR: &str = "LILLY Test Suite";
const EDITIONS_URL: &str = "https://example.test/series/e2e/editions";
const COVER_PNG: &[u8] = &[
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
    0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 8, 215, 99, 248, 207, 192, 240, 31, 0, 5,
    0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
];

const DESCRIPTOR: SourceDescriptor = SourceDescriptor {
    source_key: "e2e-fixture",
    display_name: "E2E Fixture",
    allowed_host: "example.test",
    series_name: "ZZZ E2E Fixture Series",
    series_slug: "e2e-fixture-series",
    series_record_id: "Series:E2E",
    series_url: "https://example.test/series/e2e",
};

/// Both editions contain this novel instead of the one in issue 2.
const REPLACEMENT: EditionNovel = EditionNovel::Additional(2);

/// | Issue | Second edition          | Third edition       |
/// |-------|-------------------------|---------------------|
/// | 1     | additional novel 1      | novel of issue 1    |
/// | 2     | novel of issue 1        | additional novel 2  |
/// | 3     | additional novel 2      |                     |
/// | 4/5   | novels of issues 3 and 4|                     |
const EDITIONS: [EditionPlan; 2] = [
    EditionPlan {
        key: "2",
        name: "2. Auflage",
        identification: Some("grüner Rand"),
        source_url: EDITIONS_URL,
        sections: &[
            EditionSection {
                first_number: 1,
                last_number: 1,
                first_novel: EditionNovel::Additional(1),
                novels_per_issue: 1,
                exceptions: &[],
            },
            EditionSection {
                first_number: 2,
                last_number: 3,
                first_novel: EditionNovel::Main(1),
                novels_per_issue: 1,
                exceptions: &[EditionException {
                    number: 3,
                    novels: &[REPLACEMENT],
                    source: EDITIONS_URL,
                }],
            },
            EditionSection {
                first_number: 4,
                last_number: 5,
                first_novel: EditionNovel::Main(3),
                novels_per_issue: 2,
                exceptions: &[],
            },
        ],
    },
    EditionPlan {
        key: "3",
        name: "3. Auflage",
        identification: Some("blauer Rand"),
        source_url: EDITIONS_URL,
        sections: &[EditionSection {
            first_number: 1,
            last_number: 2,
            first_novel: EditionNovel::Main(1),
            novels_per_issue: 1,
            exceptions: &[EditionException {
                number: 2,
                novels: &[REPLACEMENT],
                source: EDITIONS_URL,
            }],
        }],
    },
];

pub struct ExampleAdapter;

/// Weekly from the first day of 2026 on.
fn published_at(issue_number: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(2026, 1, 1).unwrap() + Days::new(u64::from(issue_number - 1) * 7)
}

fn cover_sha1(issue_number: u32) -> String {
    format!("e2e{:037}", issue_number - 1)
}

fn source(record_id: String, page: &str) -> SourceReference {
    SourceReference {
        source_key: DESCRIPTOR.source_key.to_string(),
        source_record_id: record_id,
        source_url: format!("https://example.test/{page}"),
    }
}

#[async_trait]
impl WikiAdapter for ExampleAdapter {
    fn name(&self) -> &'static str {
        "e2e-fixture"
    }

    fn display_name(&self) -> &'static str {
        DESCRIPTOR.display_name
    }

    fn version(&self) -> &'static str {
        "1.1"
    }

    fn source_descriptor(&self) -> SourceDescriptor {
        DESCRIPTOR
    }

    fn covers_permitted(&self) -> bool {
        true
    }

    fn reference_records(&self) -> Vec<ReferenceRecord> {
        vec![ReferenceRecord {
            issue_number: 1,
            title: "Deterministic E2E Issue",
            authors: &[AUTHOR],
            published_at: published_at(1),
        }]
    }

    fn editions(&self) -> Vec<EditionPlan> {
        EDITIONS.to_vec()
    }

    async fn fetch_series_metadata(&self) -> Result<SeriesData, AdapterError> {
        Ok(SeriesData {
            name: DESCRIPTOR.series_name.to_string(),
            slug: DESCRIPTOR.series_slug.to_string(),
            publisher: Some("LILLY Tests".to_string()),
            genre: Some("Test Fixture".to_string()),
            frequency: None,
            total_issues: Some(ISSUE_COUNT),
            status: SeriesStatus::Completed,
            source: SourceReference {
                source_key: DESCRIPTOR.source_key.to_string(),
                source_record_id: DESCRIPTOR.series_record_id.to_string(),
                source_url: DESCRIPTOR.series_url.to_string(),
            },
        })
    }

    async fn fetch_issue_list(&self) -> Result<Vec<u32>, AdapterError> {
        Ok((1..=ISSUE_COUNT).collect())
    }

    async fn fetch_issue_details(&self, issue_number: u32) -> Result<IssueData, AdapterError> {
        if !(1..=ISSUE_COUNT).contains(&issue_number) {
            return Err(AdapterError::NotFound(format!("issue {issue_number}")));
        }

        Ok(IssueData {
            issue_number,
            title: if issue_number == 1 {
                "Deterministic E2E Issue".to_string()
            } else {
                format!("E2E Novel {issue_number}")
            },
            authors: vec![AUTHOR.to_string()],
            published_at: Some(published_at(issue_number)),
            part_number: None,
            part_total: None,
            cycle: None,
            cover_artists: Vec::new(),
            keywords: vec!["e2e".to_string()],
            notes: Vec::new(),
            source: source(
                format!("Issue:E2E-{issue_number}"),
                &format!("issues/e2e-{issue_number}"),
            ),
        })
    }

    async fn fetch_additional_novel(&self, number: u32) -> Result<NovelData, AdapterError> {
        let (title, first_publication) = match number {
            1 => ("E2E Novel From Another Series", Some("E2E Magazin 7")),
            2 => ("E2E Replacement Novel", None),
            _ => return Err(AdapterError::NotFound(format!("additional novel {number}"))),
        };
        Ok(NovelData {
            title: title.to_string(),
            authors: vec![AUTHOR.to_string()],
            part_number: None,
            part_total: None,
            cycle: None,
            keywords: vec!["e2e".to_string()],
            notes: Vec::new(),
            first_publication: first_publication.map(str::to_string),
            source: source(
                format!("Novel:E2E-{number}"),
                &format!("novels/e2e-{number}"),
            ),
        })
    }

    async fn fetch_cover(
        &self,
        issue_number: u32,
        known_source_sha1: Option<&str>,
    ) -> Result<CoverFetchResult, AdapterError> {
        if !(1..=ISSUE_COUNT).contains(&issue_number) {
            return Err(AdapterError::NotFound(format!("cover {issue_number}")));
        }
        Ok(cover(
            format!("{issue_number:03}tibi.png"),
            cover_sha1(issue_number),
            known_source_sha1,
        ))
    }

    async fn fetch_additional_cover(
        &self,
        number: u32,
        known_source_sha1: Option<&str>,
    ) -> Result<CoverFetchResult, AdapterError> {
        if number != 1 {
            return Err(AdapterError::NotFound(format!(
                "cover of additional novel {number}"
            )));
        }
        Ok(cover(
            "magazine-7.png".to_string(),
            "e2ea000000000000000000000000000000000007".to_string(),
            known_source_sha1,
        ))
    }
}

fn cover(
    file_name: String,
    source_sha1: String,
    known_source_sha1: Option<&str>,
) -> CoverFetchResult {
    let identity = CoverIdentity {
        file_name,
        source_sha1,
        source_updated_at: "2026-08-14T12:00:00Z".parse().unwrap(),
    };
    if known_source_sha1 == Some(identity.source_sha1.as_str()) {
        CoverFetchResult::Unchanged(identity)
    } else {
        CoverFetchResult::Downloaded {
            data: CoverData {
                bytes: COVER_PNG.to_vec(),
                content_type: "image/png".to_string(),
            },
            identity,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn example_passes_the_shared_contract() {
        lilly_importer_core::verify_adapter_contract(&ExampleAdapter)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn test_fixture_adapter_returns_deterministic_data() {
        let adapter = ExampleAdapter;

        assert_eq!(adapter.name(), "e2e-fixture");
        assert_eq!(adapter.fetch_issue_list().await.unwrap(), [1, 2, 3, 4]);
        let series = adapter.fetch_series_metadata().await.unwrap();
        assert_eq!(series.slug, "e2e-fixture-series");
        assert_eq!(series.name, "ZZZ E2E Fixture Series");
        assert_eq!(
            adapter.fetch_issue_details(1).await.unwrap().title,
            "Deterministic E2E Issue"
        );
        assert_eq!(adapter.reference_records().len(), 1);
        assert_eq!(adapter.reference_records()[0].issue_number, 1);
        let cover = adapter.fetch_cover(1, None).await.unwrap();
        assert!(matches!(cover, CoverFetchResult::Downloaded { .. }));
        assert!(matches!(
            adapter.fetch_cover(1, Some(&cover_sha1(1))).await.unwrap(),
            CoverFetchResult::Unchanged(_)
        ));
    }

    #[tokio::test]
    async fn test_fixture_adapter_rejects_unknown_issue() {
        assert!(matches!(
            ExampleAdapter.fetch_issue_details(5).await,
            Err(AdapterError::NotFound(_))
        ));
        assert!(matches!(
            ExampleAdapter.fetch_additional_novel(3).await,
            Err(AdapterError::NotFound(_))
        ));
    }

    /// The database and browser tests rely on these cases.
    #[test]
    fn the_editions_cover_every_kind_of_section() {
        use EditionNovel::{Additional, Main};
        let contents = |plan: &EditionPlan| {
            plan.issues()
                .into_iter()
                .map(|issue| (issue.label(), issue.novels))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            contents(&EDITIONS[0]),
            [
                ("1".to_string(), vec![Additional(1)]),
                ("2".to_string(), vec![Main(1)]),
                ("3".to_string(), vec![Additional(2)]),
                ("4–5".to_string(), vec![Main(3), Main(4)]),
            ]
        );
        assert_eq!(
            contents(&EDITIONS[1]),
            [
                ("1".to_string(), vec![Main(1)]),
                ("2".to_string(), vec![Additional(2)]),
            ]
        );
    }
}
