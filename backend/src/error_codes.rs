//! Codes of errors. Clients translate them, so existing codes must keep their name and meaning.

use axum::http::StatusCode;

/// Every value that `code` can have in an error, in a rejected sync result and in a reason against
/// a release. The frontend has a German text for each of them, see
/// `frontend/src/lib/errors/messages.ts`.
pub const ERROR_CODES: &[&str] = &[
    "ACCOUNT_DELETION_CONFIRMATION_INVALID",
    "ACCOUNT_DELETION_PENDING",
    "ACCOUNT_DELETION_RECOVERY_REQUIRED",
    "ACCOUNT_DELETION_STATE_INVALID",
    "ACCOUNT_DELETION_WINDOW_EXPIRED",
    "ADMIN_REQUIRED",
    "CROSS_ORIGIN_REQUEST_REJECTED",
    "EMAIL_NOT_VERIFIED",
    "FEEDBACK_NOT_RETRYABLE",
    "FEEDBACK_UNAVAILABLE",
    "LAST_SIGN_IN_METHOD",
    "LOGIN_FAILED",
    "OAUTH_LINK_CONFLICT",
    "OAUTH_LINK_CSRF_INVALID",
    "OAUTH_LINK_MISMATCH",
    "OAUTH_LINK_REQUIRED",
    "OAUTH_PROVIDER_DISABLED",
    "PASSKEYS_UNAVAILABLE",
    "PASSKEY_ALREADY_REGISTERED",
    "PASSKEY_CEREMONY_INVALID",
    "PASSKEY_LIMIT_REACHED",
    "PASSKEY_NOT_DISCOVERABLE",
    "PASSKEY_RECOVERY_INVALID",
    "PASSKEY_REJECTED",
    "PASSKEY_USER_NOT_VERIFIED",
    "PASSWORD_INCORRECT",
    "PASSWORD_RESET_TOKEN_INVALID",
    "PRIVACY_POLICY_CHANGED",
    "RATE_LIMITED",
    "REAUTH_METHOD_UNAVAILABLE",
    "RECENT_AUTH_REQUIRED",
    "SESSION_REQUIRED",
    "TWO_FACTOR_CHALLENGE_INVALID",
    "TWO_FACTOR_CODE_INVALID",
    "TWO_FACTOR_CODE_REQUIRED",
    "TWO_FACTOR_NOT_ENABLED",
    "TWO_FACTOR_PASSWORD_REQUIRED",
    "TWO_FACTOR_SETUP_INVALID",
    "already_reported",
    "blocking_findings",
    "collection_capacity_exceeded",
    "collection_revision_conflict",
    "comment_key_reused",
    "conflict",
    "copy_already_exists",
    "edition_already_active",
    "edition_without_common_novel",
    "entry_reserved_by_trade",
    "export_invalidated",
    "export_unavailable",
    "forbidden",
    "import_already_scheduled",
    "import_finished",
    "import_in_progress",
    "import_not_retryable",
    "import_source_conflict",
    "internal_error",
    "invalid_csv_header",
    "invalid_csv_structure",
    "invalid_document",
    "invalid_mutation_id",
    "invalid_request",
    "invalid_trade_transition",
    "invalid_utf8",
    "job_not_completed",
    "main_edition",
    "match_items_changed",
    "match_stale",
    "method_not_allowed",
    "mutation_id_reused",
    "mutation_processing",
    "newer_import_exists",
    "not_found",
    "open_trade_exists",
    "own_comment",
    "payload_too_large",
    "photo_limit_reached",
    "photo_too_large",
    "photo_unsupported",
    "preview_expired",
    "reference_check_failed",
    "reference_contract_unavailable",
    "report_closed",
    "reported_content_gone",
    "review_data_unavailable",
    "review_incomplete",
    "review_required",
    "series_already_active",
    "series_not_active",
    "trade_accept_forbidden",
    "trade_closed",
    "trade_item_reserved",
    "trade_items_changed",
    "trade_not_completed",
    "trade_not_one_sided",
    "trade_partner_deleted",
    "trade_rating_removed",
    "trade_receipt_confirmed",
    "transfer_active",
    "transfer_limit",
    "unauthorized",
    "unsupported_format",
    "unsupported_format_version",
    "unsupported_media_type",
    "unsupported_text_encoding",
    "validation_failed",
    "warning_acknowledgement_required",
];

/// Used when an error has no code of its own.
pub fn default_code(status: StatusCode) -> &'static str {
    match status {
        StatusCode::UNAUTHORIZED => "unauthorized",
        StatusCode::FORBIDDEN => "forbidden",
        StatusCode::NOT_FOUND => "not_found",
        StatusCode::METHOD_NOT_ALLOWED => "method_not_allowed",
        StatusCode::CONFLICT => "conflict",
        StatusCode::PAYLOAD_TOO_LARGE => "payload_too_large",
        StatusCode::UNSUPPORTED_MEDIA_TYPE => "unsupported_media_type",
        StatusCode::TOO_MANY_REQUESTS => "RATE_LIMITED",
        status if status.is_server_error() => "internal_error",
        _ => "invalid_request",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_sorted_and_unique() {
        assert!(ERROR_CODES.windows(2).all(|pair| pair[0] < pair[1]));
    }

    #[test]
    fn every_error_status_has_a_listed_default_code() {
        for (status, code) in [
            (400, "invalid_request"),
            (401, "unauthorized"),
            (403, "forbidden"),
            (404, "not_found"),
            (405, "method_not_allowed"),
            (409, "conflict"),
            (413, "payload_too_large"),
            (415, "unsupported_media_type"),
            (418, "invalid_request"),
            (422, "invalid_request"),
            (429, "RATE_LIMITED"),
            (500, "internal_error"),
            (503, "internal_error"),
        ] {
            let actual = default_code(StatusCode::from_u16(status).unwrap());
            assert_eq!(actual, code, "{status}");
            assert!(ERROR_CODES.contains(&actual), "{status}");
        }
    }
}
