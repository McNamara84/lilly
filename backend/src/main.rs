// SQLx transaction/connection futures exceed Clippy's generic size heuristic.
// Boxing every database call would add indirection throughout the persistence layer.
#![allow(clippy::large_futures)]

use std::net::SocketAddr;
use std::path::PathBuf;

use sqlx::mysql::MySqlPoolOptions;
use tower_http::cors::{AllowHeaders, AllowMethods, AllowOrigin, CorsLayer};
use tracing_subscriber::EnvFilter;

use crate::models::user::normalize_email;
use crate::services::admin_roles::{PromotionResult, RoleChangeMethod};
use crate::services::two_factor_reset::ResetResult;

mod api;
mod auth;
mod config;
mod db;
mod error;
mod error_codes;
mod models;
mod openapi;
mod routes;
mod services;

#[derive(Debug, PartialEq, Eq)]
enum StartupCommand {
    Serve,
    ExportOpenApi,
    PromoteAdmin { email: String },
    ResetTwoFactor { email: String },
    ReplayErasureLedger,
}

const EXIT_SUCCESS: i32 = 0;
const EXIT_DATABASE_ERROR: i32 = 1;
const EXIT_INVALID_INPUT: i32 = 2;
const EXIT_USER_NOT_FOUND: i32 = 3;
const EXIT_ALREADY_ADMIN: i32 = 4;
const EXIT_NO_SECOND_FACTOR: i32 = 5;
const EXIT_ACCOUNT_LEAVING: i32 = 6;
/// The second factor was reset, but the member does not know about it.
const EXIT_NOTICE_NOT_SENT: i32 = 7;

fn parse_startup_command(args: impl IntoIterator<Item = String>) -> Result<StartupCommand, String> {
    let args = args.into_iter().collect::<Vec<_>>();
    match args.as_slice() {
        [] => Ok(StartupCommand::Serve),
        [openapi, export] if openapi == "openapi" && export == "export" => Ok(StartupCommand::ExportOpenApi),
        [admin, promote, email_flag, email]
            if admin == "admin" && promote == "promote" && email_flag == "--email" =>
        {
            Ok(StartupCommand::PromoteAdmin {
                email: email.clone(),
            })
        }
        [admin, reset, email_flag, email]
            if admin == "admin" && reset == "reset-two-factor" && email_flag == "--email" =>
        {
            Ok(StartupCommand::ResetTwoFactor {
                email: email.clone(),
            })
        }
        [privacy, replay] if privacy == "privacy" && replay == "replay-erasure-ledger" => {
            Ok(StartupCommand::ReplayErasureLedger)
        }
        _ => Err(
            "Usage: lilly-backend [admin promote --email user@example.org | admin reset-two-factor --email user@example.org | privacy replay-erasure-ledger | openapi export]"
                .to_string(),
        ),
    }
}

