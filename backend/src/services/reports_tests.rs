//! Reports and their decisions through the complete HTTP stack with a database (CO-006, TA-008).

use axum::body::Body;
use axum::http::StatusCode;
use chrono::{Duration, Utc};
use serde_json::{Value, json};

use super::reports::{cleanup, validate_note};
use super::transfer_tests::{Fixture, value};
use crate::error::AppError;
use crate::models::reports::MAX_NOTE_CHARS;

const ADMIN_LIST: &str = "/api/v1/admin/reports";

async fn call(
    fixture: &Fixture,
    user: u32,
    method: &str,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let content_type = body.is_some().then_some("application/json");
    let body = body.map_or_else(Body::empty, |body| Body::from(body.to_string()));
    let response = fixture
        .request(Some(user), method, uri, body, false, content_type)
        .await;
    let status = response.status();
    if status == StatusCode::NO_CONTENT {
        return (status, Value::Null);
    }
    (status, value(response).await)
}

async fn execute(fixture: &Fixture, sql: &'static str, ids: &[u32]) {
    let mut query = sqlx::query(sql);
    for id in ids {
        query = query.bind(*id);
    }
    query.execute(&fixture.state.inner.pool).await.unwrap();
}

async fn number(fixture: &Fixture, sql: &'static str, id: u32) -> i64 {
    sqlx::query_scalar(sql)
        .bind(id)
        .fetch_one(&fixture.state.inner.pool)
        .await
        .unwrap()
}

async fn write_comment(fixture: &Fixture, author: u32, text: &str) -> u32 {
    write_comment_on(fixture, fixture.novels[0], author, text).await
}

async fn write_comment_on(fixture: &Fixture, novel: u32, author: u32, text: &str) -> u32 {
    let result = sqlx::query(
        "INSERT INTO novel_comments (novel_id, user_id, client_comment_id, content)
         VALUES (?, ?, UUID(), ?)",
    )
    .bind(novel)
    .bind(author)
    .bind(text)
    .execute(&fixture.state.inner.pool)
    .await
    .unwrap();
    u32::try_from(result.last_insert_id()).unwrap()
}

/// A completed trade between owner and other, in which other rated the owner.
async fn rated_trade(fixture: &Fixture) -> u32 {
    let pool = &fixture.state.inner.pool;
    let trade = sqlx::query(
        "INSERT INTO trades (initiator_id, responder_id, status, completed_at)
         VALUES (?, ?, 'completed', '2026-12-20 10:00:00')",
    )
    .bind(fixture.owner)
    .bind(fixture.other)
    .execute(pool)
    .await
    .unwrap()
    .last_insert_id();
    let trade = u32::try_from(trade).unwrap();
    execute(
        fixture,
        "INSERT INTO message_threads (trade_id) VALUES (?)",
        &[trade],
    )
    .await;
    let (status, body) = rate(fixture, fixture.other, trade, 1, 2).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    trade
}

async fn rate(
    fixture: &Fixture,
    user: u32,
    trade: u32,
    reliability: u8,
    condition: u8,
) -> (StatusCode, Value) {
    call(
        fixture,
        user,
        "PUT",
        &format!("/api/v1/me/trades/{trade}/rating"),
        Some(json!({ "reliability": reliability, "condition_accuracy": condition })),
    )
    .await
}

async fn report_comment(
    fixture: &Fixture,
    user: u32,
    comment: u32,
    body: Value,
) -> (StatusCode, Value) {
    let uri = format!("/api/v1/novel-comments/{comment}/reports");
    call(fixture, user, "POST", &uri, Some(body)).await
}

async fn report_rating(
    fixture: &Fixture,
    user: u32,
    trade: u32,
    body: Value,
) -> (StatusCode, Value) {
    let uri = format!("/api/v1/me/trades/{trade}/rating/reports");
    call(fixture, user, "POST", &uri, Some(body)).await
}

async fn decide(fixture: &Fixture, report: &Value, decision: &str) -> (StatusCode, Value) {
    let uri = format!("{ADMIN_LIST}/{report}/{decision}");
    call(fixture, fixture.admin, "POST", &uri, None).await
}

