-- Feedback waits here until every administrator received it by mail (UX-002). The content is erased
-- after the last delivery and at the latest after 14 days, the delivery records after 30 days.

CREATE TABLE feedback_submissions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    -- Chosen by the browser, so that a repeated request does not send a second mail.
    submission_key CHAR(36) NOT NULL,
    category ENUM('bug', 'idea', 'usability', 'other') NULL,
    -- NULL once the content was erased.
    message TEXT NULL,
    -- Route pattern without identifiers or query parameters.
    route VARCHAR(200) NULL,
    app_version VARCHAR(50) NULL,
    authenticated BOOLEAN NOT NULL,
    -- Set only if a signed-in person allowed a reply.
    user_id INT UNSIGNED NULL,
    -- Entered voluntarily by a person without a session.
    contact_email VARCHAR(255) NULL,
    created_at DATETIME(6) NOT NULL,
    CONSTRAINT uq_feedback_submissions_key UNIQUE (submission_key),
    CONSTRAINT fk_feedback_submissions_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_feedback_submissions_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One separate mail per administrator, so recipients never see each other's address.
CREATE TABLE feedback_deliveries (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    submission_id INT UNSIGNED NOT NULL,
    recipient_id INT UNSIGNED NOT NULL,
    status ENUM('pending', 'sent', 'failed') NOT NULL DEFAULT 'pending',
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    -- Also the lease of a running attempt: nobody else may try before this time.
    next_attempt_at DATETIME(6) NOT NULL,
    -- Kind of the last failure, never the text of the mail server.
    failure VARCHAR(40) NULL,
    sent_at DATETIME(6) NULL,
    CONSTRAINT uq_feedback_deliveries_recipient UNIQUE (submission_id, recipient_id),
    CONSTRAINT fk_feedback_deliveries_submission FOREIGN KEY (submission_id)
        REFERENCES feedback_submissions(id) ON DELETE CASCADE,
    CONSTRAINT fk_feedback_deliveries_recipient FOREIGN KEY (recipient_id)
        REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_feedback_deliveries_due (status, next_attempt_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
