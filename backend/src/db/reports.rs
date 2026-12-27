//! Storage of reports about comments and received trade ratings (CO-006, TA-008).

use std::collections::HashMap;

use chrono::NaiveDateTime;
use sqlx::{MySql, MySqlConnection, MySqlPool, QueryBuilder};

use super::novels::{is_visible_novel, preferred_issue_id};
use crate::models::reports::{Outcome, RatingModeration};

/// The reported content. A rating belongs to the trade and the member who received it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Subject {
    Comment { comment_id: u32 },
    Rating { trade_id: u32, rated_user_id: u32 },
}

/// Author of a comment that every visitor can read.
pub async fn find_visible_comment_author(
    pool: &MySqlPool,
    comment_id: u32,
) -> Result<Option<u32>, sqlx::Error> {
    sqlx::query_scalar(concat!(
        "SELECT c.user_id FROM novel_comments c
         JOIN users u ON u.id = c.user_id AND u.account_state = 'active'
         WHERE c.id = ? AND ",
        is_visible_novel!("c.novel_id")
    ))
    .bind(comment_id)
    .fetch_optional(pool)
    .await
}

/// Store a report about the current text. Returns `None` if the comment is gone by now.
pub async fn insert_comment_report(
    pool: &MySqlPool,
    comment_id: u32,
    reporter_id: u32,
    reason: &str,
    note: Option<&str>,
    now: NaiveDateTime,
) -> Result<Option<u32>, sqlx::Error> {
    let result = sqlx::query(
        "INSERT INTO content_reports
             (reporter_id, comment_id, comment_author_id, comment_novel_id,
              reason, note, content_hash, created_at)
         SELECT ?, id, user_id, novel_id, ?, ?, SHA2(content, 256), ?
         FROM novel_comments WHERE id = ? AND user_id <> ?",
    )
    .bind(reporter_id)
    .bind(reason)
    .bind(note)
    .bind(now)
    .bind(comment_id)
    .bind(reporter_id)
    .execute(pool)
    .await?;
    Ok(inserted_id(&result))
}

/// Store a report about the rating that the reporter received. Returns `None` without a rating.
pub async fn insert_rating_report(
    pool: &MySqlPool,
    trade_id: u32,
    reporter_id: u32,
    reason: &str,
    note: Option<&str>,
    now: NaiveDateTime,
) -> Result<Option<u32>, sqlx::Error> {
    let result = sqlx::query(
        "INSERT INTO content_reports
             (reporter_id, trade_id, reason, note, content_hash, created_at)
         SELECT rated_user_id, trade_id, ?, ?,
                SHA2(CONCAT(reliability, '/', condition_accuracy), 256), ?
         FROM trade_ratings WHERE trade_id = ? AND rated_user_id = ?",
    )
    .bind(reason)
    .bind(note)
    .bind(now)
    .bind(trade_id)
    .bind(reporter_id)
    .execute(pool)
    .await?;
    Ok(inserted_id(&result))
}

fn inserted_id(result: &sqlx::mysql::MySqlQueryResult) -> Option<u32> {
    (result.rows_affected() == 1)
        .then(|| u32::try_from(result.last_insert_id()).ok())
        .flatten()
}

pub async fn count_open(pool: &MySqlPool) -> Result<u32, sqlx::Error> {
    let count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM content_reports WHERE open_marker = 1")
            .fetch_one(pool)
            .await?;
    Ok(u32::try_from(count).unwrap_or(u32::MAX))
}

#[derive(Debug, sqlx::FromRow)]
pub struct ReportRow {
    pub id: u32,
    pub reason: String,
    pub note: Option<String>,
    pub created_at: NaiveDateTime,
    pub content_changed: bool,
}

#[derive(Debug, sqlx::FromRow)]
pub struct CommentReportRow {
    #[sqlx(flatten)]
    pub report: ReportRow,
    pub comment_id: u32,
    pub novel_id: u32,
    pub novel_title: String,
    pub issue_id: u32,
    pub issue_number: u32,
    pub series_name: String,
    pub text: Option<String>,
    pub hidden: bool,
}

/// The oldest open reports about comments.
pub async fn find_open_comment_reports(
    pool: &MySqlPool,
    limit: u32,
) -> Result<Vec<CommentReportRow>, sqlx::Error> {
    sqlx::query_as(concat!(
        "SELECT r.id, r.reason, r.note, r.created_at,
                COALESCE(SHA2(c.content, 256) <> r.content_hash, FALSE) AS content_changed,
                r.comment_id, n.id AS novel_id, n.title AS novel_title,
                i.id AS issue_id, i.issue_number, s.name AS series_name, c.content AS text,
                (author.account_state <> 'active' OR NOT s.active OR NOT e.active) AS hidden
         FROM (SELECT *, ",
        preferred_issue_id!("content_reports.comment_novel_id"),
        " AS issue_id
               FROM content_reports
               WHERE open_marker = 1 AND comment_id IS NOT NULL
               ORDER BY id LIMIT ?) r
         JOIN novels n ON n.id = r.comment_novel_id
         JOIN issues i ON i.id = r.issue_id
         JOIN editions e ON e.id = i.edition_id
         JOIN series s ON s.id = i.series_id
         JOIN users author ON author.id = r.comment_author_id
         LEFT JOIN novel_comments c ON c.id = r.comment_id
         ORDER BY r.id"
    ))
    .bind(limit)
    .fetch_all(pool)
    .await
}

#[derive(Debug, sqlx::FromRow)]
pub struct RatingReportRow {
    #[sqlx(flatten)]
    pub report: ReportRow,
    pub trade_id: u32,
    pub trade_status: String,
    pub trade_completed_at: Option<NaiveDateTime>,
    pub rated_name: String,
    pub rater_name: String,
    pub reliability: Option<u8>,
    pub condition_accuracy: Option<u8>,
}

