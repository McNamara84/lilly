use sqlx::MySqlPool;

use super::editions::{cover_columns, edition_columns, join_substitute_cover};
use super::novels::representative_issue_id;
use crate::models::list_shares::{
    ListShareRow, ListType, SharedListEntryRow, SharedListRow, UpdateListShareRequest,
};

/// Advertised entries of one owner, grouped by the published details. Entries reserved by an
/// accepted trade are left out because they are no longer available or wanted.
///
/// If the owner keeps editions private, the entry shows the issue that stands for all editions
/// with the same novels. Its number would otherwise reveal the edition.
macro_rules! select_shared_entries {
    ($columns:expr, $joins:expr, $suffix:literal) => {
        concat!(
            "SELECT ",
            $columns,
            " FROM collection_entries ce
              JOIN issues listed ON listed.id = ce.issue_id
              JOIN editions listed_edition ON listed_edition.id = listed.edition_id
                   AND listed_edition.active
              JOIN issues i ON i.id = IF(?, ce.issue_id, COALESCE(",
            representative_issue_id!("ce.issue_id"),
            ", ce.issue_id))
              JOIN editions e ON e.id = i.edition_id
              JOIN series s ON s.id = i.series_id",
            $joins,
            " WHERE ce.user_id = ? AND ce.status = ? AND s.active = TRUE
                AND NOT EXISTS (
                    SELECT 1 FROM trade_items ti
                    JOIN trades t ON t.id = ti.trade_id AND t.status = 'accepted'
                    WHERE ti.offer_entry_id = ce.id
                )
                AND NOT EXISTS (
                    SELECT 1 FROM trade_items ti
                    JOIN trades t ON t.id = ti.trade_id AND t.status = 'accepted'
                    WHERE ti.wanted_entry_id = ce.id
                )
              GROUP BY s.name, i.id,
                       CASE WHEN ? THEN ce.edition_specified END,
                       CASE WHEN ? THEN ce.condition_grade END",
            $suffix
        )
    };
}

pub async fn find_shares(pool: &MySqlPool, user_id: u32) -> Result<Vec<ListShareRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT list_type, share_token, enabled, show_edition, show_condition
         FROM list_shares WHERE user_id = ?",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
}

/// Store the owner's choice. An existing row keeps its token, so the public link is stable.
pub async fn save_share(
    pool: &MySqlPool,
    user_id: u32,
    list_type: ListType,
    settings: UpdateListShareRequest,
    new_token: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO list_shares
             (user_id, list_type, share_token, enabled, show_edition, show_condition)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE enabled = VALUES(enabled),
             show_edition = VALUES(show_edition), show_condition = VALUES(show_condition)",
    )
    .bind(user_id)
    .bind(list_type.as_str())
    .bind(new_token)
    .bind(settings.enabled)
    .bind(settings.show_edition)
    .bind(settings.show_condition)
    .execute(pool)
    .await?;
    Ok(())
}

/// Resolve a public link. Disabled links and inactive accounts look like unknown links.
pub async fn find_shared_list(
    pool: &MySqlPool,
    token: &str,
) -> Result<Option<SharedListRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT ls.user_id, ls.list_type, ls.show_edition, ls.show_condition,
                CASE WHEN u.profile_public THEN u.display_name END AS public_display_name
         FROM list_shares ls
         JOIN users u ON u.id = ls.user_id
         WHERE ls.share_token = ? AND ls.enabled = TRUE AND u.account_state = 'active'",
    )
    .bind(token)
    .fetch_optional(pool)
    .await
}

pub async fn find_shared_entries(
    pool: &MySqlPool,
    list: &SharedListRow,
    limit: u32,
    offset: u64,
) -> Result<Vec<SharedListEntryRow>, sqlx::Error> {
    sqlx::query_as(select_shared_entries!(
        concat!(
            "i.id AS issue_id, i.issue_number, i.issue_number_end, i.title,
             s.name AS series_name, s.slug AS series_slug, ",
            cover_columns!(),
            ", ",
            edition_columns!(),
            ", CASE WHEN ? THEN ce.edition_specified END AS edition_specified,
             CASE WHEN ? THEN ce.condition_grade END AS condition_grade, COUNT(*) AS copies"
        ),
        join_substitute_cover!(),
        " ORDER BY s.name, i.issue_number, e.sort_order, i.id, edition_specified DESC,
                   condition_grade
          LIMIT ? OFFSET ?"
    ))
    .bind(list.show_edition)
    .bind(list.show_condition)
    .bind(list.show_edition)
    .bind(list.user_id)
    .bind(list.list_type.entry_status())
    .bind(list.show_edition)
    .bind(list.show_condition)
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await
}

pub async fn count_shared_entries(
    pool: &MySqlPool,
    list: &SharedListRow,
) -> Result<u32, sqlx::Error> {
    let count: i64 = sqlx::query_scalar(concat!(
        "SELECT COUNT(*) FROM (",
        select_shared_entries!("1", "", ""),
        ") shared_entries"
    ))
    .bind(list.show_edition)
    .bind(list.user_id)
    .bind(list.list_type.entry_status())
    .bind(list.show_edition)
    .bind(list.show_condition)
    .fetch_one(pool)
    .await?;
    Ok(u32::try_from(count).unwrap_or(u32::MAX))
}
