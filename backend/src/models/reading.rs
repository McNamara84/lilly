use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
#[schema(as = reading::ReadingStatus)]
pub enum ReadingStatus {
    Read,
    Unread,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
#[schema(as = reading::UpdateReadingStatusRequest)]
pub struct UpdateReadingStatusRequest {
    pub status: ReadingStatus,
}

#[derive(Debug, Default, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ReadNovelsQuery {
    /// Limit the result to one active series.
    pub series_slug: Option<String>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = reading::ReadNovelsResponse)]
pub struct ReadNovelsResponse {
    /// Novels in active series that the caller has marked as read. An issue counts as read when
    /// the list contains all of its novels.
    pub read_novel_ids: Vec<u32>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = reading::NovelReadingStatusResponse)]
pub struct NovelReadingStatusResponse {
    pub novel_id: u32,
    pub status: ReadingStatus,
    /// Time of the first "read" mark; null while the novel is unread.
    #[schema(format = "local-date-time")]
    pub read_at: Option<chrono::NaiveDateTime>,
    /// Every active series in which the novel appears, whatever the edition.
    pub series_progress: Vec<SeriesReadingProgress>,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[schema(as = reading::ReadingProgressResponse)]
pub struct ReadingProgressResponse {
    /// Every active series, including series without any read novel.
    pub series: Vec<SeriesReadingProgress>,
}

#[derive(Debug, Clone, PartialEq, Serialize, utoipa::ToSchema)]
#[schema(as = reading::SeriesReadingProgress)]
pub struct SeriesReadingProgress {
    pub series_id: u32,
    pub series_name: String,
    pub series_slug: String,
    /// Published novels of the main edition marked as read in any edition.
    pub read_count: u32,
    /// Novels in issues of the main edition published up to today (Europe/Berlin). Issues without
    /// a known date count as published because imports skip announced issues.
    pub published_count: u32,
    /// Null when the series has no published novel.
    pub progress_percent: Option<f64>,
}

impl SeriesReadingProgress {
    pub fn new(
        series_id: u32,
        series_name: String,
        series_slug: String,
        read_count: u32,
        published_count: u32,
    ) -> Self {
        Self {
            series_id,
            series_name,
            series_slug,
            read_count,
            published_count,
            progress_percent: (published_count > 0).then(|| {
                f64::from(read_count.min(published_count)) / f64::from(published_count) * 100.0
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn percent(read_count: u32, published_count: u32) -> Option<f64> {
        SeriesReadingProgress::new(
            1,
            "Test".to_string(),
            "test".to_string(),
            read_count,
            published_count,
        )
        .progress_percent
    }

    #[test]
    fn progress_handles_empty_and_complete_series() {
        assert_eq!(percent(0, 0), None);
        assert_eq!(percent(0, 4), Some(0.0));
        assert_eq!(percent(1, 4), Some(25.0));
        assert_eq!(percent(4, 4), Some(100.0));
    }

    #[test]
    fn only_documented_status_values_are_accepted() {
        assert!(matches!(
            serde_json::from_str::<UpdateReadingStatusRequest>(r#"{"status":"read"}"#),
            Ok(UpdateReadingStatusRequest {
                status: ReadingStatus::Read
            })
        ));
        for body in [
            r#"{"status":"owned"}"#,
            r#"{"status":null}"#,
            r#"{"status":true}"#,
            "{}",
        ] {
            assert!(
                serde_json::from_str::<UpdateReadingStatusRequest>(body).is_err(),
                "{body}"
            );
        }
    }
}
