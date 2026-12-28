//! Import, review and release of further editions against `MariaDB`, using the example module.

use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use async_trait::async_trait;
use lilly_importer_adapters::adapters::example::ExampleAdapter;
use lilly_importer_core::{
    AdapterError, AdapterRegistry, CoverData, CoverFetchResult, CoverIdentity, EditionNovel,
    EditionPlan, EditionSection, IssueData, MAIN_EDITION_KEY, NovelData, ReferenceRecord,
    SeriesData, SourceDescriptor, WikiAdapter,
};
use sqlx::MySqlPool;
use sqlx::mysql::MySqlPoolOptions;

use super::import::tests::{test_state, wait_for_terminal_job};
use super::import::{ImportTrigger, start_import};
use super::publication::{
    activate_edition, activate_from_import, deactivate_edition, evaluate_activation_eligibility,
};
use crate::db::import_review::{ReviewItemFilter, find_review_items, find_review_items_by_numbers};
use crate::db::{admin_warnings, collection, editions, import_jobs, issues, list_shares, trades};
use crate::error::AppError;
use crate::models::collection::CollectionQueryParams;
use crate::models::import_review::EditionReview;
use crate::models::list_shares::{ListType, SharedListRow};
use crate::models::series::ImportJob;
use crate::models::trades::TradeListQueryParams;
use crate::routes::AppStateInner;

/// What the source does differently from the example module.
#[derive(Default)]
struct Changes {
    editions: Option<Vec<EditionPlan>>,
    failing_issue: Option<u32>,
    failing_novel: Option<u32>,
    covers_forbidden: bool,
    /// Another answer for the cover of the first additional novel.
    cover: Option<CoverChange>,
}

type CoverChange = fn(CoverData, CoverIdentity) -> Result<CoverFetchResult, AdapterError>;

struct ChangingAdapter(Arc<RwLock<Changes>>);

#[async_trait]
impl WikiAdapter for ChangingAdapter {
    fn name(&self) -> &'static str {
        ExampleAdapter.name()
    }

    fn display_name(&self) -> &'static str {
        ExampleAdapter.display_name()
    }

    fn version(&self) -> &'static str {
        ExampleAdapter.version()
    }

    fn source_descriptor(&self) -> SourceDescriptor {
        ExampleAdapter.source_descriptor()
    }

    fn covers_permitted(&self) -> bool {
        !self.0.read().unwrap().covers_forbidden
    }

    fn reference_records(&self) -> Vec<ReferenceRecord> {
        ExampleAdapter.reference_records()
    }

    fn editions(&self) -> Vec<EditionPlan> {
        let changes = self.0.read().unwrap();
        changes
            .editions
            .clone()
            .unwrap_or_else(|| ExampleAdapter.editions())
    }

    async fn fetch_series_metadata(&self) -> Result<SeriesData, AdapterError> {
        ExampleAdapter.fetch_series_metadata().await
    }

    async fn fetch_issue_list(&self) -> Result<Vec<u32>, AdapterError> {
        ExampleAdapter.fetch_issue_list().await
    }

    async fn fetch_issue_details(&self, number: u32) -> Result<IssueData, AdapterError> {
        if self.0.read().unwrap().failing_issue == Some(number) {
            return Err(AdapterError::Parse("broken issue".to_string()));
        }
        ExampleAdapter.fetch_issue_details(number).await
    }

    async fn fetch_additional_novel(&self, number: u32) -> Result<NovelData, AdapterError> {
        if self.0.read().unwrap().failing_novel == Some(number) {
            return Err(AdapterError::Parse("broken novel".to_string()));
        }
        ExampleAdapter.fetch_additional_novel(number).await
    }

    async fn fetch_cover(
        &self,
        number: u32,
        known_source_sha1: Option<&str>,
    ) -> Result<CoverFetchResult, AdapterError> {
        ExampleAdapter.fetch_cover(number, known_source_sha1).await
    }

    async fn fetch_additional_cover(
        &self,
        number: u32,
        known_source_sha1: Option<&str>,
    ) -> Result<CoverFetchResult, AdapterError> {
        let change = self.0.read().unwrap().cover;
        let known_source_sha1 = known_source_sha1.filter(|_| change.is_none());
        let cover = ExampleAdapter
            .fetch_additional_cover(number, known_source_sha1)
            .await?;
        match (change, cover) {
            (Some(change), CoverFetchResult::Downloaded { data, identity }) => {
                change(data, identity)
            }
            (_, cover) => Ok(cover),
        }
    }
}

