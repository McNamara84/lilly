use std::collections::{BTreeMap, BTreeSet};

use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::{MySql, MySqlConnection, MySqlPool, QueryBuilder, Transaction};

use crate::db::editions::{
    cover_columns, edition_columns, has_other_edition, join_substitute_cover,
};
use crate::db::novels::contains_all_novels;
use crate::db::trade_workflow;
use crate::models::trade_matching::{
    MatchItemRecord, MatchItemViewRow, MatchListRow, MatchRecord, PageParams,
};

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, sqlx::FromRow)]
struct CandidateItem {
    offer_entry_id: u32,
    wanted_entry_id: u32,
    /// The offered issue. A wish for any edition can refer to another one.
    issue_id: u32,
    wanted_issue_id: u32,
    offered_by_user_id: u32,
    wanted_by_user_id: u32,
    edition_specified: bool,
    wanted_edition_specified: bool,
    issue_number: u32,
    title: String,
    series_name: String,
    /// Null while the series has a single edition.
    edition_name: Option<String>,
}

impl CandidateItem {
    fn pair(&self) -> (u32, u32) {
        normalize_user_pair(self.offered_by_user_id, self.wanted_by_user_id)
            .expect("candidate query excludes self matches")
    }

    fn identity(&self) -> (u32, u32, u32, u32, u32) {
        (
            self.offer_entry_id,
            self.wanted_entry_id,
            self.issue_id,
            self.offered_by_user_id,
            self.wanted_by_user_id,
        )
    }
}

/// Reduces the compatibility join to a deterministic one-to-one assignment for each direction.
///
/// Wishes for a specific edition come first. Later wishes can move them to another suitable offer,
/// but never leave them without one, so a wish for any edition cannot take the only offer that a
/// specific wish accepts.
fn select_one_to_one_candidates(candidates: Vec<CandidateItem>) -> Vec<CandidateItem> {
    let mut by_direction = BTreeMap::<(u32, u32), Vec<CandidateItem>>::new();
    for candidate in candidates {
        by_direction
            .entry((candidate.offered_by_user_id, candidate.wanted_by_user_id))
            .or_default()
            .push(candidate);
    }

    let mut selected = Vec::new();
    for mut items in by_direction.into_values() {
        items.sort();
        let mut offers_by_wish = BTreeMap::<u32, Vec<u32>>::new();
        for item in &items {
            offers_by_wish
                .entry(item.wanted_entry_id)
                .or_default()
                .push(item.offer_entry_id);
        }
        let wishes = items
            .iter()
            .map(|item| (!item.wanted_edition_specified, item.wanted_entry_id))
            .collect::<BTreeSet<_>>();
        let mut wish_by_offer = BTreeMap::new();
        for (_, wish) in wishes {
            assign_offer(
                wish,
                &offers_by_wish,
                &mut BTreeSet::new(),
                &mut wish_by_offer,
            );
        }
        selected.extend(
            items.into_iter().filter(|item| {
                wish_by_offer.get(&item.offer_entry_id) == Some(&item.wanted_entry_id)
            }),
        );
    }
    selected.sort();
    selected
}

/// Gives a wish a free offer. If there is none, a wish that was served earlier may move to another
/// of its offers. Returns whether the wish has an offer now.
fn assign_offer(
    wish: u32,
    offers_by_wish: &BTreeMap<u32, Vec<u32>>,
    tried_offers: &mut BTreeSet<u32>,
    wish_by_offer: &mut BTreeMap<u32, u32>,
) -> bool {
    let offers = &offers_by_wish[&wish];
    if let Some(offer) = offers
        .iter()
        .find(|offer| !wish_by_offer.contains_key(offer))
    {
        wish_by_offer.insert(*offer, wish);
        return true;
    }
    for offer in offers {
        if tried_offers.insert(*offer)
            && assign_offer(
                wish_by_offer[offer],
                offers_by_wish,
                tried_offers,
                wish_by_offer,
            )
        {
            wish_by_offer.insert(*offer, wish);
            return true;
        }
    }
    false
}

#[derive(Debug, Default, Clone, Copy)]
pub struct ReconciliationStats {
    pub created: u32,
    pub updated: u32,
    pub reactivated: u32,
    pub staled: u32,
}

impl ReconciliationStats {
    fn merge(&mut self, other: Self) {
        self.created = self.created.saturating_add(other.created);
        self.updated = self.updated.saturating_add(other.updated);
        self.reactivated = self.reactivated.saturating_add(other.reactivated);
        self.staled = self.staled.saturating_add(other.staled);
    }
}

pub fn normalize_user_pair(first: u32, second: u32) -> Option<(u32, u32)> {
    match first.cmp(&second) {
        std::cmp::Ordering::Less => Some((first, second)),
        std::cmp::Ordering::Greater => Some((second, first)),
        std::cmp::Ordering::Equal => None,
    }
}

pub async fn reconcile_all_matches(pool: &MySqlPool) -> Result<ReconciliationStats, sqlx::Error> {
    let user_ids = sqlx::query_scalar::<_, u32>(
        "SELECT id FROM users WHERE account_state = 'active' ORDER BY id",
    )
    .fetch_all(pool)
    .await?;
    let mut total = ReconciliationStats::default();
    for user_id in user_ids {
        let mut transaction = pool.begin().await?;
        let stats = reconcile_user_matches(&mut transaction, user_id).await?;
        transaction.commit().await?;
        total.merge(stats);
    }
    Ok(total)
}

#[allow(clippy::too_many_lines)]
pub async fn reconcile_user_matches(
    transaction: &mut Transaction<'_, MySql>,
    user_id: u32,
) -> Result<ReconciliationStats, sqlx::Error> {
    let candidates =
        select_one_to_one_candidates(find_candidate_items(transaction, user_id).await?);
    let mut by_pair = BTreeMap::<(u32, u32), Vec<CandidateItem>>::new();
    for candidate in candidates {
        by_pair.entry(candidate.pair()).or_default().push(candidate);
    }

    for pair in find_existing_pairs(transaction, user_id).await? {
        by_pair.entry(pair).or_default();
    }

    let mut stats = ReconciliationStats::default();
    for ((user_low_id, user_high_id), mut items) in by_pair {
        lock_user_pair(transaction, user_low_id, user_high_id).await?;
        items.sort();
        let has_low_to_high = items
            .iter()
            .any(|item| item.offered_by_user_id == user_low_id);
        let has_high_to_low = items
            .iter()
            .any(|item| item.offered_by_user_id == user_high_id);
        let eligible = has_low_to_high && has_high_to_low;

        let existing = find_match_for_update(transaction, user_low_id, user_high_id).await?;
        if eligible {
            let fingerprint = fingerprint_items(&items);
            match existing {
                None => {
                    let match_id =
                        insert_match(transaction, user_low_id, user_high_id, &fingerprint).await?;
                    replace_match_items(transaction, match_id, &items).await?;
                    create_match_notifications(
                        transaction,
                        match_id,
                        1,
                        "trade_match",
                        user_low_id,
                        user_high_id,
                        &items,
                    )
                    .await?;
                    stats.created = stats.created.saturating_add(1);
                }
                Some(record) => {
                    let old_items = find_match_items(transaction, record.id).await?;
                    let old_identities = old_items
                        .iter()
                        .map(|item| {
                            (
                                item.offer_entry_id,
                                item.wanted_entry_id,
                                item.issue_id,
                                item.offered_by_user_id,
                                item.wanted_by_user_id,
                            )
                        })
                        .collect::<BTreeSet<_>>();
                    let new_identities = items
                        .iter()
                        .map(CandidateItem::identity)
                        .collect::<BTreeSet<_>>();
                    let has_additions = new_identities.difference(&old_identities).next().is_some();
                    let reactivated = record.status == "stale";
                    if record.fingerprint != fingerprint || reactivated {
                        let revision = record.revision.saturating_add(1);
                        update_match_active(transaction, record.id, &fingerprint, revision).await?;
                        replace_match_items(transaction, record.id, &items).await?;
                        if reactivated || has_additions {
                            create_match_notifications(
                                transaction,
                                record.id,
                                revision,
                                "trade_match_updated",
                                user_low_id,
                                user_high_id,
                                &items,
                            )
                            .await?;
                        }
                        if reactivated {
                            stats.reactivated = stats.reactivated.saturating_add(1);
                        } else {
                            stats.updated = stats.updated.saturating_add(1);
                        }
                    }
                }
            }
        } else if let Some(record) = existing
            && record.status == "active"
        {
            mark_match_stale(transaction, record.id, record.revision.saturating_add(1)).await?;
            sqlx::query("DELETE FROM trade_match_items WHERE match_id = ?")
                .bind(record.id)
                .execute(&mut **transaction)
                .await?;
            trade_workflow::cancel_proposals_for_match(transaction, record.id, Some(user_id))
                .await?;
            stats.staled = stats.staled.saturating_add(1);
        }
    }

    Ok(stats)
}

