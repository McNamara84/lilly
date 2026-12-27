use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::header;
use axum::response::IntoResponse;

use super::AppState;
use crate::auth::middleware::AuthUser;
use crate::auth::oauth::random_urlsafe_token;
use crate::db::list_shares;
use crate::error::AppError;
use crate::models::list_shares::{
    ListShareResponse, ListSharesResponse, ListType, SharedListOwner, SharedListResponse,
    UpdateListShareRequest, is_share_token,
};
use crate::models::trade_matching::PageParams;

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(get_list_shares))
        .routes(utoipa_axum::routes!(update_list_share))
        .routes(utoipa_axum::routes!(get_shared_list))
}

#[utoipa::path(
    get,
    path = "/api/v1/me/list-shares",
    operation_id = "list_shares_get_list_shares",
    tag = "list-shares",
    summary = "Get list shares",
    description = "Return the caller's sharing settings for the wanted list and the trade list. Lists that were never shared are reported as disabled. Requires an active account.",
    security(("accessCookie" = [])),
    responses(
        (status = 200, description = "Successful operation", body = ListSharesResponse),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_list_shares(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Json<ListSharesResponse>, AppError> {
    let rows = list_shares::find_shares(&state.inner.pool, auth.user_id).await?;
    Ok(Json(rows.into()))
}

#[utoipa::path(
    put,
    path = "/api/v1/me/list-shares/{list_type}",
    operation_id = "list_shares_update_list_share",
    tag = "list-shares",
    summary = "Update list share",
    description = "Enable or disable the public link of one list and choose the published details. The link stays the same when sharing is disabled and enabled again. The list itself is not changed. Repeating a request is harmless. Requires an active account.",
    security(("accessCookie" = [])),
    params(("list_type" = ListType, Path, description = "list to share")),
    request_body = UpdateListShareRequest,
    responses(
        (status = 200, description = "Successful operation", body = ListShareResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 401, description = "Authentication required", body = crate::openapi::ApiError),
        (status = 403, description = "Operation forbidden", body = crate::openapi::ApiError),
        (status = 413, description = "Request too large", body = crate::openapi::ApiError),
        (status = 415, description = "Unsupported content type", body = crate::openapi::ApiError),
        (status = 422, description = "Invalid request shape", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn update_list_share(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(list_type): Path<ListType>,
    Json(body): Json<UpdateListShareRequest>,
) -> Result<Json<ListShareResponse>, AppError> {
    body.validate(list_type)
        .map_err(|message| AppError::BadRequest(message.to_string()))?;
    let pool = &state.inner.pool;
    list_shares::save_share(pool, auth.user_id, list_type, body, &random_urlsafe_token()).await?;
    let shares: ListSharesResponse = list_shares::find_shares(pool, auth.user_id).await?.into();
    Ok(Json(match list_type {
        ListType::Wanted => shares.wanted,
        ListType::Trade => shares.trade,
    }))
}

#[utoipa::path(
    get,
    path = "/api/v1/shared-lists/{token}",
    operation_id = "list_shares_get_shared_list",
    tag = "list-shares",
    summary = "Get shared list",
    description = "Browse a list through its public link without signing in. Only wanted or tradeable entries of active series are returned; entries reserved by an accepted trade are left out. Notes, photos, email addresses, copy numbers and internal entry ids are never included. Unknown, disabled and malformed links and links of inactive accounts return the same 404 response.",
    security(),
    params(("token" = String, Path, description = "secret part of the public link"), PageParams),
    responses(
        (status = 200, description = "Successful operation", body = SharedListResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_shared_list(
    State(state): State<AppState>,
    Path(token): Path<String>,
    Query(params): Query<PageParams>,
) -> Result<impl IntoResponse, AppError> {
    let not_found = || AppError::NotFound("Resource not found".to_string());
    if !is_share_token(&token) {
        return Err(not_found());
    }
    let pool = &state.inner.pool;
    let list = list_shares::find_shared_list(pool, &token)
        .await?
        .ok_or_else(not_found)?;
    let total = list_shares::count_shared_entries(pool, &list).await?;
    let data =
        list_shares::find_shared_entries(pool, &list, params.per_page(), params.offset()).await?;
    let response = SharedListResponse {
        list_type: list.list_type,
        owner: list
            .public_display_name
            .map(|display_name| SharedListOwner {
                id: list.user_id,
                display_name,
            }),
        show_edition: list.show_edition,
        show_condition: list.show_condition,
        data: data.into_iter().map(Into::into).collect(),
        page: params.page(),
        per_page: params.per_page(),
        total,
    };
    // Withdrawn lists must not survive in browser or proxy caches.
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(response)))
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::StatusCode;
    use serde_json::{Value, json};

    use super::*;
    use crate::services::transfer_tests::{Fixture, value};

    async fn call(
        fixture: &Fixture,
        user: Option<u32>,
        method: &str,
        uri: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let content_type = body.as_ref().map(|_| "application/json");
        let body = body.map_or_else(Body::empty, |body| Body::from(body.to_string()));
        let response = fixture
            .request(user, method, uri, body, false, content_type)
            .await;
        (response.status(), value(response).await)
    }

    async fn share(
        fixture: &Fixture,
        user: u32,
        list: &str,
        enabled: bool,
        show_edition: bool,
        show_condition: bool,
    ) -> Value {
        let (status, body) = call(
            fixture,
            Some(user),
            "PUT",
            &format!("/api/v1/me/list-shares/{list}"),
            Some(json!({
                "enabled": enabled,
                "show_edition": show_edition,
                "show_condition": show_condition
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    async fn open(fixture: &Fixture, token: &Value, query: &str) -> (StatusCode, Value) {
        let token = token.as_str().expect("enabled shares have a token");
        call(
            fixture,
            None,
            "GET",
            &format!("/api/v1/shared-lists/{token}{query}"),
            None,
        )
        .await
    }

    async fn insert_entry(
        fixture: &Fixture,
        user: u32,
        issue: u32,
        copy: u8,
        status: &str,
        edition_specified: bool,
    ) -> u32 {
        let id = sqlx::query("INSERT INTO collection_entries (user_id, issue_id, copy_number, status, condition_grade, edition_specified, notes) VALUES (?, ?, ?, ?, 'Z2', ?, 'PRIVATE-NOTE')")
            .bind(user).bind(issue).bind(copy).bind(status).bind(edition_specified)
            .execute(&fixture.state.inner.pool).await.unwrap().last_insert_id();
        u32::try_from(id).unwrap()
    }

    fn titles(body: &Value) -> Vec<&str> {
        body["data"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["title"].as_str().unwrap())
            .collect()
    }

    #[tokio::test]
    async fn lists_are_private_by_default_and_shared_independently() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        insert_entry(
            &fixture,
            fixture.owner,
            fixture.issues[0],
            1,
            "wanted",
            true,
        )
        .await;
        insert_entry(
            &fixture,
            fixture.owner,
            fixture.issues[1],
            1,
            "duplicate",
            true,
        )
        .await;
        insert_entry(&fixture, fixture.owner, fixture.issues[2], 1, "owned", true).await;
        insert_entry(
            &fixture,
            fixture.other,
            fixture.issues[3],
            1,
            "wanted",
            true,
        )
        .await;

        let uri = "/api/v1/me/list-shares";
        let (status, body) = call(&fixture, Some(fixture.owner), "GET", uri, None).await;
        assert_eq!(status, StatusCode::OK);
        for list in ["wanted", "trade"] {
            assert_eq!(body[list]["enabled"], false);
            assert_eq!(body[list]["token"], Value::Null);
        }

        let wanted = share(&fixture, fixture.owner, "wanted", true, false, false).await;
        let (_, body) = call(&fixture, Some(fixture.owner), "GET", uri, None).await;
        assert_eq!(body["wanted"], wanted);
        assert_eq!(body["trade"]["enabled"], false);
        let (status, list) = open(&fixture, &wanted["token"], "").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(list["list_type"], "wanted");
        assert_eq!(titles(&list), ["Transfer issue 1"]);

        let trade = share(&fixture, fixture.owner, "trade", true, false, false).await;
        assert_ne!(trade["token"], wanted["token"]);
        let (_, list) = open(&fixture, &trade["token"], "").await;
        assert_eq!(list["list_type"], "trade");
        assert_eq!(titles(&list), ["Transfer issue 2"]);

        // Another account neither sees nor changes these settings.
        let (_, body) = call(&fixture, Some(fixture.other), "GET", uri, None).await;
        assert_eq!(body["wanted"]["enabled"], false);
        share(&fixture, fixture.other, "wanted", false, false, false).await;
        assert_eq!(open(&fixture, &wanted["token"], "").await.0, StatusCode::OK);
        fixture.finish().await;
    }

    #[tokio::test]
    async fn disabling_hides_the_link_keeps_the_entries_and_restores_the_same_link() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        insert_entry(
            &fixture,
            fixture.owner,
            fixture.issues[0],
            1,
            "duplicate",
            true,
        )
        .await;
        let token =
            share(&fixture, fixture.owner, "trade", true, true, true).await["token"].clone();
        // Repeating the request keeps the link.
        let repeated = share(&fixture, fixture.owner, "trade", true, true, true).await;
        assert_eq!(repeated["token"], token);

        let disabled = share(&fixture, fixture.owner, "trade", false, true, true).await;
        assert_eq!(disabled["token"], Value::Null);
        let hidden = open(&fixture, &token, "").await;
        assert_eq!(hidden.0, StatusCode::NOT_FOUND);
        let unknown = open(&fixture, &json!("x".repeat(43)), "").await;
        let malformed = open(&fixture, &json!("1"), "").await;
        assert_eq!(hidden, unknown);
        assert_eq!(hidden, malformed);
        let entries: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM collection_entries WHERE user_id = ?")
                .bind(fixture.owner)
                .fetch_one(&fixture.state.inner.pool)
                .await
                .unwrap();
        assert_eq!(entries, 1);

        let enabled = share(&fixture, fixture.owner, "trade", true, true, true).await;
        assert_eq!(enabled["token"], token);
        assert_eq!(open(&fixture, &token, "").await.0, StatusCode::OK);
        fixture.finish().await;
    }

    #[tokio::test]
    async fn only_published_details_leave_the_server() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        // One copy of the main edition, three of the reprint, one of them of uncertain edition.
        let reprint = fixture.add_second_edition().await.issues[0];
        for (issue, copy, edition_specified) in [
            (fixture.issues[0], 1, true),
            (reprint, 1, true),
            (reprint, 2, true),
            (fixture.issues[0], 2, false),
        ] {
            insert_entry(
                &fixture,
                fixture.owner,
                issue,
                copy,
                "duplicate",
                edition_specified,
            )
            .await;
        }

        let token =
            share(&fixture, fixture.owner, "trade", true, false, false).await["token"].clone();
        let (_, list) = open(&fixture, &token, "").await;
        // Without the details, the copies cannot be told apart and form one row. Not even the
        // number of the reprint appears.
        assert_eq!(
            list,
            json!({
                "list_type": "trade", "owner": null,
                "show_edition": false, "show_condition": false,
                "data": [{
                    "issue_id": fixture.issues[0], "issue_number": 1,
                    "title": "Transfer issue 1", "series_name": fixture.slug,
                    "series_slug": fixture.slug, "cover_local_path": null,
                    "cover_edition": null, "issue_number_end": null, "edition": null,
                    "edition_specified": null,
                    "condition_grade": null, "copies": 4
                }],
                "page": 1, "per_page": 24, "total": 1
            })
        );

        share(&fixture, fixture.owner, "trade", true, true, false).await;
        let (_, list) = open(&fixture, &token, "").await;
        assert_eq!(list["total"], 3);
        let rows: Vec<_> = list["data"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| {
                (
                    row["issue_number"].as_u64().unwrap(),
                    row["edition"]["name"].as_str().unwrap(),
                    row["edition_specified"].as_bool().unwrap(),
                    row["copies"].as_u64().unwrap(),
                )
            })
            .collect();
        assert_eq!(
            rows,
            [
                (1, "1. Auflage", true, 1),
                (1, "1. Auflage", false, 1),
                (11, "2. Auflage", true, 2)
            ]
        );
        assert_eq!(list["data"][2]["condition_grade"], Value::Null);
        let (_, last_page) = open(&fixture, &token, "?page=3&per_page=1").await;
        assert_eq!(last_page["data"], json!([list["data"][2]]));
        assert_eq!(last_page["total"], 3);

        share(&fixture, fixture.owner, "trade", true, false, true).await;
        let (_, list) = open(&fixture, &token, "").await;
        assert_eq!(list["data"][0]["condition_grade"], "Z2");
        assert_eq!(list["data"][0]["edition"], Value::Null);

        // The owner's name follows the visibility of the profile.
        sqlx::query("UPDATE users SET profile_public = TRUE WHERE id = ?")
            .bind(fixture.owner)
            .execute(&fixture.state.inner.pool)
            .await
            .unwrap();
        let (_, list) = open(&fixture, &token, "").await;
        assert_eq!(
            list["owner"],
            json!({ "id": fixture.owner, "display_name": "Transfer owner" })
        );
        let text = list.to_string();
        for private in ["PRIVATE", "example.test", "entry_id", "copy_number"] {
            assert!(!text.contains(private), "{private}");
        }
        fixture.finish().await;
    }

    #[tokio::test]
    async fn status_changes_reservations_and_hidden_series_apply_immediately() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let offer = insert_entry(
            &fixture,
            fixture.owner,
            fixture.issues[0],
            1,
            "duplicate",
            true,
        )
        .await;
        let wish = insert_entry(
            &fixture,
            fixture.owner,
            fixture.issues[1],
            1,
            "wanted",
            true,
        )
        .await;
        let trade =
            share(&fixture, fixture.owner, "trade", true, false, false).await["token"].clone();
        let wanted =
            share(&fixture, fixture.owner, "wanted", true, false, false).await["token"].clone();
        let totals = async || {
            [
                open(&fixture, &trade, "").await.1["total"].clone(),
                open(&fixture, &wanted, "").await.1["total"].clone(),
            ]
        };
        assert_eq!(totals().await, [1, 1]);

        let (low, high) =
            crate::db::trade_matching::normalize_user_pair(fixture.owner, fixture.other).unwrap();
        let match_id = sqlx::query("INSERT INTO trade_matches (user_low_id, user_high_id, fingerprint) VALUES (?, ?, REPEAT('a', 64))")
            .bind(low).bind(high).execute(pool).await.unwrap().last_insert_id();
        let trade_id = sqlx::query("INSERT INTO trades (match_id, initiator_id, responder_id, status) VALUES (?, ?, ?, 'proposed')")
            .bind(match_id).bind(fixture.owner).bind(fixture.other)
            .execute(pool).await.unwrap().last_insert_id();
        sqlx::query("INSERT INTO trade_items (trade_id, offer_entry_id, wanted_entry_id, issue_id, offered_by_user_id, receiving_user_id, copy_number_snapshot, condition_grade_snapshot, edition_specified_snapshot, wanted_issue_id_snapshot, wanted_edition_specified_snapshot) VALUES (?, ?, NULL, ?, ?, ?, 1, 'Z2', TRUE, issue_id, TRUE), (?, NULL, ?, ?, ?, ?, 1, 'Z2', TRUE, issue_id, TRUE)")
            .bind(trade_id).bind(offer).bind(fixture.issues[0]).bind(fixture.owner).bind(fixture.other)
            .bind(trade_id).bind(wish).bind(fixture.issues[1]).bind(fixture.other).bind(fixture.owner)
            .execute(pool).await.unwrap();
        assert_eq!(totals().await, [1, 1], "a proposal reserves nothing");
        for (status, expected) in [("accepted", [0, 0]), ("cancelled", [1, 1])] {
            sqlx::query("UPDATE trades SET status = ? WHERE id = ?")
                .bind(status)
                .bind(trade_id)
                .execute(pool)
                .await
                .unwrap();
            assert_eq!(totals().await, expected, "{status}");
        }

        sqlx::query("UPDATE collection_entries SET status = 'owned' WHERE id = ?")
            .bind(offer)
            .execute(pool)
            .await
            .unwrap();
        assert_eq!(totals().await, [0, 1]);
        sqlx::query("UPDATE series SET active = FALSE WHERE id = ?")
            .bind(fixture.series)
            .execute(pool)
            .await
            .unwrap();
        assert_eq!(totals().await, [0, 0]);
        fixture.finish().await;
    }

    #[tokio::test]
    async fn accounts_awaiting_deletion_lose_their_links_until_recovery() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let pool = &fixture.state.inner.pool;
        let token =
            share(&fixture, fixture.owner, "wanted", true, false, false).await["token"].clone();
        assert_eq!(open(&fixture, &token, "").await.0, StatusCode::OK);
        for (state, expected) in [
            ("pending_deletion", StatusCode::NOT_FOUND),
            ("active", StatusCode::OK),
        ] {
            sqlx::query("UPDATE users SET account_state = ? WHERE id = ?")
                .bind(state)
                .bind(fixture.owner)
                .execute(pool)
                .await
                .unwrap();
            assert_eq!(open(&fixture, &token, "").await.0, expected, "{state}");
        }
        fixture.finish().await;
    }

    #[tokio::test]
    async fn responses_are_not_cached_and_invalid_requests_are_rejected() {
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let token =
            share(&fixture, fixture.owner, "wanted", true, false, false).await["token"].clone();
        let uri = format!("/api/v1/shared-lists/{}", token.as_str().unwrap());
        let response = fixture
            .request(None, "GET", &uri, Body::empty(), false, None)
            .await;
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");

        let settings = json!({ "enabled": true, "show_edition": false, "show_condition": false });
        let mut with_condition = settings.clone();
        with_condition["show_condition"] = json!(true);
        for (user, list, body, expected) in [
            (None, "wanted", &settings, StatusCode::UNAUTHORIZED),
            (
                Some(fixture.owner),
                "owned",
                &settings,
                StatusCode::BAD_REQUEST,
            ),
            (
                Some(fixture.owner),
                "wanted",
                &with_condition,
                StatusCode::BAD_REQUEST,
            ),
            (
                Some(fixture.owner),
                "wanted",
                &json!({}),
                StatusCode::UNPROCESSABLE_ENTITY,
            ),
        ] {
            let uri = format!("/api/v1/me/list-shares/{list}");
            let (status, _) = call(&fixture, user, "PUT", &uri, Some(body.clone())).await;
            assert_eq!(status, expected, "{list} {body}");
        }
        let (status, _) = call(&fixture, None, "GET", "/api/v1/me/list-shares", None).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        fixture.finish().await;
    }
}
