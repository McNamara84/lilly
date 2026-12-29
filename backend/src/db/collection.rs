use sqlx::{MySqlConnection, MySqlPool};

use crate::db::editions::{
    EntryTarget, cover_columns, edition_columns, has_other_edition, is_owned_in_edition,
    join_substitute_cover, wish_for_edition,
};
use crate::db::novels::{
    find_novels_by_issues, is_covered_by_entries, issue_novels_json, related_issue_ids,
};
use crate::db::search::escape_like;
use crate::models::collection::{
    CollectionEntry, CollectionEntryRow, CollectionQueryParams, CollectionSyncResult,
};
use crate::models::series::{EditionSummary, NovelSummary};

/// Columns that describe the joined issue `i`, its edition `e`, and its series `s`.
macro_rules! issue_columns {
    () => {
        concat!(
            "i.issue_number, i.issue_number_end, i.title, s.id AS series_id, s.name AS series_name, s.slug AS series_slug, ",
            edition_columns!()
        )
    };
}

/// Columns of a `CollectionEntryRow` from the tables `ce`, `i`, `e`, `s`, and the joined cover.
macro_rules! entry_columns {
    () => {
        concat!(
            "ce.id, ce.user_id, ce.issue_id, ce.copy_number, ce.edition_specified,
             ce.condition_grade, ce.status, ce.notes, ce.revision, ce.created_at, ce.updated_at, ",
            issue_columns!(),
            ", ",
            cover_columns!(),
            ", ",
            issue_novels_json!(),
            " AS novels"
        )
    };
}
const ISSUE_COLUMNS: &str = issue_columns!();
const ENTRY_COLUMNS: &str = entry_columns!();
const JOIN_SUBSTITUTE_COVER: &str = join_substitute_cover!();
const COVER_COLUMNS: &str = cover_columns!();
/// A double issue is found under both of its numbers.
const HAS_NUMBER: &str =
    "AND ? BETWEEN i.issue_number AND COALESCE(i.issue_number_end, i.issue_number)";
const IS_COVERED: &str = is_covered_by_entries!("");
const IS_COVERED_IN_EDITION: &str = concat!(
    "(",
    is_owned_in_edition!(),
    " OR ",
    wish_for_edition!(),
    " IS NOT NULL)"
);

/// The issues of all authors whose name matches.
///
/// MariaDB does not know how many names a pattern matches. As an `EXISTS` condition, it therefore
/// read the authors of the whole catalogue and even the entries of other users at times, although
/// it had estimated that order to be more expensive. The query fixes the order and the keys instead.
macro_rules! author_matches {
    () => {
        "(
             SELECT STRAIGHT_JOIN DISTINCT ip.issue_id
             FROM persons p
             JOIN issue_persons ip FORCE INDEX (person_id)
                  ON ip.person_id = p.id AND ip.role = 'author'
             WHERE p.name COLLATE utf8mb4_unicode_ci LIKE CONCAT('%', ?, '%')
         ) author_matches"
    };
}
/// First table of the collection queries, used with `STRAIGHT_JOIN`. Their effort then depends on the
/// size of the collection. `MariaDB` would start with all issues of the catalogue at times, and a
/// catalogue grows with every edition.
const OWN_ENTRIES: &str = "collection_entries ce FORCE INDEX (idx_collection_user_issue_copy)";
const ENTRIES_BY_AUTHOR: &str = concat!(
    author_matches!(),
    " JOIN collection_entries ce FORCE INDEX (idx_collection_user_issue_copy)
           ON ce.issue_id = author_matches.issue_id"
);
const JOIN_ISSUES_BY_AUTHOR: &str = concat!(
    "JOIN ",
    author_matches!(),
    " ON author_matches.issue_id = i.id"
);

fn author_filter(params: &CollectionQueryParams) -> Option<&str> {
    params
        .author
        .as_deref()
        .map(str::trim)
        .filter(|author| !author.is_empty())
}

fn searched_entries(params: &CollectionQueryParams) -> &'static str {
    if author_filter(params).is_some() {
        ENTRIES_BY_AUTHOR
    } else {
        OWN_ENTRIES
    }
}

/// Bind the author, whose placeholder precedes those of the conditions.
macro_rules! bind_author {
    ($query:expr, $params:expr) => {{
        let query = $query;
        match author_filter($params) {
            Some(author) => query.bind(escape_like(author)),
            None => query,
        }
    }};
}

/// Bind the remaining filter parameters to any sqlx query type.
macro_rules! bind_filters {
    ($query:expr, $params:expr) => {{
        let mut q = $query;
        if let Some(ref slug) = $params.series_slug {
            q = q.bind(slug.as_str());
        }
        if let Some(issue_id) = $params.issue_id {
            q = q.bind(issue_id);
        }
        if let Some(ref edition) = $params.edition {
            q = q.bind(edition.as_str());
        }
        if let Some(ref status) = $params.status {
            if status != "missing" {
                q = q.bind(status.as_str());
            }
        }
        if let Some(issue_number) = $params.issue_number {
            q = q.bind(issue_number);
        }
        if let Some(ref condition) = $params.condition {
            q = q.bind(condition.as_str());
        }
        if let Some(ref cmin) = $params.condition_min {
            if let Some(ref cmax) = $params.condition_max {
                q = q.bind(cmin.as_str());
                q = q.bind(cmax.as_str());
            }
        }
        if let Some(ref title) = $params.title {
            if !title.trim().is_empty() {
                q = q.bind(escape_like(title.trim()));
            }
        }
        if let Some(ref search) = $params.q {
            if !search.trim().is_empty() {
                let search = escape_like(search.trim());
                q = q.bind(search.clone()).bind(search);
            }
        }
        q
    }};
}

macro_rules! bind_missing_filters {
    ($query:expr, $params:expr) => {{
        let mut q = $query;
        if let Some(issue_id) = $params.issue_id {
            q = q.bind(issue_id);
        }
        if let Some(issue_number) = $params.issue_number {
            q = q.bind(issue_number);
        }
        if let Some(ref title) = $params.title {
            if !title.trim().is_empty() {
                q = q.bind(escape_like(title.trim()));
            }
        }
        if let Some(ref search) = $params.q {
            if !search.trim().is_empty() {
                let search = escape_like(search.trim());
                q = q.bind(search.clone()).bind(search);
            }
        }
        q
    }};
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

pub struct NewCollectionEntry<'a> {
    pub user_id: u32,
    pub issue_id: u32,
    pub copy_number: u8,
    pub condition_grade: Option<&'a str>,
    pub status: &'a str,
    pub notes: Option<&'a str>,
    pub edition_specified: bool,
}

/// Values of an entry that change; everything else stays as it is.
#[allow(clippy::option_option)]
pub struct CollectionEntryChanges<'a> {
    pub condition_grade: Option<&'a str>,
    pub status: Option<&'a str>,
    pub notes: Option<Option<&'a str>>,
    /// Another edition together with a copy number that is free there.
    pub target: Option<(EntryTarget, u8)>,
}

#[derive(Debug, sqlx::FromRow)]
pub struct CollectionMutationReceipt {
    pub operation: String,
    pub request_fingerprint: String,
    pub result_json: sqlx::types::Json<CollectionSyncResult>,
}

#[allow(dead_code)]
pub async fn add_entry(
    pool: &MySqlPool,
    entry: NewCollectionEntry<'_>,
) -> Result<u32, sqlx::Error> {
    let mut connection = pool.acquire().await?;
    add_entry_on_connection(&mut connection, entry).await
}