/// Everything that a repeated import must not change.
#[derive(Debug, PartialEq, sqlx::FromRow)]
struct StoredIssue {
    edition_key: String,
    number: String,
    title: String,
    novels: String,
    id: u32,
    is_dated: bool,
    source_record_id: String,
}

struct Fixture {
    state: Arc<AppStateInner>,
    pool: MySqlPool,
    changes: Arc<RwLock<Changes>>,
    users: [u32; 2],
    media_path: PathBuf,
}

impl Fixture {
    async fn new() -> Option<Self> {
        let database_url = std::env::var("DATABASE_URL").ok()?;
        let pool = MySqlPoolOptions::new()
            .max_connections(8)
            .connect(&database_url)
            .await
            .expect("test database must be reachable");
        crate::db::migrate_test_database(&pool)
            .await
            .expect("test migrations must succeed");
        remove_catalogue(&pool).await;

        let changes = Arc::new(RwLock::new(Changes::default()));
        let mut registry = AdapterRegistry::new();
        registry
            .register(Box::new(ChangingAdapter(Arc::clone(&changes))))
            .unwrap();
        let suffix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let media_path = std::env::temp_dir().join(format!("lilly-edition-import-{suffix}"));
        let state = test_state(pool.clone(), registry, media_path.to_str().unwrap());
        let mut users = [0; 2];
        for user in &mut users {
            *user = insert(
                &pool,
                "INSERT INTO users (email, display_name, role) \
                 VALUES (CONCAT(UUID(), '@example.test'), 'Edition Tester', 'admin')",
                &[],
            )
            .await;
        }
        Some(Self {
            state,
            pool,
            changes,
            users,
            media_path,
        })
    }

    async fn import(&self) -> ImportJob {
        let trigger = ImportTrigger::Manual {
            user_id: self.users[0],
        };
        let job = start_import(Arc::clone(&self.state), ExampleAdapter.name(), trigger)
            .await
            .expect("import must start");
        wait_for_terminal_job(&self.pool, job.id).await
    }

    async fn issues(&self) -> Vec<StoredIssue> {
        sqlx::query_as(
            "SELECT e.edition_key, CONCAT_WS('-', i.issue_number, i.issue_number_end) AS number,
                    i.title, GROUP_CONCAT(n.title ORDER BY c.position SEPARATOR '|') AS novels,
                    i.id, i.published_at IS NOT NULL AS is_dated, i.source_record_id
             FROM issues i JOIN editions e ON e.id = i.edition_id
             JOIN series s ON s.id = i.series_id AND s.source_key = ?
             JOIN issue_novels c ON c.issue_id = i.id JOIN novels n ON n.id = c.novel_id
             GROUP BY i.id ORDER BY e.sort_order, i.issue_number",
        )
        .bind(source_key())
        .fetch_all(&self.pool)
        .await
        .unwrap()
    }

    async fn issue_id(&self, edition_key: &str, number: &str) -> u32 {
        self.issues()
            .await
            .into_iter()
            .find(|issue| issue.edition_key == edition_key && issue.number == number)
            .expect("issue must be stored")
            .id
    }

    async fn review(&self, job_id: u32, edition_key: &str) -> EditionReview {
        evaluate_activation_eligibility(&self.state, job_id)
            .await
            .unwrap()
            .editions
            .into_iter()
            .find(|edition| edition.key == edition_key)
            .expect("edition must be part of the review")
    }

    /// Codes of the reasons against the release of an edition.
    async fn obstacles(&self, job_id: u32, edition_key: &str) -> Vec<String> {
        let review = self.review(job_id, edition_key).await;
        assert_eq!(
            review.eligibility.eligible,
            review.eligibility.reasons.is_empty()
        );
        let reasons = review.eligibility.reasons.into_iter();
        reasons.map(|reason| reason.code).collect()
    }

    async fn release(&self, job_id: u32, edition_key: &str) -> Result<bool, AppError> {
        activate_edition(&self.state, job_id, edition_key, self.users[0], false)
            .await
            .map(|response| response.active)
    }

    async fn release_series(&self, job_id: u32) {
        let response = activate_from_import(&self.state, job_id, self.users[0], false)
            .await
            .expect("further editions must not prevent the release of the series");
        assert!(response.active);
    }

