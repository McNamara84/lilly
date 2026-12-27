//! Reports about comments and received trade ratings. The rules are documented in
//! docs/community.md (CO-006, TA-008).
//!
//! Logs contain identifiers only, never the reported content, an explanation or the reporter.

use std::collections::BTreeMap;

use chrono::{Duration, NaiveDateTime, Utc};
use serde_json::json;
use sqlx::MySqlPool;

use super::feedback::clean_text;
use crate::db::reports::{self, CommentReportRow, RatingReportRow, ReportRow, Subject};
use crate::db::{notifications, novel_reviews, trade_ratings, trade_workflow};
use crate::error::AppError;
use crate::models::reports::{
    MAX_NOTE_CHARS, OpenReport, OpenReports, Outcome, ReportCommentRequest, ReportRatingRequest,
    ReportedComment, ReportedContent, ReportedEntry, ReportedRating, ReportedScores,
};
use crate::services::transaction_retry::retry_transaction;

/// The queue is worked off from the oldest report, so later ones move up after each decision.
const SHOWN_REPORTS_PER_KIND: u32 = 100;
const CLOSED_RETENTION_DAYS: i64 = 180;
const CLEANUP_INTERVAL_SECONDS: u64 = 60 * 60;

/// Checked explanation of a report, `None` if nothing was entered.
pub fn validate_note(note: Option<&str>) -> Result<Option<String>, AppError> {
    let note = note.map(clean_text).filter(|note| !note.is_empty());
    if note
        .as_ref()
        .is_some_and(|note| note.chars().count() > MAX_NOTE_CHARS)
    {
        return Err(AppError::Validation {
            fields: BTreeMap::from([(
                "note".to_string(),
                format!("Must have at most {MAX_NOTE_CHARS} characters"),
            )]),
        });
    }
    Ok(note)
}

/// Report a visible comment of another member. The comment stays visible.
pub async fn report_comment(
    pool: &MySqlPool,
    reporter_id: u32,
    comment_id: u32,
    request: &ReportCommentRequest,
) -> Result<(), AppError> {
    let note = validate_note(request.note.as_deref())?;
    let author_id = reports::find_visible_comment_author(pool, comment_id)
        .await?
        .ok_or_else(comment_not_found)?;
    if author_id == reporter_id {
        return Err(AppError::Forbidden {
            message: "Own comments cannot be reported".to_string(),
            code: Some("own_comment".to_string()),
        });
    }
    let report_id = retry_transaction("report comment", || async {
        reports::insert_comment_report(
            pool,
            comment_id,
            reporter_id,
            request.reason.as_str(),
            note.as_deref(),
            Utc::now().naive_utc(),
        )
        .await
        .map_err(report_error)
    })
    .await?
    .ok_or_else(comment_not_found)?;
    tracing::info!(report_id, comment_id, "Comment reported");
    Ok(())
}

/// Report the rating that the caller received for a trade. The caller always is the rated member,
/// so nobody can report the rating of somebody else.
pub async fn report_received_rating(
    pool: &MySqlPool,
    user_id: u32,
    trade_id: u32,
    request: &ReportRatingRequest,
) -> Result<(), AppError> {
    let note = validate_note(request.note.as_deref())?;
    let report_id = retry_transaction("report trade rating", || async {
        reports::insert_rating_report(
            pool,
            trade_id,
            user_id,
            request.reason.as_str(),
            note.as_deref(),
            Utc::now().naive_utc(),
        )
        .await
        .map_err(report_error)
    })
    .await?
    .ok_or_else(|| AppError::NotFound("Resource not found".to_string()))?;
    tracing::info!(report_id, trade_id, "Trade rating reported");
    Ok(())
}

fn report_error(error: sqlx::Error) -> AppError {
    match error {
        sqlx::Error::Database(error) if error.kind() == sqlx::error::ErrorKind::UniqueViolation => {
            AppError::ConflictWithCode {
                message: "Your report is still open".to_string(),
                code: "already_reported".to_string(),
            }
        }
        error => error.into(),
    }
}

fn comment_not_found() -> AppError {
    AppError::NotFound("Comment not found".to_string())
}

/// The open reports for administrators, grouped by the reported content.
pub async fn list_open(pool: &MySqlPool) -> Result<OpenReports, AppError> {
    let mut entries: Vec<ReportedEntry> = Vec::new();
    let mut comments: BTreeMap<u32, usize> = BTreeMap::new();
    for row in reports::find_open_comment_reports(pool, SHOWN_REPORTS_PER_KIND).await? {
        let comment_id = row.comment_id;
        let (report, content) = split_comment_row(row);
        if let Some(&index) = comments.get(&comment_id) {
            entries[index].reports.push(report);
        } else {
            comments.insert(comment_id, entries.len());
            entries.push(ReportedEntry {
                content: ReportedContent::NovelComment(content),
                reports: vec![report],
            });
        }
    }
    for row in reports::find_open_rating_reports(pool, SHOWN_REPORTS_PER_KIND).await? {
        let (report, content) = split_rating_row(row);
        entries.push(ReportedEntry {
            content: ReportedContent::TradeRating(content),
            reports: vec![report],
        });
    }
    entries.sort_by_key(|entry| entry.reports.first().map(|report| report.id));
    Ok(OpenReports {
        total: reports::count_open(pool).await?,
        entries,
    })
}