pub async fn add_entry_on_connection(
    connection: &mut MySqlConnection,
    entry: NewCollectionEntry<'_>,
) -> Result<u32, sqlx::Error> {
    let result = sqlx::query(
        "INSERT INTO collection_entries
            (user_id, issue_id, copy_number, edition_specified, condition_grade, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(entry.user_id)
    .bind(entry.issue_id)
    .bind(entry.copy_number)
    .bind(entry.edition_specified)
    .bind(entry.condition_grade)
    .bind(entry.status)
    .bind(entry.notes)
    .execute(connection)
    .await?;

    #[allow(clippy::cast_possible_truncation)]
    Ok(result.last_insert_id() as u32)
}

/// Allocate the smallest free physical copy number for one user's issue.
/// Locking the user row serializes concurrent allocations even when no entry
/// exists yet and therefore no collection row can be locked.
pub async fn next_copy_number_on_connection(
    connection: &mut MySqlConnection,
    user_id: u32,
    issue_id: u32,
) -> Result<Option<u8>, sqlx::Error> {
    sqlx::query_scalar::<_, u32>("SELECT id FROM users WHERE id = ? FOR UPDATE")
        .bind(user_id)
        .fetch_optional(&mut *connection)
        .await?;
    let occupied = sqlx::query_scalar::<_, u8>(
        "SELECT copy_number FROM collection_entries
         WHERE user_id = ? AND issue_id = ? ORDER BY copy_number FOR UPDATE",
    )
    .bind(user_id)
    .bind(issue_id)
    .fetch_all(connection)
    .await?;
    Ok(smallest_free_copy_number(&occupied))
}

fn smallest_free_copy_number(occupied: &[u8]) -> Option<u8> {
    (1..=u8::MAX).find(|copy_number| !occupied.contains(copy_number))
}

#[allow(dead_code)]
pub async fn find_entry_by_id(
    pool: &MySqlPool,
    entry_id: u32,
) -> Result<Option<CollectionEntry>, sqlx::Error> {
    sqlx::query_as::<_, CollectionEntry>(
        "SELECT id, user_id, issue_id, copy_number, edition_specified, condition_grade,
                status, notes, revision, created_at, updated_at
         FROM collection_entries WHERE id = ?",
    )
    .bind(entry_id)
    .fetch_optional(pool)
    .await
}

pub async fn find_entry_by_id_and_user(
    pool: &MySqlPool,
    entry_id: u32,
    user_id: u32,
) -> Result<Option<CollectionEntry>, sqlx::Error> {
    sqlx::query_as::<_, CollectionEntry>(
        "SELECT id, user_id, issue_id, copy_number, edition_specified, condition_grade,
                status, notes, revision, created_at, updated_at
         FROM collection_entries WHERE id = ? AND user_id = ?",
    )
    .bind(entry_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
}

pub async fn find_entry_by_id_and_user_on_connection(
    connection: &mut MySqlConnection,
    entry_id: u32,
    user_id: u32,
) -> Result<Option<CollectionEntry>, sqlx::Error> {
    sqlx::query_as::<_, CollectionEntry>(
        "SELECT id, user_id, issue_id, copy_number, edition_specified, condition_grade,
                status, notes, revision, created_at, updated_at
         FROM collection_entries WHERE id = ? AND user_id = ? FOR UPDATE",
    )
    .bind(entry_id)
    .bind(user_id)
    .fetch_optional(connection)
    .await
}

#[allow(dead_code)]
pub async fn find_entry_row_by_id_and_user(
    pool: &MySqlPool,
    entry_id: u32,
    user_id: u32,
) -> Result<Option<CollectionEntryRow>, sqlx::Error> {
    let mut connection = pool.acquire().await?;
    find_entry_row_by_id_and_user_on_connection(&mut connection, entry_id, user_id).await
}

pub async fn find_entry_row_by_id_and_user_on_connection(
    connection: &mut MySqlConnection,
    entry_id: u32,
    user_id: u32,
) -> Result<Option<CollectionEntryRow>, sqlx::Error> {
    sqlx::query_as::<_, CollectionEntryRow>(concat!(
        "SELECT ",
        entry_columns!(),
        " FROM collection_entries ce
         JOIN issues i ON ce.issue_id = i.id
         JOIN editions e ON e.id = i.edition_id
         JOIN series s ON i.series_id = s.id",
        join_substitute_cover!(),
        "WHERE ce.id = ? AND ce.user_id = ?",
    ))
    .bind(entry_id)
    .bind(user_id)
    .fetch_optional(connection)
    .await
}

pub async fn find_entry_row_by_issue_and_user(
    pool: &MySqlPool,
    issue_id: u32,
    user_id: u32,
) -> Result<Option<CollectionEntryRow>, sqlx::Error> {
    sqlx::query_as::<_, CollectionEntryRow>(concat!(
        "SELECT ",
        entry_columns!(),
        " FROM collection_entries ce
         JOIN issues i ON ce.issue_id = i.id
         JOIN editions e ON e.id = i.edition_id
         JOIN series s ON i.series_id = s.id",
        join_substitute_cover!(),
        "WHERE ce.issue_id = ? AND ce.user_id = ?
         LIMIT 1",
    ))
    .bind(issue_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
}

pub async fn update_entry_on_connection(
    connection: &mut MySqlConnection,
    entry_id: u32,
    user_id: u32,
    changes: &CollectionEntryChanges<'_>,
) -> Result<bool, sqlx::Error> {
    let mut set_clauses = Vec::new();

    if changes.condition_grade.is_some() {
        set_clauses.push("condition_grade = ?");
    }
    if changes.status.is_some() {
        set_clauses.push("status = ?");
    }
    if changes.notes.is_some() {
        set_clauses.push("notes = ?");
    }
    if changes.target.is_some() {
        set_clauses.push("issue_id = ?, copy_number = ?, edition_specified = ?");
    }

    if set_clauses.is_empty() {
        return Ok(false);
    }

    let sql = format!(
        "UPDATE collection_entries SET {} WHERE id = ? AND user_id = ?",
        set_clauses.join(", ")
    );

    let mut query = sqlx::query(sqlx::AssertSqlSafe(sql));

    if let Some(grade) = changes.condition_grade {
        query = query.bind(grade);
    }
    if let Some(s) = changes.status {
        query = query.bind(s);
    }
    if let Some(n) = changes.notes {
        query = query.bind(n);
    }
    if let Some((target, copy_number)) = changes.target {
        query = query
            .bind(target.issue_id)
            .bind(copy_number)
            .bind(target.edition_specified);
    }

    query = query.bind(entry_id).bind(user_id);

    let result = query.execute(connection).await?;
    Ok(result.rows_affected() > 0)
}

#[allow(dead_code)]
pub async fn delete_entry(
    pool: &MySqlPool,
    entry_id: u32,
    user_id: u32,
) -> Result<bool, sqlx::Error> {
    let mut connection = pool.acquire().await?;
    delete_entry_on_connection(&mut connection, entry_id, user_id).await
}

pub async fn delete_entry_on_connection(
    connection: &mut MySqlConnection,
    entry_id: u32,
    user_id: u32,
) -> Result<bool, sqlx::Error> {
    let result = sqlx::query("DELETE FROM collection_entries WHERE id = ? AND user_id = ?")
        .bind(entry_id)
        .bind(user_id)
        .execute(connection)
        .await?;
    Ok(result.rows_affected() > 0)
}

// ---------------------------------------------------------------------------
// List with filters, sorting, pagination
// ---------------------------------------------------------------------------

pub async fn find_collection_entries(
    pool: &MySqlPool,
    user_id: u32,
    params: &CollectionQueryParams,
) -> Result<Vec<CollectionEntryRow>, sqlx::Error> {
    let per_page = params.per_page.clamp(1, 100);
    let page = params.page.max(1);
    let offset = u64::from(page.saturating_sub(1))
        .saturating_mul(u64::from(per_page))
        .min(1_000_000);

    let sql = build_collection_page_query(params);
    let query = sqlx::query_as::<_, CollectionEntryRow>(sqlx::AssertSqlSafe(sql));
    let query = bind_author!(query, params).bind(user_id);
    let query = if params.sort.as_deref() == Some("author") {
        query.bind(user_id)
    } else {
        query
    };
    let query = bind_filters!(query, params);
    query.bind(per_page).bind(offset).fetch_all(pool).await
}

fn build_collection_page_query(params: &CollectionQueryParams) -> String {
    let (where_clause, order_clause) = build_filter_clauses(params);
    let original_sort_field = collection_sort_field(params);
    let candidate_order = order_clause
        .replacen(original_sort_field, "sort_value", 1)
        .replace("s.name", "s.name_rank");
    let result_order = order_clause.replacen(original_sort_field, "page_entries.sort_value", 1);
    let entries = searched_entries(params);
    // Rank each distinct author of the user's collection once, then give every
    // issue the smallest rank among its authors. Names are compared only while
    // ranking those few people; grouping thousands of issues handles integers.
    // The join order inside the relation is left to the optimizer: large
    // collections scan the author relations once, small ones look up only the
    // issues they need. Grouping keeps multi-author issues from duplicating rows.
    let (sort_field, author_join) = if params.sort.as_deref() == Some("author") {
        (
            "COALESCE(issue_authors.sort_rank, 0)",
            "LEFT JOIN (
                 SELECT author_links.issue_id, MIN(author_ranks.sort_rank) AS sort_rank
                 FROM (
                     SELECT person_id,
                            DENSE_RANK() OVER (ORDER BY name COLLATE utf8mb4_unicode_ci) - 1 AS sort_rank
                     FROM (
                         SELECT p.id AS person_id, p.name
                         FROM (
                             SELECT DISTINCT ip.person_id
                             FROM (
                                 SELECT DISTINCT ce_authors.issue_id
                                 FROM collection_entries ce_authors
                                      FORCE INDEX (idx_collection_user_issue_copy)
                                 WHERE ce_authors.user_id = ?
                             ) collected_issues
                             JOIN issue_persons ip ON ip.issue_id = collected_issues.issue_id AND ip.role = 'author'
                         ) collected_authors
                         JOIN persons p ON p.id = collected_authors.person_id
                         UNION ALL SELECT NULL, ''
                     ) author_names
                 ) author_ranks
                 JOIN issue_persons author_links ON author_links.person_id = author_ranks.person_id
                      AND author_links.role = 'author'
                 GROUP BY author_links.issue_id
             ) issue_authors ON issue_authors.issue_id = i.id",
        )
    } else if params.sort.as_deref() == Some("series") {
        ("s.name_rank", "")
    } else {
        (original_sort_field, "")
    };
    // Collation-equivalent names share an integer rank. Including the empty-name
    // sentinel preserves COALESCE(name, '') ordering for missing/empty authors.

    // Sort only candidate IDs and their sort key. Materializing complete entries
    // (especially notes and cover URLs) before LIMIT makes large collections costly.
    // LIMIT prevents derived-table merging; the outer joins fetch at most one page.
    // Keep that page first: deep offsets can otherwise make MariaDB scan every
    // complete entry before joining back to the selected IDs.
    format!(
        "SELECT STRAIGHT_JOIN {ENTRY_COLUMNS}
         FROM (
             SELECT STRAIGHT_JOIN ce.id AS entry_id, {sort_field} AS sort_value
             FROM {entries}
             JOIN issues i ON ce.issue_id = i.id
             JOIN editions e ON e.id = i.edition_id AND e.active
             JOIN (
                 SELECT id, slug, active,
                        DENSE_RANK() OVER (ORDER BY name) AS name_rank
                 FROM series
             ) s ON i.series_id = s.id
             {author_join}
             WHERE ce.user_id = ? AND s.active = TRUE {where_clause}
             ORDER BY {candidate_order}
             LIMIT ? OFFSET ?
         ) page_entries
         JOIN collection_entries ce ON ce.id = page_entries.entry_id
         JOIN issues i ON ce.issue_id = i.id
         JOIN editions e ON e.id = i.edition_id
         JOIN series s ON i.series_id = s.id
         {JOIN_SUBSTITUTE_COVER}
         ORDER BY {result_order}"
    )
}

pub async fn find_all_collection_entries_for_user(
    pool: &MySqlPool,
    user_id: u32,
) -> Result<Vec<CollectionEntryRow>, sqlx::Error> {
    sqlx::query_as::<_, CollectionEntryRow>(concat!(
        "SELECT ",
        entry_columns!(),
        " FROM collection_entries ce
         JOIN issues i ON ce.issue_id = i.id
         JOIN editions e ON e.id = i.edition_id AND e.active
         JOIN series s ON i.series_id = s.id",
        join_substitute_cover!(),
        "WHERE ce.user_id = ? AND s.active = TRUE
         ORDER BY s.name, i.issue_number, e.sort_order, ce.copy_number",
    ))
    .bind(user_id)
    .fetch_all(pool)
    .await
}

pub async fn find_mutation_receipt_on_connection(
    connection: &mut MySqlConnection,
    user_id: u32,
    mutation_id: &str,
) -> Result<Option<CollectionMutationReceipt>, sqlx::Error> {
    sqlx::query_as::<_, CollectionMutationReceipt>(
        "SELECT operation, request_fingerprint, result_json
         FROM collection_mutation_receipts
         WHERE user_id = ? AND mutation_id = ? FOR UPDATE",
    )
    .bind(user_id)
    .bind(mutation_id)
    .fetch_optional(connection)
    .await
}

pub async fn insert_mutation_receipt_on_connection(
    connection: &mut MySqlConnection,
    user_id: u32,
    mutation_id: &str,
    operation: &str,
    request_fingerprint: &str,
    result: &CollectionSyncResult,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO collection_mutation_receipts
            (user_id, mutation_id, operation, request_fingerprint, result_json)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(user_id)
    .bind(mutation_id)
    .bind(operation)
    .bind(request_fingerprint)
    .bind(sqlx::types::Json(result))
    .execute(connection)
    .await?;
    Ok(())
}

pub async fn update_mutation_receipt_result_on_connection(
    connection: &mut MySqlConnection,
    user_id: u32,
    mutation_id: &str,
    result: &CollectionSyncResult,
) -> Result<bool, sqlx::Error> {
    let update = sqlx::query(
        "UPDATE collection_mutation_receipts
         SET result_json = ?
         WHERE user_id = ? AND mutation_id = ?",
    )
    .bind(sqlx::types::Json(result))
    .bind(user_id)
    .bind(mutation_id)
    .execute(connection)
    .await?;
    Ok(update.rows_affected() == 1)
}

pub async fn count_collection_entries(
    pool: &MySqlPool,
    user_id: u32,
    params: &CollectionQueryParams,
) -> Result<u32, sqlx::Error> {
    let sql = build_collection_count_query(params);
    let query = sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(sql));
    let query = bind_author!(query, params).bind(user_id);
    let query = bind_filters!(query, params);
    let count = query.fetch_one(pool).await?;
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    Ok(count as u32)
}

/// Whether a filter concerns the entries themselves and not only their issues.
fn filters_entries(params: &CollectionQueryParams) -> bool {
    params.issue_id.is_some()
        || params.edition.is_some()
        || params.status.is_some()
        || params.condition.is_some()
        || (params.condition_min.is_some() && params.condition_max.is_some())
}

fn build_collection_count_query(params: &CollectionQueryParams) -> String {
    let (where_clause, _) = build_filter_clauses(params);

    if author_filter(params).is_none() && !filters_entries(params) {
        // Count copies through one covering user-index range before looking up
        // issue metadata. This avoids thousands of point probes during concurrent
        // requests, while inactive series and editions stay excluded.
        // The index is forced here and for the author ranks: otherwise the sampled table
        // statistics decide whether MariaDB reads the entries of all users instead.
        format!(
            "SELECT CAST(COALESCE(SUM(owned.copy_count), 0) AS SIGNED) AS cnt
         FROM (
             SELECT ce.issue_id, COUNT(*) AS copy_count
             FROM collection_entries ce FORCE INDEX (idx_collection_user_issue_copy)
             WHERE ce.user_id = ?
             GROUP BY ce.issue_id
         ) owned
         JOIN issues i ON i.id = owned.issue_id
         JOIN editions e ON e.id = i.edition_id AND e.active
         JOIN series s ON s.id = i.series_id
         WHERE s.active = TRUE {where_clause}"
        )
    } else {
        let entries = searched_entries(params);
        format!(
            "SELECT STRAIGHT_JOIN COUNT(*) as cnt
             FROM {entries}
             JOIN issues i ON ce.issue_id = i.id
             JOIN editions e ON e.id = i.edition_id AND e.active
             JOIN series s ON i.series_id = s.id
             WHERE ce.user_id = ? AND s.active = TRUE {where_clause}"
        )
    }
}

// ---------------------------------------------------------------------------
// Missing issues (virtual "missing" status)
// ---------------------------------------------------------------------------

/// Which edition is searched for gaps, and what fills them. Both conditions refer to the joined
/// edition `e` and issue `i`; the second one binds the user twice.
///
/// Without a choice, this is the main edition, because further editions mostly repeat its novels.
/// An entry in any edition fills the gap then. A chosen edition needs its own copy, or a wish that
/// such a copy would fulfil.
fn missing_issue_conditions(params: &CollectionQueryParams) -> (&'static str, &'static str) {
    if params.edition.is_some() {
        ("e.active AND e.edition_key = ?", IS_COVERED_IN_EDITION)
    } else {
        // Unlike `is_main`, the marker has a unique index, so one lookup finds the main edition.
        ("e.main_marker = 1", IS_COVERED)
    }
}

/// Tables and conditions of the search for gaps; see `bind_missing_issues!` for the values.
///
/// Use them with `STRAIGHT_JOIN`. Finding out whether an issue is missing is the expensive part, so
/// only the issues of the searched edition may get there. `MariaDB` would check those of all editions
/// at times.
fn searched_issues(params: &CollectionQueryParams) -> (String, String) {
    let (is_searched, is_covered) = missing_issue_conditions(params);
    let join_authors = if author_filter(params).is_some() {
        JOIN_ISSUES_BY_AUTHOR
    } else {
        ""
    };
    (
        format!(
            "series s
             JOIN editions e ON e.series_id = s.id AND {is_searched}
             JOIN issues i ON i.series_id = s.id AND i.edition_id = e.id
             {join_authors}"
        ),
        format!("s.slug = ? AND s.active = TRUE AND NOT {is_covered}"),
    )
}

fn build_missing_page_query(params: &CollectionQueryParams) -> String {
    let (where_clause, order_clause) = build_missing_filter_clauses(params);
    let (tables, is_missing) = searched_issues(params);
    format!(
        "SELECT STRAIGHT_JOIN i.id AS issue_id, {ISSUE_COLUMNS}, {COVER_COLUMNS}
         FROM {tables}
         {JOIN_SUBSTITUTE_COVER}
         WHERE {is_missing} {where_clause}
         ORDER BY {order_clause}
         LIMIT ? OFFSET ?"
    )
}

fn build_missing_count_query(params: &CollectionQueryParams) -> String {
    let (where_clause, _) = build_missing_filter_clauses(params);
    let (tables, is_missing) = searched_issues(params);
    format!("SELECT STRAIGHT_JOIN COUNT(*) FROM {tables} WHERE {is_missing} {where_clause}")
}

/// Bind the values of both searches for gaps, except the page.
macro_rules! bind_missing_issues {
    ($query:expr, $user_id:expr, $params:expr) => {{
        let mut query = $query;
        if let Some(ref edition) = $params.edition {
            query = query.bind(edition.as_str());
        }
        let query = bind_author!(query, $params)
            .bind($params.series_slug.as_deref().unwrap_or_default())
            .bind($user_id)
            .bind($user_id);
        bind_missing_filters!(query, $params)
    }};
}

pub async fn find_missing_issues(
    pool: &MySqlPool,
    user_id: u32,
    params: &CollectionQueryParams,
) -> Result<Vec<MissingIssueRow>, sqlx::Error> {
    let per_page = params.per_page.clamp(1, 100);
    let page = params.page.max(1);
    let offset = u64::from(page.saturating_sub(1))
        .saturating_mul(u64::from(per_page))
        .min(1_000_000);

    let sql = build_missing_page_query(params);
    let query = sqlx::query_as::<_, MissingIssueRow>(sqlx::AssertSqlSafe(sql));
    let query = bind_missing_issues!(query, user_id, params);
    let mut rows = query.bind(per_page).bind(offset).fetch_all(pool).await?;

    // The query sorts all missing issues, so it would read the novels of every single one.
    let issue_ids: Vec<u32> = rows.iter().map(|row| row.issue_id).collect();
    let mut novels = find_novels_by_issues(pool, &issue_ids).await?;
    for row in &mut rows {
        row.novels = novels.remove(&row.issue_id).unwrap_or_default();
    }
    Ok(rows)
}

pub async fn count_missing_issues(
    pool: &MySqlPool,
    user_id: u32,
    params: &CollectionQueryParams,
) -> Result<u32, sqlx::Error> {
    let sql = build_missing_count_query(params);
    let query = sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(sql));
    let query = bind_missing_issues!(query, user_id, params);
    let count = query.fetch_one(pool).await?;

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    Ok(count as u32)
}

#[derive(Debug, sqlx::FromRow)]
pub struct MissingIssueRow {
    pub issue_id: u32,
    #[sqlx(flatten)]
    pub edition: EditionSummary,
    pub issue_number: u32,
    pub issue_number_end: Option<u32>,
    pub title: String,
    #[sqlx(skip)]
    pub novels: Vec<NovelSummary>,
    pub cover_url: Option<String>,
    pub cover_local_path: Option<String>,
    pub cover_edition: Option<String>,
    pub series_id: u32,
    pub series_name: String,
    pub series_slug: String,
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

/// Issues of the main edition with at least one novel in the entries of the bound user, and
/// whether the entries of a status contain all of them. The edition of an entry does not matter,
/// so the counts stay comparable with the size of the series.
macro_rules! main_edition_progress {
    () => {
        "SELECT i.id AS issue_id, i.series_id,
                SUM(held.is_owned) = (SELECT COUNT(*) FROM issue_novels own
                                      WHERE own.issue_id = i.id) AS is_owned,
                SUM(held.is_duplicate) = (SELECT COUNT(*) FROM issue_novels own
                                          WHERE own.issue_id = i.id) AS is_duplicate,
                SUM(held.is_wanted) = (SELECT COUNT(*) FROM issue_novels own
                                       WHERE own.issue_id = i.id) AS is_wanted
         FROM (
             SELECT entry_novels.novel_id,
                    MAX(entry.status IN ('owned', 'duplicate')) AS is_owned,
                    MAX(entry.status = 'duplicate') AS is_duplicate,
                    MAX(entry.status = 'wanted') AS is_wanted
             FROM collection_entries entry
             JOIN issue_novels entry_novels ON entry_novels.issue_id = entry.issue_id
             WHERE entry.user_id = ?
             GROUP BY entry_novels.novel_id
         ) held
         JOIN issue_novels contents ON contents.novel_id = held.novel_id
         JOIN issues i ON i.id = contents.issue_id
         JOIN editions e ON e.id = i.edition_id AND e.is_main
         GROUP BY i.id, i.series_id"
    };
}

#[derive(Debug, sqlx::FromRow)]
#[allow(dead_code, clippy::struct_field_names)]
pub struct CollectionStatsRow {
    pub total_entries: i64,
    pub total_physical_owned: i64,
    pub total_owned: i64,
    pub total_duplicate: i64,
    pub total_wanted: i64,
}

/// Physical copies count one by one, whereas the other numbers count issues of the main edition
/// whose novels the user has in any edition.
pub async fn get_collection_stats(
    pool: &MySqlPool,
    user_id: u32,
) -> Result<CollectionStatsRow, sqlx::Error> {
    sqlx::query_as::<_, CollectionStatsRow>(concat!(
        "SELECT
            (SELECT COUNT(*) FROM collection_entries ce
             JOIN issues i ON i.id = ce.issue_id
             JOIN editions e ON e.id = i.edition_id AND e.active
             JOIN series s ON s.id = i.series_id AND s.active
             WHERE ce.user_id = ?) AS total_entries,
            (SELECT COUNT(*) FROM collection_entries physical_ce
             WHERE physical_ce.user_id = ?
               AND physical_ce.status IN ('owned', 'duplicate')) AS total_physical_owned,
            CAST(COALESCE(SUM(progress.is_owned), 0) AS SIGNED) AS total_owned,
            CAST(COALESCE(SUM(progress.is_duplicate), 0) AS SIGNED) AS total_duplicate,
            CAST(COALESCE(SUM(progress.is_wanted), 0) AS SIGNED) AS total_wanted
         FROM (",
        main_edition_progress!(),
        ") progress
         JOIN series home ON home.id = progress.series_id AND home.active"
    ))
    .bind(user_id)
    .bind(user_id)
    .bind(user_id)
    .fetch_one(pool)
    .await
}

#[derive(Debug, sqlx::FromRow)]
pub struct SeriesStatsRow {
    pub series_id: u32,
    pub series_name: String,
    pub series_slug: String,
    pub declared_total: Option<u32>,
    pub imported_total: i64,
    pub owned_count: i64,
    pub duplicate_count: i64,
    pub wanted_count: i64,
}

/// Progress within the main edition: its size is the total of the series. A series appears as soon
/// as the user has an entry in one of its editions.
pub async fn get_series_stats(
    pool: &MySqlPool,
    user_id: u32,
) -> Result<Vec<SeriesStatsRow>, sqlx::Error> {
    sqlx::query_as::<_, SeriesStatsRow>(concat!(
        "SELECT
            s.id AS series_id, s.name AS series_name, s.slug AS series_slug,
            s.total_issues AS declared_total,
            (SELECT COUNT(*) FROM editions e JOIN issues i ON i.edition_id = e.id
             WHERE e.series_id = s.id AND e.is_main) AS imported_total,
            CAST(COALESCE(SUM(progress.is_owned), 0) AS SIGNED) AS owned_count,
            CAST(COALESCE(SUM(progress.is_duplicate), 0) AS SIGNED) AS duplicate_count,
            CAST(COALESCE(SUM(progress.is_wanted), 0) AS SIGNED) AS wanted_count
         FROM (
             SELECT DISTINCT i.series_id FROM collection_entries ce
             JOIN issues i ON i.id = ce.issue_id
             JOIN editions e ON e.id = i.edition_id AND e.active
             WHERE ce.user_id = ?
         ) collected
         JOIN series s ON s.id = collected.series_id AND s.active
         LEFT JOIN (",
        main_edition_progress!(),
        ") progress ON progress.series_id = s.id
         GROUP BY s.id, s.name, s.slug, s.total_issues
         ORDER BY owned_count DESC, s.name ASC"
    ))
    .bind(user_id)
    .bind(user_id)
    .fetch_all(pool)
    .await
}

#[derive(Debug, sqlx::FromRow)]
pub struct EditionStatsRow {
    pub series_id: u32,
    pub edition_key: String,
    pub name: String,
    pub is_main: bool,
    pub issue_count: i64,
    pub owned_count: i64,
    /// Copies that refer to this edition only because their own one is unknown.
    pub unknown_copies: i64,
}

/// Copies per edition, for series with several active editions only.
pub async fn get_edition_stats(
    pool: &MySqlPool,
    user_id: u32,
) -> Result<Vec<EditionStatsRow>, sqlx::Error> {
    sqlx::query_as(concat!(
        "SELECT e.series_id, e.edition_key, e.name, e.is_main,
                (SELECT COUNT(*) FROM issues i WHERE i.edition_id = e.id) AS issue_count,
                COUNT(DISTINCT IF(ce.edition_specified, ce.issue_id, NULL)) AS owned_count,
                CAST(SUM(NOT ce.edition_specified) AS SIGNED) AS unknown_copies
         FROM collection_entries ce FORCE INDEX (idx_collection_user_issue_copy)
         JOIN issues i ON i.id = ce.issue_id
         JOIN editions e ON e.id = i.edition_id AND e.active
         WHERE ce.user_id = ? AND ce.status IN ('owned', 'duplicate') AND ",
        has_other_edition!(),
        " GROUP BY e.id, e.series_id, e.edition_key, e.name, e.is_main, e.sort_order
         ORDER BY e.series_id, e.is_main DESC, e.sort_order, e.edition_key"
    ))
    .bind(user_id)
    .fetch_all(pool)
    .await
}

#[allow(dead_code)]
pub async fn issue_exists(pool: &MySqlPool, issue_id: u32) -> Result<bool, sqlx::Error> {
    let count = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM issues WHERE id = ?")
        .bind(issue_id)
        .fetch_one(pool)
        .await?;
    Ok(count > 0)
}

// ---------------------------------------------------------------------------
// Internal helpers: dynamic filter/sort clause builder
// ---------------------------------------------------------------------------

fn build_filter_clauses(params: &CollectionQueryParams) -> (String, String) {
    let mut where_parts = Vec::new();

    if params.series_slug.is_some() {
        where_parts.push("AND s.slug = ?".to_string());
    }

    if params.issue_id.is_some() {
        where_parts.push(issue_filter("ce.issue_id", params));
    }

    if params.edition.is_some() {
        where_parts.push("AND e.edition_key = ? AND ce.edition_specified".to_string());
    }

    if let Some(ref status) = params.status
        && status != "missing"
    {
        where_parts.push("AND ce.status = ?".to_string());
    }

    if params.issue_number.is_some() {
        where_parts.push(HAS_NUMBER.to_string());
    }

    if params.condition.is_some() {
        where_parts.push("AND ce.condition_grade = ?".to_string());
    }

    if params.condition_min.is_some() && params.condition_max.is_some() {
        where_parts.push(
            "AND FIELD(ce.condition_grade, 'Z0','Z1','Z2','Z3','Z4') \
             BETWEEN FIELD(?, 'Z0','Z1','Z2','Z3','Z4') \
             AND FIELD(?, 'Z0','Z1','Z2','Z3','Z4')"
                .to_string(),
        );
    }

    if params
        .title
        .as_ref()
        .is_some_and(|title| !title.trim().is_empty())
    {
        where_parts.push("AND i.title LIKE CONCAT('%', ?, '%')".to_string());
    }

    if params.q.as_ref().is_some_and(|q| !q.trim().is_empty()) {
        where_parts.push(
            "AND (i.title LIKE CONCAT('%', ?, '%') \
             OR EXISTS (SELECT 1 FROM issue_persons ip JOIN persons p ON ip.person_id = p.id \
                        WHERE ip.issue_id = i.id AND ip.role = 'author' \
                        AND p.name COLLATE utf8mb4_unicode_ci LIKE CONCAT('%', ?, '%')))"
                .to_string(),
        );
    }

    let where_clause = where_parts.join(" ");

    let sort_field = collection_sort_field(params);

    let sort_dir = match params.sort_dir.as_deref() {
        Some("desc") => "DESC",
        _ => "ASC",
    };

    let order_clause =
        format!("{sort_field} {sort_dir}, s.name ASC, i.issue_number ASC, ce.id ASC");

    (where_clause, order_clause)
}

fn issue_filter(column: &str, params: &CollectionQueryParams) -> String {
    if params.any_edition {
        format!("AND {column} IN ({})", related_issue_ids!())
    } else {
        format!("AND {column} = ?")
    }
}

fn collection_sort_field(params: &CollectionQueryParams) -> &'static str {
    match params.sort.as_deref() {
        Some("series") => "s.name",
        Some("title") => "i.title",
        Some("condition") => "FIELD(ce.condition_grade, 'Z0','Z1','Z2','Z3','Z4')",
        Some("author") => {
            "COALESCE((SELECT MIN(p.name COLLATE utf8mb4_unicode_ci) FROM issue_persons ip \
             JOIN persons p ON ip.person_id = p.id \
             WHERE ip.issue_id = i.id AND ip.role = 'author'), '')"
        }
        Some("added") => "ce.created_at",
        _ => "i.issue_number",
    }
}

fn build_missing_filter_clauses(params: &CollectionQueryParams) -> (String, String) {
    let mut where_parts = Vec::new();

    if params.issue_id.is_some() {
        where_parts.push(issue_filter("i.id", params));
    }

    if params.issue_number.is_some() {
        where_parts.push(HAS_NUMBER.to_string());
    }

    if params
        .title
        .as_ref()
        .is_some_and(|title| !title.trim().is_empty())
    {
        where_parts.push("AND i.title LIKE CONCAT('%', ?, '%')".to_string());
    }

    if params.q.as_ref().is_some_and(|q| !q.trim().is_empty()) {
        where_parts.push(
            "AND (i.title LIKE CONCAT('%', ?, '%') \
             OR EXISTS (SELECT 1 FROM issue_persons ip JOIN persons p ON ip.person_id = p.id \
                        WHERE ip.issue_id = i.id AND ip.role = 'author' \
                        AND p.name COLLATE utf8mb4_unicode_ci LIKE CONCAT('%', ?, '%')))"
                .to_string(),
        );
    }

    let sort_field = match params.sort.as_deref() {
        Some("series") => "s.name",
        Some("title") => "i.title",
        Some("author") => {
            "COALESCE((SELECT MIN(p.name COLLATE utf8mb4_unicode_ci) FROM issue_persons ip \
             JOIN persons p ON ip.person_id = p.id \
             WHERE ip.issue_id = i.id AND ip.role = 'author'), '')"
        }
        _ => "i.issue_number",
    };
    let sort_dir = match params.sort_dir.as_deref() {
        Some("desc") => "DESC",
        _ => "ASC",
    };

    (
        where_parts.join(" "),
        format!("{sort_field} {sort_dir}, s.name ASC, i.issue_number ASC, i.id ASC"),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_fixtures::{insert_edition, insert_empty_issue, insert_issue};

    fn author_window_rows(value: &serde_json::Value, rows: &mut Vec<u64>) {
        match value {
            serde_json::Value::Object(object) => {
                if object
                    .get("sort_key")
                    .and_then(serde_json::Value::as_str)
                    .is_some_and(|key| key.contains("collate utf8mb4_unicode_ci"))
                {
                    rows.push(object["r_output_rows"].as_u64().unwrap());
                }
                for child in object.values() {
                    author_window_rows(child, rows);
                }
            }
            serde_json::Value::Array(children) => {
                for child in children {
                    author_window_rows(child, rows);
                }
            }
            _ => {}
        }
    }

    /// Table names and keys of a plan in the order of the joins.
    fn plan_tables(value: &serde_json::Value, tables: &mut Vec<(String, String)>) {
        match value {
            serde_json::Value::Object(object) => {
                if let Some(name) = object.get("table_name").and_then(|name| name.as_str()) {
                    let key = object.get("key").and_then(|key| key.as_str());
                    tables.push((name.into(), key.unwrap_or_default().into()));
                }
                for child in object.values() {
                    plan_tables(child, tables);
                }
            }
            serde_json::Value::Array(children) => {
                for child in children {
                    plan_tables(child, tables);
                }
            }
            _ => {}
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn author_filter_looks_up_the_matching_authors_first() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let pool = MySqlPool::connect(&database_url).await.unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();

        for sort in [None, Some("title"), Some("author")] {
            let params = CollectionQueryParams {
                author: Some("muller".into()),
                sort: sort.map(Into::into),
                page: 1,
                per_page: 50,
                ..Default::default()
            };
            let user_binds = if sort == Some("author") { 2 } else { 1 };
            for (sql, user_binds, page_binds) in [
                (build_collection_count_query(&params), 1, 0),
                (build_collection_page_query(&params), user_binds, 2),
            ] {
                let mut query = sqlx::query_scalar::<_, String>(sqlx::AssertSqlSafe(format!(
                    "EXPLAIN FORMAT=JSON {sql}"
                )))
                .bind("muller");
                for _ in 0..user_binds {
                    query = query.bind(1_u32);
                }
                for limit in [50_u32, 0].into_iter().take(page_binds) {
                    query = query.bind(limit);
                }
                let plan = query.fetch_one(&pool).await.unwrap();
                let mut tables = Vec::new();
                plan_tables(&serde_json::from_str(&plan).unwrap(), &mut tables);
                assert!(
                    tables
                        .windows(4)
                        .any(|part| part[0].0.starts_with("<derived")
                            && part[1].0 == "p"
                            && part[2] == ("ip".into(), "person_id".into())
                            && part[3] == ("ce".into(), "idx_collection_user_issue_copy".into())),
                    "sort {sort:?}: {tables:?}"
                );
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn collection_queries_start_with_the_own_entries() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let pool = MySqlPool::connect(&database_url).await.unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();

        let text = |value: &str| Some(value.to_string());
        for params in [
            CollectionQueryParams::default(),
            CollectionQueryParams {
                series_slug: text("maddrax"),
                ..Default::default()
            },
            CollectionQueryParams {
                status: text("owned"),
                ..Default::default()
            },
            CollectionQueryParams {
                condition: text("Z1"),
                ..Default::default()
            },
            CollectionQueryParams {
                condition_min: text("Z1"),
                condition_max: text("Z3"),
                ..Default::default()
            },
            CollectionQueryParams {
                title: text("Abenteuer"),
                ..Default::default()
            },
            CollectionQueryParams {
                q: text("Abenteuer"),
                ..Default::default()
            },
            CollectionQueryParams {
                sort: text("title"),
                ..Default::default()
            },
        ] {
            // The count per issue reads the own entries in a subquery of its own.
            let count = filters_entries(&params).then(|| build_collection_count_query(&params));
            for (sql, page_binds) in count
                .map(|sql| (sql, 0))
                .into_iter()
                .chain([(build_collection_page_query(&params), 2)])
            {
                let query = sqlx::query_scalar::<_, String>(sqlx::AssertSqlSafe(format!(
                    "EXPLAIN FORMAT=JSON {sql}"
                )));
                let mut query = bind_filters!(query.bind(1_u32), &params);
                for limit in [50_u32, 0].into_iter().take(page_binds) {
                    query = query.bind(limit);
                }
                let plan = query.fetch_one(&pool).await.unwrap();
                let mut tables = Vec::new();
                plan_tables(&serde_json::from_str(&plan).unwrap(), &mut tables);
                let first = tables
                    .iter()
                    .find(|(name, _)| ["ce", "i", "e", "s"].contains(&name.as_str()));
                assert_eq!(
                    first,
                    Some(&("ce".into(), "idx_collection_user_issue_copy".into())),
                    "{sql}: {tables:?}"
                );
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn search_for_gaps_starts_with_the_searched_edition() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let pool = MySqlPool::connect(&database_url).await.unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let slug = format!(
            "gaps-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let series_id = u32::try_from(
            sqlx::query("INSERT INTO series (name, slug, active) VALUES ('Gaps', ?, TRUE)")
                .bind(&slug)
                .execute(&pool)
                .await
                .unwrap()
                .last_insert_id(),
        )
        .unwrap();
        cleanup.defer("DELETE FROM series WHERE id = ?", &[series_id]);
        let edition_id = insert_edition(&pool, series_id, "2").await;
        for number in 1..=3 {
            insert_issue(&pool, series_id, number, "Gap").await;
            insert_empty_issue(&pool, series_id, edition_id, number, "Gap")
                .await
                .unwrap();
        }

        for (edition, edition_key) in [(None, "uq_editions_main"), (Some("2"), "uq_editions_key")] {
            for author in [None, Some("muller")] {
                let params = CollectionQueryParams {
                    series_slug: Some(slug.clone()),
                    edition: edition.map(Into::into),
                    author: author.map(Into::into),
                    page: 1,
                    per_page: 50,
                    ..Default::default()
                };
                for (sql, page_binds) in [
                    (build_missing_count_query(&params), 0),
                    (build_missing_page_query(&params), 2),
                ] {
                    let query = sqlx::query_scalar::<_, String>(sqlx::AssertSqlSafe(format!(
                        "EXPLAIN FORMAT=JSON {sql}"
                    )));
                    let mut query = bind_missing_issues!(query, 1_u32, &params);
                    for limit in [50_u32, 0].into_iter().take(page_binds) {
                        query = query.bind(limit);
                    }
                    let plan = query.fetch_one(&pool).await.unwrap();
                    let mut tables = Vec::new();
                    plan_tables(&serde_json::from_str(&plan).unwrap(), &mut tables);
                    assert_eq!(
                        (tables[0].0.as_str(), &tables[1], tables[2].0.as_str()),
                        ("s", &("e".into(), edition_key.into()), "i"),
                        "edition {edition:?}, author {author:?}: {tables:?}"
                    );
                }
            }
        }
        cleanup.finish().await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    #[allow(clippy::too_many_lines)]
    async fn searches_take_wildcards_literally() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let pool = sqlx::mysql::MySqlPoolOptions::new()
            .max_connections(5)
            .connect(&database_url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let suffix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let id =
            |result: sqlx::mysql::MySqlQueryResult| u32::try_from(result.last_insert_id()).unwrap();
        let mut users = Vec::new();
        for name in ["owner", "empty"] {
            let user = id(
                sqlx::query("INSERT INTO users (email, display_name) VALUES (?, ?)")
                    .bind(format!("wildcards-{name}-{suffix}@example.test"))
                    .bind(name)
                    .execute(&pool)
                    .await
                    .unwrap(),
            );
            cleanup.defer("DELETE FROM users WHERE id = ?", &[user]);
            users.push(user);
        }
        let slug = format!("wildcards-{suffix}");
        let series = id(
            sqlx::query("INSERT INTO series (name, slug, active) VALUES (?, ?, TRUE)")
                .bind(format!("Wildcards {suffix}"))
                .bind(&slug)
                .execute(&pool)
                .await
                .unwrap(),
        );
        cleanup.defer("DELETE FROM series WHERE id = ?", &[series]);
        let mut issues = Vec::new();
        for (number, title) in (1..).zip(["100% Tod", "1000 Jahre", "a_b", "axb", r"Pfad\zum"]) {
            let issue = insert_issue(&pool, series, number, title).await;
            add_entry(
                &pool,
                NewCollectionEntry {
                    user_id: users[0],
                    issue_id: issue,
                    copy_number: 1,
                    condition_grade: None,
                    status: "owned",
                    notes: None,
                    edition_specified: true,
                },
            )
            .await
            .unwrap();
            issues.push(issue);
        }
        let person = id(sqlx::query("INSERT INTO persons (name) VALUES (?)")
            .bind(format!("50% Müller {suffix}"))
            .execute(&pool)
            .await
            .unwrap());
        cleanup.defer("DELETE FROM persons WHERE id = ?", &[person]);
        sqlx::query(
            "INSERT INTO issue_persons (issue_id, person_id, role) VALUES (?, ?, 'author')",
        )
        .bind(issues[0])
        .bind(person)
        .execute(&pool)
        .await
        .unwrap();

        let in_series = || CollectionQueryParams {
            series_slug: Some(slug.clone()),
            page: 1,
            per_page: 50,
            ..Default::default()
        };
        let title = |term: &str| CollectionQueryParams {
            title: Some(term.into()),
            ..in_series()
        };
        let author = |term: &str| CollectionQueryParams {
            author: Some(term.into()),
            ..in_series()
        };
        let any = |term: &str| CollectionQueryParams {
            q: Some(term.into()),
            ..in_series()
        };
        for (params, numbers) in [
            (title("100%"), vec![1]),
            (title("%"), vec![1]),
            (title("a_b"), vec![3]),
            (title(r"\"), vec![5]),
            (author("50% muller"), vec![1]),
            (author("_"), vec![]),
            (any("0% "), vec![1]),
        ] {
            let term = (&params.title, &params.author, &params.q);
            let entries = find_collection_entries(&pool, users[0], &params)
                .await
                .unwrap();
            let found: Vec<_> = entries.iter().map(|entry| entry.issue_number).collect();
            assert_eq!(found, numbers, "entries for {term:?}");
            let count = count_collection_entries(&pool, users[0], &params)
                .await
                .unwrap();
            assert_eq!(count as usize, numbers.len(), "entry count for {term:?}");

            let missing = find_missing_issues(&pool, users[1], &params).await.unwrap();
            let found: Vec<_> = missing.iter().map(|issue| issue.issue_number).collect();
            assert_eq!(found, numbers, "missing issues for {term:?}");
            let count = count_missing_issues(&pool, users[1], &params)
                .await
                .unwrap();
            assert_eq!(count as usize, numbers.len(), "missing count for {term:?}");
        }
        cleanup.finish().await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    #[allow(clippy::too_many_lines)]
    async fn paged_candidates_preserve_filters_privacy_and_author_ties() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let pool = sqlx::mysql::MySqlPoolOptions::new()
            .max_connections(5)
            .connect(&database_url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let suffix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let id =
            |result: sqlx::mysql::MySqlQueryResult| u32::try_from(result.last_insert_id()).unwrap();
        let mut users = Vec::new();
        for name in ["owner", "foreign", "empty"] {
            let user = id(
                sqlx::query("INSERT INTO users (email, display_name) VALUES (?, ?)")
                    .bind(format!("paged-{name}-{suffix}@example.test"))
                    .bind(name)
                    .execute(&pool)
                    .await
                    .unwrap(),
            );
            cleanup.defer("DELETE FROM users WHERE id = ?", &[user]);
            users.push(user);
        }
        let mut series = Vec::new();
        for (name, active) in [("A", true), ("Z", true), ("Hidden", false)] {
            let series_id = id(sqlx::query(
                "INSERT INTO series (name, slug, active) VALUES (?, ?, ?)",
            )
            .bind(format!("Paged {name} {suffix}"))
            .bind(format!("paged-{name}-{suffix}"))
            .bind(active)
            .execute(&pool)
            .await
            .unwrap());
            cleanup.defer("DELETE FROM series WHERE id = ?", &[series_id]);
            series.push(series_id);
        }
        let mut issues = Vec::new();
        for (series_id, number, title) in [
            (series[0], 2, "Target"),
            (series[1], 1, "Other"),
            (series[1], 2, "No author"),
            (series[2], 1, "Hidden"),
            (series[0], 9, "Missing"),
        ] {
            issues.push(insert_issue(&pool, series_id, number, title).await);
        }
        let mut people = Vec::new();
        for name in ["Béla", "Anna", "Zoe", "Aardvark"] {
            let person = id(sqlx::query("INSERT INTO persons (name) VALUES (?)")
                .bind(format!("{name} {suffix}"))
                .execute(&pool)
                .await
                .unwrap());
            cleanup.defer("DELETE FROM persons WHERE id = ?", &[person]);
            people.push(person);
        }
        for (issue, person, role) in [
            (issues[0], people[0], "author"),
            (issues[0], people[3], "cover_artist"),
            (issues[1], people[1], "author"),
            (issues[1], people[2], "author"),
            (issues[4], people[1], "author"),
        ] {
            sqlx::query("INSERT INTO issue_persons (issue_id, person_id, role) VALUES (?, ?, ?)")
                .bind(issue)
                .bind(person)
                .bind(role)
                .execute(&pool)
                .await
                .unwrap();
        }
        let note = "Private long note ".repeat(400);
        let mut entries = Vec::new();
        for (issue, copy, condition, status) in [
            (issues[0], 1, Some("Z1"), "owned"),
            (issues[0], 2, Some("Z2"), "owned"),
            (issues[1], 1, None, "wanted"),
            (issues[2], 1, Some("Z4"), "duplicate"),
            (issues[3], 1, Some("Z0"), "owned"),
        ] {
            entries.push(
                add_entry(
                    &pool,
                    NewCollectionEntry {
                        user_id: users[0],
                        issue_id: issue,
                        copy_number: copy,
                        condition_grade: condition,
                        status,
                        notes: Some(&note),
                        edition_specified: true,
                    },
                )
                .await
                .unwrap(),
            );
        }
        add_entry(
            &pool,
            NewCollectionEntry {
                user_id: users[1],
                issue_id: issues[0],
                copy_number: 1,
                condition_grade: Some("Z0"),
                status: "owned",
                notes: Some("Foreign secret"),
                edition_specified: true,
            },
        )
        .await
        .unwrap();

        // Filters of the issues count every copy, but no copies in hidden series.
        for (params, expected) in [
            (
                CollectionQueryParams {
                    q: Some("target".into()),
                    ..Default::default()
                },
                2,
            ),
            (
                CollectionQueryParams {
                    q: Some(format!("bela {suffix}")),
                    ..Default::default()
                },
                2,
            ),
            (
                CollectionQueryParams {
                    title: Some("t".into()),
                    issue_number: Some(2),
                    ..Default::default()
                },
                3,
            ),
            (
                CollectionQueryParams {
                    series_slug: Some(format!("paged-Z-{suffix}")),
                    ..Default::default()
                },
                2,
            ),
            (
                CollectionQueryParams {
                    title: Some("hidden".into()),
                    ..Default::default()
                },
                0,
            ),
        ] {
            let params = CollectionQueryParams {
                page: 1,
                per_page: 50,
                ..params
            };
            let count = count_collection_entries(&pool, users[0], &params)
                .await
                .unwrap();
            let rows = find_collection_entries(&pool, users[0], &params)
                .await
                .unwrap();
            assert_eq!((count, rows.len()), (expected, expected as usize));
        }

        let mut params = CollectionQueryParams {
            sort: Some("author".into()),
            page: 1,
            per_page: 2,
            ..Default::default()
        };
        assert_eq!(
            count_collection_entries(&pool, users[0], &params)
                .await
                .unwrap(),
            4
        );
        assert_eq!(
            count_collection_entries(&pool, users[1], &params)
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            count_collection_entries(&pool, users[2], &params)
                .await
                .unwrap(),
            0
        );
        let first = find_collection_entries(&pool, users[0], &params)
            .await
            .unwrap();
        assert_eq!(
            first.iter().map(|e| e.id).collect::<Vec<_>>(),
            vec![entries[3], entries[2]]
        );
        params.page = 2;
        let second = find_collection_entries(&pool, users[0], &params)
            .await
            .unwrap();
        assert_eq!(
            second.iter().map(|e| e.id).collect::<Vec<_>>(),
            vec![entries[0], entries[1]]
        );
        assert!(
            second
                .iter()
                .all(|e| e.user_id == users[0] && e.notes.as_deref() == Some(note.as_str()))
        );
        params.sort_dir = Some("desc".into());
        params.page = 1;
        assert_eq!(
            find_collection_entries(&pool, users[0], &params)
                .await
                .unwrap()
                .iter()
                .map(|e| e.id)
                .collect::<Vec<_>>(),
            vec![entries[0], entries[1]]
        );
        for sort in [
            "series",
            "issue_number",
            "title",
            "condition",
            "author",
            "added",
        ] {
            params.sort = Some(sort.into());
            params.per_page = 500;
            let rows = find_collection_entries(&pool, users[0], &params)
                .await
                .unwrap();
            assert_eq!(
                rows.len(),
                4,
                "sort {sort} must keep copies distinct and hide inactive/foreign entries"
            );
        }
        params = CollectionQueryParams {
            series_slug: Some(format!("paged-A-{suffix}")),
            title: Some("Target".into()),
            author: Some("bela".into()),
            status: Some("owned".into()),
            condition: Some("Z2".into()),
            sort: Some("author".into()),
            page: 1,
            per_page: 50,
            ..Default::default()
        };
        assert_eq!(
            count_collection_entries(&pool, users[0], &params)
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            find_collection_entries(&pool, users[0], &params)
                .await
                .unwrap()[0]
                .id,
            entries[1]
        );
        params.page = u32::MAX;
        assert!(
            find_collection_entries(&pool, users[0], &params)
                .await
                .unwrap()
                .is_empty()
        );
        // Every author has this suffix. An issue with two of them counts once, and a cover artist
        // is no author.
        params = CollectionQueryParams {
            author: Some(format!(" {suffix} ")),
            page: 1,
            per_page: 50,
            ..Default::default()
        };
        assert_eq!(
            count_collection_entries(&pool, users[0], &params)
                .await
                .unwrap(),
            3
        );
        let rows = find_collection_entries(&pool, users[0], &params)
            .await
            .unwrap();
        assert_eq!(
            rows.iter().map(|row| row.id).collect::<Vec<_>>(),
            vec![entries[2], entries[0], entries[1]]
        );
        params.series_slug = Some(format!("paged-A-{suffix}"));
        for (user, expected) in [(users[0], vec![9]), (users[2], vec![2, 9])] {
            let missing = find_missing_issues(&pool, user, &params).await.unwrap();
            let numbers: Vec<_> = missing.iter().map(|row| row.issue_number).collect();
            assert_eq!(numbers, expected);
            let count = count_missing_issues(&pool, user, &params).await.unwrap();
            assert_eq!(count as usize, expected.len());
        }
        params.author = Some(format!("Aardvark {suffix}"));
        for user in [users[0], users[2]] {
            assert_eq!(
                count_collection_entries(&pool, user, &params)
                    .await
                    .unwrap(),
                0
            );
            assert_eq!(count_missing_issues(&pool, user, &params).await.unwrap(), 0);
        }
        // Equal collation weights and empty author names must retain the same
        // secondary ordering as the original MIN(name)/COALESCE expression.
        let mut extra_entries = Vec::new();
        for (number, author) in [(1, format!("béla {suffix}")), (3, String::new())] {
            let person = id(sqlx::query("INSERT INTO persons (name) VALUES (?)")
                .bind(author)
                .execute(&pool)
                .await
                .unwrap());
            cleanup.defer("DELETE FROM persons WHERE id = ?", &[person]);
            let issue = insert_issue(&pool, series[0], number, "Collation target").await;
            sqlx::query(
                "INSERT INTO issue_persons (issue_id, person_id, role) VALUES (?, ?, 'author')",
            )
            .bind(issue)
            .bind(person)
            .execute(&pool)
            .await
            .unwrap();
            extra_entries.push(
                add_entry(
                    &pool,
                    NewCollectionEntry {
                        user_id: users[0],
                        issue_id: issue,
                        copy_number: 1,
                        condition_grade: Some("Z1"),
                        status: "owned",
                        notes: None,
                        edition_specified: true,
                    },
                )
                .await
                .unwrap(),
            );
        }
        params = CollectionQueryParams {
            sort: Some("author".into()),
            page: 1,
            per_page: 100,
            ..Default::default()
        };
        assert_eq!(
            find_collection_entries(&pool, users[0], &params)
                .await
                .unwrap()
                .iter()
                .map(|e| e.id)
                .collect::<Vec<_>>(),
            vec![
                extra_entries[1],
                entries[3],
                entries[2],
                extra_entries[0],
                entries[0],
                entries[1]
            ]
        );
        params.sort_dir = Some("desc".into());
        assert_eq!(
            find_collection_entries(&pool, users[0], &params)
                .await
                .unwrap()
                .iter()
                .map(|e| e.id)
                .collect::<Vec<_>>(),
            vec![
                extra_entries[0],
                entries[0],
                entries[1],
                entries[2],
                extra_entries[1],
                entries[3]
            ]
        );
        // Series names are unique under the column's collation. Check case/accent
        // ordering between valid names, plus stable copy ties within each series.
        let mut series_ties = Vec::new();
        for (index, name) in ["Équal A", "equal B"].iter().enumerate() {
            let series_id = id(sqlx::query(
                "INSERT INTO series (name, slug, active) VALUES (?, ?, TRUE)",
            )
            .bind(format!("{name} {suffix}"))
            .bind(format!("series-tie-{index}-{suffix}"))
            .execute(&pool)
            .await
            .unwrap());
            cleanup.defer("DELETE FROM series WHERE id = ?", &[series_id]);
            let issue = insert_issue(&pool, series_id, 1, "Series tie").await;
            for copy_number in 1..=2 {
                series_ties.push(
                    add_entry(
                        &pool,
                        NewCollectionEntry {
                            user_id: users[0],
                            issue_id: issue,
                            copy_number,
                            condition_grade: Some("Z1"),
                            status: "owned",
                            notes: None,
                            edition_specified: true,
                        },
                    )
                    .await
                    .unwrap(),
                );
            }
        }
        for sort in ["series", "author", "issue_number"] {
            for direction in ["asc", "desc"] {
                params = CollectionQueryParams {
                    sort: Some(sort.into()),
                    sort_dir: Some(direction.into()),
                    title: Some("Series tie".into()),
                    page: 1,
                    per_page: 1,
                    ..Default::default()
                };
                let expected = if sort == "series" && direction == "desc" {
                    [
                        series_ties[2],
                        series_ties[3],
                        series_ties[0],
                        series_ties[1],
                    ]
                } else {
                    [
                        series_ties[0],
                        series_ties[1],
                        series_ties[2],
                        series_ties[3],
                    ]
                };
                for (page, expected_id) in expected.iter().enumerate() {
                    params.page = u32::try_from(page + 1).unwrap();
                    assert_eq!(
                        find_collection_entries(&pool, users[0], &params)
                            .await
                            .unwrap()[0]
                            .id,
                        *expected_id
                    );
                }
            }
        }
        // Unrelated catalogue people must not enter a small collection's author
        // ranking. Inspect the production query's executed window cardinality.
        let mut unrelated = sqlx::QueryBuilder::<sqlx::MySql>::new("INSERT INTO persons (name) ");
        unrelated.push_values(0..10_000, |mut row, index| {
            row.push_bind(format!("Unrelated {suffix} {index}"));
        });
        let first_unrelated = id(unrelated.build().execute(&pool).await.unwrap());
        cleanup.defer(
            "DELETE FROM persons WHERE id BETWEEN ? AND ?",
            &[first_unrelated, first_unrelated + 9_999],
        );
        // A second issue by the same author must not enlarge the ranking either:
        // it orders people, not issues.
        let same_author_issue = insert_issue(&pool, series[0], 10, "Same author").await;
        sqlx::query(
            "INSERT INTO issue_persons (issue_id, person_id, role) VALUES (?, ?, 'author')",
        )
        .bind(same_author_issue)
        .bind(people[0])
        .execute(&pool)
        .await
        .unwrap();
        add_entry(
            &pool,
            NewCollectionEntry {
                user_id: users[1],
                issue_id: same_author_issue,
                copy_number: 1,
                condition_grade: Some("Z1"),
                status: "owned",
                notes: None,
                edition_specified: true,
            },
        )
        .await
        .unwrap();
        params = CollectionQueryParams {
            sort: Some("author".into()),
            page: 1,
            per_page: 50,
            ..Default::default()
        };
        let analyzed = sqlx::query_scalar::<_, String>(sqlx::AssertSqlSafe(format!(
            "ANALYZE FORMAT=JSON {}",
            build_collection_page_query(&params)
        )))
        .bind(users[1])
        .bind(users[1])
        .bind(50_u32)
        .bind(0_u64)
        .fetch_one(&pool)
        .await
        .unwrap();
        let analyzed: serde_json::Value = serde_json::from_str(&analyzed).unwrap();
        let mut ranked_rows = Vec::new();
        author_window_rows(&analyzed, &mut ranked_rows);
        assert_eq!(
            ranked_rows,
            vec![2],
            "one collected author plus the empty sentinel"
        );
        assert_eq!(
            find_collection_entries(&pool, users[1], &params)
                .await
                .unwrap()
                .len(),
            2
        );
        assert!(
            find_collection_entries(&pool, users[2], &params)
                .await
                .unwrap()
                .is_empty()
        );
        cleanup.finish().await.unwrap();
    }

    #[test]
    fn collection_filters_are_combined_and_sorted_stably() {
        let params = CollectionQueryParams {
            series_slug: Some("maddrax".to_string()),
            issue_id: Some(123),
            status: Some("owned".to_string()),
            issue_number: Some(42),
            condition: Some("Z2".to_string()),
            title: Some("Zukunft".to_string()),
            author: Some("Zybell".to_string()),
            sort: Some("author".to_string()),
            sort_dir: Some("desc".to_string()),
            ..CollectionQueryParams::default()
        };

        let (where_clause, order_clause) = build_filter_clauses(&params);

        assert!(where_clause.contains("s.slug = ?"));
        assert!(where_clause.contains("ce.issue_id = ?"));
        assert!(where_clause.contains("ce.status = ?"));
        assert!(where_clause.contains(HAS_NUMBER));
        assert!(where_clause.contains("ce.condition_grade = ?"));
        assert!(where_clause.contains("i.title LIKE"));
        assert!(build_collection_page_query(&params).contains(ENTRIES_BY_AUTHOR));
        assert!(build_collection_count_query(&params).contains(ENTRIES_BY_AUTHOR));
        assert!(order_clause.contains("MIN(p.name COLLATE utf8mb4_unicode_ci)"));
        assert!(order_clause.contains("DESC"));
        assert!(order_clause.ends_with("ce.id ASC"));
    }

    #[test]
    fn hostile_input_is_never_interpolated_into_generated_sql() {
        const PAYLOADS: [&str; 5] = [
            "' OR '1'='1",
            "'; DROP TABLE users; --",
            "1 UNION SELECT password_hash FROM users",
            "\" OR 1=1 /*",
            "x'; SLEEP(5); --",
        ];

        for payload in PAYLOADS {
            let value = Some(payload.to_string());
            let params = CollectionQueryParams {
                series_slug: value.clone(),
                status: value.clone(),
                condition: value.clone(),
                condition_min: value.clone(),
                condition_max: value.clone(),
                title: value.clone(),
                author: value.clone(),
                q: value.clone(),
                sort: value.clone(),
                sort_dir: value,
                ..CollectionQueryParams::default()
            };

            let (where_clause, order_clause) = build_filter_clauses(&params);

            for sql in [
                &where_clause,
                &order_clause,
                &build_collection_page_query(&params),
                &build_collection_count_query(&params),
                &build_missing_page_query(&params),
                &build_missing_count_query(&params),
            ] {
                assert!(!sql.contains(payload), "{payload} leaked into: {sql}");
                assert!(!sql.contains("DROP TABLE"), "{sql}");
            }
            // Unknown sort keys and directions fall back to the fixed defaults.
            assert!(
                order_clause.starts_with("i.issue_number ASC"),
                "{order_clause}"
            );
        }
    }

    #[test]
    fn collection_sort_fields_map_to_expected_sql() {
        let cases = [
            ("series", "s.name"),
            ("issue_number", "i.issue_number"),
            ("condition", "FIELD(ce.condition_grade"),
            ("title", "i.title"),
            ("author", "MIN(p.name COLLATE utf8mb4_unicode_ci)"),
            ("added", "ce.created_at"),
        ];

        for (sort, expected) in cases {
            let params = CollectionQueryParams {
                sort: Some(sort.to_string()),
                ..CollectionQueryParams::default()
            };
            let (_, order_clause) = build_filter_clauses(&params);
            assert!(
                order_clause.contains(expected),
                "sort {sort} should use {expected}: {order_clause}"
            );
        }
    }

    #[test]
    fn only_filters_of_the_issues_count_the_copies_per_issue() {
        let text = || Some("Z1".to_string());
        for params in [
            CollectionQueryParams::default(),
            CollectionQueryParams {
                series_slug: text(),
                ..Default::default()
            },
            CollectionQueryParams {
                issue_number: Some(7),
                ..Default::default()
            },
            CollectionQueryParams {
                title: text(),
                ..Default::default()
            },
            CollectionQueryParams {
                q: text(),
                ..Default::default()
            },
            CollectionQueryParams {
                issue_id: Some(7),
                ..Default::default()
            },
            CollectionQueryParams {
                edition: text(),
                ..Default::default()
            },
            CollectionQueryParams {
                status: text(),
                ..Default::default()
            },
            CollectionQueryParams {
                condition: text(),
                ..Default::default()
            },
            CollectionQueryParams {
                condition_min: text(),
                condition_max: text(),
                ..Default::default()
            },
        ] {
            let (where_clause, _) = build_filter_clauses(&params);
            // Outside of the subquery, the entries `ce` are unknown.
            assert_eq!(filters_entries(&params), where_clause.contains("ce."));
            let counts_per_issue = build_collection_count_query(&params).contains("copy_count");
            assert_eq!(counts_per_issue, !filters_entries(&params));
        }
    }

    #[test]
    fn empty_text_filters_do_not_change_query() {
        let params = CollectionQueryParams {
            title: Some("   ".to_string()),
            author: Some(String::new()),
            q: Some("  ".to_string()),
            ..CollectionQueryParams::default()
        };

        let (where_clause, _) = build_filter_clauses(&params);
        assert_eq!(where_clause, "");
        assert!(!build_collection_page_query(&params).contains("author_matches"));
        assert!(!build_collection_count_query(&params).contains("author_matches"));
        assert!(!build_missing_page_query(&params).contains("author_matches"));
        assert!(!build_missing_count_query(&params).contains("author_matches"));
    }

    #[test]
    fn missing_filters_support_issue_metadata_but_not_collection_fields() {
        let params = CollectionQueryParams {
            issue_id: Some(123),
            issue_number: Some(7),
            title: Some("Nacht".to_string()),
            author: Some("Dark".to_string()),
            condition: Some("Z1".to_string()),
            sort: Some("title".to_string()),
            sort_dir: Some("desc".to_string()),
            ..CollectionQueryParams::default()
        };

        let (where_clause, order_clause) = build_missing_filter_clauses(&params);
        assert!(where_clause.contains("i.id = ?"));
        assert!(where_clause.contains(HAS_NUMBER));
        assert!(where_clause.contains("i.title LIKE"));
        assert!(build_missing_page_query(&params).contains(JOIN_ISSUES_BY_AUTHOR));
        assert!(build_missing_count_query(&params).contains(JOIN_ISSUES_BY_AUTHOR));
        assert!(!where_clause.contains("condition_grade"));
        assert!(order_clause.starts_with("i.title DESC"));
    }

    #[test]
    fn copy_number_allocation_fills_holes_and_reports_capacity() {
        assert_eq!(smallest_free_copy_number(&[]), Some(1));
        assert_eq!(smallest_free_copy_number(&[1, 3, 4]), Some(2));
        assert_eq!(
            smallest_free_copy_number(&(1..=u8::MAX).collect::<Vec<_>>()),
            None
        );
    }
}
