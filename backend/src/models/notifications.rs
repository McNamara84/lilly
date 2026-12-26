use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::trade_matching::{PageParams, default_page, default_per_page};

// `page` and `per_page` are repeated here because a flattened `PageParams` rejects every number
// in a query string: serde buffers flattened values as strings and does not parse them again.
#[derive(Debug, Deserialize, utoipa::ToSchema, utoipa::IntoParams)]
#[schema(as = notifications::NotificationQueryParams)]
#[into_params(parameter_in = Query)]
pub struct NotificationQueryParams {
    #[serde(default = "default_page")]
    pub page: u32,
    #[serde(default = "default_per_page")]
    pub per_page: u32,
    /// Only unread notifications; defaults to false
    #[serde(default)]
    pub unread_only: bool,
}

impl NotificationQueryParams {
    pub fn pagination(&self) -> PageParams {
        PageParams {
            page: self.page,
            per_page: self.per_page,
        }
    }
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct NotificationRow {
    pub id: u32,
    pub kind: String,
    pub actor_user_id: Option<u32>,
    pub match_id: Option<u32>,
    pub trade_id: Option<u32>,
    pub message_id: Option<u32>,
    pub payload: Value,
    pub read_at: Option<NaiveDateTime>,
    pub created_at: NaiveDateTime,
}

#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[schema(as = notifications::NotificationResponse)]
pub struct NotificationResponse {
    pub id: u32,
    pub kind: String,
    pub actor_user_id: Option<u32>,
    pub match_id: Option<u32>,
    pub trade_id: Option<u32>,
    pub message_id: Option<u32>,
    pub payload: Value,
    #[schema(format = "local-date-time")]
    pub read_at: Option<NaiveDateTime>,
    #[schema(format = "local-date-time")]
    pub created_at: NaiveDateTime,
}

impl From<NotificationRow> for NotificationResponse {
    fn from(row: NotificationRow) -> Self {
        Self {
            id: row.id,
            kind: row.kind,
            actor_user_id: row.actor_user_id,
            match_id: row.match_id,
            trade_id: row.trade_id,
            message_id: row.message_id,
            payload: row.payload,
            read_at: row.read_at,
            created_at: row.created_at,
        }
    }
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = notifications::PaginatedNotificationsResponse)]
pub struct PaginatedNotificationsResponse {
    pub data: Vec<NotificationResponse>,
    pub page: u32,
    pub per_page: u32,
    pub total: u32,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = notifications::UnreadCountResponse)]
pub struct UnreadCountResponse {
    pub unread_count: u32,
}
