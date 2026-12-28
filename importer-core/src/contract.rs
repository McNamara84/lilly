//! Reusable conformance checks for source adapters.

use std::collections::BTreeSet;

use crate::{
    AdapterError, CoverFetchResult, EditionNovel, SourceReference, WikiAdapter, additional_novels,
    fetch_additional_novel, normalize_and_validate_issue, normalize_and_validate_series,
    validate_edition_plans, validate_reference_record, validate_source_reference,
};

/// Exercise the source-independent identity, success and idempotency contract.
///
/// Adapter crates should call this function with deterministic fixture-backed
/// transports. Live sources are deliberately unsuitable for repeatable tests.
pub async fn verify_adapter_contract(adapter: &dyn WikiAdapter) -> Result<(), AdapterError> {
    validate_identity(adapter)?;
    let descriptor = adapter.source_descriptor();
    let first_series =
        normalize_and_validate_series(descriptor, adapter.fetch_series_metadata().await?)?;
    let second_series =
        normalize_and_validate_series(descriptor, adapter.fetch_series_metadata().await?)?;
    if first_series != second_series {
        return Err(contract_error("series metadata is not idempotent"));
    }

    let first_numbers = validate_issue_numbers(adapter.fetch_issue_list().await?)?;
    let second_numbers = validate_issue_numbers(adapter.fetch_issue_list().await?)?;
    if first_numbers != second_numbers {
        return Err(contract_error("issue discovery is not idempotent"));
    }

    let references = adapter.reference_records();
    for reference in &references {
        if !first_numbers.contains(&reference.issue_number) {
            return Err(contract_error(&format!(
                "reference issue {} is absent from discovery",
                reference.issue_number
            )));
        }

        let first_issue = normalize_and_validate_issue(
            descriptor,
            reference.issue_number,
            adapter.fetch_issue_details(reference.issue_number).await?,
        )?;
        validate_reference_record(&references, &first_issue)?;
        let second_issue = normalize_and_validate_issue(
            descriptor,
            reference.issue_number,
            adapter.fetch_issue_details(reference.issue_number).await?,
        )?;
        validate_reference_record(&references, &second_issue)?;
        if first_issue != second_issue {
            return Err(contract_error(&format!(
                "issue {} is not idempotent",
                reference.issue_number
            )));
        }

        verify_cover(adapter, EditionNovel::Main(reference.issue_number)).await?;
    }

    verify_editions(adapter).await
}

async fn verify_cover(adapter: &dyn WikiAdapter, novel: EditionNovel) -> Result<(), AdapterError> {
    let first = novel.fetch_cover(adapter, None).await?;
    if first != novel.fetch_cover(adapter, None).await? {
        return Err(contract_error(&format!(
            "the cover of {novel} is not idempotent"
        )));
    }
    if let CoverFetchResult::Downloaded { identity, .. } = first {
        let unchanged = novel
            .fetch_cover(adapter, Some(&identity.source_sha1))
            .await?;
        if unchanged != CoverFetchResult::Unchanged(identity) {
            return Err(contract_error(&format!(
                "the cover of {novel} ignores its known source revision"
            )));
        }
    }
    Ok(())
}

/// Check the plans of further editions and the novels that only they contain.
async fn verify_editions(adapter: &dyn WikiAdapter) -> Result<(), AdapterError> {
    let plans = adapter.editions();
    validate_edition_plans(adapter.source_descriptor(), &plans)
        .map_err(|error| contract_error(&error.to_string()))?;
    for plan in &plans {
        if let Some(finding) = plan.structure_findings().first() {
            return Err(contract_error(&format!(
                "edition '{}': {}",
                plan.key, finding.message
            )));
        }
    }
    let mut identities = BTreeSet::new();
    for number in additional_novels(&plans) {
        let novel = fetch_additional_novel(adapter, number).await?;
        if novel != fetch_additional_novel(adapter, number).await? {
            return Err(contract_error(&format!(
                "additional novel {number} is not idempotent"
            )));
        }
        if !identities.insert(novel.source.source_record_id) {
            return Err(contract_error(&format!(
                "additional novel {number} shares its source record with another one"
            )));
        }
        if novel.first_publication.is_some() {
            verify_cover(adapter, EditionNovel::Additional(number)).await?;
        }
    }
    Ok(())
}