#[tokio::main]
#[allow(clippy::too_many_lines)]
async fn main() {
    dotenvy::dotenv().ok();

    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env())
        .init();

    let command = parse_startup_command(std::env::args().skip(1)).unwrap_or_else(|message| {
        eprintln!("{message}");
        std::process::exit(EXIT_INVALID_INPUT);
    });
    if command == StartupCommand::ExportOpenApi {
        print!(
            "{}",
            openapi::export().expect("OpenAPI serialization must succeed")
        );
        return;
    }
    if let StartupCommand::PromoteAdmin { email } = &command {
        let exit_code = run_admin_promotion(email).await;
        std::process::exit(exit_code);
    }
    if let StartupCommand::ResetTwoFactor { email } = &command {
        let exit_code = run_two_factor_reset(&config::AppConfig::from_env(), email).await;
        std::process::exit(exit_code);
    }

    let config = config::AppConfig::from_env();
    let passkeys = config
        .webauthn
        .as_ref()
        .map(services::webauthn::RelyingParty::new)
        .transpose()
        .expect("Invalid WebAuthn relying party configuration");
    let erasure_ledger =
        services::account_erasure::ErasureLedger::new(&config.account_erasure_ledger_path);
    if let Err(error) = erasure_ledger.require_existing().await {
        eprintln!("Account erasure ledger is unavailable; refusing to start: {error}");
        std::process::exit(EXIT_DATABASE_ERROR);
    }

    let pool = MySqlPoolOptions::new()
        .max_connections(10)
        .connect(&config.database_url)
        .await
        .expect("Failed to connect to database");

    tracing::info!("Connected to database");

    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("Failed to run migrations");

    tracing::info!("Migrations applied");

    // Reconcile any import jobs orphaned by a previous server shutdown
    match db::import_jobs::reconcile_orphaned_jobs(&pool).await {
        Ok(0) => {}
        Ok(n) => tracing::warn!(count = n, "Marked orphaned import jobs as interrupted"),
        Err(e) => tracing::error!(error = %e, "Failed to reconcile orphaned import jobs"),
    }

    // Seed deterministic demo data only if explicitly enabled (dev/test only)
    if config.e2e.demo_seed_enabled
        && let Err(e) = db::demo::seed_demo_data(
            &pool,
            config.e2e.worker_count,
            std::path::Path::new(&config.media_path),
        )
        .await
    {
        tracing::error!("Failed to seed demo data: {e}");
    }

    let media_path = PathBuf::from(&config.media_path);
    let media_storage = prepare_media_storage(&pool, &media_path).await;

    let match_stats = db::trade_matching::reconcile_all_matches(&pool)
        .await
        .expect("Failed to reconcile trade matches");
    tracing::info!(
        created = match_stats.created,
        updated = match_stats.updated,
        reactivated = match_stats.reactivated,
        staled = match_stats.staled,
        "Trade matches reconciled"
    );

    // Promote the configured bootstrap account before serving requests.
    if let Some(ref admin_email) = config.admin_email {
        bootstrap_admin(&pool, admin_email).await;
    }

    let email_service = services::email::EmailService::from_config(&config);
    let oauth_service = services::oauth::OAuthService::production(
        config.google_oauth.clone(),
        config.github_oauth.clone(),
    );
    let request_security = services::rate_limit::RequestSecurity::new(
        config.rate_limits.clone(),
        config.trusted_proxy_cidrs.clone(),
        &config.jwt_secret,
    );

    let adapter_registry = if config.e2e.fixture_adapter_enabled {
        lilly_importer_adapters::registry_with_example()
    } else {
        lilly_importer_adapters::builtin_registry()
    };

    let import_scheduler_config = services::import_scheduler::ImportSchedulerConfig {
        enabled: config.import_scheduler_enabled,
        schedule: config.import_schedule.clone(),
        timezone: config.import_timezone.clone(),
        adapters: config.import_scheduled_adapters.clone(),
    }
    .for_registry(&adapter_registry);

    let app_state = routes::AppState {
        inner: std::sync::Arc::new(routes::AppStateInner {
            pool,
            jwt_secret: config.jwt_secret,
            jwt_access_expiry: config.jwt_access_token_expiry,
            jwt_refresh_expiry: config.jwt_refresh_token_expiry,
            password_reset_ttl_seconds: config.password_reset_ttl_seconds,
            email_service,
            app_base_url: config.app_base_url,
            cookie_secure: config.cookie_secure,
            oauth_service,
            privacy_policy_version: config::PRIVACY_POLICY_VERSION.to_string(),
            setup_warnings: config.setup_warnings,
            adapter_registry,
            media_path,
            media_url_prefix: config.media_url_prefix,
            photo_upload_config: config.photo_upload,
            media_storage,
            erasure_ledger,
            import_scheduler_config: import_scheduler_config.clone(),
            transfer_config: config.transfer,
            request_security,
            community_statistics: services::community::StatisticsCache::default(),
            passkeys,
        }),
    };

    if command == StartupCommand::ReplayErasureLedger {
        match services::account_erasure::replay_ledger(&app_state.inner).await {
            Ok(restored) => {
                println!(
                    "Account erasure ledger replay completed ({restored} restored accounts erased)"
                );
                std::process::exit(EXIT_SUCCESS);
            }
            Err(error) => {
                eprintln!("Account erasure ledger replay failed: {error}");
                std::process::exit(EXIT_DATABASE_ERROR);
            }
        }
    }

    services::data_transfer::recover(&app_state.inner)
        .await
        .expect("Failed to recover data transfers before startup");

    services::import_scheduler::spawn_import_scheduler(
        app_state.inner.clone(),
        import_scheduler_config,
    )
    .expect("Invalid import scheduler configuration");
    services::account_erasure::spawn_worker(app_state.inner.clone());
    services::data_transfer::spawn_worker(app_state.inner.clone());
    services::passkeys::spawn_worker(app_state.inner.clone());
    services::feedback::spawn_worker(app_state.inner.clone());
    services::reports::spawn_worker(app_state.inner.pool.clone());

    let app = api::application(app_state, config.api_docs_enabled);

    let addr = SocketAddr::from(([0, 0, 0, 0], config.backend_port));
    tracing::info!("Backend listening on {}", addr);

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind listener");

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    .expect("Server error");
}

