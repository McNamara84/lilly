-- Personal reading status (SV-010). A row means "read", its absence "unread".
-- Deliberately independent of collection_entries: borrowed issues can be read,
-- and removing a copy keeps the reading history.
CREATE TABLE issue_reading_status (
    user_id INT UNSIGNED NOT NULL,
    issue_id INT UNSIGNED NOT NULL,
    read_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, issue_id),
    INDEX idx_issue_reading_status_issue (issue_id),
    CONSTRAINT fk_issue_reading_status_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_issue_reading_status_issue FOREIGN KEY (issue_id)
        REFERENCES issues(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
