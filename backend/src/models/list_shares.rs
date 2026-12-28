use serde::{Deserialize, Serialize};

use super::series::EditionSummary;

/// Length of an unpadded URL-safe Base64 encoding of 32 random bytes.
const SHARE_TOKEN_LENGTH: usize = 43;

/// Lists that can be shared. Both are projections of the owner's collection entries.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
#[schema(as = list_shares::ListType)]
pub enum ListType {
    Wanted,
    Trade,
}

impl ListType {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Wanted => "wanted",
            Self::Trade => "trade",
        }
    }

    /// Collection status whose entries form the list.
    pub const fn entry_status(self) -> &'static str {
        match self {
            Self::Wanted => "wanted",
            Self::Trade => "duplicate",
        }
    }
}

impl TryFrom<String> for ListType {
    type Error = std::io::Error;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        match value.as_str() {
            "wanted" => Ok(Self::Wanted),
            "trade" => Ok(Self::Trade),
            _ => Err(std::io::Error::other(format!("unknown list type {value}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, utoipa::ToSchema)]
#[schema(as = list_shares::UpdateListShareRequest)]
pub struct UpdateListShareRequest {
    pub enabled: bool,
    /// Publish the edition of every entry.
    pub show_edition: bool,
    /// Publish the condition grade of every entry. Only the trade list supports it.
    pub show_condition: bool,
}

impl UpdateListShareRequest {
    pub fn validate(self, list_type: ListType) -> Result<(), &'static str> {
        // A wanted entry may keep the grade of a copy the owner no longer has. Publishing it
        // would look like a required condition.
        if list_type == ListType::Wanted && self.show_condition {
            return Err("show_condition is only available for the trade list");
        }
        Ok(())
    }
}

#[derive(Debug, sqlx::FromRow)]
pub struct ListShareRow {
    #[sqlx(try_from = "String")]
    pub list_type: ListType,
    pub share_token: String,
    pub enabled: bool,
    pub show_edition: bool,
    pub show_condition: bool,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = list_shares::ListShareResponse)]
pub struct ListShareResponse {
    pub enabled: bool,
    pub show_edition: bool,
    pub show_condition: bool,
    /// Secret part of the public link `/shared/{token}`; null while sharing is disabled.
    pub token: Option<String>,
}

impl ListShareResponse {
    /// Settings of a list that its owner has never shared.
    const fn never_shared() -> Self {
        Self {
            enabled: false,
            show_edition: false,
            show_condition: false,
            token: None,
        }
    }
}

impl From<ListShareRow> for ListShareResponse {
    fn from(row: ListShareRow) -> Self {
        Self {
            enabled: row.enabled,
            show_edition: row.show_edition,
            show_condition: row.show_condition,
            token: row.enabled.then_some(row.share_token),
        }
    }
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = list_shares::ListSharesResponse)]
pub struct ListSharesResponse {
    pub wanted: ListShareResponse,
    pub trade: ListShareResponse,
}

impl From<Vec<ListShareRow>> for ListSharesResponse {
    fn from(rows: Vec<ListShareRow>) -> Self {
        let mut shares = Self {
            wanted: ListShareResponse::never_shared(),
            trade: ListShareResponse::never_shared(),
        };
        for row in rows {
            match row.list_type {
                ListType::Wanted => shares.wanted = row.into(),
                ListType::Trade => shares.trade = row.into(),
            }
        }
        shares
    }
}

/// Reject malformed tokens before they reach the database.
pub fn is_share_token(token: &str) -> bool {
    token.len() == SHARE_TOKEN_LENGTH
        && token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

#[derive(Debug, sqlx::FromRow)]
pub struct SharedListRow {
    pub user_id: u32,
    #[sqlx(try_from = "String")]
    pub list_type: ListType,
    pub show_edition: bool,
    pub show_condition: bool,
    /// Null while the owner's profile is private.
    pub public_display_name: Option<String>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = list_shares::SharedListOwner)]
pub struct SharedListOwner {
    pub id: u32,
    pub display_name: String,
}

#[derive(Debug, sqlx::FromRow)]
pub struct SharedListEntryRow {
    pub issue_id: u32,
    pub issue_number: u32,
    pub issue_number_end: Option<u32>,
    pub title: String,
    pub series_name: String,
    pub series_slug: String,
    pub cover_local_path: Option<String>,
    /// Edition or earlier publication whose cover stands in for the missing cover of this issue.
    pub cover_edition: Option<String>,
    #[sqlx(flatten)]
    pub edition: EditionSummary,
    /// Null when the owner does not publish editions.
    pub edition_specified: Option<bool>,
    pub condition_grade: Option<String>,
    pub copies: i64,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = list_shares::SharedListEntryResponse)]
pub struct SharedListEntryResponse {
    pub issue_id: u32,
    pub issue_number: u32,
    /// Last number of an issue that carries several, such as a double issue; otherwise null.
    pub issue_number_end: Option<u32>,
    pub title: String,
    pub series_name: String,
    pub series_slug: String,
    pub cover_local_path: Option<String>,
    /// Edition or earlier publication whose cover stands in for the missing cover of this issue.
    pub cover_edition: Option<String>,
    /// Null when the owner does not publish editions. The issue then stands for all editions with
    /// the same novels.
    pub edition: Option<EditionSummary>,
    /// False when the edition of the copies is unknown or the wish accepts any edition. Null when
    /// the owner does not publish editions.
    pub edition_specified: Option<bool>,
    /// Null when the owner does not publish conditions.
    #[schema(pattern = "^Z[0-4]$")]
    pub condition_grade: Option<String>,
    /// Entries that look the same with the published details.
    pub copies: u32,
}

impl From<SharedListEntryRow> for SharedListEntryResponse {
    fn from(row: SharedListEntryRow) -> Self {
        Self {
            issue_id: row.issue_id,
            issue_number: row.issue_number,
            issue_number_end: row.issue_number_end,
            title: row.title,
            series_name: row.series_name,
            series_slug: row.series_slug,
            cover_local_path: row.cover_local_path,
            cover_edition: row.cover_edition,
            edition: row.edition_specified.map(|_| row.edition),
            edition_specified: row.edition_specified,
            condition_grade: row.condition_grade,
            copies: u32::try_from(row.copies).unwrap_or(u32::MAX),
        }
    }
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = list_shares::SharedListResponse)]
pub struct SharedListResponse {
    pub list_type: ListType,
    /// Null while the owner's profile is private.
    pub owner: Option<SharedListOwner>,
    pub show_edition: bool,
    pub show_condition: bool,
    pub data: Vec<SharedListEntryResponse>,
    pub page: u32,
    pub per_page: u32,
    pub total: u32,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn row(list_type: ListType, enabled: bool) -> ListShareRow {
        ListShareRow {
            list_type,
            share_token: "secret".to_string(),
            enabled,
            show_edition: true,
            show_condition: false,
        }
    }

