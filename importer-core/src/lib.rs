pub mod adapter;
pub mod completeness;
pub mod contract;
pub mod editions;
pub mod progress;
pub mod retry;
pub mod types;

pub use adapter::{
    AdapterError, AdapterRegistry, PreparedIssue, ReferenceRecord, SourceDescriptor, WikiAdapter,
    normalize_and_validate_issue, normalize_and_validate_series, prepare_issue_for_import,
    validate_reference_record, validate_source_reference,
};
pub use completeness::{
    AuditedEdition, CompletenessAudit, CompletenessFinding, CompletenessReport, ExplainedGap,
    FindingKind, FindingSeverity, PublicationLine, audit_adapter,
};
pub use contract::verify_adapter_contract;
pub use editions::{
    DerivedEdition, DerivedIssue, EditionException, EditionNovel, EditionPlan, EditionSection,
    IncompleteIssue, MAIN_EDITION_KEY, NovelData, NovelRecords, PlannedIssue, additional_novels,
    fetch_additional_novel, normalize_and_validate_novel, validate_edition_plans,
};
pub use progress::{LogProgressReporter, ProgressReporter};
pub use retry::{
    MAX_FETCH_ATTEMPTS, fetch_issue_details_with_retry, fetch_issue_list_with_retry,
    fetch_retry_delay, is_transient,
};
pub use types::{
    CoverData, CoverFetchResult, CoverIdentity, IssueData, SeriesData, SeriesStatus,
    SourceReference,
};
