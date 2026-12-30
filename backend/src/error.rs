use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::json;
use std::collections::BTreeMap;

use crate::error_codes::{ERROR_CODES, default_code};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    BadRequest(String),

    #[error("{message}")]
    BadRequestWithCode { message: String, code: String },

    #[error("Validation failed")]
    Validation { fields: BTreeMap<String, String> },

    #[error("{0}")]
    PayloadTooLarge(String),

    #[error("{message}")]
    PayloadTooLargeWithCode { message: String, code: String },

    #[error("{0}")]
    Conflict(String),

    #[error("{message}")]
    ConflictWithCode { message: String, code: String },

    #[error("{0}")]
    Unauthorized(String),

    #[error("{message}")]
    UnauthorizedWithCode { message: String, code: String },

    /// The access token is missing, expired or revoked, and nothing has been done yet. A client may
    /// renew the session and repeat the request, which would be wrong after a rejected password.
    #[error("{0}")]
    SessionRequired(String),

    #[error("{message}")]
    Forbidden {
        message: String,
        code: Option<String>,
    },

    #[error("{message}")]
    TooManyRequests {
        message: String,
        code: String,
        retry_after_seconds: u64,
    },

    #[error("{0}")]
    #[allow(dead_code)]
    NotFound(String),

    #[error("{message}")]
    ServiceUnavailable { message: String, code: String },

    #[error("Internal server error")]
    InternalError(#[source] anyhow::Error),
}

// Manual From implementation to wrap any error via anyhow
impl From<sqlx::Error> for AppError {
    fn from(err: sqlx::Error) -> Self {
        tracing::error!("Database error: {:?}", err);
        AppError::InternalError(err.into())
    }
}

impl From<jsonwebtoken::errors::Error> for AppError {
    fn from(err: jsonwebtoken::errors::Error) -> Self {
        use jsonwebtoken::errors::ErrorKind;
        match err.kind() {
            ErrorKind::InvalidToken
            | ErrorKind::InvalidSignature
            | ErrorKind::ExpiredSignature
            | ErrorKind::InvalidAudience
            | ErrorKind::InvalidIssuer
            | ErrorKind::ImmatureSignature => {
                tracing::warn!("JWT validation error: {:?}", err);
                AppError::Unauthorized("Invalid token".to_string())
            }
            _ => {
                tracing::error!("JWT error: {:?}", err);
                AppError::InternalError(err.into())
            }
        }
    }
}

