use std::collections::BTreeMap;

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};

use crate::models::messaging::is_uuid_shape;
use crate::models::profile::avatar_content_url;
use crate::models::trade_ratings::{MAX_SCORE, MIN_SCORE, one_decimal};

pub const MAX_COMMENT_LENGTH: usize = 2_000;

#[derive(Debug, Clone, Copy, Deserialize, utoipa::ToSchema)]
#[schema(as = novel_reviews::RateNovelRequest)]
pub struct RateNovelRequest {
    /// 1 is the worst and 5 the best value.
    #[schema(minimum = 1, maximum = 5)]
    pub score: u8,
}

impl RateNovelRequest {
    pub fn validate(self) -> Result<u8, BTreeMap<String, String>> {
        if (MIN_SCORE..=MAX_SCORE).contains(&self.score) {
            Ok(self.score)
        } else {
            Err(BTreeMap::from([(
                "score".to_string(),
                format!("Score must be between {MIN_SCORE} and {MAX_SCORE}"),
            )]))
        }
    }
}

#[derive(Debug, sqlx::FromRow)]
pub struct NovelRatingRow {
    pub rating_count: i64,
    pub average: Option<f64>,
}

/// Current ratings of one novel by active members. Every edition shows the same.
#[derive(Debug, Clone, PartialEq, Serialize, utoipa::ToSchema)]
#[schema(as = novel_reviews::NovelRatingResponse)]
pub struct NovelRatingResponse {
    pub novel_id: u32,
    pub count: u32,
    /// Rounded to one decimal place; null while there is no rating.
    pub average: Option<f64>,
    /// The caller's own rating; null without one and for visitors.
    #[schema(minimum = 1, maximum = 5)]
    pub my_score: Option<u8>,
}

impl NovelRatingResponse {
    pub fn new(novel_id: u32, row: &NovelRatingRow, my_score: Option<u8>) -> Self {
        Self {
            novel_id,
            count: u32::try_from(row.rating_count).unwrap_or(u32::MAX),
            average: row.average.map(one_decimal),
            my_score,
        }
    }
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CommentPageParams {
    #[serde(default = "default_page")]
    #[param(default = 1)]
    pub page: u32,
    /// Values are limited to 1 to 100.
    #[serde(default = "default_per_page")]
    #[param(default = 20)]
    pub per_page: u32,
}

const fn default_page() -> u32 {
    1
}

const fn default_per_page() -> u32 {
    20
}

impl CommentPageParams {
    pub fn page(&self) -> u32 {
        self.page.max(1)
    }

    pub fn per_page(&self) -> u32 {
        self.per_page.clamp(1, 100)
    }

    pub fn offset(&self) -> u64 {
        u64::from(self.page() - 1) * u64::from(self.per_page())
    }
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = novel_reviews::CreateCommentRequest)]
pub struct CreateCommentRequest {
    /// UUID-shaped idempotency key; repeat requests with this key do not create duplicates.
    #[schema(
        pattern = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    )]
    pub client_comment_id: String,
    /// Plain text. Trimmed; requires 1 to 2000 Unicode characters after trimming.
    pub content: String,
}

impl CreateCommentRequest {
    pub fn validate(&self) -> Result<&str, BTreeMap<String, String>> {
        let content = validate_content(&self.content);
        if is_uuid_shape(&self.client_comment_id) {
            return content;
        }
        let mut fields = content.err().unwrap_or_default();
        fields.insert(
            "client_comment_id".to_string(),
            "client_comment_id must be a UUID".to_string(),
        );
        Err(fields)
    }
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = novel_reviews::UpdateCommentRequest)]
pub struct UpdateCommentRequest {
    /// Plain text. Trimmed; requires 1 to 2000 Unicode characters after trimming.
    pub content: String,
}

impl UpdateCommentRequest {
    pub fn validate(&self) -> Result<&str, BTreeMap<String, String>> {
        validate_content(&self.content)
    }
}