/// Check the identifiers that configuration, database and interface rely on.
fn validate_identity(adapter: &dyn WikiAdapter) -> Result<(), AdapterError> {
    let descriptor = adapter.source_descriptor();
    for (field, value) in [
        ("name", adapter.name()),
        ("source key", descriptor.source_key),
        ("series slug", descriptor.series_slug),
    ] {
        let is_slug = value.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
        });
        if !is_slug {
            return Err(contract_error(&format!(
                "{field} '{value}' must consist of lowercase words joined by hyphens"
            )));
        }
    }
    let is_version = adapter
        .version()
        .split_once('.')
        .is_some_and(|(major, minor)| major.parse::<u16>().is_ok() && minor.parse::<u16>().is_ok());
    if !is_version {
        return Err(contract_error(&format!(
            "version '{}' must have the form MAJOR.MINOR",
            adapter.version()
        )));
    }
    validate_source_reference(
        descriptor,
        &SourceReference {
            source_key: descriptor.source_key.to_string(),
            source_record_id: descriptor.series_record_id.to_string(),
            source_url: descriptor.series_url.to_string(),
        },
    )
}

fn validate_issue_numbers(numbers: Vec<u32>) -> Result<BTreeSet<u32>, AdapterError> {
    if numbers.contains(&0) {
        return Err(contract_error("issue discovery returned zero"));
    }
    let count = numbers.len();
    let unique = numbers.into_iter().collect::<BTreeSet<_>>();
    if unique.len() != count {
        return Err(contract_error("issue discovery returned duplicates"));
    }
    Ok(unique)
}

