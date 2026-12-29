use std::path::PathBuf;
use std::sync::Arc;

use lilly_importer_core::adapter::AdapterRegistry;

use crate::config::PhotoUploadConfig;
use crate::services::email::EmailService;
use crate::services::import_scheduler::ImportSchedulerConfig;
use crate::services::media::MediaStorage;
use crate::services::oauth::OAuthService;
use crate::services::rate_limit::RequestSecurity;

pub mod account_erasure;
pub mod admin;
pub mod auth;
pub mod collection;
pub mod collection_transfer;
pub mod community;
pub mod feedback;
pub mod health;
pub mod list_shares;
pub mod media;
pub mod messages;
pub mod notifications;
pub mod novel_reviews;
pub mod oauth;
pub mod passkeys;
pub mod profiles;
pub mod reading;
pub mod reports;
pub mod series;
pub mod trades;
pub mod two_factor;

#[derive(Clone)]
pub struct AppState {
    pub inner: Arc<AppStateInner>,
}

pub struct AppStateInner {
    pub transfer_config: crate::services::data_transfer::TransferConfig,
    pub pool: sqlx::MySqlPool,
    pub jwt_secret: String,
    pub jwt_access_expiry: u64,
    pub jwt_refresh_expiry: u64,
    pub password_reset_ttl_seconds: u64,
    pub email_service: EmailService,
    pub app_base_url: String,
    pub cookie_secure: bool,
    pub oauth_service: OAuthService,
    pub privacy_policy_version: String,
    pub setup_warnings: Vec<crate::models::admin_warning::SetupWarning>,
    pub adapter_registry: AdapterRegistry,
    pub media_path: PathBuf,
    pub media_url_prefix: String,
    pub photo_upload_config: PhotoUploadConfig,
    pub media_storage: MediaStorage,
    pub erasure_ledger: crate::services::account_erasure::ErasureLedger,
    pub import_scheduler_config: ImportSchedulerConfig,
    pub request_security: RequestSecurity,
    pub community_statistics: crate::services::community::StatisticsCache,
    /// `None` if no `WebAuthn` relying party is configured.
    pub passkeys: Option<crate::services::webauthn::RelyingParty>,
}
