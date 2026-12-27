-- Reports about comments and received trade ratings (CO-006, TA-008).
CREATE TABLE content_reports (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    -- For a rating this is also the rated member: nobody else can report it.
    reporter_id INT UNSIGNED NOT NULL,
    -- Set for reports about a comment. There is no foreign key on purpose: the report stays open
    -- when the author deletes the comment, so that administrators learn what happened.
    comment_id INT UNSIGNED NULL,
    comment_author_id INT UNSIGNED NULL,
    comment_issue_id INT UNSIGNED NULL,
    -- Set for reports about the rating that the reporter received for this trade.
    trade_id INT UNSIGNED NULL,
    reason ENUM(
        'insult', 'spam', 'personal_data', 'illegal', 'spoiler',
        'unrelated', 'retaliation', 'pressure', 'mistake',
        'other'
    ) NOT NULL,
    -- Optional explanation. It is erased together with the decision.
    note VARCHAR(500) NULL,
    -- SHA-256 of the reported content: shows a later change without keeping earlier versions.
    content_hash CHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    -- NULL while the report is open.
    outcome ENUM('removed', 'dismissed') NULL,
    closed_at DATETIME(6) NULL,
    closed_by INT UNSIGNED NULL,
    -- NULL for closed reports, which the unique indexes therefore ignore.
    open_marker TINYINT UNSIGNED AS (IF(outcome IS NULL, 1, NULL)) VIRTUAL,
    CONSTRAINT chk_content_reports_subject CHECK (
        (comment_id IS NOT NULL AND comment_author_id IS NOT NULL
            AND comment_issue_id IS NOT NULL AND trade_id IS NULL)
        OR (comment_id IS NULL AND comment_author_id IS NULL
            AND comment_issue_id IS NULL AND trade_id IS NOT NULL)
    ),
    UNIQUE INDEX uq_content_reports_comment (comment_id, reporter_id, open_marker),
    UNIQUE INDEX uq_content_reports_rating (trade_id, reporter_id, open_marker),
    INDEX idx_content_reports_open (open_marker, id),
    INDEX idx_content_reports_closed (closed_at),
    CONSTRAINT fk_content_reports_reporter FOREIGN KEY (reporter_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_content_reports_comment_author FOREIGN KEY (comment_author_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_content_reports_comment_issue FOREIGN KEY (comment_issue_id)
        REFERENCES issues(id) ON DELETE CASCADE,
    CONSTRAINT fk_content_reports_trade FOREIGN KEY (trade_id)
        REFERENCES trades(id) ON DELETE CASCADE,
    CONSTRAINT fk_content_reports_closed_by FOREIGN KEY (closed_by)
        REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every rating that an administrator removed. The row also keeps the rating from being given again,
-- so it lasts as long as the trade and the rated account.
CREATE TABLE trade_rating_removals (
    trade_id INT UNSIGNED NOT NULL,
    rated_user_id INT UNSIGNED NOT NULL,
    -- NULL once the account of the administrator has been erased.
    removed_by INT UNSIGNED NULL,
    removed_at DATETIME(6) NOT NULL,
    PRIMARY KEY (trade_id, rated_user_id),
    CONSTRAINT fk_trade_rating_removals_trade FOREIGN KEY (trade_id)
        REFERENCES trades(id) ON DELETE CASCADE,
    CONSTRAINT fk_trade_rating_removals_rated_user FOREIGN KEY (rated_user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_trade_rating_removals_removed_by FOREIGN KEY (removed_by)
        REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE notifications
    MODIFY COLUMN kind ENUM(
        'trade_match',
        'trade_match_updated',
        'trade_proposed',
        'trade_accepted',
        'trade_cancelled',
        'trade_completion_confirmed',
        'trade_completed',
        'trade_message',
        'trade_rating_report_closed'
    ) NOT NULL;
