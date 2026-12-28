use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};

use crate::models::profile::avatar_content_url;
use crate::models::trade_ratings::RatingSummary;

pub const MAX_COLLECTOR_QUERY_LENGTH: usize = 100;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, utoipa::ToSchema)]
#[schema(as = community::CollectorSort)]
#[serde(rename_all = "snake_case")]
pub enum CollectorSort {
    /// Largest collection first; equal sizes are ordered by display name.
    #[default]
    CollectionSize,
    /// Display name in alphabetical order.
    DisplayName,
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CollectorQueryParams {
    #[serde(default = "default_page")]
    #[param(default = 1)]
    pub page: u32,
    /// Values are limited to 1 to 100.
    #[serde(default = "default_per_page")]
    #[param(default = 24)]
    pub per_page: u32,
    #[serde(default)]
    #[param(required = false, inline)]
    pub sort: CollectorSort,
    /// Part of the display name, at most 100 characters.
    pub q: Option<String>,
}

const fn default_page() -> u32 {
    1
}

const fn default_per_page() -> u32 {
    24
}

impl CollectorQueryParams {
    pub fn page(&self) -> u32 {
        self.page.max(1)
    }

    pub fn per_page(&self) -> u32 {
        self.per_page.clamp(1, 100)
    }

    pub fn offset(&self) -> u64 {
        u64::from(self.page() - 1) * u64::from(self.per_page())
    }

    /// Trimmed search text; `None` when nothing was entered.
    pub fn search(&self) -> Result<Option<&str>, String> {
        let search = self
            .q
            .as_deref()
            .map(str::trim)
            .filter(|search| !search.is_empty());
        if search.is_some_and(|search| search.chars().count() > MAX_COLLECTOR_QUERY_LENGTH) {
            return Err(format!(
                "q must not exceed {MAX_COLLECTOR_QUERY_LENGTH} characters"
            ));
        }
        Ok(search)
    }
}

#[derive(Debug, sqlx::FromRow)]
pub struct CollectorRow {
    pub id: u32,
    pub display_name: String,
    pub has_avatar: bool,
    pub location: Option<String>,
    pub issue_count: i64,
}

/// A member whose profile and collection are both public.
#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = community::CollectorResponse)]
pub struct CollectorResponse {
    pub id: u32,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub location: Option<String>,
    /// Different issues in the collection; duplicates count once, wanted issues do not count.
    pub issue_count: i64,
    /// Averages of the ratings received for completed trades.
    pub rating_summary: RatingSummary,
}

impl CollectorResponse {
    pub fn new(row: CollectorRow, rating_summary: RatingSummary) -> Self {
        Self {
            id: row.id,
            avatar_url: avatar_content_url(row.id, row.has_avatar),
            display_name: row.display_name,
            location: row.location,
            issue_count: row.issue_count,
            rating_summary,
        }
    }
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = community::PaginatedCollectorsResponse)]
pub struct PaginatedCollectorsResponse {
    pub data: Vec<CollectorResponse>,
    pub page: u32,
    pub per_page: u32,
    pub total: u32,
}

/// Parameters of the calculation rules in docs/community.md.
#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[schema(as = community::StatisticsRules)]
pub struct StatisticsRules {
    /// Minutes after which the figures are calculated again.
    pub refresh_minutes: u64,
    /// Days before the calculation in which a trade must have been completed.
    pub trade_window_days: u32,
    /// Members needed before a series or a wanted issue is listed.
    pub minimum_members: u32,
    /// Highest number of entries in one ranking.
    pub ranking_limit: u32,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow, utoipa::ToSchema)]
#[schema(as = community::StatisticsTotals)]
pub struct StatisticsTotals {
    /// Active members with at least one owned issue.
    pub collectors: i64,
    /// Owned copies of all active members, including duplicates.
    pub copies: i64,
    /// Completed trades since the start of LILLY.
    pub completed_trades: i64,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct PopularSeriesRow {
    pub series_name: String,
    pub series_slug: String,
    pub collector_count: i64,
}

#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[schema(as = community::PopularSeriesEntry)]
pub struct PopularSeriesEntry {
    /// Entries with the same count share a rank.
    pub rank: u32,
    pub series_name: String,
    pub series_slug: String,
    pub collector_count: i64,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct WantedIssueRow {
    pub issue_id: u32,
    pub issue_number: u32,
    pub title: String,
    pub series_name: String,
    pub series_slug: String,
    pub cover_local_path: Option<String>,
    /// Edition or earlier publication whose cover stands in for the missing cover of this issue.
    pub cover_edition: Option<String>,
    pub member_count: i64,
}

#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[schema(as = community::WantedIssueEntry)]
pub struct WantedIssueEntry {
    /// Entries with the same count share a rank.
    pub rank: u32,
    pub issue_id: u32,
    pub issue_number: u32,
    pub title: String,
    pub series_name: String,
    pub series_slug: String,
    pub cover_local_path: Option<String>,
    /// Edition or earlier publication whose cover stands in for the missing cover of this issue.
    pub cover_edition: Option<String>,
    pub member_count: i64,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct ActiveTraderRow {
    pub user_id: u32,
    pub trade_count: i64,
}

#[derive(Debug, sqlx::FromRow)]
pub struct PublicTraderRow {
    pub id: u32,
    pub display_name: String,
    pub has_avatar: bool,
}

#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[schema(as = community::PublicTrader)]
pub struct PublicTrader {
    pub id: u32,
    pub display_name: String,
    pub avatar_url: Option<String>,
}

impl From<PublicTraderRow> for PublicTrader {
    fn from(row: PublicTraderRow) -> Self {
        Self {
            id: row.id,
            avatar_url: avatar_content_url(row.id, row.has_avatar),
            display_name: row.display_name,
        }
    }
}

#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[schema(as = community::ActiveTraderEntry)]
pub struct ActiveTraderEntry {
    /// Entries with the same count share a rank.
    pub rank: u32,
    pub trade_count: i64,
    /// Null unless the member's profile is public at the time of the request.
    pub member: Option<PublicTrader>,
}

#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[schema(as = community::StatisticsResponse)]
pub struct StatisticsResponse {
    #[schema(format = "local-date-time")]
    pub generated_at: NaiveDateTime,
    pub rules: StatisticsRules,
    pub totals: StatisticsTotals,
    pub popular_series: Vec<PopularSeriesEntry>,
    pub wanted_issues: Vec<WantedIssueEntry>,
    pub active_traders: Vec<ActiveTraderEntry>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params(q: Option<&str>) -> CollectorQueryParams {
        CollectorQueryParams {
            page: 0,
            per_page: 1_000,
            sort: CollectorSort::default(),
            q: q.map(ToString::to_string),
        }
    }

    #[test]
    fn collector_parameters_are_bounded_and_trimmed() {
        let bounded = params(Some("  Mira "));
        assert_eq!((bounded.page(), bounded.per_page()), (1, 100));
        assert_eq!(bounded.offset(), 0);
        assert_eq!(bounded.search(), Ok(Some("Mira")));
        assert_eq!(params(Some("   ")).search(), Ok(None));
        assert_eq!(params(None).search(), Ok(None));
        assert!(params(Some(&"ä".repeat(100))).search().is_ok());
        assert!(params(Some(&"ä".repeat(101))).search().is_err());
        let last = CollectorQueryParams {
            page: u32::MAX,
            ..params(None)
        };
        assert_eq!(last.offset(), u64::from(u32::MAX - 1) * 100);
    }
}
