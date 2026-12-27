//! Ratings and comments on novels, shared by all editions (SV-012). The rules are documented in
//! docs/community.md.
//!
//! Everything a member writes belongs to the caller of the request. Only the separate admin
//! operation can remove a comment of someone else, and nobody can change one.

use chrono::Utc;
use sqlx::MySqlPool;

use crate::db::{novel_reviews, novels, reports};
use crate::error::AppError;
use crate::models::novel_reviews::{
    CommentPageParams, CreateCommentRequest, NovelCommentResponse, NovelRatingResponse,
    PaginatedCommentsResponse, RateNovelRequest, UpdateCommentRequest,
};
use crate::models::reports::Outcome;
use crate::services::transaction_retry::retry_transaction;

pub async fn get_rating(
    pool: &MySqlPool,
    novel_id: u32,
    viewer_id: Option<u32>,
) -> Result<NovelRatingResponse, AppError> {
    require_visible_novel(pool, novel_id).await?;
    let summary = novel_reviews::find_rating_summary(pool, novel_id).await?;
    let my_score = match viewer_id {
        Some(viewer_id) => novel_reviews::find_score(pool, novel_id, viewer_id).await?,
        None => None,
    };
    Ok(NovelRatingResponse::new(novel_id, &summary, my_score))
}

pub async fn rate_novel(
    pool: &MySqlPool,
    user_id: u32,
    novel_id: u32,
    rating: RateNovelRequest,
) -> Result<NovelRatingResponse, AppError> {
    let score = rating
        .validate()
        .map_err(|fields| AppError::Validation { fields })?;
    require_visible_novel(pool, novel_id).await?;
    novel_reviews::save_rating(pool, novel_id, user_id, score).await?;
    get_rating(pool, novel_id, Some(user_id)).await
}

/// Remove the caller's own rating. Repeating the request is harmless.
pub async fn withdraw_rating(
    pool: &MySqlPool,
    user_id: u32,
    novel_id: u32,
) -> Result<NovelRatingResponse, AppError> {
    require_visible_novel(pool, novel_id).await?;
    novel_reviews::delete_rating(pool, novel_id, user_id).await?;
    get_rating(pool, novel_id, Some(user_id)).await
}

pub async fn list_comments(
    pool: &MySqlPool,
    novel_id: u32,
    viewer_id: Option<u32>,
    params: &CommentPageParams,
) -> Result<PaginatedCommentsResponse, AppError> {
    require_visible_novel(pool, novel_id).await?;
    let total = novel_reviews::count_comments(pool, novel_id).await?;
    let data = novel_reviews::find_comments(pool, novel_id, params)
        .await?
        .into_iter()
        .map(|row| NovelCommentResponse::new(row, viewer_id))
        .collect();
    Ok(PaginatedCommentsResponse {
        data,
        page: params.page(),
        per_page: params.per_page(),
        total,
    })
}

/// Create a comment. The second value is `false` when a repeated request found the existing one.
pub async fn create_comment(
    pool: &MySqlPool,
    user_id: u32,
    novel_id: u32,
    request: &CreateCommentRequest,
) -> Result<(NovelCommentResponse, bool), AppError> {
    let content = request
        .validate()
        .map_err(|fields| AppError::Validation { fields })?;
    require_visible_novel(pool, novel_id).await?;
    let key = &request.client_comment_id;
    let (comment_id, created) =
        match novel_reviews::insert_comment(pool, novel_id, user_id, key, content).await {
            Ok(comment_id) => (comment_id, true),
            Err(sqlx::Error::Database(error))
                if error.kind() == sqlx::error::ErrorKind::UniqueViolation =>
            {
                let existing =
                    novel_reviews::find_comment_id_by_client_id(pool, novel_id, user_id, key)
                        .await?
                        .ok_or_else(|| AppError::ConflictWithCode {
                            message: "client_comment_id was already used for another novel"
                                .to_string(),
                            code: "comment_key_reused".to_string(),
                        })?;
                (existing, false)
            }
            Err(error) => return Err(error.into()),
        };
    Ok((own_comment(pool, user_id, comment_id).await?, created))
}