/// The oldest open reports about trade ratings.
pub async fn find_open_rating_reports(
    pool: &MySqlPool,
    limit: u32,
) -> Result<Vec<RatingReportRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT r.id, r.reason, r.note, r.created_at,
                COALESCE(
                    SHA2(CONCAT(tr.reliability, '/', tr.condition_accuracy), 256)
                        <> r.content_hash,
                    FALSE
                ) AS content_changed,
                r.trade_id, t.status AS trade_status, t.completed_at AS trade_completed_at,
                IF(rated.account_state = 'active', rated.display_name, 'Gelöschtes Konto')
                    AS rated_name,
                IF(rater.account_state = 'active', rater.display_name, 'Gelöschtes Konto')
                    AS rater_name,
                tr.reliability, tr.condition_accuracy
         FROM content_reports r
         JOIN trades t ON t.id = r.trade_id
         JOIN users rated ON rated.id = r.reporter_id
         LEFT JOIN users rater
             ON rater.id = IF(t.initiator_id = r.reporter_id, t.responder_id, t.initiator_id)
         LEFT JOIN trade_ratings tr
             ON tr.trade_id = r.trade_id AND tr.rated_user_id = r.reporter_id
         WHERE r.open_marker = 1 AND r.trade_id IS NOT NULL
         ORDER BY r.id LIMIT ?",
    )
    .bind(limit)
    .fetch_all(pool)
    .await
}

/// What a report is about and whether it is still open.
pub async fn find_subject(
    pool: &MySqlPool,
    report_id: u32,
) -> Result<Option<(Subject, bool)>, sqlx::Error> {
    let row: Option<(u32, Option<u32>, Option<u32>, bool)> = sqlx::query_as(
        "SELECT reporter_id, comment_id, trade_id, outcome IS NULL
         FROM content_reports WHERE id = ?",
    )
    .bind(report_id)
    .fetch_optional(pool)
    .await?;
    Ok(
        row.and_then(|(reporter_id, comment_id, trade_id, is_open)| {
            let subject = match (comment_id, trade_id) {
                (Some(comment_id), _) => Subject::Comment { comment_id },
                (None, Some(trade_id)) => Subject::Rating {
                    trade_id,
                    rated_user_id: reporter_id,
                },
                (None, None) => return None,
            };
            Some((subject, is_open))
        }),
    )
}

/// Close all open reports about the same content and erase their explanations.
pub async fn close_open(
    connection: &mut MySqlConnection,
    subject: Subject,
    outcome: Outcome,
    admin_id: u32,
    now: NaiveDateTime,
) -> Result<u64, sqlx::Error> {
    let mut query =
        QueryBuilder::<MySql>::new("UPDATE content_reports SET note = NULL, outcome = ");
    query
        .push_bind(outcome.as_str())
        .push(", closed_at = ")
        .push_bind(now)
        .push(", closed_by = ")
        .push_bind(admin_id)
        .push(" WHERE outcome IS NULL AND ");
    match subject {
        Subject::Comment { comment_id } => {
            query.push("comment_id = ").push_bind(comment_id);
        }
        Subject::Rating {
            trade_id,
            rated_user_id,
        } => {
            query
                .push("trade_id = ")
                .push_bind(trade_id)
                .push(" AND reporter_id = ")
                .push_bind(rated_user_id);
        }
    }
    Ok(query.build().execute(connection).await?.rows_affected())
}

pub async fn delete_closed_before(
    pool: &MySqlPool,
    closed_before: NaiveDateTime,
) -> Result<u64, sqlx::Error> {
    Ok(
        sqlx::query("DELETE FROM content_reports WHERE closed_at < ?")
            .bind(closed_before)
            .execute(pool)
            .await?
            .rows_affected(),
    )
}

/// Decisions about the ratings of the given trades, seen by one of the participants.
pub async fn find_rating_moderation(
    pool: &MySqlPool,
    user_id: u32,
    trade_ids: &[u32],
) -> Result<HashMap<u32, RatingModeration>, sqlx::Error> {
    let mut moderation: HashMap<u32, RatingModeration> = HashMap::new();
    if trade_ids.is_empty() {
        return Ok(moderation);
    }
    let mut query = QueryBuilder::<MySql>::new(
        "SELECT trade_id, outcome FROM content_reports WHERE reporter_id = ",
    );
    query.push_bind(user_id).push(" AND trade_id IN (");
    push_ids(&mut query, trade_ids);
    // The latest report counts.
    query.push(" ORDER BY id");
    let reports: Vec<(u32, Option<String>)> = query.build_query_as().fetch_all(pool).await?;
    for (trade_id, outcome) in reports {
        moderation.entry(trade_id).or_default().received_report =
            Some(outcome.unwrap_or_else(|| "open".to_string()));
    }
    let mut query = QueryBuilder::<MySql>::new("SELECT trade_id, rated_user_id = ");
    query
        .push_bind(user_id)
        .push(" FROM trade_rating_removals WHERE trade_id IN (");
    push_ids(&mut query, trade_ids);
    let removals: Vec<(u32, bool)> = query.build_query_as().fetch_all(pool).await?;
    for (trade_id, received) in removals {
        let entry = moderation.entry(trade_id).or_default();
        if received {
            entry.received_report = Some(Outcome::Removed.as_str().to_string());
        } else {
            entry.given_removed = true;
        }
    }
    Ok(moderation)
}

fn push_ids(query: &mut QueryBuilder<MySql>, ids: &[u32]) {
    let mut separated = query.separated(", ");
    for id in ids {
        separated.push_bind(*id);
    }
    separated.push_unseparated(")");
}