async fn prepare_media_storage(
    pool: &sqlx::MySqlPool,
    media_path: &std::path::Path,
) -> services::media::MediaStorage {
    let storage = services::media::MediaStorage::new(media_path);
    match services::media::reconcile_storage(pool, &storage).await {
        Ok(stats) => tracing::info!(
            completed_deletions = stats.completed_jobs,
            failed_deletions = stats.failed_jobs,
            removed_orphans = stats.removed_orphans,
            "User photo storage reconciled"
        ),
        Err(error) => tracing::error!(error = %error, "User photo storage reconciliation failed"),
    }
    storage
}

async fn bootstrap_admin(pool: &sqlx::MySqlPool, admin_email: &str) {
    match services::admin_roles::promote_user_to_admin(
        pool,
        admin_email,
        RoleChangeMethod::AdminEmailBootstrap,
    )
    .await
    .expect("ADMIN_EMAIL bootstrap failed")
    {
        PromotionResult::Promoted { user_id } => {
            tracing::info!(
                user_id,
                method = "admin_email_bootstrap",
                "User promoted to admin"
            );
        }
        PromotionResult::AlreadyAdmin { user_id } => {
            tracing::info!(
                user_id,
                method = "admin_email_bootstrap",
                "Bootstrap user is already admin"
            );
        }
        PromotionResult::UserNotFound => {
            tracing::warn!(
                method = "admin_email_bootstrap",
                "ADMIN_EMAIL does not match a registered account; restart after registration or use the admin CLI"
            );
        }
    }
}

async fn connect_for_command(database_url: &str) -> Option<sqlx::MySqlPool> {
    let pool = MySqlPoolOptions::new()
        .max_connections(2)
        .connect(database_url)
        .await
        .inspect_err(|error| eprintln!("Failed to connect to database: {error}"))
        .ok()?;
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .inspect_err(|error| eprintln!("Failed to run migrations: {error}"))
        .ok()?;
    Some(pool)
}

async fn run_two_factor_reset(config: &config::AppConfig, email: &str) -> i32 {
    let email = match normalize_email(email) {
        Ok(email) => email,
        Err(message) => {
            eprintln!("{message}");
            return EXIT_INVALID_INPUT;
        }
    };
    let Some(pool) = connect_for_command(&config.database_url).await else {
        return EXIT_DATABASE_ERROR;
    };
    let mail = services::email::EmailService::from_config(config);
    match services::two_factor_reset::reset(&pool, &mail, &config.app_base_url, &email).await {
        Ok(result) => {
            let message = reset_message(result);
            if matches!(result, ResetResult::Reset { notified: true, .. }) {
                println!("{message}");
            } else {
                eprintln!("{message}");
            }
            reset_exit_code(result)
        }
        Err(error) => {
            eprintln!("Nothing was changed: {error}");
            EXIT_DATABASE_ERROR
        }
    }
}

