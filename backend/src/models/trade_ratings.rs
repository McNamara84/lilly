use std::collections::BTreeMap;

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};

pub const MIN_SCORE: u8 = 1;
pub const MAX_SCORE: u8 = 5;

/// Scores for the other participant. 1 is the worst and 5 the best value of both scales.
#[derive(Debug, Clone, Copy, Deserialize, utoipa::ToSchema)]
#[schema(as = trade_ratings::RateTradeRequest)]
pub struct RateTradeRequest {
    /// Kept agreements, answered messages and shipped as arranged.
    #[schema(minimum = 1, maximum = 5)]
    pub reliability: u8,
    /// The received issues matched the condition stated for them.
    #[schema(minimum = 1, maximum = 5)]
    pub condition_accuracy: u8,
}

impl RateTradeRequest {
    pub fn validate(self) -> Result<Self, BTreeMap<String, String>> {
        let fields = [
            ("reliability", self.reliability),
            ("condition_accuracy", self.condition_accuracy),
        ]
        .into_iter()
        .filter(|(_, score)| !(MIN_SCORE..=MAX_SCORE).contains(score))
        .map(|(field, _)| {
            (
                field.to_string(),
                format!("Score must be between {MIN_SCORE} and {MAX_SCORE}"),
            )
        })
        .collect::<BTreeMap<_, _>>();
        if fields.is_empty() {
            Ok(self)
        } else {
            Err(fields)
        }
    }
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct TradeRatingRow {
    pub trade_id: u32,
    pub rated_user_id: u32,
    pub reliability: u8,
    pub condition_accuracy: u8,
    pub updated_at: NaiveDateTime,
}

/// One rating inside a trade that both participants can see.
#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[schema(as = trade_ratings::TradeRatingResponse)]
pub struct TradeRatingResponse {
    #[schema(minimum = 1, maximum = 5)]
    pub reliability: u8,
    #[schema(minimum = 1, maximum = 5)]
    pub condition_accuracy: u8,
    #[schema(format = "local-date-time")]
    pub updated_at: NaiveDateTime,
}

impl From<&TradeRatingRow> for TradeRatingResponse {
    fn from(row: &TradeRatingRow) -> Self {
        Self {
            reliability: row.reliability,
            condition_accuracy: row.condition_accuracy,
            updated_at: row.updated_at,
        }
    }
}

#[derive(Debug, sqlx::FromRow)]
pub struct RatingSummaryRow {
    pub user_id: u32,
    pub rating_count: i64,
    pub reliability_average: f64,
    pub condition_accuracy_average: f64,
}

/// Averages of all ratings one member received for completed trades.
#[derive(Debug, Clone, Default, PartialEq, Serialize, utoipa::ToSchema)]
#[schema(as = trade_ratings::RatingSummary)]
pub struct RatingSummary {
    pub count: u32,
    /// Rounded to one decimal place; null while there is no rating.
    pub reliability_average: Option<f64>,
    /// Rounded to one decimal place; null while there is no rating.
    pub condition_accuracy_average: Option<f64>,
}

impl From<&RatingSummaryRow> for RatingSummary {
    fn from(row: &RatingSummaryRow) -> Self {
        Self {
            count: u32::try_from(row.rating_count).unwrap_or(u32::MAX),
            reliability_average: Some(one_decimal(row.reliability_average)),
            condition_accuracy_average: Some(one_decimal(row.condition_accuracy_average)),
        }
    }
}

pub fn one_decimal(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scores_outside_the_documented_scale_name_the_field() {
        let request = |reliability, condition_accuracy| RateTradeRequest {
            reliability,
            condition_accuracy,
        };
        for score in MIN_SCORE..=MAX_SCORE {
            assert!(request(score, score).validate().is_ok());
        }
        let fields = request(0, 5).validate().unwrap_err();
        assert_eq!(fields.keys().collect::<Vec<_>>(), ["reliability"]);
        let fields = request(6, 0).validate().unwrap_err();
        assert_eq!(
            fields.keys().collect::<Vec<_>>(),
            ["condition_accuracy", "reliability"]
        );
    }

    #[test]
    fn summaries_round_averages_and_stay_empty_without_ratings() {
        let summary = RatingSummary::from(&RatingSummaryRow {
            user_id: 1,
            rating_count: 3,
            reliability_average: 14.0 / 3.0,
            condition_accuracy_average: 4.0,
        });
        assert_eq!(summary.count, 3);
        assert_eq!(summary.reliability_average, Some(4.7));
        assert_eq!(summary.condition_accuracy_average, Some(4.0));
        assert_eq!(
            serde_json::to_value(RatingSummary::default()).unwrap(),
            serde_json::json!({
                "count": 0,
                "reliability_average": null,
                "condition_accuracy_average": null
            })
        );
    }
}
