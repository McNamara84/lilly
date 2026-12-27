use sqlx::{MySqlConnection, MySqlPool};

use crate::models::issue_reviews::{CommentPageParams, IssueCommentRow, IssueRatingRow};

/// Deactivated accounts do not count. They return with all ratings if the deletion is cancelled.
pub async fn find_rating_summary(
    pool: &MySqlPool,
    issue_id: u32,
) -> Result<IssueRatingRow, sqlx::Error> {
    sqlx::query_as(
        "SELECT COUNT(*) AS rating_count, CAST(AVG(r.score) AS DOUBLE) AS average
         FROM issue_ratings r
         JOIN users u ON u.id = r.user_id AND u.account_state = 'active'
         WHERE r.issue_id = ?",
    )
    .bind(issue_id)
    .fetch_one(pool)
    .await
}

pub async fn find_score(
    pool: &MySqlPool,
    issue_id: u32,
    user_id: u32,
) -> Result<Option<u8>, sqlx::Error> {
    sqlx::query_scalar("SELECT score FROM issue_ratings WHERE issue_id = ? AND user_id = ?")
        .bind(issue_id)
        .bind(user_id)
        .fetch_optional(pool)
        .await
}

/// Create or replace the single rating of one member for one issue.
pub async fn save_rating(
    pool: &MySqlPool,
    issue_id: u32,
    user_id: u32,
    score: u8,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO issue_ratings (issue_id, user_id, score) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE score = VALUES(score)",
    )
    .bind(issue_id)
    .bind(user_id)
    .bind(score)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn delete_rating(
    pool: &MySqlPool,
    issue_id: u32,
    user_id: u32,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM issue_ratings WHERE issue_id = ? AND user_id = ?")
        .bind(issue_id)
        .bind(user_id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn count_comments(pool: &MySqlPool, issue_id: u32) -> Result<u32, sqlx::Error> {
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM issue_comments c
         JOIN users u ON u.id = c.user_id AND u.account_state = 'active'
         WHERE c.issue_id = ?",
    )
    .bind(issue_id)
    .fetch_one(pool)
    .await?;
    Ok(u32::try_from(count).unwrap_or(u32::MAX))
}

pub async fn find_comments(
    pool: &MySqlPool,
    issue_id: u32,
    params: &CommentPageParams,
) -> Result<Vec<IssueCommentRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT c.id, c.issue_id, c.user_id, c.content, c.created_at, c.edited_at,
                u.display_name, u.avatar_path IS NOT NULL AS has_avatar, u.profile_public
         FROM issue_comments c
         JOIN users u ON u.id = c.user_id AND u.account_state = 'active'
         WHERE c.issue_id = ?
         ORDER BY c.id DESC
         LIMIT ? OFFSET ?",
    )
    .bind(issue_id)
    .bind(params.per_page())
    .bind(params.offset())
    .fetch_all(pool)
    .await
}

/// A comment of the given author on an issue of an active series.
pub async fn find_own_comment(
    pool: &MySqlPool,
    comment_id: u32,
    user_id: u32,
) -> Result<Option<IssueCommentRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT c.id, c.issue_id, c.user_id, c.content, c.created_at, c.edited_at,
                u.display_name, u.avatar_path IS NOT NULL AS has_avatar, u.profile_public
         FROM issue_comments c
         JOIN users u ON u.id = c.user_id
         JOIN issues i ON i.id = c.issue_id
         JOIN series s ON s.id = i.series_id AND s.active = TRUE
         WHERE c.id = ? AND c.user_id = ?",
    )
    .bind(comment_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
}

pub async fn find_comment_id_by_client_id(
    pool: &MySqlPool,
    issue_id: u32,
    user_id: u32,
    client_comment_id: &str,
) -> Result<Option<u32>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT id FROM issue_comments
         WHERE user_id = ? AND client_comment_id = ? AND issue_id = ?",
    )
    .bind(user_id)
    .bind(client_comment_id)
    .bind(issue_id)
    .fetch_optional(pool)
    .await
}

pub async fn insert_comment(
    pool: &MySqlPool,
    issue_id: u32,
    user_id: u32,
    client_comment_id: &str,
    content: &str,
) -> Result<u32, sqlx::Error> {
    let result = sqlx::query(
        "INSERT INTO issue_comments (issue_id, user_id, client_comment_id, content)
         VALUES (?, ?, ?, ?)",
    )
    .bind(issue_id)
    .bind(user_id)
    .bind(client_comment_id)
    .bind(content)
    .execute(pool)
    .await?;
    #[allow(clippy::cast_possible_truncation)]
    Ok(result.last_insert_id() as u32)
}

/// Saving the same text again does not mark the comment as edited.
pub async fn update_comment(
    pool: &MySqlPool,
    comment_id: u32,
    user_id: u32,
    content: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE issue_comments SET content = ?, edited_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ? AND BINARY content <> BINARY ?",
    )
    .bind(content)
    .bind(comment_id)
    .bind(user_id)
    .bind(content)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn delete_own_comment(
    pool: &MySqlPool,
    comment_id: u32,
    user_id: u32,
) -> Result<bool, sqlx::Error> {
    let result = sqlx::query("DELETE FROM issue_comments WHERE id = ? AND user_id = ?")
        .bind(comment_id)
        .bind(user_id)
        .execute(pool)
        .await?;
    Ok(result.rows_affected() == 1)
}

pub async fn delete_any_comment(
    connection: &mut MySqlConnection,
    comment_id: u32,
) -> Result<bool, sqlx::Error> {
    let result = sqlx::query("DELETE FROM issue_comments WHERE id = ?")
        .bind(comment_id)
        .execute(connection)
        .await?;
    Ok(result.rows_affected() == 1)
}