async fn open_reports(fixture: &Fixture) -> Value {
    let (status, body) = call(fixture, fixture.admin, "GET", ADMIN_LIST, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

async fn trade(fixture: &Fixture, user: u32, trade: u32) -> Value {
    let (status, body) = call(
        fixture,
        user,
        "GET",
        &format!("/api/v1/me/trades/{trade}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

#[test]
fn explanations_are_cleaned_and_limited() {
    assert_eq!(validate_note(None).unwrap(), None);
    assert_eq!(validate_note(Some(" \n ")).unwrap(), None);
    assert_eq!(
        validate_note(Some("  Zeile 1\r\nZeile\u{7} 2 ")).unwrap(),
        Some("Zeile 1\nZeile 2".to_string())
    );
    assert!(validate_note(Some(&"ä".repeat(MAX_NOTE_CHARS))).is_ok());
    assert!(validate_note(Some(&"ä".repeat(MAX_NOTE_CHARS + 1))).is_err());
}

#[tokio::test]
async fn members_report_only_visible_comments_of_others_and_once_at_a_time() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let comment = write_comment(&fixture, fixture.owner, "Reported text").await;
    let spam = || json!({ "reason": "spam" });

    let uri = format!("/api/v1/novel-comments/{comment}/reports");
    let anonymous = fixture
        .request(
            None,
            "POST",
            &uri,
            Body::from(spam().to_string()),
            false,
            Some("application/json"),
        )
        .await;
    assert_eq!(anonymous.status(), StatusCode::UNAUTHORIZED);
    let (status, body) = report_comment(&fixture, fixture.owner, comment, spam()).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "own_comment");
    let (status, _) = report_comment(&fixture, fixture.other, u32::MAX, spam()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // Reasons of the other kind do not fit either.
    for invalid in [
        json!({ "reason": "boring" }),
        json!({ "reason": "pressure" }),
        json!({ "note": "without a reason" }),
        json!({ "reason": "spam", "comment_id": 1 }),
    ] {
        let (status, _) = report_comment(&fixture, fixture.other, comment, invalid).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    }
    let long = json!({ "reason": "other", "note": "x".repeat(MAX_NOTE_CHARS + 1) });
    let (status, body) = report_comment(&fixture, fixture.other, comment, long).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["fields"]["note"].is_string());

    // Nobody can find out whether a hidden comment exists.
    for (hide, show, id) in [
        (
            "UPDATE users SET account_state = 'pending_deletion' WHERE id = ?",
            "UPDATE users SET account_state = 'active' WHERE id = ?",
            fixture.owner,
        ),
        (
            "UPDATE series SET active = FALSE WHERE id = (SELECT series_id FROM issues WHERE id = ?)",
            "UPDATE series SET active = TRUE WHERE id = (SELECT series_id FROM issues WHERE id = ?)",
            fixture.issues[0],
        ),
    ] {
        execute(&fixture, hide, &[id]).await;
        let (status, _) = report_comment(&fixture, fixture.other, comment, spam()).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        execute(&fixture, show, &[id]).await;
    }

    let (status, body) = report_comment(&fixture, fixture.other, comment, spam()).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let (status, body) = report_comment(&fixture, fixture.other, comment, spam()).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "already_reported");
    assert_eq!(open_reports(&fixture).await["total"], 1);
    fixture.finish().await;
}

#[tokio::test]
async fn administrators_see_grouped_reports_and_dismiss_them_together() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let markup = "<b>Reported</b> text";
    let comment = write_comment(&fixture, fixture.owner, markup).await;
    let first = json!({ "reason": "insult", "note": " <i>Seite 3</i> " });
    let (status, _) = report_comment(&fixture, fixture.other, comment, first).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    // The author changes the text between the two reports.
    let own = format!("/api/v1/me/novel-comments/{comment}");
    let edit = Some(json!({ "content": "Changed text" }));
    let (status, _) = call(&fixture, fixture.owner, "PUT", &own, edit).await;
    assert_eq!(status, StatusCode::OK);
    let second = json!({ "reason": "spoiler", "note": null });
    let (status, _) = report_comment(&fixture, fixture.admin, comment, second).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let list = open_reports(&fixture).await;
    assert_eq!(list["total"], 2);
    let entries = list["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 1, "{list}");
    let content = &entries[0]["content"];
    assert_eq!(content["kind"], "novel_comment");
    assert_eq!(content["novel_id"], fixture.novels[0]);
    assert_eq!(content["issue_id"], fixture.issues[0]);
    assert_eq!(content["text"], "Changed text");
    assert_eq!(content["hidden"], false);
    let reports = entries[0]["reports"].as_array().unwrap();
    assert_eq!(reports[0]["reason"], "insult");
    assert_eq!(reports[0]["note"], "<i>Seite 3</i>");
    assert_eq!(reports[0]["content_changed"], true);
    assert_eq!(reports[1]["reason"], "spoiler");
    assert_eq!(reports[1]["content_changed"], false);
    // Even administrators do not learn who sent a report.
    assert_eq!(reports[0].as_object().unwrap().len(), 5);

    // The comment stays visible, and its author learns nothing.
    let public = format!("/api/v1/novels/{}/comments", fixture.novels[0]);
    let (_, comments) = call(&fixture, fixture.owner, "GET", &public, None).await;
    assert_eq!(comments["data"][0]["content"], "Changed text");
    assert!(!comments.to_string().contains("report"));

    let (status, _) = decide(&fixture, &reports[1]["id"], "dismiss").await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let list = open_reports(&fixture).await;
    assert_eq!(list, json!({ "total": 0, "entries": [] }));
    for report in reports {
        for decision in ["dismiss", "remove-content"] {
            let (status, body) = decide(&fixture, &report["id"], decision).await;
            assert_eq!(status, StatusCode::CONFLICT);
            assert_eq!(body["code"], "report_closed");
        }
    }
    let kept = "SELECT COUNT(*) FROM content_reports
        WHERE closed_by = ? AND outcome = 'dismissed' AND note IS NULL AND closed_at IS NOT NULL";
    assert_eq!(number(&fixture, kept, fixture.admin).await, 2);
    let exists = "SELECT COUNT(*) FROM novel_comments WHERE id = ?";
    assert_eq!(number(&fixture, exists, comment).await, 1);

    // A closed report does not block a new one.
    let again = json!({ "reason": "spam" });
    let (status, _) = report_comment(&fixture, fixture.other, comment, again).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    fixture.finish().await;
}

#[tokio::test]
async fn reported_comments_link_to_the_main_edition_if_it_contains_the_novel() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let second = fixture.add_second_edition().await;
    for novel in [fixture.novels[2], second.own_novel] {
        let comment = write_comment_on(&fixture, novel, fixture.owner, "Reported text").await;
        let body = json!({ "reason": "spam" });
        let (status, _) = report_comment(&fixture, fixture.other, comment, body).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
    }
    let shown = async || {
        let list = open_reports(&fixture).await;
        assert_eq!(list["total"], 2);
        let entries = list["entries"].as_array().unwrap();
        assert_eq!(entries.len(), 2, "{list}");
        entries
            .iter()
            .map(|entry| entry["content"].clone())
            .collect::<Vec<_>>()
    };
    let contents = shown().await;
    assert_eq!(contents[0]["novel_title"], "Transfer issue 3");
    assert_eq!(contents[0]["issue_id"], fixture.issues[2]);
    assert_eq!(contents[0]["issue_number"], 3);
    assert_eq!(contents[1]["novel_title"], "Second only");
    assert_eq!(contents[1]["issue_id"], second.issues[2]);
    assert_eq!(contents[1]["hidden"], false);

    // Without the second edition only its own novel disappears, and the report stays open.
    fixture.set_edition_active(second.id, false).await;
    let contents = shown().await;
    assert_eq!(contents[0]["hidden"], false);
    assert_eq!(contents[1]["hidden"], true);
    assert_eq!(contents[1]["issue_id"], second.issues[2]);
    fixture.finish().await;
}

#[tokio::test]
async fn removing_a_comment_closes_its_reports_in_the_list_and_on_the_issue_page() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let exists = "SELECT COUNT(*) FROM novel_comments WHERE id = ?";
    let removed = "SELECT COUNT(*) FROM content_reports
        WHERE comment_id = ? AND outcome = 'removed' AND note IS NULL";
    for from_list in [true, false] {
        let comment = write_comment(&fixture, fixture.owner, "Reported text").await;
        let kept = write_comment(&fixture, fixture.owner, "Another text").await;
        for (user, id) in [
            (fixture.other, comment),
            (fixture.admin, comment),
            (fixture.other, kept),
        ] {
            let body = json!({ "reason": "illegal", "note": "Explanation" });
            let (status, _) = report_comment(&fixture, user, id, body).await;
            assert_eq!(status, StatusCode::NO_CONTENT);
        }
        if from_list {
            let list = open_reports(&fixture).await;
            let id = &list["entries"][0]["reports"][0]["id"];
            let (status, _) = decide(&fixture, id, "remove-content").await;
            assert_eq!(status, StatusCode::NO_CONTENT);
        } else {
            let uri = format!("/api/v1/admin/novel-comments/{comment}");
            let (status, _) = call(&fixture, fixture.admin, "DELETE", &uri, None).await;
            assert_eq!(status, StatusCode::NO_CONTENT);
        }
        assert_eq!(number(&fixture, exists, comment).await, 0);
        assert_eq!(number(&fixture, removed, comment).await, 2);
        // Reports about other comments stay open.
        let list = open_reports(&fixture).await;
        assert_eq!(list["total"], 1);
        assert_eq!(list["entries"][0]["content"]["comment_id"], kept);
        let id = &list["entries"][0]["reports"][0]["id"];
        assert_eq!(
            decide(&fixture, id, "dismiss").await.0,
            StatusCode::NO_CONTENT
        );
    }
    let (status, _) = decide(&fixture, &json!(u32::MAX), "dismiss").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    fixture.finish().await;
}