    async fn is_visible(&self, issue_id: u32) -> bool {
        issues::find_visible_issue(&self.pool, issue_id)
            .await
            .unwrap()
            .is_some()
    }

    async fn finish(self) {
        remove_catalogue(&self.pool).await;
        for user in self.users {
            sqlx::query("DELETE FROM users WHERE id = ?")
                .bind(user)
                .execute(&self.pool)
                .await
                .unwrap();
        }
        let _ = tokio::fs::remove_dir_all(self.media_path).await;
    }
}

fn source_key() -> &'static str {
    ExampleAdapter.source_descriptor().source_key
}

async fn remove_catalogue(pool: &MySqlPool) {
    for sql in [
        "DELETE t FROM trades t JOIN trade_items ti ON ti.trade_id = t.id
         JOIN issues i ON i.id = ti.issue_id JOIN series s ON s.id = i.series_id
         WHERE s.source_key = ?",
        "DELETE e FROM series_publication_events e JOIN series s ON s.id = e.series_id
         WHERE s.source_key = ?",
        "DELETE FROM series WHERE source_key = ?",
        "DELETE FROM novels WHERE source_key = ?",
    ] {
        sqlx::query(sql)
            .bind(source_key())
            .execute(pool)
            .await
            .expect("example series must be removable");
    }
}

async fn insert(pool: &MySqlPool, sql: &'static str, values: &[u32]) -> u32 {
    let mut query = sqlx::query(sql);
    for value in values {
        query = query.bind(*value);
    }
    let result = query.execute(pool).await.expect("fixture must be inserted");
    result.last_insert_id().try_into().unwrap()
}

fn conflict_code(result: Result<bool, AppError>) -> String {
    match result {
        Err(AppError::ConflictWithCode { code, .. }) => code,
        other => panic!("expected a conflict, got {other:?}"),
    }
}

/// An edition that starts with the first novel of the main edition.
fn plan(key: &'static str, name: &'static str, last_number: u32) -> EditionPlan {
    EditionPlan {
        key,
        name,
        identification: None,
        source_url: "https://example.test/editions",
        sections: Box::leak(Box::new([EditionSection {
            first_number: 1,
            last_number,
            first_novel: EditionNovel::Main(1),
            novels_per_issue: 1,
            exceptions: &[],
        }])),
    }
}

#[tokio::test]
async fn all_editions_are_imported_and_a_second_run_changes_nothing() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let Some(fixture) = Fixture::new().await else {
        return;
    };
    let first = fixture.import().await;
    assert_eq!(first.status, "completed");
    // The counters describe the main edition, which also decides on the size of the series.
    assert_eq!((first.total_issues, first.created_issues), (4, 4));
    let total: Option<u32> = sqlx::query_scalar("SELECT total_issues FROM series WHERE id = ?")
        .bind(first.series_id)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
    assert_eq!(total, Some(4));

    let stored = fixture.issues().await;
    assert_eq!(
        stored
            .iter()
            .map(|issue| (
                issue.edition_key.as_str(),
                issue.number.as_str(),
                issue.novels.as_str(),
                issue.is_dated,
                issue.source_record_id.as_str(),
            ))
            .collect::<Vec<_>>(),
        [
            ("1", "1", "Deterministic E2E Issue", true, "Issue:E2E-1"),
            ("1", "2", "E2E Novel 2", true, "Issue:E2E-2"),
            ("1", "3", "E2E Novel 3", true, "Issue:E2E-3"),
            ("1", "4", "E2E Novel 4", true, "Issue:E2E-4"),
            (
                "2",
                "1",
                "E2E Novel From Another Series",
                false,
                "Series:E2E#2-1"
            ),
            ("2", "2", "Deterministic E2E Issue", false, "Series:E2E#2-2"),
            ("2", "3", "E2E Replacement Novel", false, "Series:E2E#2-3"),
            (
                "2",
                "4-5",
                "E2E Novel 3|E2E Novel 4",
                false,
                "Series:E2E#2-4"
            ),
            ("3", "1", "Deterministic E2E Issue", false, "Series:E2E#3-1"),
            ("3", "2", "E2E Replacement Novel", false, "Series:E2E#3-2"),
        ]
    );
    // Reprints share the stored novel instead of copying it.
    let count_novels = async || -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM novels WHERE source_key = ?")
            .bind(source_key())
            .fetch_one(&fixture.pool)
            .await
            .unwrap()
    };
    assert_eq!(count_novels().await, 6);
    let catalogue = editions::find_editions(&fixture.pool, first.series_id)
        .await
        .unwrap();
    assert_eq!(
        catalogue
            .iter()
            .map(|edition| (
                edition.name.as_str(),
                edition.identification.as_deref(),
                edition.active,
                edition.issue_count
            ))
            .collect::<Vec<_>>(),
        [
            ("1. Auflage", None, true, 4),
            ("2. Auflage", Some("grüner Rand"), false, 4),
            ("3. Auflage", Some("blauer Rand"), false, 2),
        ]
    );

    let second = fixture.import().await;
    assert_eq!(second.status, "completed");
    assert_eq!((second.total_issues, second.unchanged_issues), (4, 4));
    for (key, issues) in [("2", 4), ("3", 2)] {
        let outcomes = fixture.review(first.id, key).await.outcomes;
        assert_eq!((outcomes.total, outcomes.created), (issues, issues));
        let outcomes = fixture.review(second.id, key).await.outcomes;
        assert_eq!((outcomes.total, outcomes.unchanged), (issues, issues));
    }
    assert_eq!(fixture.issues().await, stored);
    assert_eq!(count_novels().await, 6);
    fixture.finish().await;
}

