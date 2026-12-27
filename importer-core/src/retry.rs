//! Bounded repetition of source requests that failed temporarily.

use std::time::Duration;

use crate::{AdapterError, IssueData, WikiAdapter};

pub const MAX_FETCH_ATTEMPTS: u8 = 8;

pub async fn fetch_issue_details_with_retry(
    adapter: &dyn WikiAdapter,
    issue_number: u32,
) -> Result<IssueData, AdapterError> {
    with_retry(|| adapter.fetch_issue_details(issue_number)).await
}

pub(crate) async fn with_retry<T, F>(mut request: impl FnMut() -> F) -> Result<T, AdapterError>
where
    F: Future<Output = Result<T, AdapterError>>,
{
    let mut attempt = 1u8;
    loop {
        match request().await {
            Ok(value) => return Ok(value),
            Err(error) if attempt < MAX_FETCH_ATTEMPTS && is_transient(&error) => {
                tokio::time::sleep(fetch_retry_delay(attempt)).await;
                attempt += 1;
            }
            Err(error) => return Err(error),
        }
    }
}

pub async fn fetch_issue_list_with_retry(
    adapter: &dyn WikiAdapter,
) -> Result<Vec<u32>, AdapterError> {
    let mut attempt = 1u8;
    loop {
        match adapter.fetch_issue_list().await {
            Ok(issue_numbers) => return Ok(issue_numbers),
            Err(error) if attempt < MAX_FETCH_ATTEMPTS && is_transient(&error) => {
                tracing::warn!(
                    adapter = adapter.name(),
                    attempt,
                    max_attempts = MAX_FETCH_ATTEMPTS,
                    error = %error,
                    "Transient issue list fetch failed; retrying"
                );
                tokio::time::sleep(fetch_retry_delay(attempt)).await;
                attempt += 1;
            }
            Err(error) => return Err(error),
        }
    }
}

#[must_use]
pub fn is_transient(error: &AdapterError) -> bool {
    match error {
        AdapterError::RateLimited | AdapterError::TemporarilyUnavailable(_) => true,
        AdapterError::Network(error) => error
            .status()
            .is_none_or(|status| matches!(status.as_u16(), 408 | 429 | 500..=599)),
        _ => false,
    }
}

#[must_use]
pub fn fetch_retry_delay(attempt: u8) -> Duration {
    Duration::from_secs(1_u64 << attempt.saturating_sub(1).min(2))
}
