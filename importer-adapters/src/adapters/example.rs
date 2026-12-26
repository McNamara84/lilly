//! Smallest complete import module, usable as a template for a new series.
//!
//! It serves one fixed issue without any network access. CI runs it through the
//! shared contract, the registry, the import service with `MariaDB`, and the admin
//! interface in the browser tests. Production never registers it.

use async_trait::async_trait;
use chrono::NaiveDate;
use lilly_importer_core::{
    AdapterError, CoverData, CoverFetchResult, CoverIdentity, IssueData, ReferenceRecord,
    SeriesData, SeriesStatus, SourceDescriptor, SourceReference, WikiAdapter,
};

const COVER_SHA1: &str = "e2e0000000000000000000000000000000000000";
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

pub struct ExampleAdapter;

#[async_trait]
impl WikiAdapter for ExampleAdapter {
    fn name(&self) -> &'static str {
        "e2e-fixture"
    }

    fn display_name(&self) -> &'static str {
        DESCRIPTOR.display_name
    }

    fn version(&self) -> &'static str {
        "1.0"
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
            authors: &["LILLY Test Suite"],
            published_at: NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
        }]
    }

    async fn fetch_series_metadata(&self) -> Result<SeriesData, AdapterError> {
        Ok(SeriesData {
            name: DESCRIPTOR.series_name.to_string(),
            slug: DESCRIPTOR.series_slug.to_string(),
            publisher: Some("LILLY Tests".to_string()),
            genre: Some("Test Fixture".to_string()),
            frequency: None,
            total_issues: Some(1),
            status: SeriesStatus::Completed,
            source: SourceReference {
                source_key: DESCRIPTOR.source_key.to_string(),
                source_record_id: DESCRIPTOR.series_record_id.to_string(),
                source_url: DESCRIPTOR.series_url.to_string(),
            },
        })
    }

    async fn fetch_issue_list(&self) -> Result<Vec<u32>, AdapterError> {
        Ok(vec![1])
    }

    async fn fetch_issue_details(&self, issue_number: u32) -> Result<IssueData, AdapterError> {
        if issue_number != 1 {
            return Err(AdapterError::NotFound(format!("issue {issue_number}")));
        }

        Ok(IssueData {
            issue_number,
            title: "Deterministic E2E Issue".to_string(),
            authors: vec!["LILLY Test Suite".to_string()],
            published_at: NaiveDate::from_ymd_opt(2026, 1, 1),
            part_number: None,
            part_total: None,
            cycle: None,
            cover_artists: Vec::new(),
            keywords: vec!["e2e".to_string()],
            notes: Vec::new(),
            source: SourceReference {
                source_key: DESCRIPTOR.source_key.to_string(),
                source_record_id: "Issue:E2E-1".to_string(),
                source_url: "https://example.test/issues/e2e-1".to_string(),
            },
        })
    }

    async fn fetch_cover(
        &self,
        issue_number: u32,
        known_source_sha1: Option<&str>,
    ) -> Result<CoverFetchResult, AdapterError> {
        if issue_number != 1 {
            return Err(AdapterError::NotFound(format!("cover {issue_number}")));
        }
        let identity = CoverIdentity {
            file_name: "001tibi.png".to_string(),
            source_sha1: COVER_SHA1.to_string(),
            source_updated_at: "2026-08-14T12:00:00Z".parse().unwrap(),
        };
        if known_source_sha1 == Some(COVER_SHA1) {
            Ok(CoverFetchResult::Unchanged(identity))
        } else {
            Ok(CoverFetchResult::Downloaded {
                data: CoverData {
                    bytes: COVER_PNG.to_vec(),
                    content_type: "image/png".to_string(),
                },
                identity,
            })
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
        assert_eq!(adapter.fetch_issue_list().await.unwrap(), vec![1]);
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
            adapter.fetch_cover(1, Some(COVER_SHA1)).await.unwrap(),
            CoverFetchResult::Unchanged(_)
        ));
    }

    #[tokio::test]
    async fn test_fixture_adapter_rejects_unknown_issue() {
        assert!(matches!(
            ExampleAdapter.fetch_issue_details(2).await,
            Err(AdapterError::NotFound(_))
        ));
    }
}