#[tokio::test]
async fn a_faulty_edition_stays_hidden_without_affecting_the_others() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let Some(fixture) = Fixture::new().await else {
        return;
    };
    fixture.changes.write().unwrap().failing_novel = Some(1);
    let job = fixture.import().await;
    assert_eq!(job.status, "completed_with_errors");
    assert_eq!((job.created_issues, job.failed_issues), (4, 0));
    let summary = evaluate_activation_eligibility(&fixture.state, job.id)
        .await
        .unwrap();
    assert_eq!(summary.edition_name, "1. Auflage");
    assert!(summary.eligibility.eligible);
    assert_eq!((summary.warning_count, summary.blocking_count), (0, 0));

    // The numbers alone would not tell which issue 1 is meant.
    let errors = import_jobs::find_import_errors(&fixture.pool, job.id, 1, 10)
        .await
        .unwrap();
    assert_eq!(errors.len(), 1);
    assert_eq!(errors[0].edition_name, "2. Auflage");
    assert_eq!(errors[0].code, "unknown_novel");
    assert!(errors[0].message.contains("in 1: additional novel 1: "));
    let failed = ReviewItemFilter {
        outcome: Some("failed".to_string()),
        ..ReviewItemFilter::default()
    };
    let failed = find_review_items(&fixture.pool, job.id, &failed, 1, 10)
        .await
        .unwrap();
    assert_eq!(failed.len(), 1);
    assert_eq!(
        (failed[0].edition_name.as_str(), failed[0].issue_number),
        ("2. Auflage", 1)
    );

    fixture.release_series(job.id).await;
    assert_eq!(fixture.obstacles(job.id, "2").await, ["blocking_findings"]);
    assert_eq!(
        conflict_code(fixture.release(job.id, "2").await),
        "blocking_findings"
    );
    assert!(fixture.release(job.id, "3").await.unwrap());
    assert!(!fixture.is_visible(fixture.issue_id("2", "2").await).await);
    let warnings = async || {
        let warnings = admin_warnings::incomplete_series(&fixture.pool)
            .await
            .unwrap();
        warnings
            .into_iter()
            .filter(|warning| warning.series_slug == ExampleAdapter.source_descriptor().series_slug)
            .flat_map(|warning| warning.findings)
            .map(|finding| (finding.edition_name, finding.code))
            .collect::<Vec<_>>()
    };
    assert_eq!(warnings().await, []);

    fixture.changes.write().unwrap().failing_novel = None;
    let repaired = fixture.import().await;
    let outcomes = fixture.review(repaired.id, "2").await.outcomes;
    assert_eq!((outcomes.created, outcomes.unchanged), (1, 3));
    assert_eq!(
        conflict_code(fixture.release(job.id, "2").await),
        "newer_import_exists"
    );
    assert!(fixture.release(repaired.id, "2").await.unwrap());

    // A novel that the main edition lost is reported for every published edition with it.
    fixture.changes.write().unwrap().failing_issue = Some(3);
    let broken = fixture.import().await;
    assert_eq!((broken.unchanged_issues, broken.failed_issues), (3, 1));
    let found = warnings().await;
    let finding = |edition: &str, code: &str| (Some(edition.to_string()), code.to_string());
    assert!(found.contains(&finding("1. Auflage", "malformed_value")));
    assert!(found.contains(&finding("2. Auflage", "unknown_novel")));
    assert!(
        found
            .iter()
            .all(|(edition, _)| edition.as_deref() != Some("3. Auflage"))
    );
    // What had been stored stays available.
    assert!(fixture.is_visible(fixture.issue_id("2", "4-5").await).await);

    // With only one published edition left, its name says nothing.
    let [admin, _] = fixture.users;
    for key in ["2", "3"] {
        deactivate_edition(&fixture.state, broken.series_id, key, admin)
            .await
            .unwrap();
    }
    assert_eq!(warnings().await, [(None, "malformed_value".to_string())]);
    fixture.finish().await;
}

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn editions_are_released_one_by_one_and_open_existing_wishes() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let Some(fixture) = Fixture::new().await else {
        return;
    };
    let job = fixture.import().await;
    let pool = &fixture.pool;
    let [collector, partner] = fixture.users;
    let main_issue = fixture.issue_id("1", "1").await;
    let reprint = fixture.issue_id("2", "2").await;
    let wish = insert(
        pool,
        "INSERT INTO collection_entries (user_id, issue_id, copy_number, status) \
         VALUES (?, ?, 1, 'wanted')",
        &[collector, main_issue],
    )
    .await;
    let copy = insert(
        pool,
        "INSERT INTO collection_entries (user_id, issue_id, copy_number, status, condition_grade) \
         VALUES (?, ?, 1, 'duplicate', 'Z1')",
        &[partner, main_issue],
    )
    .await;
    let mut agreed_wishes = Vec::new();
    for sql in [
        "INSERT INTO trades (initiator_id, responder_id, status) VALUES (?, ?, 'proposed')",
        "INSERT INTO trades (initiator_id, responder_id, status, cancelled_at)
         VALUES (?, ?, 'cancelled', CURRENT_TIMESTAMP)",
    ] {
        let trade = insert(pool, sql, &[collector, partner]).await;
        agreed_wishes.push(
            insert(
                pool,
                "INSERT INTO trade_items (trade_id, offer_entry_id, wanted_entry_id, issue_id, \
                 offered_by_user_id, receiving_user_id, copy_number_snapshot, \
                 condition_grade_snapshot, edition_specified_snapshot, wanted_issue_id_snapshot, \
                 wanted_edition_specified_snapshot) \
                 VALUES (?, ?, ?, ?, ?, ?, 1, 'Z1', TRUE, issue_id, TRUE)",
                &[trade, copy, wish, main_issue, partner, collector],
            )
            .await,
        );
    }
    let entry = async |id: u32| -> (bool, u64) {
        sqlx::query_as("SELECT edition_specified, revision FROM collection_entries WHERE id = ?")
            .bind(id)
            .fetch_one(pool)
            .await
            .unwrap()
    };
    let (_, wish_revision) = entry(wish).await;
    let copy_before = entry(copy).await;

    // Without its series, an edition would stay invisible anyway.
    assert_eq!(fixture.obstacles(job.id, "2").await, ["series_not_active"]);
    assert_eq!(
        conflict_code(fixture.release(job.id, "2").await),
        "series_not_active"
    );
    fixture.release_series(job.id).await;
    assert!(fixture.is_visible(main_issue).await);
    assert!(!fixture.is_visible(reprint).await);
    assert_eq!(entry(wish).await, (true, wish_revision));

    assert!(fixture.release(job.id, "2").await.unwrap());
    assert!(fixture.is_visible(reprint).await);
    assert!(!fixture.is_visible(fixture.issue_id("3", "1").await).await);
    // Nobody could choose an edition before, whereas a copy is what it is.
    assert_eq!(entry(wish).await, (false, wish_revision + 1));
    assert_eq!(entry(copy).await, copy_before);
    let mut agreed = Vec::new();
    for item in agreed_wishes {
        let specified: bool = sqlx::query_scalar(
            "SELECT wanted_edition_specified_snapshot FROM trade_items WHERE id = ?",
        )
        .bind(item)
        .fetch_one(pool)
        .await
        .unwrap();
        agreed.push(specified);
    }
    assert_eq!(agreed, [false, true], "only open trades have to stay valid");

    let review = fixture.review(job.id, "2").await;
    let event = review.last_publication_event.expect("a release is logged");
    assert_eq!(
        (event.edition_key.as_str(), event.action.as_str()),
        ("2", "activated")
    );
    assert_eq!(event.decision.as_deref(), Some("clean"));
    assert!(fixture.release(job.id, "2").await.unwrap());
    let repeated = fixture.review(job.id, "2").await.last_publication_event;
    assert_eq!(repeated.unwrap().id, event.id);

    // From now on, a specific wish was chosen on purpose.
    sqlx::query("UPDATE collection_entries SET edition_specified = TRUE WHERE id = ?")
        .bind(wish)
        .execute(pool)
        .await
        .unwrap();
    assert!(fixture.release(job.id, "3").await.unwrap());
    assert!(entry(wish).await.0);

    let hide = async |key: &'static str| {
        deactivate_edition(&fixture.state, job.series_id, key, collector).await
    };
    let shown = async |user: u32| {
        let params = CollectionQueryParams {
            per_page: 100,
            ..CollectionQueryParams::default()
        };
        let entries = collection::find_collection_entries(pool, user, &params)
            .await
            .unwrap();
        let count = collection::count_collection_entries(pool, user, &params)
            .await
            .unwrap();
        let stats = collection::get_collection_stats(pool, user).await.unwrap();
        assert_eq!(entries.len(), usize::try_from(count).unwrap());
        assert_eq!(stats.total_entries, i64::from(count));
        let params = TradeListQueryParams {
            per_page: 10,
            ..TradeListQueryParams::default()
        };
        let offers = trades::find_trade_list_entries(pool, user, "duplicate", &params)
            .await
            .unwrap();
        assert_eq!(offers.len(), entries.len());
        for show_edition in [true, false] {
            let list = SharedListRow {
                user_id: user,
                list_type: ListType::Trade,
                show_edition,
                show_condition: true,
                public_display_name: None,
            };
            let shared = list_shares::find_shared_entries(pool, &list, 10, 0)
                .await
                .unwrap();
            assert_eq!(shared.len(), entries.len());
        }
        count
    };
    insert(
        pool,
        "INSERT INTO collection_entries (user_id, issue_id, copy_number, status, condition_grade) \
         VALUES (?, ?, 1, 'duplicate', 'Z2')",
        &[partner, reprint],
    )
    .await;
    assert_eq!(shown(partner).await, 2);
    let event = hide("2").await.unwrap().expect("hiding is logged");
    assert_eq!(
        (event.edition_key.as_str(), event.action.as_str()),
        ("2", "deactivated")
    );
    assert!(!fixture.is_visible(reprint).await);
    assert!(fixture.is_visible(fixture.issue_id("3", "1").await).await);
    assert_eq!(shown(partner).await, 1);
    assert!(hide("2").await.unwrap().is_none());
    assert!(matches!(hide("4").await, Err(AppError::NotFound(_))));
    assert!(matches!(
        hide(MAIN_EDITION_KEY).await,
        Err(AppError::ConflictWithCode { code, .. }) if code == "main_edition"
    ));
    assert!(matches!(
        fixture.release(job.id, "4").await,
        Err(AppError::NotFound(_))
    ));
    fixture.finish().await;
}

