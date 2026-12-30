use axum::Json;
#[cfg(test)]
use axum::Router;
use axum::extract::{Path, Query, State};
use serde::{Deserialize, Serialize};

use super::AppState;
use crate::db::{editions, issues, series};
use crate::error::AppError;
use crate::models::series::{IssueDetailResponse, IssueResponse, SeriesResponse};

#[cfg(test)]
#[allow(dead_code)]
pub fn router() -> Router<AppState> {
    openapi_router().into()
}

pub fn openapi_router() -> utoipa_axum::router::OpenApiRouter<AppState> {
    utoipa_axum::router::OpenApiRouter::new()
        .routes(utoipa_axum::routes!(list_series))
        .routes(utoipa_axum::routes!(list_series_issues))
        .routes(utoipa_axum::routes!(get_issue))
}

#[derive(Debug, Deserialize, utoipa::ToSchema, utoipa::IntoParams)]
#[schema(as = series::PaginationParams)]
#[into_params(parameter_in = Query)]
struct PaginationParams {
    #[serde(default = "default_page")]
    page: u32,
    #[serde(default = "default_per_page")]
    per_page: u32,
    /// Key of a published edition, see `active_editions` of the series. Defaults to the main edition.
    edition: Option<String>,
    /// Return the page that contains the issue with this number, whatever `page` says. A double
    /// issue is found under both of its numbers. If there is no such issue, the answer is 404.
    issue_number: Option<u32>,
}

const fn default_page() -> u32 {
    1
}

const fn default_per_page() -> u32 {
    50
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = series::PaginatedResponse)]
struct PaginatedResponse<T: Serialize> {
    data: Vec<T>,
    page: u32,
    per_page: u32,
    total: u32,
}