impl AppError {
    fn status(&self) -> StatusCode {
        match self {
            Self::BadRequest(_) | Self::BadRequestWithCode { .. } | Self::Validation { .. } => {
                StatusCode::BAD_REQUEST
            }
            Self::PayloadTooLarge(_) | Self::PayloadTooLargeWithCode { .. } => {
                StatusCode::PAYLOAD_TOO_LARGE
            }
            Self::Conflict(_) | Self::ConflictWithCode { .. } => StatusCode::CONFLICT,
            Self::Unauthorized(_)
            | Self::UnauthorizedWithCode { .. }
            | Self::SessionRequired(_) => StatusCode::UNAUTHORIZED,
            Self::Forbidden { .. } => StatusCode::FORBIDDEN,
            Self::TooManyRequests { .. } => StatusCode::TOO_MANY_REQUESTS,
            Self::NotFound(_) => StatusCode::NOT_FOUND,
            Self::ServiceUnavailable { .. } => StatusCode::SERVICE_UNAVAILABLE,
            Self::InternalError(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }

    /// The stable code that clients translate. The message is for developers only.
    pub fn code(&self) -> &str {
        match self {
            Self::BadRequestWithCode { code, .. }
            | Self::PayloadTooLargeWithCode { code, .. }
            | Self::ConflictWithCode { code, .. }
            | Self::UnauthorizedWithCode { code, .. }
            | Self::Forbidden {
                code: Some(code), ..
            }
            | Self::TooManyRequests { code, .. }
            | Self::ServiceUnavailable { code, .. } => code,
            Self::Validation { .. } => "validation_failed",
            Self::SessionRequired(_) => "SESSION_REQUIRED",
            _ => default_code(self.status()),
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let code = self.code();
        debug_assert!(
            ERROR_CODES.contains(&code),
            "{code} is missing in ERROR_CODES"
        );
        let mut body = json!({ "error": self.to_string(), "code": code });
        let mut retry_after = None;
        match &self {
            Self::Validation { fields } => body["fields"] = json!(fields),
            Self::TooManyRequests {
                retry_after_seconds,
                ..
            } => {
                body["retry_after_seconds"] = json!(retry_after_seconds);
                retry_after = Some(HeaderValue::from(*retry_after_seconds));
            }
            _ => {}
        }
        let mut response = (self.status(), axum::Json(body)).into_response();
        if let Some(retry_after) = retry_after {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, retry_after);
        }
        response
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::StatusCode;

    #[test]
    fn test_bad_request_status() {
        let error = AppError::BadRequest("invalid input".to_string());
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn bad_request_with_code_has_machine_readable_code() {
        let response = AppError::BadRequestWithCode {
            message: "Reset token invalid".to_string(),
            code: "PASSWORD_RESET_TOKEN_INVALID".to_string(),
        }
        .into_response();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn validation_error_contains_field_messages() {
        let error = AppError::Validation {
            fields: BTreeMap::from([("email".to_string(), "Invalid email".to_string())]),
        };
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn test_conflict_status() {
        let error = AppError::Conflict("invalid state transition".to_string());
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::CONFLICT);
    }

    #[test]
    fn test_payload_too_large_status() {
        let error = AppError::PayloadTooLarge("too large".to_string());
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[test]
    fn test_conflict_with_code_status() {
        let error = AppError::ConflictWithCode {
            message: "review required".to_string(),
            code: "review_required".to_string(),
        };
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::CONFLICT);
    }

    #[test]
    fn test_unauthorized_status() {
        let error = AppError::Unauthorized("not logged in".to_string());
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    #[test]
    fn test_forbidden_status() {
        let error = AppError::Forbidden {
            message: "access denied".to_string(),
            code: None,
        };
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn test_forbidden_with_code_includes_code_in_response() {
        let error = AppError::Forbidden {
            message: "Email not verified".to_string(),
            code: Some("EMAIL_NOT_VERIFIED".to_string()),
        };
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn rate_limit_error_uses_too_many_requests_status() {
        let error = AppError::TooManyRequests {
            message: "Too many attempts".to_string(),
            code: "RATE_LIMITED".to_string(),
            retry_after_seconds: 42,
        };
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(response.headers()[header::RETRY_AFTER], "42");
    }

    #[test]
    fn test_not_found_status() {
        let error = AppError::NotFound("resource missing".to_string());
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn test_internal_error_status() {
        let error = AppError::InternalError(anyhow::anyhow!("something broke"));
        let response = error.into_response();
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    }

    async fn body(error: AppError) -> (StatusCode, serde_json::Value) {
        let response = error.into_response();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), 65_536)
            .await
            .unwrap();
        (status, serde_json::from_slice(&bytes).unwrap())
    }

    #[tokio::test]
    async fn every_variant_answers_with_a_code() {
        let text = || "For developers".to_string();
        for (error, status, code) in [
            (AppError::BadRequest(text()), 400, "invalid_request"),
            (
                AppError::BadRequestWithCode {
                    message: text(),
                    code: "invalid_csv_header".to_string(),
                },
                400,
                "invalid_csv_header",
            ),
            (AppError::PayloadTooLarge(text()), 413, "payload_too_large"),
            (
                AppError::PayloadTooLargeWithCode {
                    message: text(),
                    code: "photo_too_large".to_string(),
                },
                413,
                "photo_too_large",
            ),
            (AppError::Conflict(text()), 409, "conflict"),
            (
                AppError::ConflictWithCode {
                    message: text(),
                    code: "trade_closed".to_string(),
                },
                409,
                "trade_closed",
            ),
            (AppError::Unauthorized(text()), 401, "unauthorized"),
            (
                AppError::UnauthorizedWithCode {
                    message: text(),
                    code: "LOGIN_FAILED".to_string(),
                },
                401,
                "LOGIN_FAILED",
            ),
            (AppError::SessionRequired(text()), 401, "SESSION_REQUIRED"),
            (
                AppError::Forbidden {
                    message: text(),
                    code: None,
                },
                403,
                "forbidden",
            ),
            (
                AppError::Forbidden {
                    message: text(),
                    code: Some("ADMIN_REQUIRED".to_string()),
                },
                403,
                "ADMIN_REQUIRED",
            ),
            (AppError::NotFound(text()), 404, "not_found"),
            (
                AppError::ServiceUnavailable {
                    message: text(),
                    code: "FEEDBACK_UNAVAILABLE".to_string(),
                },
                503,
                "FEEDBACK_UNAVAILABLE",
            ),
        ] {
            assert_eq!(error.code(), code);
            let (actual, value) = body(error).await;
            assert_eq!(actual.as_u16(), status);
            assert_eq!(value, json!({ "error": "For developers", "code": code }));
        }
    }

    #[tokio::test]
    async fn additional_details_stay_next_to_the_code() {
        let (_, value) = body(AppError::Validation {
            fields: BTreeMap::from([("email".to_string(), "Invalid email".to_string())]),
        })
        .await;
        assert_eq!(
            value,
            json!({
                "error": "Validation failed",
                "code": "validation_failed",
                "fields": { "email": "Invalid email" }
            })
        );
        let (_, value) = body(AppError::TooManyRequests {
            message: "Too many attempts".to_string(),
            code: "RATE_LIMITED".to_string(),
            retry_after_seconds: 42,
        })
        .await;
        assert_eq!(
            value,
            json!({
                "error": "Too many attempts",
                "code": "RATE_LIMITED",
                "retry_after_seconds": 42
            })
        );
        let (_, value) = body(AppError::InternalError(anyhow::anyhow!("secret"))).await;
        assert_eq!(
            value,
            json!({ "error": "Internal server error", "code": "internal_error" })
        );
    }
}