#[tokio::test]
async fn issues_without_a_cover_show_the_one_of_the_main_edition() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let Some(fixture) = Fixture::new().await else {
        return;
    };
    fixture.import().await;
    let cover = async |edition_key: &str, number: &str| {
        let issue_id = fixture.issue_id(edition_key, number).await;
        let issue = issues::find_issue_by_id(&fixture.pool, issue_id)
            .await
            .unwrap()
            .unwrap();
        (issue.cover_local_path, issue.cover_edition)
    };
    let (first, note) = cover("1", "1").await;
    assert!(first.is_some());
    assert_eq!(note, None);
    let name = Some("1. Auflage".to_string());
    assert_eq!(cover("2", "2").await, (first, name.clone()));
    // An issue with several novels shows the cover of the first one.
    let (third, _) = cover("1", "3").await;
    assert_eq!(cover("2", "4-5").await, (third.clone(), name.clone()));
    // The main edition never contained this novel, which has not appeared elsewhere either.
    assert_eq!(cover("2", "3").await, (None, None));

    let set_path = async |edition_key: &str, number: &str, path: Option<&str>| {
        let issue_id = fixture.issue_id(edition_key, number).await;
        sqlx::query("UPDATE issues SET cover_local_path = ? WHERE id = ?")
            .bind(path)
            .bind(issue_id)
            .execute(&fixture.pool)
            .await
            .unwrap();
    };
    set_path("1", "3", None).await;
    let (fourth, _) = cover("1", "4").await;
    assert_eq!(cover("2", "4-5").await, (fourth, name));
    set_path("1", "4", None).await;
    assert_eq!(cover("2", "4-5").await, (None, None));
    set_path("2", "2", Some("/media/own.png")).await;
    assert_eq!(
        cover("2", "2").await,
        (Some("/media/own.png".to_string()), None)
    );
    fixture.finish().await;
}