fn split_comment_row(row: CommentReportRow) -> (OpenReport, ReportedComment) {
    (
        open_report(row.report),
        ReportedComment {
            comment_id: row.comment_id,
            novel_id: row.novel_id,
            novel_title: row.novel_title,
            issue_id: row.issue_id,
            issue_number: row.issue_number,
            series_name: row.series_name,
            text: row.text,
            hidden: row.hidden,
        },
    )
}

fn split_rating_row(row: RatingReportRow) -> (OpenReport, ReportedRating) {
    (
        open_report(row.report),
        ReportedRating {
            trade_id: row.trade_id,
            trade_status: row.trade_status,
            trade_completed_at: row.trade_completed_at,
            rated_name: row.rated_name,
            rater_name: row.rater_name,
            scores: row.reliability.zip(row.condition_accuracy).map(
                |(reliability, condition_accuracy)| ReportedScores {
                    reliability,
                    condition_accuracy,
                },
            ),
        },
    )
}

fn open_report(row: ReportRow) -> OpenReport {
    OpenReport {
        id: row.id,
        reason: row.reason,
        note: row.note,
        created_at: row.created_at,
        content_changed: row.content_changed,
    }
}

/// Remove the reported content or dismiss the report. Both close all open reports about the same
/// content. The caller must have checked the admin role.
pub async fn decide(
    pool: &MySqlPool,
    admin_id: u32,
    report_id: u32,
    outcome: Outcome,
) -> Result<(), AppError> {
    let subject = retry_transaction("decide report", || async {
        let (subject, is_open) = reports::find_subject(pool, report_id)
            .await?
            .ok_or_else(|| AppError::NotFound("Report not found".to_string()))?;
        if !is_open {
            return Err(already_closed());
        }
        decide_once(pool, admin_id, subject, outcome).await?;
        Ok(subject)
    })
    .await?;
    let outcome = outcome.as_str();
    match subject {
        Subject::Comment { comment_id } => {
            tracing::info!(admin_id, report_id, comment_id, outcome, "Report decided");
        }
        Subject::Rating {
            trade_id,
            rated_user_id,
        } => {
            tracing::info!(
                admin_id,
                report_id,
                trade_id,
                rated_user_id,
                outcome,
                "Report decided"
            );
        }
    }
    Ok(())
}

async fn decide_once(
    pool: &MySqlPool,
    admin_id: u32,
    subject: Subject,
    outcome: Outcome,
) -> Result<(), AppError> {
    let now = Utc::now().naive_utc();
    let mut transaction = pool.begin().await?;
    if outcome == Outcome::Removed {
        let removed = match subject {
            Subject::Comment { comment_id } => {
                novel_reviews::delete_any_comment(&mut transaction, comment_id).await?
            }
            Subject::Rating {
                trade_id,
                rated_user_id,
            } => {
                // The same lock as for giving a rating, so that none slips in after the removal.
                trade_workflow::lock_trade_for_participant(
                    &mut transaction,
                    trade_id,
                    rated_user_id,
                )
                .await?;
                trade_ratings::remove_as_admin(
                    &mut transaction,
                    trade_id,
                    rated_user_id,
                    admin_id,
                    now,
                )
                .await?
            }
        };
        if !removed {
            return Err(AppError::ConflictWithCode {
                message: "The reported content no longer exists".to_string(),
                code: "reported_content_gone".to_string(),
            });
        }
    }
    if reports::close_open(&mut transaction, subject, outcome, admin_id, now).await? == 0 {
        // Another administrator was faster. Nothing of this decision remains.
        return Err(already_closed());
    }
    if let Subject::Rating {
        trade_id,
        rated_user_id,
    } = subject
    {
        notifications::insert_notification(
            &mut transaction,
            rated_user_id,
            None,
            "trade_rating_report_closed",
            None,
            Some(trade_id),
            None,
            &format!(
                "trade:{trade_id}:rating-report:{}",
                now.and_utc().timestamp_micros()
            ),
            &json!({ "trade_id": trade_id, "outcome": outcome.as_str() }),
        )
        .await?;
    }
    transaction.commit().await?;
    Ok(())
}

fn already_closed() -> AppError {
    AppError::ConflictWithCode {
        message: "The report was already closed".to_string(),
        code: "report_closed".to_string(),
    }
}

/// Remove closed reports after their retention period. Open ones wait for a decision.
pub async fn cleanup(pool: &MySqlPool, now: NaiveDateTime) -> Result<u64, sqlx::Error> {
    reports::delete_closed_before(pool, now - Duration::days(CLOSED_RETENTION_DAYS)).await
}

pub fn spawn_worker(pool: MySqlPool) {
    tokio::spawn(async move {
        let mut interval =
            tokio::time::interval(std::time::Duration::from_secs(CLEANUP_INTERVAL_SECONDS));
        loop {
            interval.tick().await;
            match cleanup(&pool, Utc::now().naive_utc()).await {
                Ok(0) => {}
                Ok(removed) => tracing::debug!(removed, "Expired reports removed"),
                Err(error) => tracing::error!(%error, "Report cleanup failed"),
            }
        }
    });
}