pub async fn update_comment(
    pool: &MySqlPool,
    user_id: u32,
    comment_id: u32,
    request: &UpdateCommentRequest,
) -> Result<NovelCommentResponse, AppError> {
    let content = request
        .validate()
        .map_err(|fields| AppError::Validation { fields })?;
    own_comment(pool, user_id, comment_id).await?;
    novel_reviews::update_comment(pool, comment_id, user_id, content).await?;
    own_comment(pool, user_id, comment_id).await
}

/// Authors can always remove their text, even while the series is hidden.
pub async fn delete_comment(
    pool: &MySqlPool,
    user_id: u32,
    comment_id: u32,
) -> Result<(), AppError> {
    if novel_reviews::delete_own_comment(pool, comment_id, user_id).await? {
        Ok(())
    } else {
        Err(comment_not_found())
    }
}

/// Moderation: remove a comment of any member and close the open reports about it. The caller must
/// have checked the admin role.
pub async fn moderate_comment(
    pool: &MySqlPool,
    admin_id: u32,
    comment_id: u32,
) -> Result<(), AppError> {
    retry_transaction("remove comment", || async {
        let mut transaction = pool.begin().await?;
        if !novel_reviews::delete_any_comment(&mut transaction, comment_id).await? {
            return Err(comment_not_found());
        }
        reports::close_open(
            &mut transaction,
            reports::Subject::Comment { comment_id },
            Outcome::Removed,
            admin_id,
            Utc::now().naive_utc(),
        )
        .await?;
        transaction.commit().await?;
        Ok(())
    })
    .await?;
    tracing::info!(admin_id, comment_id, "Comment removed by an admin");
    Ok(())
}

async fn own_comment(
    pool: &MySqlPool,
    user_id: u32,
    comment_id: u32,
) -> Result<NovelCommentResponse, AppError> {
    novel_reviews::find_own_comment(pool, comment_id, user_id)
        .await?
        .map(|row| NovelCommentResponse::new(row, Some(user_id)))
        .ok_or_else(comment_not_found)
}

async fn require_visible_novel(pool: &MySqlPool, novel_id: u32) -> Result<(), AppError> {
    if novels::is_visible(pool, novel_id).await? {
        Ok(())
    } else {
        Err(AppError::NotFound(format!("Novel {novel_id} not found")))
    }
}