#[tokio::test]
async fn novels_from_elsewhere_show_the_cover_of_their_first_publication() {
    const REVISION: &str = "e2ea000000000000000000000000000000000008";
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let Some(fixture) = Fixture::new().await else {
        return;
    };
    let first = fixture.import().await;
    let issue_id = fixture.issue_id("2", "1").await;
    let cover = async || {
        let issue = issues::find_issue_by_id(&fixture.pool, issue_id).await;
        let issue = issue.unwrap().unwrap();
        (issue.cover_local_path, issue.cover_edition)
    };
    let covers = fixture
        .media_path
        .join(format!("covers/series-{}", first.series_id));
    // The import reports the cover with the issue: its status and whether somebody has to look at it.
    let reported = async |job_id: u32| {
        let items = find_review_items_by_numbers(&fixture.pool, job_id, "2", &[1])
            .await
            .unwrap();
        (items[0].cover_status.clone(), items[0].severity.clone())
    };

    let (path, note) = cover().await;
    let path = path.expect("the cover must be stored");
    let file_name = |path: &str| path.rsplit('/').next().unwrap().to_string();
    assert_eq!(
        file_name(&path),
        "novel-1-e2ea000000000000000000000000000000000007.png"
    );
    assert_eq!(note.as_deref(), Some("E2E Magazin 7"));
    assert!(covers.join(file_name(&path)).is_file());
    assert_eq!(
        reported(first.id).await,
        ("imported".to_string(), "info".to_string())
    );

    let second = fixture.import().await;
    assert_eq!(cover().await.0.as_ref(), Some(&path));
    assert_eq!(
        reported(second.id).await,
        ("reused".to_string(), "info".to_string())
    );

    fixture.changes.write().unwrap().cover = Some(|data, mut identity| {
        identity.source_sha1 = REVISION.to_string();
        Ok(CoverFetchResult::Downloaded { data, identity })
    });
    fixture.import().await;
    let (replaced, _) = cover().await;
    let replaced = replaced.unwrap();
    assert!(replaced.contains(REVISION), "{replaced}");
    assert!(covers.join(file_name(&replaced)).is_file());
    assert!(!covers.join(file_name(&path)).exists());

    // Without permission nothing remains, neither in the database nor on the disk.
    fixture.changes.write().unwrap().covers_forbidden = true;
    let forbidden = fixture.import().await;
    assert_eq!(cover().await, (None, None));
    assert!(!covers.join(file_name(&replaced)).exists());
    assert_eq!(
        reported(forbidden.id).await,
        ("not_permitted".to_string(), "info".to_string())
    );

    // A missing cover is a warning for its edition and does not concern the main edition.
    *fixture.changes.write().unwrap() = Changes {
        cover: Some(|_, _| Ok(CoverFetchResult::Missing)),
        ..Changes::default()
    };
    let missing = fixture.import().await;
    assert_eq!(
        reported(missing.id).await,
        ("missing_at_source".to_string(), "warning".to_string())
    );
    fixture.release_series(missing.id).await;
    let review = fixture.review(missing.id, "2").await;
    assert!(review.eligibility.eligible && review.eligibility.requires_acknowledgement);
    let review = fixture.review(missing.id, "3").await;
    assert!(review.eligibility.eligible && !review.eligibility.requires_acknowledgement);
    fixture.finish().await;
}