/// Names the account by its ID only, because terminals and logs keep the output.
fn reset_message(result: ResetResult) -> String {
    match result {
        ResetResult::Reset {
            user_id,
            notified: true,
        } => format!(
            "Reset the second factor of user {user_id}, ended all sessions and sent a notice by email"
        ),
        ResetResult::Reset {
            user_id,
            notified: false,
        } => format!(
            "Reset the second factor of user {user_id} and ended all sessions, but the notice by email could not be sent. Tell the member yourself and check the SMTP settings"
        ),
        ResetResult::UserNotFound => {
            "Nothing was changed: no registered user matches the supplied email address".to_string()
        }
        ResetResult::NoSecondFactor { user_id } => {
            format!("Nothing was changed: user {user_id} has no second factor")
        }
        ResetResult::AccountLeaving { user_id } => {
            format!("Nothing was changed: the account of user {user_id} is about to be deleted")
        }
    }
}

const fn reset_exit_code(result: ResetResult) -> i32 {
    match result {
        ResetResult::Reset { notified: true, .. } => EXIT_SUCCESS,
        ResetResult::Reset {
            notified: false, ..
        } => EXIT_NOTICE_NOT_SENT,
        ResetResult::UserNotFound => EXIT_USER_NOT_FOUND,
        ResetResult::NoSecondFactor { .. } => EXIT_NO_SECOND_FACTOR,
        ResetResult::AccountLeaving { .. } => EXIT_ACCOUNT_LEAVING,
    }
}

async fn run_admin_promotion(email: &str) -> i32 {
    let email = match normalize_email(email) {
        Ok(email) => email,
        Err(message) => {
            eprintln!("{message}");
            return EXIT_INVALID_INPUT;
        }
    };
    let Ok(database_url) = std::env::var("DATABASE_URL") else {
        eprintln!("DATABASE_URL must be set");
        return EXIT_DATABASE_ERROR;
    };
    let Some(pool) = connect_for_command(&database_url).await else {
        return EXIT_DATABASE_ERROR;
    };

    match services::admin_roles::promote_user_to_admin(&pool, &email, RoleChangeMethod::Cli).await {
        Ok(result) => {
            match result {
                PromotionResult::Promoted { user_id } => {
                    println!("Promoted user {user_id} to admin");
                }
                PromotionResult::AlreadyAdmin { user_id } => {
                    println!("User {user_id} is already an admin");
                }
                PromotionResult::UserNotFound => {
                    eprintln!("No registered user matches the supplied email address");
                }
            }
            promotion_result_exit_code(result)
        }
        Err(services::admin_roles::AdminRoleError::InvalidEmail(message)) => {
            eprintln!("{message}");
            EXIT_INVALID_INPUT
        }
        Err(services::admin_roles::AdminRoleError::Database(error)) => {
            eprintln!("Admin promotion failed: {error}");
            EXIT_DATABASE_ERROR
        }
    }
}

const fn promotion_result_exit_code(result: PromotionResult) -> i32 {
    match result {
        PromotionResult::Promoted { .. } => EXIT_SUCCESS,
        PromotionResult::AlreadyAdmin { .. } => EXIT_ALREADY_ADMIN,
        PromotionResult::UserNotFound => EXIT_USER_NOT_FOUND,
    }
}