fn comment_not_found() -> AppError {
    AppError::NotFound("Comment not found".to_string())
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::{StatusCode, header};
    use serde_json::{Value, json};

    use crate::services::transfer_tests::{Fixture, value};

    async fn call(
        fixture: &Fixture,
        user: Option<u32>,
        method: &str,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let content_type = body.is_some().then_some("application/json");
        let body = body.map_or_else(Body::empty, |body| Body::from(body.to_string()));
        let response = fixture
            .request(user, method, uri, body, false, content_type)
            .await;
        let status = response.status();
        if method == "GET" && status == StatusCode::OK {
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        }
        if status == StatusCode::NO_CONTENT {
            return (status, Value::Null);
        }
        (status, value(response).await)
    }

    fn comment(key: u32, content: &str) -> Value {
        json!({
            "client_comment_id": format!("00000000-0000-4000-8000-{key:012}"),
            "content": content
        })
    }

    async fn update_user(fixture: &Fixture, user: u32, sql: &'static str) {
        sqlx::query(sql)
            .bind(user)
            .execute(&fixture.state.inner.pool)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn each_member_has_one_rating_that_can_be_changed_and_withdrawn() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let novel = fixture.novels[0];
        let public = format!("/api/v1/novels/{novel}/rating");
        let own = format!("/api/v1/me/novel-ratings/{novel}");
        let score = |score: u8| Some(json!({ "score": score }));

        let (status, empty) = call(&fixture, None, "GET", &public, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            empty,
            json!({ "novel_id": novel, "count": 0, "average": null, "my_score": null })
        );

        for (user, stars) in [
            (fixture.owner, 1),
            (fixture.owner, 4),
            (fixture.other, 5),
            (fixture.admin, 4),
        ] {
            let (status, saved) = call(&fixture, Some(user), "PUT", &own, score(stars)).await;
            assert_eq!(status, StatusCode::OK, "{saved}");
            assert_eq!(saved["my_score"], stars);
        }
        let (_, visitor) = call(&fixture, None, "GET", &public, None).await;
        assert_eq!(
            visitor,
            json!({ "novel_id": novel, "count": 3, "average": 4.3, "my_score": null })
        );

        // Deactivated accounts do not count, and their rating returns with them.
        update_user(
            &fixture,
            fixture.other,
            "UPDATE users SET account_state = 'pending_deletion' WHERE id = ?",
        )
        .await;
        let (_, reduced) = call(&fixture, None, "GET", &public, None).await;
        assert_eq!(
            (&reduced["count"], &reduced["average"]),
            (&json!(2), &json!(4.0))
        );
        update_user(
            &fixture,
            fixture.other,
            "UPDATE users SET account_state = 'active' WHERE id = ?",
        )
        .await;

        for _ in 0..2 {
            let (status, left) = call(&fixture, Some(fixture.owner), "DELETE", &own, None).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(
                left,
                json!({ "novel_id": novel, "count": 2, "average": 4.5, "my_score": null })
            );
        }
        // Ratings belong to one novel.
        let elsewhere = format!("/api/v1/novels/{}/rating", fixture.novels[1]);
        let (_, elsewhere) = call(&fixture, None, "GET", &elsewhere, None).await;
        assert_eq!(elsewhere["count"], 0);
        fixture.finish().await;
    }

    #[tokio::test]
    async fn every_edition_of_a_novel_shares_its_ratings_and_comments() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let second = fixture.add_second_edition().await;
        let original = fixture.novels_of_issue(fixture.issues[0]).await;
        assert_eq!(original, fixture.novels_of_issue(second.issues[0]).await);
        let double = fixture.novels_of_issue(second.issues[1]).await;
        assert_eq!(double, fixture.novels[1..3]);

        // The novels of the double issue keep separate ratings and comments.
        for (key, (novel, score)) in (1..).zip([(double[0], 2), (double[1], 5)]) {
            let own = format!("/api/v1/me/novel-ratings/{novel}");
            let body = Some(json!({ "score": score }));
            let (status, _) = call(&fixture, Some(fixture.owner), "PUT", &own, body).await;
            assert_eq!(status, StatusCode::OK);
            let list = format!("/api/v1/novels/{novel}/comments");
            let body = Some(comment(key, &format!("{score} Sterne")));
            let (status, _) = call(&fixture, Some(fixture.owner), "POST", &list, body).await;
            assert_eq!(status, StatusCode::CREATED);
        }
        // Whoever opens the original issue finds the same.
        for (issue, score) in [(fixture.issues[1], 2), (fixture.issues[2], 5)] {
            let novel = fixture.novels_of_issue(issue).await[0];
            let uri = format!("/api/v1/novels/{novel}/rating");
            let (_, rating) = call(&fixture, Some(fixture.owner), "GET", &uri, None).await;
            assert_eq!(rating["my_score"], score);
            assert_eq!(rating["average"], f64::from(score));
            let uri = format!("/api/v1/novels/{novel}/comments");
            let (_, comments) = call(&fixture, None, "GET", &uri, None).await;
            assert_eq!(comments["total"], 1);
            assert_eq!(
                comments["data"][0]["content"],
                format!("{score} Sterne").as_str()
            );
        }

        // A hidden edition hides only the novels that appear nowhere else.
        let uri = |novel: u32| format!("/api/v1/novels/{novel}/comments");
        for (active, expected) in [(true, StatusCode::OK), (false, StatusCode::NOT_FOUND)] {
            fixture.set_edition_active(second.id, active).await;
            let (status, _) = call(&fixture, None, "GET", &uri(second.own_novel), None).await;
            assert_eq!(status, expected);
            let (status, _) = call(&fixture, None, "GET", &uri(double[0]), None).await;
            assert_eq!(status, StatusCode::OK);
        }
        fixture.finish().await;
    }

    #[tokio::test]
    async fn comments_are_plain_text_and_name_only_public_profiles() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let uri = format!("/api/v1/novels/{}/comments", fixture.novels[0]);
        let markup = "<script>alert('x')</script> & <b>fett</b>";

        let (status, first) = call(
            &fixture,
            Some(fixture.owner),
            "POST",
            &uri,
            Some(comment(1, &format!("  {markup}\n"))),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{first}");
        assert_eq!(first["content"], markup);
        assert_eq!(first["is_mine"], true);
        assert_eq!(first["edited_at"], Value::Null);

        // A repeated request returns the stored comment, also with another text.
        let (status, repeated) = call(
            &fixture,
            Some(fixture.owner),
            "POST",
            &uri,
            Some(comment(1, "Zweiter Versuch")),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(repeated, first);
        let elsewhere = format!("/api/v1/novels/{}/comments", fixture.novels[1]);
        let (status, reused) = call(
            &fixture,
            Some(fixture.owner),
            "POST",
            &elsewhere,
            Some(comment(1, "Anderes Heft")),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(reused["code"], "comment_key_reused");

        // Keys are chosen per member, so the same one works for someone else.
        let (status, _) = call(
            &fixture,
            Some(fixture.other),
            "POST",
            &uri,
            Some(comment(1, "Öffentlich")),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        update_user(
            &fixture,
            fixture.other,
            "UPDATE users SET profile_public = TRUE WHERE id = ?",
        )
        .await;

        let (_, visitor) = call(&fixture, None, "GET", &uri, None).await;
        assert_eq!(visitor["total"], 2);
        assert_eq!(visitor["data"][0]["content"], "Öffentlich");
        assert_eq!(
            visitor["data"][0]["author"],
            json!({ "id": fixture.other, "display_name": "Transfer other", "avatar_url": null })
        );
        assert_eq!(visitor["data"][1]["author"], Value::Null);
        assert_eq!(visitor["data"][1]["is_mine"], false);
        assert!(!visitor.to_string().contains("Transfer owner"));
        assert!(!visitor.to_string().contains("PRIVATE-"));

        let page = format!("{uri}?page=2&per_page=1");
        let (_, page) = call(&fixture, Some(fixture.owner), "GET", &page, None).await;
        assert_eq!(page["data"].as_array().unwrap().len(), 1);
        assert_eq!(page["data"][0]["id"], first["id"]);
        assert_eq!(page["data"][0]["is_mine"], true);

        // A private profile and a deactivated account take effect with the next request.
        update_user(
            &fixture,
            fixture.other,
            "UPDATE users SET profile_public = FALSE WHERE id = ?",
        )
        .await;
        let (_, hidden) = call(&fixture, None, "GET", &uri, None).await;
        assert_eq!(hidden["data"][0]["author"], Value::Null);
        update_user(
            &fixture,
            fixture.other,
            "UPDATE users SET account_state = 'pending_deletion' WHERE id = ?",
        )
        .await;
        let (_, deactivated) = call(&fixture, None, "GET", &uri, None).await;
        assert_eq!(deactivated["total"], 1);
        assert_eq!(deactivated["data"][0]["id"], first["id"]);
        fixture.finish().await;
    }

    #[tokio::test]
    async fn only_authors_edit_comments_and_only_admins_remove_foreign_ones() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let list = format!("/api/v1/novels/{}/comments", fixture.novels[0]);
        let mut ids = Vec::new();
        for key in 1..=2 {
            let (_, created) = call(
                &fixture,
                Some(fixture.owner),
                "POST",
                &list,
                Some(comment(key, "Spannend")),
            )
            .await;
            ids.push(created["id"].as_u64().unwrap());
        }
        let own = format!("/api/v1/me/novel-comments/{}", ids[0]);
        let moderated = format!("/api/v1/admin/novel-comments/{}", ids[1]);
        let text = |content: &str| Some(json!({ "content": content }));

        // Neither another member nor an admin can change the text or use the member's operation.
        for user in [fixture.other, fixture.admin] {
            let (status, _) = call(&fixture, Some(user), "PUT", &own, text("Fremd")).await;
            assert_eq!(status, StatusCode::NOT_FOUND);
            let (status, _) = call(&fixture, Some(user), "DELETE", &own, None).await;
            assert_eq!(status, StatusCode::NOT_FOUND);
        }
        let (status, unchanged) = call(
            &fixture,
            Some(fixture.owner),
            "PUT",
            &own,
            text(" Spannend "),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(unchanged["edited_at"], Value::Null);
        let (_, edited) = call(&fixture, Some(fixture.owner), "PUT", &own, text("spannend")).await;
        assert_eq!(edited["content"], "spannend");
        assert!(edited["edited_at"].is_string());

        for user in [fixture.owner, fixture.other] {
            let (status, _) = call(&fixture, Some(user), "DELETE", &moderated, None).await;
            assert_eq!(status, StatusCode::FORBIDDEN);
        }
        for expected in [StatusCode::NO_CONTENT, StatusCode::NOT_FOUND] {
            let (status, _) = call(&fixture, Some(fixture.admin), "DELETE", &moderated, None).await;
            assert_eq!(status, expected);
        }
        let (_, left) = call(&fixture, None, "GET", &list, None).await;
        assert_eq!(left["total"], 1);
        assert_eq!(left["data"][0]["content"], "spannend");
        for expected in [StatusCode::NO_CONTENT, StatusCode::NOT_FOUND] {
            let (status, _) = call(&fixture, Some(fixture.owner), "DELETE", &own, None).await;
            assert_eq!(status, expected);
        }
        fixture.finish().await;
    }

    #[tokio::test]
    async fn visitors_invalid_values_and_hidden_series_are_rejected() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let novel = fixture.novels[0];
        let rating = format!("/api/v1/me/novel-ratings/{novel}");
        let comments = format!("/api/v1/novels/{novel}/comments");
        let owner = Some(fixture.owner);

        for (method, uri, body) in [
            ("PUT", rating.as_str(), Some(json!({ "score": 3 }))),
            ("DELETE", rating.as_str(), None),
            ("POST", comments.as_str(), Some(comment(1, "Hallo"))),
        ] {
            let (status, _) = call(&fixture, None, method, uri, body).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{method} {uri}");
        }
        for score in [0, 6] {
            let body = Some(json!({ "score": score }));
            let (status, body) = call(&fixture, owner, "PUT", &rating, body).await;
            assert_eq!(status, StatusCode::BAD_REQUEST);
            assert!(body["fields"]["score"].is_string());
        }
        for content in [String::from("   "), "x".repeat(2_001)] {
            let (status, body) = call(
                &fixture,
                owner,
                "POST",
                &comments,
                Some(comment(1, &content)),
            )
            .await;
            assert_eq!(status, StatusCode::BAD_REQUEST);
            assert!(body["fields"]["content"].is_string());
        }

        let (_, created) = call(
            &fixture,
            owner,
            "POST",
            &comments,
            Some(comment(1, "Hallo")),
        )
        .await;
        let own = format!("/api/v1/me/novel-comments/{}", created["id"]);
        sqlx::query("UPDATE series SET active = FALSE WHERE id = ?")
            .bind(fixture.series)
            .execute(&fixture.state.inner.pool)
            .await
            .unwrap();
        let public_rating = format!("/api/v1/novels/{novel}/rating");
        for (method, uri, body) in [
            ("GET", comments.as_str(), None),
            ("GET", public_rating.as_str(), None),
            ("POST", comments.as_str(), Some(comment(2, "Zu spät"))),
            ("PUT", rating.as_str(), Some(json!({ "score": 3 }))),
            ("DELETE", rating.as_str(), None),
            ("PUT", own.as_str(), Some(json!({ "content": "Neu" }))),
        ] {
            let (status, _) = call(&fixture, owner, method, uri, body).await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{method} {uri}");
        }
        // Removing the own text stays possible.
        let (status, _) = call(&fixture, owner, "DELETE", &own, None).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        fixture.finish().await;
    }
}