#[tokio::test]
async fn reports_stay_consistent_when_the_author_deletes_the_comment_or_the_account() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let deleted = write_comment(&fixture, fixture.owner, "Deleted text").await;
    let hidden = write_comment(&fixture, fixture.owner, "Hidden text").await;
    for comment in [deleted, hidden] {
        let (status, _) = report_comment(
            &fixture,
            fixture.other,
            comment,
            json!({ "reason": "spam" }),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
    }
    let own = format!("/api/v1/me/novel-comments/{deleted}");
    let (status, _) = call(&fixture, fixture.owner, "DELETE", &own, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    execute(
        &fixture,
        "UPDATE users SET account_state = 'pending_deletion' WHERE id = ?",
        &[fixture.owner],
    )
    .await;

    let list = open_reports(&fixture).await;
    let entries = list["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0]["content"]["text"], Value::Null);
    assert_eq!(entries[0]["reports"][0]["content_changed"], false);
    assert_eq!(entries[1]["content"]["text"], "Hidden text");
    assert_eq!(entries[1]["content"]["hidden"], true);
    let id = &entries[0]["reports"][0]["id"];
    let (status, body) = decide(&fixture, id, "remove-content").await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "reported_content_gone");
    let (status, _) = decide(&fixture, id, "dismiss").await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // The erased account leaves neither open nor closed reports about its comments.
    execute(&fixture, "DELETE FROM users WHERE id = ?", &[fixture.owner]).await;
    let left = "SELECT COUNT(*) FROM content_reports WHERE reporter_id = ?";
    assert_eq!(number(&fixture, left, fixture.other).await, 0);
    assert_eq!(open_reports(&fixture).await["total"], 0);
    fixture.finish().await;
}

#[tokio::test]
async fn only_the_rated_member_reports_a_rating_and_learns_the_outcome() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let id = rated_trade(&fixture).await;
    execute(
        &fixture,
        "INSERT INTO messages (thread_id, sender_id, client_message_id, content)
         SELECT id, ?, UUID(), 'PRIVATE message' FROM message_threads WHERE trade_id = ?",
        &[fixture.other, id],
    )
    .await;
    let body = || json!({ "reason": "retaliation", "note": "After a dispute" });
    let anonymous = fixture
        .request(
            None,
            "POST",
            &format!("/api/v1/me/trades/{id}/rating/reports"),
            Body::from(body().to_string()),
            false,
            Some("application/json"),
        )
        .await;
    assert_eq!(anonymous.status(), StatusCode::UNAUTHORIZED);
    // The rater has received nothing, and everybody else does not even see the trade.
    for user in [fixture.other, fixture.admin] {
        let (status, _) = report_rating(&fixture, user, id, body()).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
    let foreign_reason = json!({ "reason": "spoiler" });
    let (status, _) = report_rating(&fixture, fixture.owner, id, foreign_reason).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let long = json!({ "reason": "other", "note": "x".repeat(MAX_NOTE_CHARS + 1) });
    let (status, _) = report_rating(&fixture, fixture.owner, id, long).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    assert_eq!(
        trade(&fixture, fixture.owner, id).await["received_rating_report"],
        Value::Null
    );
    let (status, reported) = report_rating(&fixture, fixture.owner, id, body()).await;
    assert_eq!(status, StatusCode::OK, "{reported}");
    assert_eq!(reported["received_rating_report"], "open");
    assert_eq!(reported["received_rating"]["reliability"], 1);
    let (status, conflict) = report_rating(&fixture, fixture.owner, id, body()).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(conflict["code"], "already_reported");
    // The rater does not learn about the report.
    let seen = trade(&fixture, fixture.other, id).await;
    assert_eq!(seen["received_rating_report"], Value::Null);
    assert_eq!(seen["my_rating_removed"], false);

    let list = open_reports(&fixture).await;
    assert_eq!(list["total"], 1);
    let entry = &list["entries"][0];
    assert_eq!(entry["content"]["kind"], "trade_rating");
    assert_eq!(entry["content"]["trade_id"], id);
    assert_eq!(entry["content"]["trade_status"], "completed");
    assert_eq!(
        entry["content"]["trade_completed_at"],
        "2026-12-20T10:00:00"
    );
    assert_eq!(
        entry["content"]["scores"],
        json!({ "reliability": 1, "condition_accuracy": 2 })
    );
    assert_ne!(
        entry["content"]["rated_name"],
        entry["content"]["rater_name"]
    );
    assert_eq!(entry["reports"][0]["note"], "After a dispute");
    assert!(!list.to_string().contains("PRIVATE"));

    let report = &entry["reports"][0]["id"];
    let (status, _) = decide(&fixture, report, "dismiss").await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let after = trade(&fixture, fixture.owner, id).await;
    assert_eq!(after["received_rating_report"], "dismissed");
    assert_eq!(after["received_rating"]["reliability"], 1);
    let (_, notices) = call(
        &fixture,
        fixture.owner,
        "GET",
        "/api/v1/me/notifications",
        None,
    )
    .await;
    let notice = &notices["data"][0];
    assert_eq!(notice["kind"], "trade_rating_report_closed");
    assert_eq!(notice["trade_id"], id);
    assert_eq!(notice["actor_user_id"], Value::Null);
    assert_eq!(notice["payload"]["outcome"], "dismissed");
    // After a decision the member can report the rating again.
    let (status, again) = report_rating(&fixture, fixture.owner, id, body()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(again["received_rating_report"], "open");
    fixture.finish().await;
}

#[tokio::test]
async fn a_removed_rating_stops_counting_and_cannot_be_given_again() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let id = rated_trade(&fixture).await;
    let other_trade = rated_trade(&fixture).await;
    let (status, _) = rate(&fixture, fixture.other, other_trade, 5, 5).await;
    assert_eq!(status, StatusCode::OK);
    let before = trade(&fixture, fixture.other, id).await;
    assert_eq!(before["partner_rating_summary"]["count"], 2);
    assert_eq!(before["partner_rating_summary"]["reliability_average"], 3.0);

    let (status, _) =
        report_rating(&fixture, fixture.owner, id, json!({ "reason": "pressure" })).await;
    assert_eq!(status, StatusCode::OK);
    // Withdrawing and rating again does not avoid the check.
    let own = format!("/api/v1/me/trades/{id}/rating");
    let (status, _) = call(&fixture, fixture.other, "DELETE", &own, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let list = open_reports(&fixture).await;
    assert_eq!(list["entries"][0]["content"]["scores"], Value::Null);
    let report = list["entries"][0]["reports"][0]["id"].clone();
    let (status, body) = decide(&fixture, &report, "remove-content").await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "reported_content_gone");
    let (status, _) = rate(&fixture, fixture.other, id, 2, 1).await;
    assert_eq!(status, StatusCode::OK);
    let list = open_reports(&fixture).await;
    assert_eq!(list["entries"][0]["reports"][0]["content_changed"], true);

    let (status, _) = decide(&fixture, &report, "remove-content").await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let after = trade(&fixture, fixture.other, id).await;
    assert_eq!(after["my_rating"], Value::Null);
    assert_eq!(after["my_rating_removed"], true);
    assert_eq!(
        after["partner_rating_summary"],
        json!({ "count": 1, "reliability_average": 5.0, "condition_accuracy_average": 5.0 })
    );
    let (status, body) = rate(&fixture, fixture.other, id, 3, 3).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "trade_rating_removed");
    let received = trade(&fixture, fixture.owner, id).await;
    assert_eq!(received["received_rating"], Value::Null);
    assert_eq!(received["received_rating_report"], "removed");
    assert_eq!(received["my_rating_removed"], false);

    // Only this rating is blocked: the owner can still rate, and so can both in other trades.
    let (status, _) = rate(&fixture, fixture.owner, id, 4, 4).await;
    assert_eq!(status, StatusCode::OK);
    let (_, all) = call(
        &fixture,
        fixture.other,
        "GET",
        "/api/v1/me/trades?scope=closed",
        None,
    )
    .await;
    let removed = all["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|trade| (trade["id"].clone(), trade["my_rating_removed"].clone()))
        .collect::<Vec<_>>();
    assert!(removed.contains(&(json!(id), json!(true))));
    assert!(removed.contains(&(json!(other_trade), json!(false))));

    let audit: (u32, Option<u32>) = sqlx::query_as(
        "SELECT rated_user_id, removed_by FROM trade_rating_removals WHERE trade_id = ?",
    )
    .bind(id)
    .fetch_one(&fixture.state.inner.pool)
    .await
    .unwrap();
    assert_eq!(audit, (fixture.owner, Some(fixture.admin)));

    // Without any rating left the member counts as unrated.
    let (status, _) = report_rating(
        &fixture,
        fixture.owner,
        other_trade,
        json!({ "reason": "mistake" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let list = open_reports(&fixture).await;
    let report = &list["entries"][0]["reports"][0]["id"];
    assert_eq!(
        decide(&fixture, report, "remove-content").await.0,
        StatusCode::NO_CONTENT
    );
    let after = trade(&fixture, fixture.other, id).await;
    assert_eq!(
        after["partner_rating_summary"],
        json!({ "count": 0, "reliability_average": null, "condition_accuracy_average": null })
    );
    fixture.finish().await;
}

#[tokio::test]
async fn a_rating_cannot_slip_in_while_it_is_being_removed() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    for _ in 0..5 {
        let id = rated_trade(&fixture).await;
        let (status, _) = report_rating(
            &fixture,
            fixture.owner,
            id,
            json!({ "reason": "unrelated" }),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let list = open_reports(&fixture).await;
        let report = &list["entries"][0]["reports"][0]["id"];
        let (first, second, decision) = tokio::join!(
            rate(&fixture, fixture.other, id, 1, 1),
            rate(&fixture, fixture.other, id, 5, 1),
            decide(&fixture, report, "remove-content"),
        );
        assert_eq!(decision.0, StatusCode::NO_CONTENT);
        for (status, _) in [first, second] {
            assert!(matches!(status, StatusCode::OK | StatusCode::CONFLICT));
        }
        let left = "SELECT COUNT(*) FROM trade_ratings WHERE trade_id = ?";
        assert_eq!(number(&fixture, left, id).await, 0);
    }
    fixture.finish().await;
}

#[tokio::test]
async fn ratings_of_an_erased_account_can_still_be_reported_and_removed() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let id = rated_trade(&fixture).await;
    execute(&fixture, "DELETE FROM users WHERE id = ?", &[fixture.other]).await;
    let (status, reported) = report_rating(
        &fixture,
        fixture.owner,
        id,
        json!({ "reason": "retaliation" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{reported}");
    let list = open_reports(&fixture).await;
    let content = &list["entries"][0]["content"];
    assert_eq!(content["rater_name"], "Gelöschtes Konto");
    assert_eq!(content["scores"]["reliability"], 1);
    let report = &list["entries"][0]["reports"][0]["id"];
    let (status, _) = decide(&fixture, report, "remove-content").await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let after = trade(&fixture, fixture.owner, id).await;
    assert_eq!(after["received_rating"], Value::Null);
    assert_eq!(after["received_rating_report"], "removed");
    fixture.finish().await;
}

#[tokio::test]
async fn closed_reports_expire_while_open_ones_and_removed_ratings_stay() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let pool = &fixture.state.inner.pool;
    let id = rated_trade(&fixture).await;
    let comment = write_comment(&fixture, fixture.owner, "Reported text").await;
    let (status, _) =
        report_rating(&fixture, fixture.owner, id, json!({ "reason": "other" })).await;
    assert_eq!(status, StatusCode::OK);
    let list = open_reports(&fixture).await;
    let report = &list["entries"][0]["reports"][0]["id"];
    assert_eq!(
        decide(&fixture, report, "remove-content").await.0,
        StatusCode::NO_CONTENT
    );
    let (status, _) = report_comment(
        &fixture,
        fixture.other,
        comment,
        json!({ "reason": "other" }),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let now = Utc::now().naive_utc();
    assert_eq!(cleanup(pool, now + Duration::days(179)).await.unwrap(), 0);
    assert_eq!(cleanup(pool, now + Duration::days(181)).await.unwrap(), 1);
    assert_eq!(open_reports(&fixture).await["total"], 1);
    let after = trade(&fixture, fixture.owner, id).await;
    assert_eq!(after["received_rating_report"], "removed");
    let (status, _) = rate(&fixture, fixture.other, id, 3, 3).await;
    assert_eq!(status, StatusCode::CONFLICT);
    fixture.finish().await;
}

#[tokio::test]
async fn both_kinds_of_reports_share_one_limit_per_account() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let limit = fixture.state.inner.request_security.clone();
    let mut accepted = 0;
    while limit
        .enforce_user(super::rate_limit::RateLimitPolicy::Report, fixture.owner)
        .await
        .is_ok()
    {
        accepted += 1;
    }
    assert_eq!(accepted, 10);
    let reason = || json!({ "reason": "other" });
    let (status, _) = report_comment(&fixture, fixture.owner, 1, reason()).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    let (status, _) = report_rating(&fixture, fixture.owner, 1, reason()).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    // Other accounts are not affected.
    let (status, _) = report_comment(&fixture, fixture.other, u32::MAX, reason()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    fixture.finish().await;
}

#[tokio::test]
async fn erased_reporters_take_their_reports_along_and_administrators_do_not() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let id = rated_trade(&fixture).await;
    let comment = write_comment(&fixture, fixture.owner, "Reported text").await;
    let (status, _) = report_comment(
        &fixture,
        fixture.other,
        comment,
        json!({ "reason": "spam", "note": "Private explanation" }),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = report_rating(
        &fixture,
        fixture.owner,
        id,
        json!({ "reason": "unrelated" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let list = open_reports(&fixture).await;
    let report = &list["entries"][1]["reports"][0]["id"];
    assert_eq!(
        decide(&fixture, report, "remove-content").await.0,
        StatusCode::NO_CONTENT
    );
    for user in [fixture.other, fixture.admin] {
        execute(&fixture, "DELETE FROM users WHERE id = ?", &[user]).await;
    }
    let by = "SELECT COUNT(*) FROM content_reports WHERE reporter_id = ?";
    assert_eq!(number(&fixture, by, fixture.other).await, 0);
    let decided = "SELECT COUNT(*) FROM content_reports
        WHERE reporter_id = ? AND outcome = 'removed' AND closed_by IS NULL";
    assert_eq!(number(&fixture, decided, fixture.owner).await, 1);
    let blocked = "SELECT COUNT(*) FROM trade_rating_removals
        WHERE rated_user_id = ? AND removed_by IS NULL";
    assert_eq!(number(&fixture, blocked, fixture.owner).await, 1);
    fixture.finish().await;
}

#[tokio::test]
async fn every_reason_reaches_the_administrators() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let comment_reasons = [
        "insult",
        "spam",
        "personal_data",
        "illegal",
        "spoiler",
        "other",
    ];
    let rating_reasons = ["unrelated", "retaliation", "pressure", "mistake", "other"];
    for reason in comment_reasons {
        let comment = write_comment(&fixture, fixture.owner, reason).await;
        let body = json!({ "reason": reason });
        let (status, _) = report_comment(&fixture, fixture.other, comment, body).await;
        assert_eq!(status, StatusCode::NO_CONTENT, "{reason}");
    }
    for reason in rating_reasons {
        let id = rated_trade(&fixture).await;
        let body = json!({ "reason": reason });
        let (status, _) = report_rating(&fixture, fixture.owner, id, body).await;
        assert_eq!(status, StatusCode::OK, "{reason}");
    }
    let list = open_reports(&fixture).await;
    let listed = list["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry["reports"][0]["reason"].as_str().unwrap())
        .collect::<Vec<_>>();
    assert_eq!(listed, [&comment_reasons[..], &rating_reasons[..]].concat());
    fixture.finish().await;
}

#[tokio::test]
async fn the_first_of_two_decisions_counts() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let comment = write_comment(&fixture, fixture.owner, "Reported text").await;
    let body = json!({ "reason": "spam" });
    let (status, _) = report_comment(&fixture, fixture.other, comment, body).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let list = open_reports(&fixture).await;
    let report = &list["entries"][0]["reports"][0]["id"];

    // Another administrator keeps the comment, but has not finished when the removal starts.
    let mut first = fixture.state.inner.pool.begin().await.unwrap();
    sqlx::query(
        "UPDATE content_reports SET outcome = 'dismissed', closed_at = UTC_TIMESTAMP(6)
         WHERE comment_id = ?",
    )
    .bind(comment)
    .execute(&mut *first)
    .await
    .unwrap();
    let ((status, body), ()) = tokio::join!(decide(&fixture, report, "remove-content"), async {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        first.commit().await.unwrap();
    });
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "report_closed");
    let kept = "SELECT COUNT(*) FROM novel_comments WHERE id = ?";
    assert_eq!(number(&fixture, kept, comment).await, 1);
    fixture.finish().await;
}

#[tokio::test]
async fn the_worker_removes_expired_reports() {
    let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
    let fixture = Fixture::new().await;
    let comment = write_comment(&fixture, fixture.owner, "Reported text").await;
    let body = json!({ "reason": "spam" });
    let (status, _) = report_comment(&fixture, fixture.other, comment, body).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    execute(
        &fixture,
        "UPDATE content_reports SET outcome = 'dismissed',
             closed_at = UTC_TIMESTAMP(6) - INTERVAL 181 DAY
         WHERE comment_id = ?",
        &[comment],
    )
    .await;
    super::reports::spawn_worker(fixture.state.inner.pool.clone());
    let left = "SELECT COUNT(*) FROM content_reports WHERE comment_id = ?";
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        while number(&fixture, left, comment).await > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("The first cleanup starts immediately");
    fixture.finish().await;
}

#[tokio::test]
async fn database_failures_are_not_mistaken_for_an_open_report() {
    let pool = sqlx::MySqlPool::connect_lazy("mysql://localhost/unused").unwrap();
    pool.close().await;
    let request = serde_json::from_value(json!({ "reason": "other" })).unwrap();
    let error = super::reports::report_received_rating(&pool, 1, 1, &request)
        .await
        .unwrap_err();
    assert!(!matches!(error, AppError::ConflictWithCode { .. }));
}