/// Compatible pairs of offers and wishes for one side of the exchange. A wish for a specific
/// edition only accepts its own issue in a known edition. A wish for any edition accepts every
/// issue with all of its novels. Comparing the first wanted novel keeps the search on an index.
macro_rules! select_candidates {
    ($side:literal) => {
        concat!(
            "SELECT offer.id AS offer_entry_id, wanted.id AS wanted_entry_id,
                    offer.issue_id, wanted.issue_id AS wanted_issue_id,
                    offer.user_id AS offered_by_user_id, wanted.user_id AS wanted_by_user_id,
                    offer.edition_specified, wanted.edition_specified AS wanted_edition_specified,
                    i.issue_number, i.title, s.name AS series_name,
                    IF(",
            has_other_edition!(),
            ", e.name, NULL) AS edition_name
             FROM collection_entries wanted
             JOIN issue_novels wanted_novel
               ON wanted_novel.issue_id = wanted.issue_id AND wanted_novel.position = 1
             JOIN issue_novels offered_novel ON offered_novel.novel_id = wanted_novel.novel_id
             JOIN collection_entries offer
               ON offer.issue_id = offered_novel.issue_id
              AND offer.status = 'duplicate'
              AND offer.user_id <> wanted.user_id
             JOIN issues i ON i.id = offer.issue_id
             JOIN editions e ON e.id = i.edition_id AND e.active = TRUE
             JOIN series s ON s.id = i.series_id AND s.active = TRUE
             JOIN users offer_user ON offer_user.id = offer.user_id
                AND offer_user.account_state = 'active'
             JOIN users wanted_user ON wanted_user.id = wanted.user_id
                AND wanted_user.account_state = 'active'
             WHERE wanted.status = 'wanted' AND ",
            $side,
            ".user_id = ?
               AND ((wanted.edition_specified AND offer.edition_specified
                     AND offer.issue_id = wanted.issue_id)
                    OR (NOT wanted.edition_specified AND ",
            contains_all_novels!("offer.issue_id", "wanted.issue_id"),
            "))"
        )
    };
}

async fn find_candidate_items(
    connection: &mut MySqlConnection,
    user_id: u32,
) -> Result<Vec<CandidateItem>, sqlx::Error> {
    sqlx::query_as::<_, CandidateItem>(concat!(
        select_candidates!("offer"),
        " UNION ALL ",
        select_candidates!("wanted")
    ))
    .bind(user_id)
    .bind(user_id)
    .fetch_all(connection)
    .await
}

async fn find_existing_pairs(
    connection: &mut MySqlConnection,
    user_id: u32,
) -> Result<Vec<(u32, u32)>, sqlx::Error> {
    #[derive(sqlx::FromRow)]
    struct PairRow {
        user_low_id: u32,
        user_high_id: u32,
    }
    Ok(sqlx::query_as::<_, PairRow>(
        "SELECT user_low_id, user_high_id FROM trade_matches
         WHERE user_low_id = ? OR user_high_id = ?",
    )
    .bind(user_id)
    .bind(user_id)
    .fetch_all(connection)
    .await?
    .into_iter()
    .map(|row| (row.user_low_id, row.user_high_id))
    .collect())
}

/// Serializes collection mutations that can affect the same reciprocal match. Because a wish can
/// accept every edition, that includes entries for all issues that share a novel with one of the
/// supplied issues. Call this before changing any collection row for these issues so the first
/// candidate snapshot taken by reconciliation observes prior commits.
pub async fn lock_reconciliation_users_for_issues(
    connection: &mut MySqlConnection,
    user_id: u32,
    issue_ids: &[u32],
) -> Result<(), sqlx::Error> {
    let mut related_issue_ids = issue_ids.iter().copied().collect::<BTreeSet<_>>();
    if !issue_ids.is_empty() {
        // A locking read, because a consistent one would already fix the snapshot.
        let mut related = QueryBuilder::<MySql>::new(
            "SELECT shared.issue_id FROM issue_novels contents
             JOIN issue_novels shared ON shared.novel_id = contents.novel_id
             WHERE contents.issue_id IN (",
        );
        let mut separated = related.separated(", ");
        for issue_id in issue_ids {
            separated.push_bind(issue_id);
        }
        separated.push_unseparated(") LOCK IN SHARE MODE");
        related_issue_ids.extend(
            related
                .build_query_scalar::<u32>()
                .fetch_all(&mut *connection)
                .await?,
        );

        let mut issues = QueryBuilder::<MySql>::new("SELECT id FROM issues WHERE id IN (");
        let mut separated = issues.separated(", ");
        for issue_id in &related_issue_ids {
            separated.push_bind(issue_id);
        }
        separated.push_unseparated(") ORDER BY id FOR UPDATE");
        issues
            .build_query_scalar::<u32>()
            .fetch_all(&mut *connection)
            .await?;
    }

    let mut user_ids = BTreeSet::from([user_id]);
    if !issue_ids.is_empty() {
        let mut partners = QueryBuilder::<MySql>::new(
            "SELECT DISTINCT user_id FROM collection_entries
             WHERE user_id <> ",
        );
        partners.push_bind(user_id).push(" AND issue_id IN (");
        let mut separated = partners.separated(", ");
        for issue_id in &related_issue_ids {
            separated.push_bind(issue_id);
        }
        separated.push_unseparated(")");
        user_ids.extend(
            partners
                .build_query_scalar::<u32>()
                .fetch_all(&mut *connection)
                .await?,
        );
    }

    let mut lock = QueryBuilder::<MySql>::new("SELECT id FROM users WHERE id IN (");
    let mut separated = lock.separated(", ");
    for candidate_user_id in user_ids {
        separated.push_bind(candidate_user_id);
    }
    separated.push_unseparated(") ORDER BY id FOR UPDATE");
    lock.build_query_scalar::<u32>()
        .fetch_all(connection)
        .await?;
    Ok(())
}

async fn lock_user_pair(
    connection: &mut MySqlConnection,
    user_low_id: u32,
    user_high_id: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query_scalar::<_, u32>("SELECT id FROM users WHERE id IN (?, ?) ORDER BY id FOR UPDATE")
        .bind(user_low_id)
        .bind(user_high_id)
        .fetch_all(connection)
        .await?;
    Ok(())
}

async fn find_match_for_update(
    connection: &mut MySqlConnection,
    user_low_id: u32,
    user_high_id: u32,
) -> Result<Option<MatchRecord>, sqlx::Error> {
    sqlx::query_as::<_, MatchRecord>(
        "SELECT id, user_low_id, user_high_id, status, fingerprint, revision,
                detected_at, changed_at, stale_at
         FROM trade_matches
         WHERE user_low_id = ? AND user_high_id = ?
         FOR UPDATE",
    )
    .bind(user_low_id)
    .bind(user_high_id)
    .fetch_optional(connection)
    .await
}

async fn insert_match(
    connection: &mut MySqlConnection,
    user_low_id: u32,
    user_high_id: u32,
    fingerprint: &str,
) -> Result<u32, sqlx::Error> {
    let result = sqlx::query(
        "INSERT INTO trade_matches
            (user_low_id, user_high_id, status, fingerprint, revision)
         VALUES (?, ?, 'active', ?, 1)",
    )
    .bind(user_low_id)
    .bind(user_high_id)
    .bind(fingerprint)
    .execute(connection)
    .await?;
    #[allow(clippy::cast_possible_truncation)]
    Ok(result.last_insert_id() as u32)
}

async fn update_match_active(
    connection: &mut MySqlConnection,
    match_id: u32,
    fingerprint: &str,
    revision: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE trade_matches
         SET status = 'active', fingerprint = ?, revision = ?,
             changed_at = CURRENT_TIMESTAMP, stale_at = NULL
         WHERE id = ?",
    )
    .bind(fingerprint)
    .bind(revision)
    .bind(match_id)
    .execute(connection)
    .await?;
    Ok(())
}

async fn mark_match_stale(
    connection: &mut MySqlConnection,
    match_id: u32,
    revision: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE trade_matches
         SET status = 'stale', revision = ?, changed_at = CURRENT_TIMESTAMP,
             stale_at = CURRENT_TIMESTAMP
         WHERE id = ?",
    )
    .bind(revision)
    .bind(match_id)
    .execute(connection)
    .await?;
    Ok(())
}

async fn replace_match_items(
    connection: &mut MySqlConnection,
    match_id: u32,
    items: &[CandidateItem],
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM trade_match_items WHERE match_id = ?")
        .bind(match_id)
        .execute(&mut *connection)
        .await?;
    for item in items {
        sqlx::query(
            "INSERT INTO trade_match_items
                (match_id, offer_entry_id, wanted_entry_id, issue_id,
                 offered_by_user_id, wanted_by_user_id)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(match_id)
        .bind(item.offer_entry_id)
        .bind(item.wanted_entry_id)
        .bind(item.issue_id)
        .bind(item.offered_by_user_id)
        .bind(item.wanted_by_user_id)
        .execute(&mut *connection)
        .await?;
    }
    Ok(())
}

async fn create_match_notifications(
    connection: &mut MySqlConnection,
    match_id: u32,
    revision: u32,
    kind: &str,
    user_low_id: u32,
    user_high_id: u32,
    items: &[CandidateItem],
) -> Result<(), sqlx::Error> {
    let display_names = sqlx::query_as::<_, UserDisplayRow>(
        "SELECT id, display_name FROM users WHERE id IN (?, ?)",
    )
    .bind(user_low_id)
    .bind(user_high_id)
    .fetch_all(&mut *connection)
    .await?;
    for recipient in [user_low_id, user_high_id] {
        let partner_id = if recipient == user_low_id {
            user_high_id
        } else {
            user_low_id
        };
        let partner_name = display_names
            .iter()
            .find(|user| user.id == partner_id)
            .map_or("Sammler", |user| user.display_name.as_str());
        let my_offers = item_summaries(items, recipient);
        let partner_offers = item_summaries(items, partner_id);
        let payload = json!({
            "partner": { "id": partner_id, "display_name": partner_name },
            "my_offers": my_offers,
            "partner_offers": partner_offers,
            "revision": revision
        });
        sqlx::query(
            "INSERT IGNORE INTO notifications
                (user_id, kind, match_id, dedupe_key, payload)
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(recipient)
        .bind(kind)
        .bind(match_id)
        .bind(format!("match:{match_id}:revision:{revision}"))
        .bind(payload)
        .execute(&mut *connection)
        .await?;
    }
    Ok(())
}

#[derive(sqlx::FromRow)]
struct UserDisplayRow {
    id: u32,
    display_name: String,
}

fn item_summaries(items: &[CandidateItem], offered_by: u32) -> Vec<serde_json::Value> {
    items
        .iter()
        .filter(|item| item.offered_by_user_id == offered_by)
        .map(|item| {
            json!({
                "issue_id": item.issue_id,
                "issue_number": item.issue_number,
                "title": item.title,
                "series_name": item.series_name,
                // Null when the edition is unknown or the series has only one.
                "edition_name": item.edition_name.as_ref().filter(|_| item.edition_specified)
            })
        })
        .collect()
}

fn fingerprint_items(items: &[CandidateItem]) -> String {
    let mut hasher = Sha256::new();
    for item in items {
        let identity = item.identity();
        hasher.update(identity.0.to_be_bytes());
        hasher.update(identity.1.to_be_bytes());
        hasher.update(identity.2.to_be_bytes());
        hasher.update(identity.3.to_be_bytes());
        hasher.update(identity.4.to_be_bytes());
        hasher.update(item.wanted_issue_id.to_be_bytes());
        hasher.update([
            u8::from(item.edition_specified),
            u8::from(item.wanted_edition_specified),
        ]);
    }
    hex::encode(hasher.finalize())
}

async fn find_match_items(
    connection: &mut MySqlConnection,
    match_id: u32,
) -> Result<Vec<MatchItemRecord>, sqlx::Error> {
    sqlx::query_as::<_, MatchItemRecord>(
        "SELECT id, match_id, offer_entry_id, wanted_entry_id, issue_id,
                offered_by_user_id, wanted_by_user_id
         FROM trade_match_items WHERE match_id = ? ORDER BY id",
    )
    .bind(match_id)
    .fetch_all(connection)
    .await
}

pub async fn count_matches(pool: &MySqlPool, user_id: u32) -> Result<u32, sqlx::Error> {
    let count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM trade_matches
         WHERE status = 'active' AND (user_low_id = ? OR user_high_id = ?)",
    )
    .bind(user_id)
    .bind(user_id)
    .fetch_one(pool)
    .await?;
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    Ok(count as u32)
}

pub async fn find_matches(
    pool: &MySqlPool,
    user_id: u32,
    params: &PageParams,
) -> Result<Vec<MatchListRow>, sqlx::Error> {
    sqlx::query_as::<_, MatchListRow>(
        "SELECT m.id, m.status, m.revision, m.changed_at,
                partner.id AS partner_id, partner.display_name AS partner_display_name,
                partner.profile_public AS partner_profile_public,
                partner.avatar_path AS partner_avatar_path,
                partner.location AS partner_location,
                ot.id AS open_trade_id, ot.status AS open_trade_status
         FROM trade_matches m
         JOIN users partner ON partner.id = CASE
             WHEN m.user_low_id = ? THEN m.user_high_id ELSE m.user_low_id END
         LEFT JOIN trades ot ON ot.open_match_id = m.id
         WHERE m.status = 'active' AND partner.account_state = 'active'
           AND (m.user_low_id = ? OR m.user_high_id = ?)
         ORDER BY m.changed_at DESC, m.id ASC
         LIMIT ? OFFSET ?",
    )
    .bind(user_id)
    .bind(user_id)
    .bind(user_id)
    .bind(params.per_page())
    .bind(params.offset())
    .fetch_all(pool)
    .await
}

pub async fn find_match_for_participant(
    pool: &MySqlPool,
    user_id: u32,
    match_id: u32,
) -> Result<Option<MatchListRow>, sqlx::Error> {
    sqlx::query_as::<_, MatchListRow>(
        "SELECT m.id, m.status, m.revision, m.changed_at,
                partner.id AS partner_id, partner.display_name AS partner_display_name,
                partner.profile_public AS partner_profile_public,
                partner.avatar_path AS partner_avatar_path,
                partner.location AS partner_location,
                ot.id AS open_trade_id, ot.status AS open_trade_status
         FROM trade_matches m
         JOIN users partner ON partner.id = CASE
             WHEN m.user_low_id = ? THEN m.user_high_id ELSE m.user_low_id END
         LEFT JOIN trades ot ON ot.open_match_id = m.id
         WHERE m.id = ? AND partner.account_state = 'active'
           AND (m.user_low_id = ? OR m.user_high_id = ?)",
    )
    .bind(user_id)
    .bind(match_id)
    .bind(user_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
}

macro_rules! select_match_items {
    () => {
        concat!(
            "SELECT mi.match_id, mi.offer_entry_id, mi.wanted_entry_id, mi.issue_id,
                    mi.offered_by_user_id, i.issue_number, i.issue_number_end, i.title,
                    s.id AS series_id, s.name AS series_name, s.slug AS series_slug,
                    offer.copy_number, ",
            cover_columns!(),
            ", ",
            edition_columns!(),
            ", offer.edition_specified, wanted.edition_specified AS wanted_edition_specified,
                    offer.condition_grade
             FROM trade_match_items mi
             JOIN collection_entries offer ON offer.id = mi.offer_entry_id
             JOIN collection_entries wanted ON wanted.id = mi.wanted_entry_id
             JOIN issues i ON i.id = mi.issue_id
             JOIN editions e ON e.id = i.edition_id
             JOIN series s ON s.id = i.series_id",
            join_substitute_cover!()
        )
    };
}

pub async fn find_match_item_views(
    pool: &MySqlPool,
    match_id: u32,
) -> Result<Vec<MatchItemViewRow>, sqlx::Error> {
    sqlx::query_as::<_, MatchItemViewRow>(concat!(
        select_match_items!(),
        " WHERE mi.match_id = ?
          ORDER BY mi.offered_by_user_id, s.name, i.issue_number, offer.copy_number"
    ))
    .bind(match_id)
    .fetch_all(pool)
    .await
}

pub async fn find_match_item_views_for_matches(
    pool: &MySqlPool,
    match_ids: &[u32],
) -> Result<Vec<MatchItemViewRow>, sqlx::Error> {
    if match_ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut query =
        QueryBuilder::<MySql>::new(concat!(select_match_items!(), " WHERE mi.match_id IN ("));
    let mut separated = query.separated(", ");
    for match_id in match_ids {
        separated.push_bind(match_id);
    }
    separated.push_unseparated(
        ") ORDER BY mi.match_id, mi.offered_by_user_id, s.name,
                    i.issue_number, offer.copy_number",
    );
    query.build_query_as().fetch_all(pool).await
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};

    use sqlx::mysql::MySqlPoolOptions;
    use tokio::sync::Barrier;

    use super::*;
    use crate::db::test_fixtures::{
        add_novels, first_novel, insert_edition, insert_empty_issue, insert_issue,
    };
    use crate::error::AppError;
    use crate::models::messaging::{MessagePageParams, SendMessageRequest};
    use crate::models::trade_matching::{CreateTradeProposalRequest, PageParams, TradePageParams};
    use crate::services::{messaging, trade_matching as matching_service, trades};

    fn candidate(
        offer: u32,
        wanted: u32,
        issue: u32,
        offerer: u32,
        wanted_by_user: u32,
    ) -> CandidateItem {
        CandidateItem {
            offer_entry_id: offer,
            wanted_entry_id: wanted,
            issue_id: issue,
            wanted_issue_id: issue,
            offered_by_user_id: offerer,
            wanted_by_user_id: wanted_by_user,
            edition_specified: true,
            wanted_edition_specified: true,
            issue_number: issue,
            title: format!("Issue {issue}"),
            series_name: "Series".to_string(),
            edition_name: None,
        }
    }

    /// Offers and wishes of one direction; every wish lists the offers that it accepts.
    fn assign(wishes: &[(u32, bool, &[u32])]) -> Vec<(u32, u32)> {
        let mut candidates = Vec::new();
        for (wish, edition_specified, offers) in wishes {
            for offer in *offers {
                let mut item = candidate(*offer, *wish, 3, 4, 5);
                item.wanted_edition_specified = *edition_specified;
                candidates.push(item);
            }
        }
        let mut reversed = candidates.clone();
        reversed.reverse();
        let selected = select_one_to_one_candidates(candidates);
        assert_eq!(selected, select_one_to_one_candidates(reversed));
        selected
            .iter()
            .map(|item| (item.offer_entry_id, item.wanted_entry_id))
            .collect()
    }

    #[test]
    fn user_pairs_are_normalized_and_self_pairs_rejected() {
        assert_eq!(normalize_user_pair(2, 7), Some((2, 7)));
        assert_eq!(normalize_user_pair(7, 2), Some((2, 7)));
        assert_eq!(normalize_user_pair(2, 2), None);
    }

    #[test]
    fn fingerprints_are_stable_for_sorted_candidates_and_change_with_items() {
        let first = candidate(1, 2, 3, 4, 5);
        let second = candidate(6, 7, 8, 5, 4);
        assert_eq!(
            fingerprint_items(&[first.clone(), second.clone()]),
            fingerprint_items(&[first.clone(), second.clone()])
        );
        assert_ne!(
            fingerprint_items(std::slice::from_ref(&first)),
            fingerprint_items(&[first, second])
        );

        let original = candidate(1, 2, 3, 4, 5);
        let mut other_wish = original.clone();
        other_wish.wanted_issue_id = 4;
        let mut uncertain_offer = original.clone();
        uncertain_offer.edition_specified = false;
        let mut open_wish = original.clone();
        open_wish.wanted_edition_specified = false;
        for changed in [other_wish, uncertain_offer, open_wish] {
            assert_ne!(
                fingerprint_items(std::slice::from_ref(&original)),
                fingerprint_items(&[changed])
            );
        }
    }

    #[test]
    fn candidate_selection_is_deterministic_and_one_to_one() {
        assert_eq!(
            assign(&[(20, true, &[10, 11]), (21, true, &[10, 11])]),
            [(10, 20), (11, 21)]
        );
        // Fewer offers than wishes and the other way round.
        assert_eq!(assign(&[(20, true, &[10]), (21, true, &[10])]), [(10, 20)]);
        assert_eq!(assign(&[(20, true, &[10, 11])]), [(10, 20)]);
    }

    #[test]
    fn wishes_for_a_specific_edition_are_assigned_first() {
        // The older wish for any edition would take the only offer of the specific one.
        assert_eq!(
            assign(&[(20, false, &[10, 11]), (21, true, &[10])]),
            [(10, 21), (11, 20)]
        );
        assert_eq!(assign(&[(20, false, &[10]), (21, true, &[10])]), [(10, 21)]);
        // Two wishes for any edition share what is left.
        assert_eq!(
            assign(&[
                (20, false, &[10, 11, 12]),
                (21, false, &[10, 11, 12]),
                (22, true, &[11])
            ]),
            [(10, 20), (11, 22), (12, 21)]
        );
    }

    #[test]
    fn a_wish_moves_to_another_offer_if_that_serves_one_more() {
        assert_eq!(
            assign(&[(20, true, &[10, 11]), (21, true, &[10])]),
            [(10, 21), (11, 20)]
        );
        assert_eq!(
            assign(&[
                (20, false, &[10, 11]),
                (21, false, &[11, 12]),
                (22, false, &[10])
            ]),
            [(10, 22), (11, 20), (12, 21)]
        );
    }

    /// Every combination of an offer and a wish, with the issues 1 to 3 in the main edition and
    /// 11 and the double issue 12 in the second one.
    #[tokio::test]
    async fn editions_and_novels_decide_which_offers_suit_a_wish() {
        if std::env::var("DATABASE_URL").is_err() {
            return;
        }
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = crate::services::transfer_tests::Fixture::new().await;
        let second = fixture.add_second_edition().await;
        let pool = &fixture.state.inner.pool;
        let [first, middle, last] = [fixture.issues[0], fixture.issues[1], fixture.issues[2]];
        let [reprint, double] = [second.issues[0], second.issues[1]];
        let suits = async |offer: (u32, bool), wish: (u32, bool)| {
            let mut transaction = pool.begin().await.unwrap();
            for (user, status, (issue, edition_specified)) in [
                (fixture.owner, "duplicate", offer),
                (fixture.other, "wanted", wish),
            ] {
                sqlx::query(
                    "INSERT INTO collection_entries
                         (user_id, issue_id, copy_number, status, condition_grade, edition_specified)
                     VALUES (?, ?, 1, ?, 'Z2', ?)",
                )
                .bind(user)
                .bind(issue)
                .bind(status)
                .bind(edition_specified)
                .execute(&mut *transaction)
                .await
                .unwrap();
            }
            let seen_by_offerer = find_candidate_items(&mut transaction, fixture.owner)
                .await
                .unwrap();
            let seen_by_wisher = find_candidate_items(&mut transaction, fixture.other)
                .await
                .unwrap();
            assert_eq!(seen_by_offerer, seen_by_wisher);
            transaction.rollback().await.unwrap();
            for item in &seen_by_offerer {
                assert_eq!((item.issue_id, item.edition_specified), offer);
                assert_eq!((item.wanted_issue_id, item.wanted_edition_specified), wish);
            }
            assert!(seen_by_offerer.len() <= 1);
            !seen_by_offerer.is_empty()
        };

        // A specific edition needs the same issue in a known edition.
        assert!(suits((first, true), (first, true)).await);
        assert!(suits((reprint, true), (reprint, true)).await);
        assert!(!suits((first, false), (first, true)).await);
        assert!(!suits((reprint, true), (first, true)).await);
        assert!(!suits((first, true), (reprint, true)).await);
        assert!(!suits((middle, true), (first, true)).await);
        // Any edition only needs all wanted novels.
        for offer in [(first, true), (first, false), (reprint, true)] {
            assert!(suits(offer, (first, false)).await);
        }
        assert!(!suits((middle, true), (first, false)).await);
        for wanted in [middle, last] {
            assert!(suits((double, true), (wanted, false)).await);
        }
        assert!(suits((double, true), (double, false)).await);
        assert!(!suits((middle, true), (double, false)).await);

        // A withdrawn edition is no longer offered, but its novels stay wanted.
        fixture.set_edition_active(second.id, false).await;
        assert!(!suits((reprint, true), (first, false)).await);
        assert!(suits((first, true), (reprint, false)).await);
        fixture.finish().await;
    }

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn matching_trade_and_messaging_lifecycle_works_against_mariadb() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .max_connections(5)
            .connect(&database_url)
            .await
            .expect("test database must be reachable");
        crate::db::migrate_test_database(&pool)
            .await
            .expect("test migrations must succeed");
        let _database_guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;

        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock must be after Unix epoch")
            .as_nanos();
        let first_user_id = insert_user(
            &pool,
            &format!("matching-first-{suffix}@example.test"),
            "First Collector",
        )
        .await;
        let second_user_id = insert_user(
            &pool,
            &format!("matching-second-{suffix}@example.test"),
            "Second Collector",
        )
        .await;
        let series_id = insert_series(&pool, suffix).await;
        let first_issue_id = insert_issue(&pool, series_id, 1, "First Direction").await;
        let second_issue_id = insert_issue(&pool, series_id, 2, "Second Direction").await;
        let first_offer_id = insert_entry(
            &pool,
            first_user_id,
            first_issue_id,
            "duplicate",
            Some("Z1"),
        )
        .await;
        let second_wanted_id =
            insert_entry(&pool, second_user_id, first_issue_id, "wanted", None).await;
        // The second direction exchanges a reprint for a wish that accepts any edition.
        let edition_id = insert_edition(&pool, series_id, "2").await;
        let mut reprints = Vec::new();
        for (number, original) in [(8, first_issue_id), (9, second_issue_id)] {
            let reprint = insert_empty_issue(&pool, series_id, edition_id, number, "Reprint")
                .await
                .expect("reprint fixture must be inserted");
            add_novels(&pool, reprint, &[first_novel(&pool, original).await]).await;
            reprints.push(reprint);
        }
        let second_offer_id =
            insert_entry(&pool, second_user_id, reprints[1], "duplicate", Some("Z2")).await;
        let first_wanted_id =
            insert_entry(&pool, first_user_id, second_issue_id, "wanted", None).await;
        // A copy of the reprint already uses the first number, and another wish stays open.
        insert_entry(&pool, first_user_id, reprints[1], "owned", Some("Z4")).await;
        let other_wish_id = insert_entry(&pool, first_user_id, reprints[0], "wanted", None).await;

        set_edition(&pool, second_wanted_id, reprints[0], true).await;
        set_edition(&pool, first_wanted_id, second_issue_id, false).await;
        let edition_mismatch = reconcile(&pool, first_user_id).await;
        assert_eq!(edition_mismatch.created, 0);

        set_edition(&pool, second_wanted_id, first_issue_id, true).await;
        let created = reconcile(&pool, first_user_id).await;
        assert_eq!(created.created, 1);
        let page = PageParams {
            page: 1,
            per_page: 20,
        };
        let matches = matching_service::list_matches(&pool, first_user_id, &page)
            .await
            .expect("matches must be listed");
        assert_eq!(matches.total, 1);
        assert_eq!(matches.data[0].match_score, 100);
        assert_eq!(matches.data[0].my_offers[0].entry_id, first_offer_id);
        assert_eq!(matches.data[0].partner_offers[0].entry_id, second_offer_id);
        let my_offer = &matches.data[0].my_offers[0];
        assert_eq!(my_offer.edition.name, "1. Auflage");
        assert!(my_offer.edition_specified && my_offer.wanted_edition_specified);
        let partner_offer = &matches.data[0].partner_offers[0];
        assert_eq!(partner_offer.edition.name, "2. Auflage");
        assert_eq!(partner_offer.issue_number, 9);
        assert!(partner_offer.edition_specified && !partner_offer.wanted_edition_specified);
        let match_id = matches.data[0].id;

        let unchanged = reconcile(&pool, first_user_id).await;
        assert_eq!(unchanged.created, 0);
        assert_eq!(unchanged.updated, 0);
        assert_eq!(notification_count(&pool, first_user_id).await, 1);
        assert_eq!(notification_count(&pool, second_user_id).await, 1);

        sqlx::query("UPDATE collection_entries SET status = 'owned' WHERE id = ?")
            .bind(first_offer_id)
            .execute(&pool)
            .await
            .expect("offer must become owned");
        let stale = reconcile(&pool, first_user_id).await;
        assert_eq!(stale.staled, 1);
        assert_eq!(
            matching_service::list_matches(&pool, first_user_id, &page)
                .await
                .expect("stale matches must be hidden")
                .total,
            0
        );

        sqlx::query("UPDATE collection_entries SET status = 'duplicate' WHERE id = ?")
            .bind(first_offer_id)
            .execute(&pool)
            .await
            .expect("offer must become duplicate again");
        let reactivated = reconcile(&pool, first_user_id).await;
        assert_eq!(reactivated.reactivated, 1);
        assert_eq!(notification_count(&pool, first_user_id).await, 2);
        assert_eq!(notification_count(&pool, second_user_id).await, 2);
        let reactivated_match = matching_service::get_match(&pool, first_user_id, match_id)
            .await
            .expect("reactivated match must be readable");
        assert_eq!(reactivated_match.revision, 3);

        let mut proposal = trades::create_proposal(
            &pool,
            first_user_id,
            match_id,
            &CreateTradeProposalRequest {
                offered_entry_ids: vec![first_offer_id],
                requested_entry_ids: vec![second_offer_id],
            },
        )
        .await
        .expect("proposal must be created");
        assert_eq!(proposal.status, "proposed");
        assert_eq!(
            proposal.my_offers[0].wanted_entry_id,
            Some(second_wanted_id)
        );
        assert_eq!(
            proposal.partner_offers[0].wanted_entry_id,
            Some(first_wanted_id)
        );

        let duplicate_proposal = trades::create_proposal(
            &pool,
            first_user_id,
            match_id,
            &CreateTradeProposalRequest {
                offered_entry_ids: vec![first_offer_id],
                requested_entry_ids: vec![second_offer_id],
            },
        )
        .await;
        assert!(matches!(
            duplicate_proposal,
            Err(AppError::ConflictWithCode { ref code, .. }) if code == "open_trade_exists"
        ));

        matching_service::prepare_entry_mutation(&pool, first_user_id, first_offer_id)
            .await
            .expect("a relevant mutation must cancel a proposal");
        assert_eq!(trade_status(&pool, proposal.id).await, "cancelled");
        assert_eq!(
            trade_notification_count(&pool, second_user_id, proposal.id, "trade_cancelled").await,
            1
        );

        let stale_proposal = trades::create_proposal(
            &pool,
            first_user_id,
            match_id,
            &CreateTradeProposalRequest {
                offered_entry_ids: vec![first_offer_id],
                requested_entry_ids: vec![second_offer_id],
            },
        )
        .await
        .expect("a replacement proposal must be created");
        sqlx::query("UPDATE collection_entries SET status = 'owned' WHERE id = ?")
            .bind(first_offer_id)
            .execute(&pool)
            .await
            .expect("offer must become owned");
        assert_eq!(reconcile(&pool, first_user_id).await.staled, 1);
        assert_eq!(trade_status(&pool, stale_proposal.id).await, "cancelled");
        assert_eq!(
            trade_notification_count(&pool, second_user_id, stale_proposal.id, "trade_cancelled")
                .await,
            1
        );
        sqlx::query("UPDATE collection_entries SET status = 'duplicate' WHERE id = ?")
            .bind(first_offer_id)
            .execute(&pool)
            .await
            .expect("offer must become duplicate again");
        assert_eq!(reconcile(&pool, first_user_id).await.reactivated, 1);
        proposal = trades::create_proposal(
            &pool,
            first_user_id,
            match_id,
            &CreateTradeProposalRequest {
                offered_entry_ids: vec![first_offer_id],
                requested_entry_ids: vec![second_offer_id],
            },
        )
        .await
        .expect("the lifecycle proposal must be recreated");

        let proposal_notification_id = sqlx::query_scalar::<_, u32>(
            "SELECT id FROM notifications
             WHERE user_id = ? AND trade_id = ? AND kind = 'trade_proposed'",
        )
        .bind(second_user_id)
        .bind(proposal.id)
        .fetch_one(&pool)
        .await
        .expect("proposal notification must exist");
        assert!(
            crate::db::notifications::mark_notification_read(
                &pool,
                second_user_id,
                proposal_notification_id
            )
            .await
            .expect("first read update must succeed")
        );
        assert!(
            crate::db::notifications::mark_notification_read(
                &pool,
                second_user_id,
                proposal_notification_id
            )
            .await
            .expect("idempotent read update must succeed")
        );
        assert!(
            !crate::db::notifications::mark_notification_read(
                &pool,
                first_user_id,
                proposal_notification_id
            )
            .await
            .expect("foreign notification lookup must succeed")
        );

        let request = SendMessageRequest {
            client_message_id: "123e4567-e89b-12d3-a456-426614174000".to_string(),
            content: "  Versand als BüWa?  ".to_string(),
        };
        let (sent, created) =
            messaging::send_message(&pool, first_user_id, proposal.thread_id, &request)
                .await
                .expect("message must be sent");
        assert!(created);
        assert_eq!(sent.content, "Versand als BüWa?");
        let (same_message, created_again) =
            messaging::send_message(&pool, first_user_id, proposal.thread_id, &request)
                .await
                .expect("idempotent retry must succeed");
        assert!(!created_again);
        assert_eq!(same_message.id, sent.id);

        let inbox = messaging::list_messages(
            &pool,
            second_user_id,
            proposal.thread_id,
            &MessagePageParams {
                before_id: None,
                limit: 50,
            },
        )
        .await
        .expect("recipient must read the message");
        assert_eq!(inbox.data.len(), 1);
        assert!(!inbox.data[0].is_mine);
        messaging::mark_thread_read(&pool, second_user_id, proposal.thread_id, sent.id)
            .await
            .expect("message must be marked read");

        let accepted = trades::accept_trade(&pool, second_user_id, proposal.id)
            .await
            .expect("recipient must accept the trade");
        assert_eq!(accepted.status, "accepted");
        let mutation =
            matching_service::prepare_entry_mutation(&pool, first_user_id, first_offer_id).await;
        assert!(matches!(
            mutation,
            Err(AppError::ConflictWithCode { ref code, .. }) if code == "entry_reserved_by_trade"
        ));

        trades::cancel_trade(&pool, first_user_id, proposal.id)
            .await
            .expect("either participant must be able to cancel");
        matching_service::prepare_entry_mutation(&pool, first_user_id, first_offer_id)
            .await
            .expect("cancelled trades must release entries");
        assert_eq!(
            messaging::list_messages(
                &pool,
                second_user_id,
                proposal.thread_id,
                &MessagePageParams {
                    before_id: None,
                    limit: 50,
                },
            )
            .await
            .expect("cancelled trade messages must be retained")
            .data
            .len(),
            1
        );

        let completion_proposal = trades::create_proposal(
            &pool,
            first_user_id,
            match_id,
            &CreateTradeProposalRequest {
                offered_entry_ids: vec![first_offer_id],
                requested_entry_ids: vec![second_offer_id],
            },
        )
        .await
        .expect("completion proposal must be created");
        assert_eq!(completion_proposal.my_offers[0].edition.name, "1. Auflage");
        let received = &completion_proposal.partner_offers[0];
        assert_eq!(received.edition.name, "2. Auflage");
        assert!(received.edition_specified && !received.wanted_edition_specified);
        trades::accept_trade(&pool, second_user_id, completion_proposal.id)
            .await
            .expect("completion proposal must be accepted");

        let photo_storage_key = format!("matching-completion-{suffix}.jpg");
        sqlx::query(
            "INSERT INTO collection_photos
			    (entry_id, storage_key, media_type, byte_size, width, height, sort_order)
			 VALUES (?, ?, 'image/jpeg', 10, 1, 1, 0)",
        )
        .bind(first_offer_id)
        .bind(&photo_storage_key)
        .execute(&pool)
        .await
        .expect("offer photo fixture must be inserted");

        let first_confirmation =
            trades::complete_trade(&pool, first_user_id, completion_proposal.id)
                .await
                .expect("first completion confirmation must succeed");
        assert_eq!(first_confirmation.trade.status, "accepted");
        assert!(
            first_confirmation
                .trade
                .my_completion_confirmed_at
                .is_some()
        );
        assert!(
            first_confirmation
                .trade
                .partner_completion_confirmed_at
                .is_none()
        );
        assert_eq!(first_confirmation.photo_storage_keys, [] as [String; 0]);
        assert_eq!(collection_entry_count(&pool, first_offer_id).await, 1);
        assert_eq!(collection_entry_count(&pool, second_offer_id).await, 1);

        trades::complete_trade(&pool, first_user_id, completion_proposal.id)
            .await
            .expect("repeated first confirmation must be idempotent");
        assert_eq!(
            completion_confirmation_count(&pool, completion_proposal.id).await,
            1
        );
        assert_eq!(
            trade_notification_count(
                &pool,
                second_user_id,
                completion_proposal.id,
                "trade_completion_confirmed",
            )
            .await,
            1
        );

        // Neither the offered copy nor the wish may change its edition after the agreement.
        for (entry_id, agreed, changed) in [
            (
                first_offer_id,
                (first_issue_id, true),
                (first_issue_id, false),
            ),
            (
                second_offer_id,
                (reprints[1], true),
                (second_issue_id, true),
            ),
            (
                first_wanted_id,
                (second_issue_id, false),
                (second_issue_id, true),
            ),
        ] {
            set_edition(&pool, entry_id, changed.0, changed.1).await;
            let changed_completion =
                trades::complete_trade(&pool, second_user_id, completion_proposal.id).await;
            assert!(matches!(
                changed_completion,
                Err(AppError::ConflictWithCode { ref code, .. }) if code == "trade_items_changed"
            ));
            set_edition(&pool, entry_id, agreed.0, agreed.1).await;
        }
        assert_eq!(
            trade_status(&pool, completion_proposal.id).await,
            "accepted"
        );
        assert_eq!(
            completion_confirmation_count(&pool, completion_proposal.id).await,
            1
        );
        assert_eq!(collection_entry_count(&pool, first_offer_id).await, 1);

        let completed = trades::complete_trade(&pool, second_user_id, completion_proposal.id)
            .await
            .expect("second confirmation must complete the trade");
        assert_eq!(completed.trade.status, "completed");
        assert!(completed.trade.completed_at.is_some());
        assert!(completed.trade.my_completion_confirmed_at.is_some());
        assert!(completed.trade.partner_completion_confirmed_at.is_some());
        assert_eq!(
            completed.photo_storage_keys,
            vec![photo_storage_key.clone()]
        );
        assert_eq!(collection_entry_count(&pool, first_offer_id).await, 0);
        assert_eq!(collection_entry_count(&pool, second_offer_id).await, 0);
        assert_eq!(
            collection_entry_state(&pool, second_wanted_id).await,
            (
                "owned".to_string(),
                Some("Z1".to_string()),
                first_issue_id,
                1,
                true
            )
        );
        assert_eq!(
            collection_entry_state(&pool, first_wanted_id).await,
            // The received reprint with the next free number, not the wanted issue.
            (
                "owned".to_string(),
                Some("Z2".to_string()),
                reprints[1],
                2,
                true
            )
        );
        assert_eq!(
            collection_entry_state(&pool, other_wish_id).await,
            ("wanted".to_string(), None, reprints[0], 1, true)
        );
        assert_eq!(media_deletion_job_count(&pool, &photo_storage_key).await, 1);
        assert_eq!(
            trade_notification_count(
                &pool,
                first_user_id,
                completion_proposal.id,
                "trade_completed",
            )
            .await,
            1
        );

        let open = trades::list_trades(
            &pool,
            first_user_id,
            &TradePageParams {
                scope: None,
                page: 1,
                per_page: 20,
            },
        )
        .await
        .expect("open trades must be listed");
        assert!(
            !open
                .data
                .iter()
                .any(|trade| trade.id == completion_proposal.id)
        );
        let history = trades::list_trades(
            &pool,
            first_user_id,
            &TradePageParams {
                scope: Some("closed".to_string()),
                page: 1,
                per_page: 20,
            },
        )
        .await
        .expect("trade history must be listed");
        assert!(
            history
                .data
                .iter()
                .any(|trade| { trade.id == completion_proposal.id && trade.status == "completed" })
        );
        assert!(history.data.iter().any(|trade| trade.id == proposal.id));

        let repeated_completion =
            trades::complete_trade(&pool, first_user_id, completion_proposal.id)
                .await
                .expect("completed trade retry must be idempotent");
        assert_eq!(repeated_completion.trade.status, "completed");
        assert_eq!(repeated_completion.photo_storage_keys, [] as [String; 0]);
        let completed_cancellation =
            trades::cancel_trade(&pool, first_user_id, completion_proposal.id).await;
        assert!(matches!(
            completed_cancellation,
            Err(AppError::ConflictWithCode { ref code, .. }) if code == "invalid_trade_transition"
        ));
        assert_eq!(
            messaging::list_messages(
                &pool,
                second_user_id,
                completion_proposal.thread_id,
                &MessagePageParams {
                    before_id: None,
                    limit: 50,
                },
            )
            .await
            .expect("completed trade messages must be retained")
            .data
            .len(),
            0
        );

        sqlx::query("DELETE FROM users WHERE id = ?")
            .bind(first_user_id)
            .execute(&pool)
            .await
            .expect("user fixture must be deleted");
        assert_eq!(row_count(&pool, "trade_matches", match_id).await, 0);
        assert_eq!(row_count(&pool, "trades", proposal.id).await, 1);
        assert_eq!(row_count(&pool, "trades", completion_proposal.id).await, 1);
        assert_eq!(
            row_count(&pool, "message_threads", proposal.thread_id).await,
            1
        );
        assert_eq!(row_count(&pool, "messages", sent.id).await, 1);

        let preserved_trade: (Option<u32>, Option<u32>, Option<u32>) =
            sqlx::query_as("SELECT initiator_id, responder_id, match_id FROM trades WHERE id = ?")
                .bind(proposal.id)
                .fetch_one(&pool)
                .await
                .expect("terminal shared trade must remain with nullable references");
        assert_eq!(preserved_trade.2, None);
        assert!(
            preserved_trade.0 == Some(second_user_id) || preserved_trade.1 == Some(second_user_id)
        );

        sqlx::query("DELETE FROM users WHERE id = ?")
            .bind(second_user_id)
            .execute(&pool)
            .await
            .expect("second user fixture must be deleted");
        sqlx::query(
            "DELETE t FROM trades t \
             JOIN trade_items ti ON ti.trade_id = t.id \
             JOIN issues i ON i.id = ti.issue_id \
             WHERE i.series_id = ?",
        )
        .bind(series_id)
        .execute(&pool)
        .await
        .expect("preserved trade fixtures must be deleted explicitly");
        sqlx::query("DELETE FROM series WHERE id = ?")
            .bind(series_id)
            .execute(&pool)
            .await
            .expect("series fixture must be deleted");
    }

    /// The offer is a reprint of the wanted issue, so both sides only meet through their novel.
    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn complementary_collection_mutations_are_serialized_before_reconciliation() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .max_connections(5)
            .connect(&database_url)
            .await
            .expect("test database must be reachable");
        crate::db::migrate_test_database(&pool)
            .await
            .expect("test migrations must succeed");
        let _database_guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;

        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock must be after Unix epoch")
            .as_nanos();
        let first_user_id = insert_user(
            &pool,
            &format!("matching-concurrent-first-{suffix}@example.test"),
            "Concurrent First",
        )
        .await;
        let second_user_id = insert_user(
            &pool,
            &format!("matching-concurrent-second-{suffix}@example.test"),
            "Concurrent Second",
        )
        .await;
        let series_id = insert_series(&pool, suffix.saturating_add(1)).await;
        let first_issue_id = insert_issue(&pool, series_id, 1, "Concurrent First").await;
        let second_issue_id = insert_issue(&pool, series_id, 2, "Concurrent Second").await;
        let edition_id = insert_edition(&pool, series_id, "2").await;
        let reprint_id = insert_empty_issue(&pool, series_id, edition_id, 1, "Reprint")
            .await
            .expect("reprint fixture must be inserted");
        add_novels(
            &pool,
            reprint_id,
            &[first_novel(&pool, first_issue_id).await],
        )
        .await;
        insert_entry(
            &pool,
            second_user_id,
            second_issue_id,
            "duplicate",
            Some("Z2"),
        )
        .await;
        insert_entry(&pool, first_user_id, second_issue_id, "wanted", None).await;

        let barrier = Arc::new(Barrier::new(2));
        let first_pool = pool.clone();
        let first_barrier = barrier.clone();
        let first = async move {
            let mut transaction = first_pool.begin().await?;
            first_barrier.wait().await;
            lock_reconciliation_users_for_issues(&mut transaction, first_user_id, &[reprint_id])
                .await?;
            crate::db::collection::add_entry_on_connection(
                &mut transaction,
                crate::db::collection::NewCollectionEntry {
                    user_id: first_user_id,
                    issue_id: reprint_id,
                    copy_number: 1,
                    condition_grade: Some("Z1"),
                    status: "duplicate",
                    notes: None,
                    edition_specified: true,
                },
            )
            .await?;
            reconcile_user_matches(&mut transaction, first_user_id).await?;
            transaction.commit().await
        };
        let second_pool = pool.clone();
        let second_barrier = barrier.clone();
        let second = async move {
            let mut transaction = second_pool.begin().await?;
            second_barrier.wait().await;
            lock_reconciliation_users_for_issues(
                &mut transaction,
                second_user_id,
                &[first_issue_id],
            )
            .await?;
            crate::db::collection::add_entry_on_connection(
                &mut transaction,
                crate::db::collection::NewCollectionEntry {
                    user_id: second_user_id,
                    issue_id: first_issue_id,
                    copy_number: 1,
                    condition_grade: None,
                    status: "wanted",
                    notes: None,
                    edition_specified: false,
                },
            )
            .await?;
            reconcile_user_matches(&mut transaction, second_user_id).await?;
            transaction.commit().await
        };

        let (first_result, second_result): (Result<(), sqlx::Error>, Result<(), sqlx::Error>) =
            tokio::join!(first, second);
        first_result.expect("first concurrent mutation must commit");
        second_result.expect("second concurrent mutation must commit");
        let match_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM trade_matches
             WHERE user_low_id = LEAST(?, ?) AND user_high_id = GREATEST(?, ?)
               AND status = 'active'",
        )
        .bind(first_user_id)
        .bind(second_user_id)
        .bind(first_user_id)
        .bind(second_user_id)
        .fetch_one(&pool)
        .await
        .expect("match must be countable");
        assert_eq!(match_count, 1);

        sqlx::query("DELETE FROM users WHERE id IN (?, ?)")
            .bind(first_user_id)
            .bind(second_user_id)
            .execute(&pool)
            .await
            .expect("user fixtures must be deleted");
        sqlx::query("DELETE FROM series WHERE id = ?")
            .bind(series_id)
            .execute(&pool)
            .await
            .expect("series fixture must be deleted");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[allow(clippy::too_many_lines)]
    async fn trade_transactions_retry_deadlocks_without_partial_or_duplicate_writes() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        // Session variables survive rollback; one connection makes fault injection deterministic.
        let pool = MySqlPoolOptions::new()
            .max_connections(1)
            .connect(&database_url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let _database_guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let owner = insert_user(
            &pool,
            &format!("retry-owner-{suffix}@example.test"),
            "Retry Owner",
        )
        .await;
        cleanup.defer("DELETE FROM users WHERE id = ?", &[owner]);
        let partner = insert_user(
            &pool,
            &format!("retry-partner-{suffix}@example.test"),
            "Retry Partner",
        )
        .await;
        cleanup.defer("DELETE FROM users WHERE id = ?", &[partner]);
        let series = insert_series(&pool, suffix).await;
        cleanup.defer("DELETE FROM series WHERE id = ?", &[series]);
        let first = insert_issue(&pool, series, 1, "First Retry Issue").await;
        let second = insert_issue(&pool, series, 2, "Second Retry Issue").await;
        let offer = insert_entry(&pool, owner, first, "duplicate", Some("Z1")).await;
        let partner_wish = insert_entry(&pool, partner, first, "wanted", None).await;
        let partner_offer = insert_entry(&pool, partner, second, "duplicate", Some("Z2")).await;
        let wish = insert_entry(&pool, owner, second, "wanted", None).await;
        reconcile(&pool, owner).await;
        let matches = matching_service::list_matches(
            &pool,
            owner,
            &PageParams {
                page: 1,
                per_page: 20,
            },
        )
        .await
        .unwrap();
        let match_id = matches.data[0].id;
        cleanup.defer("DELETE FROM trades WHERE match_id = ?", &[match_id]);
        let request = CreateTradeProposalRequest {
            offered_entry_ids: vec![offer],
            requested_entry_ids: vec![partner_offer],
        };
        // Fail after the trade, items, thread or collection changes have already been written.
        // Other tests use different sessions and cannot activate this trigger's failure branch.
        cleanup.defer("DROP TRIGGER IF EXISTS lilly_test_trade_retry", &[]);
        sqlx::query("DROP TRIGGER IF EXISTS lilly_test_trade_retry")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query(
            "CREATE TRIGGER lilly_test_trade_retry BEFORE INSERT ON notifications FOR EACH ROW
             BEGIN
               IF NEW.kind = @lilly_retry_kind AND @lilly_retry_remaining > 0 THEN
                 SET @lilly_retry_remaining = @lilly_retry_remaining - 1;
                 SIGNAL SQLSTATE '40001' SET MYSQL_ERRNO = 1213, MESSAGE_TEXT = 'Injected trade deadlock';
               END IF;
             END"
        ).execute(&pool).await.unwrap();

        arm_trade_deadlock(&pool, "trade_proposed", 1).await;
        let proposed = trades::create_proposal(&pool, owner, match_id, &request)
            .await
            .unwrap();
        assert_eq!(proposed.status, "proposed");
        assert_eq!(
            trade_notification_count(&pool, partner, proposed.id, "trade_proposed").await,
            1
        );
        let proposal_count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM trades WHERE match_id = ?")
                .bind(match_id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(proposal_count, 1);

        arm_trade_deadlock(&pool, "trade_accepted", 1).await;
        assert!(matches!(
            trades::accept_trade(&pool, owner, proposed.id).await,
            Err(AppError::Forbidden { .. })
        ));
        let accepted = trades::accept_trade(&pool, partner, proposed.id)
            .await
            .unwrap();
        assert_eq!(accepted.status, "accepted");
        trades::accept_trade(&pool, partner, proposed.id)
            .await
            .unwrap();
        assert_eq!(
            trade_notification_count(&pool, owner, proposed.id, "trade_accepted").await,
            1
        );

        // Exhaustion propagates the error and leaves the entire accepted trade unchanged.
        arm_trade_deadlock(&pool, "trade_cancelled", 5).await;
        assert!(matches!(
            trades::cancel_trade(&pool, owner, proposed.id).await,
            Err(AppError::InternalError(_))
        ));
        let remaining: i64 = sqlx::query_scalar("SELECT @lilly_retry_remaining")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(remaining, 0);
        assert_eq!(trade_status(&pool, proposed.id).await, "accepted");
        assert_eq!(
            trade_notification_count(&pool, partner, proposed.id, "trade_cancelled").await,
            0
        );

        arm_trade_deadlock(&pool, "trade_cancelled", 1).await;
        trades::cancel_trade(&pool, owner, proposed.id)
            .await
            .unwrap();
        trades::cancel_trade(&pool, owner, proposed.id)
            .await
            .unwrap();
        assert_eq!(trade_status(&pool, proposed.id).await, "cancelled");
        assert_eq!(
            trade_notification_count(&pool, partner, proposed.id, "trade_cancelled").await,
            1
        );

        let next = trades::create_proposal(&pool, owner, match_id, &request)
            .await
            .unwrap();
        trades::accept_trade(&pool, partner, next.id).await.unwrap();
        arm_trade_deadlock(&pool, "trade_completion_confirmed", 1).await;
        let waiting = trades::complete_trade(&pool, owner, next.id).await.unwrap();
        assert_eq!(waiting.trade.status, "accepted");
        assert_eq!(completion_confirmation_count(&pool, next.id).await, 1);
        arm_trade_deadlock(&pool, "trade_completed", 1).await;
        let completed = trades::complete_trade(&pool, partner, next.id)
            .await
            .unwrap();
        assert_eq!(completed.trade.status, "completed");
        assert_eq!(completion_confirmation_count(&pool, next.id).await, 2);
        assert_eq!(collection_entry_count(&pool, offer).await, 0);
        assert_eq!(collection_entry_count(&pool, partner_offer).await, 0);
        for entry_id in [wish, partner_wish] {
            let status: String =
                sqlx::query_scalar("SELECT status FROM collection_entries WHERE id = ?")
                    .bind(entry_id)
                    .fetch_one(&pool)
                    .await
                    .unwrap();
            assert_eq!(status, "owned");
        }
        assert_eq!(
            trade_notification_count(&pool, owner, next.id, "trade_completed").await,
            1
        );
        let repeated = trades::complete_trade(&pool, partner, next.id)
            .await
            .unwrap();
        assert_eq!(repeated.trade.status, "completed");
        assert_eq!(repeated.photo_storage_keys, Vec::<String>::new());
        let totals: (i64, i64, i64) = sqlx::query_as(
            "SELECT COUNT(*), (SELECT COUNT(*) FROM message_threads mt JOIN trades t ON t.id = mt.trade_id WHERE t.match_id = ?),
             (SELECT COUNT(*) FROM trade_items ti JOIN trades t ON t.id = ti.trade_id WHERE t.match_id = ?) FROM trades WHERE match_id = ?"
        ).bind(match_id).bind(match_id).bind(match_id).fetch_one(&pool).await.unwrap();
        assert_eq!(totals, (2, 2, 4));

        cleanup.finish().await.unwrap();
    }

    struct AcceptedTrade {
        id: u32,
        match_id: u32,
        owner: u32,
        partner: u32,
        offer: u32,
        partner_offer: u32,
        wish: u32,
        partner_wish: u32,
        photo_key: String,
    }

    /// Two members with one offer and one wish each and an accepted trade of both offers.
    async fn accepted_trade(
        pool: &MySqlPool,
        cleanup: &mut crate::db::test_cleanup::DatabaseTestCleanup,
    ) -> AcceptedTrade {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let mut users = Vec::new();
        for name in ["owner", "partner"] {
            let email = format!("completion-{name}-{suffix}@example.test");
            let user = insert_user(pool, &email, name).await;
            cleanup.defer("DELETE FROM users WHERE id = ?", &[user]);
            users.push(user);
        }
        let (owner, partner) = (users[0], users[1]);
        let series = insert_series(pool, suffix).await;
        cleanup.defer("DELETE FROM series WHERE id = ?", &[series]);
        let first = insert_issue(pool, series, 1, "First Completion Issue").await;
        let second = insert_issue(pool, series, 2, "Second Completion Issue").await;
        let offer = insert_entry(pool, owner, first, "duplicate", Some("Z1")).await;
        let partner_wish = insert_entry(pool, partner, first, "wanted", None).await;
        let partner_offer = insert_entry(pool, partner, second, "duplicate", Some("Z2")).await;
        let wish = insert_entry(pool, owner, second, "wanted", None).await;
        let photo_key = format!("completion-{suffix}.jpg");
        cleanup.defer_text(
            "DELETE FROM media_deletion_jobs WHERE storage_key = ?",
            &photo_key,
        );
        sqlx::query(
            "INSERT INTO collection_photos
                (entry_id, storage_key, media_type, byte_size, width, height, sort_order)
             VALUES (?, ?, 'image/jpeg', 10, 1, 1, 0)",
        )
        .bind(offer)
        .bind(&photo_key)
        .execute(pool)
        .await
        .unwrap();
        reconcile(pool, owner).await;
        let page = PageParams {
            page: 1,
            per_page: 20,
        };
        let match_id = matching_service::list_matches(pool, owner, &page)
            .await
            .unwrap()
            .data[0]
            .id;
        cleanup.defer("DELETE FROM trades WHERE match_id = ?", &[match_id]);
        let request = CreateTradeProposalRequest {
            offered_entry_ids: vec![offer],
            requested_entry_ids: vec![partner_offer],
        };
        let id = trades::create_proposal(pool, owner, match_id, &request)
            .await
            .unwrap()
            .id;
        trades::accept_trade(pool, partner, id).await.unwrap();
        AcceptedTrade {
            id,
            match_id,
            owner,
            partner,
            offer,
            partner_offer,
            wish,
            partner_wish,
            photo_key,
        }
    }

    /// Both offers are gone, both wishes became owned copies, and nothing exists twice.
    async fn assert_transferred_once(pool: &MySqlPool, trade: &AcceptedTrade) {
        assert_eq!(trade_status(pool, trade.id).await, "completed");
        assert_eq!(completion_confirmation_count(pool, trade.id).await, 2);
        let entries: Vec<(u32, u32, String, Option<String>)> = sqlx::query_as(
            "SELECT id, user_id, status, condition_grade FROM collection_entries
             WHERE user_id IN (?, ?) ORDER BY user_id",
        )
        .bind(trade.owner)
        .bind(trade.partner)
        .fetch_all(pool)
        .await
        .unwrap();
        let owned = |id, user, grade: &str| (id, user, "owned".into(), Some(grade.into()));
        assert_eq!(
            entries,
            vec![
                owned(trade.wish, trade.owner, "Z2"),
                owned(trade.partner_wish, trade.partner, "Z1"),
            ]
        );
        assert_eq!(media_deletion_job_count(pool, &trade.photo_key).await, 1);
        let completed_notifications: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM notifications WHERE trade_id = ? AND kind = 'trade_completed'",
        )
        .bind(trade.id)
        .fetch_one(pool)
        .await
        .unwrap();
        assert_eq!(completed_notifications, 1);
        assert_eq!(match_status(pool, trade.match_id).await, "stale");
    }

    async fn match_status(pool: &MySqlPool, match_id: u32) -> String {
        sqlx::query_scalar("SELECT status FROM trade_matches WHERE id = ?")
            .bind(match_id)
            .fetch_one(pool)
            .await
            .unwrap()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn parallel_confirmations_transfer_the_copies_exactly_once() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .max_connections(8)
            .connect(&database_url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let _database_guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let trade = accepted_trade(&pool, &mut cleanup).await;

        // Both members confirm at the same moment, and each request arrives twice.
        let barrier = Arc::new(Barrier::new(4));
        let confirmations = [trade.owner, trade.partner, trade.owner, trade.partner].map(|user| {
            let (pool, barrier, trade_id) = (pool.clone(), barrier.clone(), trade.id);
            tokio::spawn(async move {
                barrier.wait().await;
                trades::complete_trade(&pool, user, trade_id).await
            })
        });
        let mut photo_keys = Vec::new();
        for confirmation in confirmations {
            let result = confirmation
                .await
                .unwrap()
                .expect("every parallel confirmation must succeed");
            photo_keys.extend(result.photo_storage_keys);
        }
        assert_eq!(photo_keys, vec![trade.photo_key.clone()]);
        assert_transferred_once(&pool, &trade).await;

        cleanup.finish().await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn failed_completion_leaves_the_accepted_trade_recoverable() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        // The failure is armed by a session variable, so it only affects this connection.
        let pool = MySqlPoolOptions::new()
            .max_connections(1)
            .connect(&database_url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let _database_guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let trade = accepted_trade(&pool, &mut cleanup).await;
        trades::complete_trade(&pool, trade.owner, trade.id)
            .await
            .unwrap();

        // The notification is the last write, after both collections and the trade changed.
        cleanup.defer("DROP TRIGGER IF EXISTS lilly_test_completion_failure", &[]);
        sqlx::query(
            "CREATE TRIGGER lilly_test_completion_failure BEFORE INSERT ON notifications
             FOR EACH ROW BEGIN
               IF NEW.kind = 'trade_completed' AND @lilly_completion_failure = 1 THEN
                 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Injected completion failure';
               END IF;
             END",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query("SET @lilly_completion_failure = 1")
            .execute(&pool)
            .await
            .unwrap();
        assert!(matches!(
            trades::complete_trade(&pool, trade.partner, trade.id).await,
            Err(AppError::InternalError(_))
        ));

        assert_eq!(trade_status(&pool, trade.id).await, "accepted");
        assert_eq!(completion_confirmation_count(&pool, trade.id).await, 1);
        let state = |status: &str, grade: Option<&str>| {
            (status.to_string(), grade.map(ToString::to_string))
        };
        for (entry, expected) in [
            (trade.offer, state("duplicate", Some("Z1"))),
            (trade.partner_offer, state("duplicate", Some("Z2"))),
            (trade.wish, state("wanted", None)),
            (trade.partner_wish, state("wanted", None)),
        ] {
            let (status, grade, ..) = collection_entry_state(&pool, entry).await;
            assert_eq!((status, grade), expected);
        }
        let photos: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM collection_photos WHERE entry_id = ?")
                .bind(trade.offer)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(photos, 1);
        assert_eq!(media_deletion_job_count(&pool, &trade.photo_key).await, 0);
        assert_eq!(match_status(&pool, trade.match_id).await, "active");

        sqlx::query("SET @lilly_completion_failure = 0")
            .execute(&pool)
            .await
            .unwrap();
        let recovered = trades::complete_trade(&pool, trade.partner, trade.id)
            .await
            .unwrap();
        assert_eq!(recovered.trade.status, "completed");
        assert_transferred_once(&pool, &trade).await;

        cleanup.finish().await.unwrap();
    }

    async fn arm_trade_deadlock(pool: &MySqlPool, kind: &str, attempts: i32) {
        sqlx::query("SET @lilly_retry_kind = ?, @lilly_retry_remaining = ?")
            .bind(kind)
            .bind(attempts)
            .execute(pool)
            .await
            .unwrap();
    }

    async fn reconcile(pool: &MySqlPool, user_id: u32) -> ReconciliationStats {
        let mut transaction = pool.begin().await.expect("transaction must start");
        let stats = reconcile_user_matches(&mut transaction, user_id)
            .await
            .expect("matching reconciliation must succeed");
        transaction.commit().await.expect("transaction must commit");
        stats
    }

    async fn insert_user(pool: &MySqlPool, email: &str, name: &str) -> u32 {
        inserted_id(
            &sqlx::query("INSERT INTO users (email, display_name) VALUES (?, ?)")
                .bind(email)
                .bind(name)
                .execute(pool)
                .await
                .expect("user fixture must be inserted"),
        )
    }

    async fn insert_series(pool: &MySqlPool, suffix: u128) -> u32 {
        inserted_id(
            &sqlx::query("INSERT INTO series (name, slug, active) VALUES (?, ?, TRUE)")
                .bind(format!("Matching Test {suffix}"))
                .bind(format!("matching-test-{suffix}"))
                .execute(pool)
                .await
                .expect("series fixture must be inserted"),
        )
    }

    async fn insert_entry(
        pool: &MySqlPool,
        user_id: u32,
        issue_id: u32,
        status: &str,
        condition: Option<&str>,
    ) -> u32 {
        inserted_id(
            &sqlx::query(
                "INSERT INTO collection_entries
                    (user_id, issue_id, copy_number, condition_grade, status)
                 VALUES (?, ?, 1, ?, ?)",
            )
            .bind(user_id)
            .bind(issue_id)
            .bind(condition)
            .bind(status)
            .execute(pool)
            .await
            .expect("collection entry fixture must be inserted"),
        )
    }

    async fn entry_is_reserved(pool: &MySqlPool, entry_id: u32) -> bool {
        let mut connection = pool.acquire().await.unwrap();
        crate::db::trade_workflow::entry_is_reserved(&mut connection, entry_id)
            .await
            .unwrap()
    }

    fn conflict_code<T>(result: Result<T, AppError>) -> Option<String> {
        match result {
            Err(AppError::ConflictWithCode { code, .. }) => Some(code),
            _ => None,
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn confirmed_receipt_blocks_cancelling_for_both_sides() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .connect(&database_url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let _database_guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let trade = accepted_trade(&pool, &mut cleanup).await;
        trades::complete_trade(&pool, trade.partner, trade.id)
            .await
            .unwrap();

        for user in [trade.owner, trade.partner] {
            assert_eq!(
                conflict_code(trades::cancel_trade(&pool, user, trade.id).await).as_deref(),
                Some("trade_receipt_confirmed")
            );
            assert_eq!(
                trade_notification_count(&pool, user, trade.id, "trade_cancelled").await,
                0
            );
        }
        assert_eq!(trade_status(&pool, trade.id).await, "accepted");

        trades::complete_trade(&pool, trade.owner, trade.id)
            .await
            .unwrap();
        assert_transferred_once(&pool, &trade).await;

        cleanup.finish().await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn cancelling_and_confirming_at_once_leaves_one_outcome() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .connect(&database_url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let _database_guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        for _ in 0..10 {
            let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
            let trade = accepted_trade(&pool, &mut cleanup).await;
            let (cancelled, confirmed) = tokio::join!(
                trades::cancel_trade(&pool, trade.owner, trade.id),
                trades::complete_trade(&pool, trade.partner, trade.id)
            );
            let status = trade_status(&pool, trade.id).await;
            let confirmations = completion_confirmation_count(&pool, trade.id).await;
            if cancelled.is_ok() {
                assert_eq!((status.as_str(), confirmations), ("cancelled", 0));
                assert_eq!(
                    conflict_code(confirmed).as_deref(),
                    Some("invalid_trade_transition")
                );
            } else {
                assert_eq!((status.as_str(), confirmations), ("accepted", 1));
                assert_eq!(
                    conflict_code(cancelled).as_deref(),
                    Some("trade_receipt_confirmed")
                );
                confirmed.expect("one of both requests must succeed");
            }
            cleanup.finish().await.unwrap();
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn admin_ends_a_one_sided_trade_and_frees_the_copies() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .connect(&database_url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let _database_guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let trade = accepted_trade(&pool, &mut cleanup).await;
        trades::complete_trade(&pool, trade.owner, trade.id)
            .await
            .unwrap();
        let entries = [
            trade.offer,
            trade.partner_offer,
            trade.wish,
            trade.partner_wish,
        ];
        let mut before = Vec::new();
        for entry in entries {
            before.push(collection_entry_state(&pool, entry).await);
        }
        assert!(entry_is_reserved(&pool, trade.offer).await);

        // The second attempt changes nothing and tells nobody again.
        for _ in 0..2 {
            trades::cancel_one_sided(&pool, trade.id).await.unwrap();
        }

        let reason: (String, Option<String>) =
            sqlx::query_as("SELECT status, cancellation_reason FROM trades WHERE id = ?")
                .bind(trade.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(
            reason,
            ("cancelled".into(), Some("cancelled_by_admin".into()))
        );
        for user in [trade.owner, trade.partner] {
            let actors: Vec<Option<u32>> = sqlx::query_scalar(
                "SELECT actor_user_id FROM notifications
                 WHERE user_id = ? AND trade_id = ? AND kind = 'trade_cancelled'",
            )
            .bind(user)
            .bind(trade.id)
            .fetch_all(&pool)
            .await
            .unwrap();
            assert_eq!(actors, vec![None]);
        }
        for (entry, state) in entries.into_iter().zip(before) {
            assert_eq!(collection_entry_state(&pool, entry).await, state);
            assert!(!entry_is_reserved(&pool, entry).await);
        }

        cleanup.finish().await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn admin_cannot_end_other_trades() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .connect(&database_url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let _database_guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());

        let unconfirmed = accepted_trade(&pool, &mut cleanup).await;
        let completed = accepted_trade(&pool, &mut cleanup).await;
        for user in [completed.owner, completed.partner] {
            trades::complete_trade(&pool, user, completed.id)
                .await
                .unwrap();
        }
        let withdrawn = accepted_trade(&pool, &mut cleanup).await;
        trades::cancel_trade(&pool, withdrawn.owner, withdrawn.id)
            .await
            .unwrap();
        for (trade, status) in [
            (&unconfirmed, "accepted"),
            (&completed, "completed"),
            (&withdrawn, "cancelled"),
        ] {
            assert_eq!(
                conflict_code(trades::cancel_one_sided(&pool, trade.id).await).as_deref(),
                Some("trade_not_one_sided")
            );
            assert_eq!(trade_status(&pool, trade.id).await, status);
        }
        assert!(matches!(
            trades::cancel_one_sided(&pool, u32::MAX).await,
            Err(AppError::NotFound(_))
        ));

        cleanup.finish().await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn one_sided_trades_are_listed_oldest_first() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let pool = MySqlPoolOptions::new()
            .connect(&database_url)
            .await
            .unwrap();
        crate::db::migrate_test_database(&pool).await.unwrap();
        let _database_guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let mut cleanup = crate::db::test_cleanup::DatabaseTestCleanup::new(pool.clone());
        let before = trades::list_one_sided(&pool).await.unwrap().total;

        let newer = accepted_trade(&pool, &mut cleanup).await;
        let older = accepted_trade(&pool, &mut cleanup).await;
        let unconfirmed = accepted_trade(&pool, &mut cleanup).await;
        let completed = accepted_trade(&pool, &mut cleanup).await;
        let ended = accepted_trade(&pool, &mut cleanup).await;
        for (trade, user) in [
            (&newer, newer.owner),
            (&older, older.partner),
            (&completed, completed.owner),
            (&completed, completed.partner),
            (&ended, ended.owner),
        ] {
            trades::complete_trade(&pool, user, trade.id).await.unwrap();
        }
        trades::cancel_one_sided(&pool, ended.id).await.unwrap();
        sqlx::query(
            "UPDATE trade_completion_confirmations
             SET confirmed_at = confirmed_at - INTERVAL 30 YEAR WHERE trade_id = ?",
        )
        .bind(older.id)
        .execute(&pool)
        .await
        .unwrap();

        let listed = trades::list_one_sided(&pool).await.unwrap();
        assert_eq!(listed.total, before + 2);
        let known = [&newer, &older, &unconfirmed, &completed, &ended].map(|trade| trade.id);
        let rows = listed
            .trades
            .iter()
            .filter(|trade| known.contains(&trade.id))
            .map(|trade| {
                (
                    trade.id,
                    trade.confirmed_by.as_str(),
                    trade.waiting_for.as_str(),
                    trade.issue_count,
                )
            })
            .collect::<Vec<_>>();
        assert_eq!(
            rows,
            vec![
                (older.id, "partner", "owner", 2),
                (newer.id, "owner", "partner", 2),
            ]
        );
        assert!(listed.trades[0].confirmed_at < listed.trades[0].accepted_at);

        cleanup.finish().await.unwrap();
    }

    async fn notification_count(pool: &MySqlPool, user_id: u32) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM notifications WHERE user_id = ?")
            .bind(user_id)
            .fetch_one(pool)
            .await
            .expect("notifications must be countable")
    }

    async fn trade_notification_count(
        pool: &MySqlPool,
        user_id: u32,
        trade_id: u32,
        kind: &str,
    ) -> i64 {
        sqlx::query_scalar(
            "SELECT COUNT(*) FROM notifications
             WHERE user_id = ? AND trade_id = ? AND kind = ?",
        )
        .bind(user_id)
        .bind(trade_id)
        .bind(kind)
        .fetch_one(pool)
        .await
        .expect("trade notifications must be countable")
    }

    async fn trade_status(pool: &MySqlPool, trade_id: u32) -> String {
        sqlx::query_scalar("SELECT status FROM trades WHERE id = ?")
            .bind(trade_id)
            .fetch_one(pool)
            .await
            .expect("trade status must be readable")
    }

    async fn completion_confirmation_count(pool: &MySqlPool, trade_id: u32) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM trade_completion_confirmations WHERE trade_id = ?")
            .bind(trade_id)
            .fetch_one(pool)
            .await
            .expect("completion confirmations must be countable")
    }

    async fn collection_entry_count(pool: &MySqlPool, entry_id: u32) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM collection_entries WHERE id = ?")
            .bind(entry_id)
            .fetch_one(pool)
            .await
            .expect("collection entry must be countable")
    }

    async fn set_edition(pool: &MySqlPool, entry_id: u32, issue_id: u32, specified: bool) {
        sqlx::query(
            "UPDATE collection_entries SET issue_id = ?, edition_specified = ? WHERE id = ?",
        )
        .bind(issue_id)
        .bind(specified)
        .bind(entry_id)
        .execute(pool)
        .await
        .expect("entry edition must be assigned");
    }

    async fn collection_entry_state(
        pool: &MySqlPool,
        entry_id: u32,
    ) -> (String, Option<String>, u32, u8, bool) {
        sqlx::query_as(
            "SELECT status, condition_grade, issue_id, copy_number, edition_specified
			 FROM collection_entries WHERE id = ?",
        )
        .bind(entry_id)
        .fetch_one(pool)
        .await
        .expect("collection entry state must be readable")
    }

    async fn media_deletion_job_count(pool: &MySqlPool, storage_key: &str) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM media_deletion_jobs WHERE storage_key = ?")
            .bind(storage_key)
            .fetch_one(pool)
            .await
            .expect("media deletion job must be countable")
    }

    async fn row_count(pool: &MySqlPool, table: &str, id: u32) -> i64 {
        match table {
            "trade_matches" => {
                sqlx::query_scalar("SELECT COUNT(*) FROM trade_matches WHERE id = ?")
                    .bind(id)
                    .fetch_one(pool)
                    .await
            }
            "trades" => {
                sqlx::query_scalar("SELECT COUNT(*) FROM trades WHERE id = ?")
                    .bind(id)
                    .fetch_one(pool)
                    .await
            }
            "message_threads" => {
                sqlx::query_scalar("SELECT COUNT(*) FROM message_threads WHERE id = ?")
                    .bind(id)
                    .fetch_one(pool)
                    .await
            }
            "messages" => {
                sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE id = ?")
                    .bind(id)
                    .fetch_one(pool)
                    .await
            }
            _ => panic!("unsupported fixture table: {table}"),
        }
        .expect("fixture rows must be countable")
    }

    fn inserted_id(result: &sqlx::mysql::MySqlQueryResult) -> u32 {
        result
            .last_insert_id()
            .try_into()
            .expect("fixture ID must fit into u32")
    }
}