fn contract_error(message: &str) -> AdapterError {
    AdapterError::Other(format!("Adapter contract violation: {message}"))
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use async_trait::async_trait;

    use super::*;
    use crate::{
        CoverData, CoverIdentity, EditionNovel, EditionPlan, EditionSection, IssueData, NovelData,
        ReferenceRecord, SeriesData, SeriesStatus, SourceDescriptor, SourceReference,
    };

    const DESCRIPTOR: SourceDescriptor = SourceDescriptor {
        source_key: "contract-test",
        display_name: "Contract Test",
        allowed_host: "example.test",
        series_name: "Contract Series",
        series_slug: "contract-series",
        series_record_id: "Series:Contract",
        series_url: "https://example.test/series/contract",
    };

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum FailureMode {
        ChangingSeriesMetadata,
        ChangingIssueDiscovery,
        ChangingIssueDetails,
        ChangingCover,
        IgnoredCoverRevision,
        ZeroIssueNumber,
        DuplicateIssueNumber,
        MissingReferenceIssue,
        InvalidName,
        InvalidVersion,
        ForeignSeriesHost,
        InvalidEditionKey,
        FaultyEdition,
        ChangingAdditionalNovel,
        SharedAdditionalNovel,
        MissingAdditionalCover,
    }

    struct InvalidAdapter {
        mode: FailureMode,
        series_calls: AtomicUsize,
        discovery_calls: AtomicUsize,
        detail_calls: AtomicUsize,
        cover_calls: AtomicUsize,
        novel_calls: AtomicUsize,
    }

    impl InvalidAdapter {
        const fn new(mode: FailureMode) -> Self {
            Self {
                mode,
                series_calls: AtomicUsize::new(0),
                discovery_calls: AtomicUsize::new(0),
                detail_calls: AtomicUsize::new(0),
                cover_calls: AtomicUsize::new(0),
                novel_calls: AtomicUsize::new(0),
            }
        }
    }

    #[async_trait]
    impl WikiAdapter for InvalidAdapter {
        fn name(&self) -> &'static str {
            if self.mode == FailureMode::InvalidName {
                "Invalid Contract"
            } else {
                "invalid-contract"
            }
        }

        fn display_name(&self) -> &'static str {
            "Invalid Contract Adapter"
        }

        fn version(&self) -> &'static str {
            if self.mode == FailureMode::InvalidVersion {
                "1.x"
            } else {
                "1.0"
            }
        }

        fn source_descriptor(&self) -> SourceDescriptor {
            if self.mode == FailureMode::ForeignSeriesHost {
                SourceDescriptor {
                    series_url: "https://other.example.test/series/contract",
                    ..DESCRIPTOR
                }
            } else {
                DESCRIPTOR
            }
        }

        fn reference_records(&self) -> Vec<ReferenceRecord> {
            vec![ReferenceRecord {
                issue_number: 1,
                title: "Contract issue",
                authors: &["Contract Author"],
                published_at: chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
            }]
        }

        fn editions(&self) -> Vec<EditionPlan> {
            let key = match self.mode {
                FailureMode::InvalidEditionKey => "2. Auflage",
                FailureMode::FaultyEdition
                | FailureMode::ChangingAdditionalNovel
                | FailureMode::SharedAdditionalNovel
                | FailureMode::MissingAdditionalCover => "2",
                _ => return Vec::new(),
            };
            vec![EditionPlan {
                key,
                name: "2. Auflage",
                identification: None,
                source_url: "https://example.test/editions",
                sections: if self.mode == FailureMode::FaultyEdition {
                    &[]
                } else {
                    &[EditionSection {
                        first_number: 1,
                        last_number: 2,
                        first_novel: EditionNovel::Additional(1),
                        novels_per_issue: 1,
                        exceptions: &[],
                    }]
                },
            }]
        }

        async fn fetch_additional_novel(&self, number: u32) -> Result<NovelData, AdapterError> {
            let call = self.novel_calls.fetch_add(1, Ordering::SeqCst);
            Ok(NovelData {
                title: if self.mode == FailureMode::ChangingAdditionalNovel {
                    format!("Title {call}")
                } else {
                    "Title".to_string()
                },
                authors: vec!["Contract Author".to_string()],
                part_number: None,
                part_total: None,
                cycle: None,
                keywords: Vec::new(),
                notes: Vec::new(),
                first_publication: (self.mode == FailureMode::MissingAdditionalCover)
                    .then(|| "Magazine 7".to_string()),
                source: SourceReference {
                    source_key: DESCRIPTOR.source_key.to_string(),
                    source_record_id: if self.mode == FailureMode::SharedAdditionalNovel {
                        "Novel".to_string()
                    } else {
                        format!("Novel:{number}")
                    },
                    source_url: "https://example.test/novel".to_string(),
                },
            })
        }

        async fn fetch_series_metadata(&self) -> Result<SeriesData, AdapterError> {
            let call = self.series_calls.fetch_add(1, Ordering::SeqCst);
            Ok(SeriesData {
                name: DESCRIPTOR.series_name.to_string(),
                slug: DESCRIPTOR.series_slug.to_string(),
                publisher: (self.mode == FailureMode::ChangingSeriesMetadata && call > 0)
                    .then(|| "Changed publisher".to_string()),
                genre: None,
                frequency: None,
                total_issues: Some(1),
                status: SeriesStatus::Running,
                source: SourceReference {
                    source_key: DESCRIPTOR.source_key.to_string(),
                    source_record_id: DESCRIPTOR.series_record_id.to_string(),
                    source_url: DESCRIPTOR.series_url.to_string(),
                },
            })
        }

        async fn fetch_issue_list(&self) -> Result<Vec<u32>, AdapterError> {
            let call = self.discovery_calls.fetch_add(1, Ordering::SeqCst);
            Ok(match self.mode {
                FailureMode::ZeroIssueNumber => vec![0, 1],
                FailureMode::DuplicateIssueNumber => vec![1, 1],
                FailureMode::MissingReferenceIssue => vec![2],
                FailureMode::ChangingIssueDiscovery if call > 0 => vec![1, 2],
                _ => vec![1],
            })
        }

        async fn fetch_issue_details(&self, issue_number: u32) -> Result<IssueData, AdapterError> {
            let call = self.detail_calls.fetch_add(1, Ordering::SeqCst);
            Ok(IssueData {
                issue_number,
                title: "Contract issue".to_string(),
                authors: vec!["Contract Author".to_string()],
                published_at: chrono::NaiveDate::from_ymd_opt(2026, 1, 1),
                part_number: None,
                part_total: None,
                cycle: None,
                cover_artists: Vec::new(),
                keywords: if self.mode == FailureMode::ChangingIssueDetails && call > 0 {
                    vec!["changed".to_string()]
                } else {
                    Vec::new()
                },
                notes: Vec::new(),
                source: SourceReference {
                    source_key: DESCRIPTOR.source_key.to_string(),
                    source_record_id: format!("Issue:{issue_number}"),
                    source_url: format!("https://example.test/issues/{issue_number}"),
                },
            })
        }

        async fn fetch_cover(
            &self,
            _issue_number: u32,
            _known_source_sha1: Option<&str>,
        ) -> Result<CoverFetchResult, AdapterError> {
            let call = self.cover_calls.fetch_add(1, Ordering::SeqCst);
            if self.mode == FailureMode::IgnoredCoverRevision
                || self.mode == FailureMode::ChangingCover && call > 0
            {
                let identity = CoverIdentity {
                    file_name: "001tibi.png".to_string(),
                    source_sha1: "1111111111111111111111111111111111111111".to_string(),
                    source_updated_at: chrono::DateTime::parse_from_rfc3339("2026-01-01T00:00:00Z")
                        .unwrap()
                        .with_timezone(&chrono::Utc),
                };
                Ok(CoverFetchResult::Downloaded {
                    data: CoverData {
                        bytes: vec![1, 2, 3],
                        content_type: "image/png".to_string(),
                    },
                    identity,
                })
            } else {
                Ok(CoverFetchResult::Missing)
            }
        }
    }

    async fn assert_contract_rejected(mode: FailureMode, expected: &str) {
        let error = verify_adapter_contract(&InvalidAdapter::new(mode))
            .await
            .unwrap_err();
        assert!(
            matches!(error, AdapterError::Other(_)),
            "expected a contract error, got {error}"
        );
        assert!(
            error.to_string().contains(expected),
            "expected '{expected}' in '{error}'"
        );
    }

    #[tokio::test]
    async fn rejects_unusable_identifiers_and_versions() {
        assert_contract_rejected(FailureMode::InvalidName, "name 'Invalid Contract'").await;
        assert_contract_rejected(FailureMode::InvalidVersion, "version '1.x'").await;

        let foreign_host = InvalidAdapter::new(FailureMode::ForeignSeriesHost);
        assert!(matches!(
            verify_adapter_contract(&foreign_host).await,
            Err(AdapterError::Parse(message)) if message.contains("other.example.test")
        ));
    }

    #[tokio::test]
    async fn rejects_changing_series_metadata() {
        assert_contract_rejected(
            FailureMode::ChangingSeriesMetadata,
            "series metadata is not idempotent",
        )
        .await;
    }

    #[tokio::test]
    async fn rejects_changing_issue_discovery() {
        assert_contract_rejected(
            FailureMode::ChangingIssueDiscovery,
            "issue discovery is not idempotent",
        )
        .await;
    }

    #[tokio::test]
    async fn rejects_changing_issue_details() {
        assert_contract_rejected(
            FailureMode::ChangingIssueDetails,
            "issue 1 is not idempotent",
        )
        .await;
    }

    #[tokio::test]
    async fn rejects_changing_covers() {
        assert_contract_rejected(
            FailureMode::ChangingCover,
            "the cover of issue 1 of the main edition is not idempotent",
        )
        .await;
    }

    #[tokio::test]
    async fn rejects_covers_that_ignore_the_known_revision() {
        assert_contract_rejected(
            FailureMode::IgnoredCoverRevision,
            "the cover of issue 1 of the main edition ignores its known source revision",
        )
        .await;
    }

    #[tokio::test]
    async fn rejects_a_first_publication_without_access_to_its_cover() {
        let adapter = InvalidAdapter::new(FailureMode::MissingAdditionalCover);
        assert!(matches!(
            verify_adapter_contract(&adapter).await,
            Err(AdapterError::NotFound(message)) if message == "cover of additional novel 1"
        ));
    }

    #[tokio::test]
    async fn rejects_unusable_editions_and_their_novels() {
        for (mode, expected) in [
            (FailureMode::InvalidEditionKey, "'2. Auflage' needs a key"),
            (
                FailureMode::FaultyEdition,
                "edition '2': The edition contains no issue",
            ),
            (
                FailureMode::ChangingAdditionalNovel,
                "additional novel 1 is not idempotent",
            ),
            (
                FailureMode::SharedAdditionalNovel,
                "additional novel 2 shares its source record",
            ),
        ] {
            assert_contract_rejected(mode, expected).await;
        }
    }

    #[tokio::test]
    async fn rejects_zero_issue_numbers() {
        assert_contract_rejected(
            FailureMode::ZeroIssueNumber,
            "issue discovery returned zero",
        )
        .await;
    }

    #[tokio::test]
    async fn rejects_duplicate_issue_numbers() {
        assert_contract_rejected(
            FailureMode::DuplicateIssueNumber,
            "issue discovery returned duplicates",
        )
        .await;
    }

    #[tokio::test]
    async fn rejects_missing_reference_issues() {
        assert_contract_rejected(
            FailureMode::MissingReferenceIssue,
            "reference issue 1 is absent from discovery",
        )
        .await;
    }
}