fn validate_content(content: &str) -> Result<&str, BTreeMap<String, String>> {
    let content = content.trim();
    let problem = if content.is_empty() {
        "Comment must not be empty".to_string()
    } else if content.chars().count() > MAX_COMMENT_LENGTH {
        format!("Comment must not exceed {MAX_COMMENT_LENGTH} characters")
    } else {
        return Ok(content);
    };
    Err(BTreeMap::from([("content".to_string(), problem)]))
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct NovelCommentRow {
    pub id: u32,
    pub novel_id: u32,
    pub user_id: u32,
    pub content: String,
    pub created_at: NaiveDateTime,
    pub edited_at: Option<NaiveDateTime>,
    pub display_name: String,
    pub has_avatar: bool,
    pub profile_public: bool,
}

/// A member with a public profile.
#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[schema(as = novel_reviews::CommentAuthor)]
pub struct CommentAuthor {
    pub id: u32,
    pub display_name: String,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[schema(as = novel_reviews::NovelCommentResponse)]
pub struct NovelCommentResponse {
    pub id: u32,
    pub novel_id: u32,
    /// Null while the profile of the author is private, also in the author's own view.
    pub author: Option<CommentAuthor>,
    /// Whether the caller wrote the comment and may change it.
    pub is_mine: bool,
    /// Plain text as entered. Clients must not interpret it as markup.
    pub content: String,
    #[schema(format = "local-date-time")]
    pub created_at: NaiveDateTime,
    /// Last change of the text by the author; null for an unchanged comment.
    #[schema(format = "local-date-time")]
    pub edited_at: Option<NaiveDateTime>,
}

impl NovelCommentResponse {
    pub fn new(row: NovelCommentRow, viewer_id: Option<u32>) -> Self {
        Self {
            id: row.id,
            novel_id: row.novel_id,
            is_mine: viewer_id == Some(row.user_id),
            author: row.profile_public.then(|| CommentAuthor {
                id: row.user_id,
                avatar_url: avatar_content_url(row.user_id, row.has_avatar),
                display_name: row.display_name,
            }),
            content: row.content,
            created_at: row.created_at,
            edited_at: row.edited_at,
        }
    }
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = novel_reviews::PaginatedCommentsResponse)]
pub struct PaginatedCommentsResponse {
    /// Newest comment first.
    pub data: Vec<NovelCommentResponse>,
    pub page: u32,
    pub per_page: u32,
    pub total: u32,
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "123e4567-e89b-12d3-a456-426614174000";

    fn create(key: &str, content: &str) -> CreateCommentRequest {
        CreateCommentRequest {
            client_comment_id: key.to_string(),
            content: content.to_string(),
        }
    }

    #[test]
    fn only_whole_stars_of_the_documented_scale_are_accepted() {
        for score in 1..=5 {
            assert_eq!(RateNovelRequest { score }.validate(), Ok(score));
        }
        for score in [0, 6, 255] {
            let fields = RateNovelRequest { score }.validate().unwrap_err();
            assert_eq!(fields.keys().collect::<Vec<_>>(), ["score"]);
        }
        assert!(serde_json::from_str::<RateNovelRequest>(r#"{"score": 4.5}"#).is_err());
    }

    #[test]
    fn comments_are_trimmed_and_bounded_by_unicode_characters() {
        assert_eq!(create(KEY, "  Großartig!\n ").validate(), Ok("Großartig!"));
        let longest = "ä".repeat(MAX_COMMENT_LENGTH);
        assert!(create(KEY, &longest).validate().is_ok());
        for content in ["", " \n\t ", &format!("{longest}ä")] {
            let update = UpdateCommentRequest {
                content: content.to_string(),
            };
            assert_eq!(
                update.validate().unwrap_err().keys().collect::<Vec<_>>(),
                ["content"]
            );
        }
        let fields = create("not-a-uuid", " ").validate().unwrap_err();
        assert_eq!(
            fields.keys().collect::<Vec<_>>(),
            ["client_comment_id", "content"]
        );
        assert!(create("not-a-uuid", "Text").validate().is_err());
    }

    #[test]
    fn page_parameters_are_bounded() {
        let defaults: CommentPageParams = serde_json::from_str("{}").unwrap();
        assert_eq!((defaults.page(), defaults.per_page()), (1, 20));
        let bounded = CommentPageParams {
            page: 0,
            per_page: 5_000,
        };
        assert_eq!(
            (bounded.page(), bounded.per_page(), bounded.offset()),
            (1, 100, 0)
        );
    }

    #[test]
    fn averages_are_rounded_and_absent_without_ratings() {
        let rating = |rating_count, average| {
            NovelRatingResponse::new(
                7,
                &NovelRatingRow {
                    rating_count,
                    average,
                },
                None,
            )
        };
        assert_eq!(rating(3, Some(14.0 / 3.0)).average, Some(4.7));
        assert_eq!(rating(0, None).average, None);
        assert_eq!(rating(0, None).count, 0);
    }
}
