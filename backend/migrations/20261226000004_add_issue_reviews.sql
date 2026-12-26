-- Ratings and comments of members on single issues (CO-002).
-- Averages are always computed from these rows; there is no stored aggregate that could go stale.
CREATE TABLE issue_ratings (
    issue_id INT UNSIGNED NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    score TINYINT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (issue_id, user_id),
    INDEX idx_issue_ratings_user (user_id),
    CONSTRAINT chk_issue_rating_score CHECK (score BETWEEN 1 AND 5),
    CONSTRAINT fk_issue_rating_issue FOREIGN KEY (issue_id)
        REFERENCES issues(id) ON DELETE CASCADE,
    CONSTRAINT fk_issue_rating_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Comments are plain text without replies, so they disappear together with their author.
CREATE TABLE issue_comments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    issue_id INT UNSIGNED NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    -- Chosen by the client; a repeated request finds the comment it already created.
    client_comment_id CHAR(36) NOT NULL,
    content TEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- NULL until the author changes the text.
    edited_at DATETIME NULL,
    UNIQUE INDEX uq_issue_comments_client (user_id, client_comment_id),
    INDEX idx_issue_comments_issue (issue_id, id),
    CONSTRAINT fk_issue_comment_issue FOREIGN KEY (issue_id)
        REFERENCES issues(id) ON DELETE CASCADE,
    CONSTRAINT fk_issue_comment_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