    #[test]
    fn missing_rows_mean_private_lists() {
        let shares = serde_json::to_value(ListSharesResponse::from(vec![])).unwrap();
        let private = json!({
            "enabled": false, "show_edition": false, "show_condition": false, "token": null
        });
        assert_eq!(shares, json!({ "wanted": private, "trade": private }));
    }

    #[test]
    fn the_token_is_only_returned_while_sharing_is_enabled() {
        let shares = ListSharesResponse::from(vec![
            row(ListType::Wanted, true),
            row(ListType::Trade, false),
        ]);
        assert_eq!(shares.wanted.token.as_deref(), Some("secret"));
        assert_eq!(shares.trade.token, None);
        assert!(shares.trade.show_edition);
    }

    #[test]
    fn list_types_match_their_database_values() {
        for list_type in [ListType::Wanted, ListType::Trade] {
            let stored = list_type.as_str().to_string();
            assert_eq!(ListType::try_from(stored).unwrap(), list_type);
        }
        assert!(ListType::try_from("owned".to_string()).is_err());
        assert_eq!(ListType::Trade.entry_status(), "duplicate");
    }

    #[test]
    fn conditions_are_only_available_for_the_trade_list() {
        let request = UpdateListShareRequest {
            enabled: true,
            show_edition: true,
            show_condition: true,
        };
        assert!(request.validate(ListType::Trade).is_ok());
        assert!(request.validate(ListType::Wanted).is_err());
    }

    #[test]
    fn generated_tokens_are_valid_and_malformed_tokens_are_rejected() {
        assert!(is_share_token(&crate::auth::oauth::random_urlsafe_token()));
        for token in [
            String::new(),
            "a".repeat(42),
            "a".repeat(44),
            format!("{}%", "a".repeat(42)),
            format!("{}ä", "a".repeat(41)),
        ] {
            assert!(!is_share_token(&token), "{token}");
        }
    }
}