#[tokio::test]
async fn a_failing_cover_of_a_first_publication_keeps_the_stored_one() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let Some(fixture) = Fixture::new().await else {
        return;
    };
    let run = async |change: Option<CoverChange>| {
        fixture.changes.write().unwrap().cover = change;
        let job = fixture.import().await;
        assert_ne!(job.status, "failed");
        let items = find_review_items_by_numbers(&fixture.pool, job.id, "2", &[1])
            .await
            .unwrap();
        // The issue itself is imported in any case.
        assert_ne!(items[0].outcome, "failed");
        (items[0].cover_status.clone(), items[0].severity.clone())
    };
    let cover = async || {
        let issue_id = fixture.issue_id("2", "1").await;
        let issue = issues::find_issue_by_id(&fixture.pool, issue_id).await;
        issue.unwrap().unwrap().cover_local_path
    };
    let warning = |status: &str| (status.to_string(), "warning".to_string());
    // Nothing is stored yet that could still be up to date.
    let unchanged: CoverChange = |_, identity| Ok(CoverFetchResult::Unchanged(identity));
    assert_eq!(run(Some(unchanged)).await, warning("fetch_failed"));
    assert_eq!(cover().await, None);

    run(None).await;
    let stored = cover().await;
    assert!(stored.is_some());
    let too_long: CoverChange = |data, mut identity| {
        identity.file_name = "x".repeat(300);
        identity.source_sha1 = "e2ea000000000000000000000000000000000009".to_string();
        Ok(CoverFetchResult::Downloaded { data, identity })
    };
    let ambiguous: CoverChange = |_, _| Err(AdapterError::Parse("two covers".to_string()));
    for (change, status) in [(ambiguous, "invalid"), (too_long, "storage_failed")] {
        assert_eq!(run(Some(change)).await, warning(status));
        assert_eq!(cover().await, stored, "{status}");
    }
    // The image that could not be saved is not left behind.
    let mut files = std::fs::read_dir(fixture.media_path.join("covers"))
        .unwrap()
        .flat_map(|directory| std::fs::read_dir(directory.unwrap().path()).unwrap())
        .map(|file| file.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.contains("novel-"))
        .collect::<Vec<_>>();
    assert_eq!(files.len(), 1, "{files:?}");
    assert!(stored.unwrap().ends_with(&files.remove(0)));
    fixture.finish().await;
}