#[utoipa::path(
    get,
    path = "/api/v1/series",
    operation_id = "series_list_series",
    tag = "series",
    summary = "List series",
    description = "List series.",
    security(),
    responses(
        (status = 200, description = "Successful operation", body = Vec<SeriesResponse>),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_series(State(state): State<AppState>) -> Result<Json<Vec<SeriesResponse>>, AppError> {
    let all_series = series::find_all_series(&state.inner.pool, true).await?;
    Ok(Json(
        series::build_series_responses(&state.inner.pool, &all_series).await?,
    ))
}

#[utoipa::path(
    get,
    path = "/api/v1/series/{slug}/issues",
    operation_id = "series_list_series_issues",
    tag = "series",
    summary = "List series issues",
    description = "List the issues of one edition of the series.",
    security(),
    params(("slug" = String, Path, description = "slug"), PaginationParams),
    responses(
        (status = 200, description = "Successful operation", body = PaginatedResponse<IssueResponse>),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn list_series_issues(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Query(params): Query<PaginationParams>,
) -> Result<Json<PaginatedResponse<IssueResponse>>, AppError> {
    let per_page = params.per_page.clamp(1, 100);

    let s = series::find_series_by_slug(&state.inner.pool, &slug)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Series '{slug}' not found")))?;

    if !s.active {
        return Err(AppError::NotFound(format!("Series '{slug}' not found")));
    }

    let edition_id = match params.edition.as_deref() {
        Some(key) => find_edition_id(&state.inner.pool, &slug, key).await?,
        None => editions::find_main_edition_id(&state.inner.pool, s.id).await?,
    };
    let page = match params.issue_number {
        Some(number) => {
            let position = issues::find_issue_position(&state.inner.pool, edition_id, number)
                .await?
                .ok_or_else(|| {
                    AppError::NotFound(format!("Issue '{number}' of series '{slug}' not found"))
                })?;
            (position - 1) / per_page + 1
        }
        None => params.page.max(1),
    };
    let total = issues::count_issues_by_edition(&state.inner.pool, edition_id).await?;
    let issue_list =
        issues::find_issues_by_edition(&state.inner.pool, edition_id, page, per_page).await?;
    let data = issues::build_issue_responses(&state.inner.pool, &issue_list).await?;

    Ok(Json(PaginatedResponse {
        data,
        page,
        per_page,
        total,
    }))
}

/// Edition that a request names, or 404 if it does not exist or is hidden.
pub(super) async fn find_edition_id(
    pool: &sqlx::MySqlPool,
    series_slug: &str,
    key: &str,
) -> Result<u32, AppError> {
    editions::find_active_edition_id(pool, series_slug, key)
        .await?
        .ok_or_else(|| {
            AppError::NotFound(format!(
                "Edition '{key}' of series '{series_slug}' not found"
            ))
        })
}

#[utoipa::path(
    get,
    path = "/api/v1/issues/{id}",
    operation_id = "series_get_issue",
    tag = "series",
    summary = "Get issue",
    description = "Get issue together with the previous and the next issue of its edition.",
    security(),
    params(("id" = u32, Path, description = "id", minimum = 1)),
    responses(
        (status = 200, description = "Successful operation", body = IssueDetailResponse),
        (status = 400, description = "Invalid request", body = crate::openapi::ApiError),
        (status = 404, description = "Resource not found or not visible", body = crate::openapi::ApiError),
        (status = 429, description = "Rate limit exceeded", body = crate::openapi::ApiError, headers(("Retry-After" = u64, description = "Seconds until retry"))),
        (status = 500, description = "Internal server error", body = crate::openapi::ApiError)
    )
)]
async fn get_issue(
    State(state): State<AppState>,
    Path(id): Path<u32>,
) -> Result<Json<IssueDetailResponse>, AppError> {
    let issue = issues::find_visible_issue(&state.inner.pool, id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Issue {id} not found")))?;

    let (previous, next) = issues::find_neighbours(&state.inner.pool, id).await?;
    Ok(Json(IssueDetailResponse {
        issue: issues::build_issue_response(&state.inner.pool, &issue).await?,
        previous,
        next,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_default_pagination() {
        assert_eq!(default_page(), 1);
        assert_eq!(default_per_page(), 50);
    }

    #[test]
    fn test_pagination_params_deserialization() {
        let params: PaginationParams =
            serde_json::from_str(r#"{"page": 2, "per_page": 25}"#).unwrap();
        assert_eq!(params.page, 2);
        assert_eq!(params.per_page, 25);
    }

    #[test]
    fn test_pagination_params_defaults() {
        let params: PaginationParams = serde_json::from_str(r"{}").unwrap();
        assert_eq!(params.page, 1);
        assert_eq!(params.per_page, 50);
    }

    #[test]
    fn test_paginated_response_serialization() {
        let resp = PaginatedResponse {
            data: vec![1, 2, 3],
            page: 1,
            per_page: 50,
            total: 3,
        };
        let json = serde_json::to_value(&resp).unwrap();
        assert_eq!(json["page"], 1);
        assert_eq!(json["per_page"], 50);
        assert_eq!(json["total"], 3);
        assert_eq!(json["data"].as_array().unwrap().len(), 3);
    }

    async fn get(
        fixture: &crate::services::transfer_tests::Fixture,
        path: &str,
    ) -> (axum::http::StatusCode, serde_json::Value) {
        let uri = format!("/api/v1/series{path}");
        let response = fixture
            .request(None, "GET", &uri, axum::body::Body::empty(), false, None)
            .await;
        let status = response.status();
        (
            status,
            crate::services::transfer_tests::value(response).await,
        )
    }

    /// See `Fixture::add_second_edition` for the issues.
    #[tokio::test]
    async fn series_name_their_editions_and_list_the_issues_of_each() {
        use crate::services::transfer_tests::Fixture;
        use axum::http::StatusCode;

        if std::env::var("DATABASE_URL").is_err() {
            return;
        }
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let edition_keys = async || {
            let (_, all) = get(&fixture, "").await;
            let all = all.as_array().unwrap().clone();
            let series = all
                .iter()
                .find(|series| series["slug"] == fixture.slug)
                .unwrap();
            series["active_editions"]
                .as_array()
                .unwrap()
                .iter()
                .map(|edition| edition["key"].as_str().unwrap().to_string())
                .collect::<Vec<_>>()
        };
        let issues =
            async |query: &str| get(&fixture, &format!("/{}/issues{query}", fixture.slug)).await;
        let numbers = async |query: &str| {
            let (status, page) = issues(query).await;
            assert_eq!(status, StatusCode::OK, "{page}");
            let numbers: Vec<_> = page["data"]
                .as_array()
                .unwrap()
                .iter()
                .map(|issue| issue["issue_number"].as_u64().unwrap())
                .collect();
            (numbers, page["total"].as_u64().unwrap())
        };

        assert_eq!(edition_keys().await, ["1"]);
        let second = fixture.add_second_edition().await;
        let empty = crate::db::test_fixtures::insert_edition(
            &fixture.state.inner.pool,
            fixture.series,
            "3",
        )
        .await;
        assert_eq!(edition_keys().await, ["1", "2", "3"]);
        assert_eq!(numbers("").await, (vec![1, 2, 3, 4], 4));
        assert_eq!(numbers("?edition=1").await, (vec![1, 2, 3, 4], 4));
        assert_eq!(numbers("?edition=2").await, (vec![11, 12, 13], 3));
        assert_eq!(numbers("?edition=2&page=2&per_page=2").await, (vec![13], 3));
        assert_eq!(numbers("?edition=3").await, (vec![], 0));

        for id in [second.id, empty] {
            fixture.set_edition_active(id, false).await;
        }
        assert_eq!(edition_keys().await, ["1"]);
        for key in ["2", "9", ""] {
            let (status, body) = issues(&format!("?edition={key}")).await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{key}");
            assert_eq!(
                body["error"],
                format!("Edition '{key}' of series '{}' not found", fixture.slug)
            );
        }
        fixture.finish().await;
    }

    /// See `Fixture::add_second_edition` for the issues.
    #[tokio::test]
    async fn an_issue_number_returns_the_page_with_this_issue() {
        use crate::services::transfer_tests::Fixture;
        use axum::http::StatusCode;

        if std::env::var("DATABASE_URL").is_err() {
            return;
        }
        let _guard = crate::db::IMPORT_SYNC_TEST_LOCK.lock().await;
        let fixture = Fixture::new().await;
        let second = fixture.add_second_edition().await;
        crate::db::test_fixtures::insert_edition(&fixture.state.inner.pool, fixture.series, "3")
            .await;
        // Issue 13 becomes a double issue, which is found under both of its numbers.
        sqlx::query(
            "UPDATE issues SET issue_number_end = 14 WHERE edition_id = ? AND issue_number = 13",
        )
        .bind(second.id)
        .execute(&fixture.state.inner.pool)
        .await
        .unwrap();
        let issues =
            async |query: &str| get(&fixture, &format!("/{}/issues{query}", fixture.slug)).await;

        for (query, page, numbers, total) in [
            ("?edition=2&per_page=2&issue_number=11", 1, vec![11, 12], 3),
            ("?edition=2&per_page=2&issue_number=13", 2, vec![13], 3),
            ("?edition=2&per_page=2&issue_number=14", 2, vec![13], 3),
            (
                "?edition=2&per_page=2&issue_number=12&page=2",
                1,
                vec![11, 12],
                3,
            ),
            ("?issue_number=4", 1, vec![1, 2, 3, 4], 4),
        ] {
            let (status, body) = issues(query).await;
            assert_eq!(status, StatusCode::OK, "{query}: {body}");
            assert_eq!(body["page"], page, "{query}");
            assert_eq!(body["total"], total, "{query}");
            let found: Vec<_> = body["data"]
                .as_array()
                .unwrap()
                .iter()
                .map(|issue| issue["issue_number"].as_u64().unwrap())
                .collect();
            assert_eq!(found, numbers, "{query}");
        }
        for query in [
            "?edition=2&issue_number=10",
            "?edition=2&issue_number=15",
            "?edition=3&issue_number=1",
            "?issue_number=0",
        ] {
            let (status, body) = issues(query).await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{query}");
            assert_eq!(body["code"], "not_found", "{query}");
        }
        fixture.finish().await;
    }
}