/// Credentialed cross-origin access follows the same allowlist as state-changing requests, so the
/// local development origins never apply to a production installation.
fn cors_layer(app_base_url: &str, cookie_secure: bool) -> CorsLayer {
    let origins = services::browser_security::allowed_origins(app_base_url, cookie_secure)
        .iter()
        .filter_map(|origin| origin.parse().ok())
        .collect::<Vec<http::HeaderValue>>();
    CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods(AllowMethods::list([
            http::Method::GET,
            http::Method::POST,
            http::Method::PATCH,
            http::Method::PUT,
            http::Method::DELETE,
            http::Method::OPTIONS,
        ]))
        .allow_headers(AllowHeaders::list([
            http::header::CONTENT_TYPE,
            http::header::AUTHORIZATION,
            http::HeaderName::from_static("x-csrf-token"),
        ]))
        .allow_credentials(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_command_defaults_to_the_server() {
        assert_eq!(
            parse_startup_command(Vec::new()).unwrap(),
            StartupCommand::Serve
        );
    }

    #[test]
    fn startup_command_exports_openapi_without_server_configuration() {
        assert_eq!(
            parse_startup_command(["openapi".to_string(), "export".to_string()]).unwrap(),
            StartupCommand::ExportOpenApi
        );
    }

    #[test]
    fn startup_command_parses_admin_promotion_without_a_password() {
        assert_eq!(
            parse_startup_command([
                "admin".to_string(),
                "promote".to_string(),
                "--email".to_string(),
                "user@example.org".to_string(),
            ])
            .unwrap(),
            StartupCommand::PromoteAdmin {
                email: "user@example.org".to_string()
            }
        );
    }

    #[test]
    fn startup_command_parses_a_two_factor_reset_for_one_account() {
        let arguments = |email: &[&str]| {
            ["admin", "reset-two-factor", "--email"]
                .iter()
                .chain(email)
                .map(ToString::to_string)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            parse_startup_command(arguments(&["user@example.org"])).unwrap(),
            StartupCommand::ResetTwoFactor {
                email: "user@example.org".to_string()
            }
        );
        assert!(parse_startup_command(arguments(&[])).is_err());
        assert!(parse_startup_command(arguments(&["a@example.org", "b@example.org"])).is_err());
    }

    #[test]
    fn two_factor_reset_outcomes_are_distinguishable() {
        let user_id = 7;
        let outcomes = [
            (
                ResetResult::Reset {
                    user_id,
                    notified: true,
                },
                0,
                "sent a notice",
            ),
            (ResetResult::UserNotFound, 3, "Nothing was changed"),
            (
                ResetResult::NoSecondFactor { user_id },
                5,
                "Nothing was changed",
            ),
            (
                ResetResult::AccountLeaving { user_id },
                6,
                "Nothing was changed",
            ),
            (
                ResetResult::Reset {
                    user_id,
                    notified: false,
                },
                7,
                "could not be sent",
            ),
        ];
        for (result, exit_code, text) in outcomes {
            assert_eq!(reset_exit_code(result), exit_code, "{result:?}");
            assert!(reset_message(result).contains(text), "{result:?}");
        }
    }

    #[test]
    fn startup_command_rejects_unknown_or_incomplete_arguments() {
        for arguments in [
            vec!["admin".to_string()],
            vec!["admin".to_string(), "reset-two-factor".to_string()],
            vec!["admin".to_string(), "promote".to_string()],
            vec![
                "admin".to_string(),
                "promote".to_string(),
                "--password".to_string(),
                "secret".to_string(),
            ],
        ] {
            assert!(parse_startup_command(arguments).is_err());
        }
    }

    #[test]
    fn startup_command_parses_privacy_ledger_replay() {
        assert_eq!(
            parse_startup_command(["privacy".to_string(), "replay-erasure-ledger".to_string(),])
                .unwrap(),
            StartupCommand::ReplayErasureLedger
        );
    }

    #[test]
    fn admin_cli_outcomes_have_distinct_exit_codes() {
        let codes = [
            EXIT_SUCCESS,
            EXIT_DATABASE_ERROR,
            EXIT_INVALID_INPUT,
            EXIT_USER_NOT_FOUND,
            EXIT_ALREADY_ADMIN,
            EXIT_NO_SECOND_FACTOR,
            EXIT_ACCOUNT_LEAVING,
            EXIT_NOTICE_NOT_SENT,
        ];
        assert_eq!(
            codes
                .iter()
                .copied()
                .collect::<std::collections::HashSet<_>>()
                .len(),
            codes.len()
        );
        assert_eq!(
            promotion_result_exit_code(PromotionResult::Promoted { user_id: 1 }),
            EXIT_SUCCESS
        );
        assert_eq!(
            promotion_result_exit_code(PromotionResult::AlreadyAdmin { user_id: 1 }),
            EXIT_ALREADY_ADMIN
        );
        assert_eq!(
            promotion_result_exit_code(PromotionResult::UserNotFound),
            EXIT_USER_NOT_FOUND
        );
    }

    #[tokio::test]
    async fn admin_cli_rejects_invalid_email_before_database_setup() {
        assert_eq!(run_admin_promotion("invalid").await, EXIT_INVALID_INPUT);
    }
}