#[tokio::test]
async fn changed_plans_update_the_stored_editions() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let Some(fixture) = Fixture::new().await else {
        return;
    };
    fixture.import().await;
    let before = fixture.issue_id("2", "1").await;
    let set_plans = |plans: Vec<EditionPlan>| {
        fixture.changes.write().unwrap().editions = Some(plans);
    };

    // The shift and the double issue were wrong, and the edition ends earlier.
    set_plans(vec![plan("2", "Zweite Auflage", 2)]);
    let job = fixture.import().await;
    let review = fixture.review(job.id, "2").await;
    assert_eq!((review.outcomes.total, review.outcomes.updated), (2, 2));
    assert_eq!((review.warning_count, review.blocking_count), (1, 0));
    assert_eq!(review.name, "Zweite Auflage");
    assert_eq!(review.identification, None);
    assert_eq!(fixture.issue_id("2", "1").await, before);
    let novels = fixture
        .issues()
        .await
        .into_iter()
        .filter(|issue| issue.edition_key == "2")
        .map(|issue| (issue.number, issue.novels))
        .collect::<Vec<_>>();
    assert_eq!(
        novels[..2],
        [
            ("1".to_string(), "Deterministic E2E Issue".to_string()),
            ("2".to_string(), "E2E Novel 2".to_string()),
        ]
    );
    let errors = import_jobs::find_import_errors(&fixture.pool, job.id, 1, 10)
        .await
        .unwrap();
    assert_eq!(errors.len(), 1);
    assert_eq!(errors[0].code, "source_issue_missing");
    assert_eq!(errors[0].edition_name, "Zweite Auflage");
    assert!(errors[0].message.ends_with(": 3, 4"));
    // The job no longer contains the third edition, so it has no review.
    let summary = evaluate_activation_eligibility(&fixture.state, job.id)
        .await
        .unwrap();
    assert_eq!(summary.editions.len(), 1);

    // An unusable identity is a programming error, but the main edition stays importable.
    set_plans(vec![plan(MAIN_EDITION_KEY, "2. Auflage", 2)]);
    let job = fixture.import().await;
    assert_eq!(job.unchanged_issues, 4);
    let summary = evaluate_activation_eligibility(&fixture.state, job.id)
        .await
        .unwrap();
    assert!(summary.eligibility.eligible);
    assert_eq!(summary.editions, []);
    let errors = import_jobs::find_import_errors(&fixture.pool, job.id, 1, 10)
        .await
        .unwrap();
    assert_eq!(errors[0].code, "invalid_editions");
    fixture.finish().await;
}
