-- Reading status, ratings and comments belong to a novel, not to a single issue (SV-012).
-- Every edition of a novel therefore shares them.

-- A row means "read", its absence "unread". Deliberately independent of collection_entries:
-- borrowed issues can be read, and removing a copy keeps the reading history.
CREATE TABLE novel_reading_status (
    user_id INT UNSIGNED NOT NULL,
    novel_id INT UNSIGNED NOT NULL,
    read_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, novel_id),
    INDEX idx_novel_reading_status_novel (novel_id),
    CONSTRAINT fk_novel_reading_status_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_novel_reading_status_novel FOREIGN KEY (novel_id)
        REFERENCES novels(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Averages are always computed from these rows; there is no stored aggregate that could go stale.
CREATE TABLE novel_ratings (
    novel_id INT UNSIGNED NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    score TINYINT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (novel_id, user_id),
    INDEX idx_novel_ratings_user (user_id),
    CONSTRAINT chk_novel_rating_score CHECK (score BETWEEN 1 AND 5),
    CONSTRAINT fk_novel_rating_novel FOREIGN KEY (novel_id)
        REFERENCES novels(id) ON DELETE CASCADE,
    CONSTRAINT fk_novel_rating_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Who read an issue has read all of its novels. The first time counts.
INSERT INTO novel_reading_status (user_id, novel_id, read_at)
SELECT rs.user_id, contents.novel_id, MIN(rs.read_at)
FROM issue_reading_status rs
JOIN issue_novels contents ON contents.issue_id = rs.issue_id
GROUP BY rs.user_id, contents.novel_id;

-- So far every issue contains exactly one novel. Should a member have rated two issues with the
-- same novel, the latest rating counts.
INSERT INTO novel_ratings (novel_id, user_id, score, created_at, updated_at)
SELECT novel_id, user_id, score, created_at, updated_at
FROM (
    SELECT contents.novel_id, r.user_id, r.score, r.created_at, r.updated_at,
           ROW_NUMBER() OVER (
               PARTITION BY contents.novel_id, r.user_id
               ORDER BY r.updated_at DESC, r.issue_id DESC
           ) AS recency
    FROM issue_ratings r
    JOIN issue_novels contents ON contents.issue_id = r.issue_id AND contents.position = 1
) ranked
WHERE recency = 1;

DROP TABLE issue_reading_status;
DROP TABLE issue_ratings;

-- Comments keep their table and with it the next free ID: reports refer to comments that no longer
-- exist, so an ID must never be used twice.
RENAME TABLE issue_comments TO novel_comments;

ALTER TABLE novel_comments
    ADD COLUMN novel_id INT UNSIGNED NULL AFTER id;

UPDATE novel_comments c
JOIN issue_novels contents ON contents.issue_id = c.issue_id AND contents.position = 1
SET c.novel_id = contents.novel_id;

ALTER TABLE novel_comments
    DROP FOREIGN KEY fk_issue_comment_issue,
    DROP FOREIGN KEY fk_issue_comment_user,
    DROP INDEX idx_issue_comments_issue,
    DROP COLUMN issue_id,
    RENAME INDEX uq_issue_comments_client TO uq_novel_comments_client,
    MODIFY COLUMN novel_id INT UNSIGNED NOT NULL,
    ADD INDEX idx_novel_comments_novel (novel_id, id);

ALTER TABLE novel_comments
    ADD CONSTRAINT fk_novel_comment_novel FOREIGN KEY (novel_id)
        REFERENCES novels(id) ON DELETE CASCADE,
    ADD CONSTRAINT fk_novel_comment_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE content_reports
    DROP CONSTRAINT chk_content_reports_subject,
    ADD COLUMN comment_novel_id INT UNSIGNED NULL AFTER comment_author_id;

UPDATE content_reports r
JOIN issue_novels contents ON contents.issue_id = r.comment_issue_id AND contents.position = 1
SET r.comment_novel_id = contents.novel_id;

ALTER TABLE content_reports
    DROP FOREIGN KEY fk_content_reports_comment_issue,
    DROP INDEX fk_content_reports_comment_issue,
    DROP COLUMN comment_issue_id;

-- The new rule also proves that no report about a comment lost its novel.
ALTER TABLE content_reports
    ADD CONSTRAINT fk_content_reports_comment_novel FOREIGN KEY (comment_novel_id)
        REFERENCES novels(id) ON DELETE CASCADE,
    ADD CONSTRAINT chk_content_reports_subject CHECK (
        (comment_id IS NOT NULL AND comment_author_id IS NOT NULL
            AND comment_novel_id IS NOT NULL AND trade_id IS NULL)
        OR (comment_id IS NULL AND comment_author_id IS NULL
            AND comment_novel_id IS NULL AND trade_id IS NOT NULL)
    );
