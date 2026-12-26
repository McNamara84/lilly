-- Optional partner ratings after a completed trade (TA-007).
-- A trade has exactly two participants, so (trade_id, rated_user_id) identifies one rating.
-- Averages are always computed from these rows; there is no stored aggregate that could go stale.
CREATE TABLE trade_ratings (
    trade_id INT UNSIGNED NOT NULL,
    rated_user_id INT UNSIGNED NOT NULL,
    -- NULL once the rating account has been erased. The numbers stay without a reference to it.
    rater_id INT UNSIGNED NULL,
    reliability TINYINT UNSIGNED NOT NULL,
    condition_accuracy TINYINT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (trade_id, rated_user_id),
    UNIQUE INDEX idx_trade_ratings_rater (trade_id, rater_id),
    INDEX idx_trade_ratings_rated_user (rated_user_id),
    CONSTRAINT chk_trade_rating_reliability CHECK (reliability BETWEEN 1 AND 5),
    CONSTRAINT chk_trade_rating_condition CHECK (condition_accuracy BETWEEN 1 AND 5),
    CONSTRAINT fk_trade_rating_trade FOREIGN KEY (trade_id)
        REFERENCES trades(id) ON DELETE CASCADE,
    CONSTRAINT fk_trade_rating_rated_user FOREIGN KEY (rated_user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_trade_rating_rater FOREIGN KEY (rater_id)
        REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The community statistics read completed trades by their completion time (CO-005).
CREATE INDEX idx_trades_status_completed ON trades (status, completed_at);
