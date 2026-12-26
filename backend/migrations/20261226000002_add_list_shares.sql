-- Opt-in public links for the wanted list and the trade list (CO-003).
-- Both lists stay projections of collection_entries. A row only stores the owner's sharing
-- choice and is kept while sharing is disabled, so that enabling restores the same link.
CREATE TABLE list_shares (
    user_id INT UNSIGNED NOT NULL,
    list_type ENUM('wanted', 'trade') NOT NULL,
    share_token CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    show_edition BOOLEAN NOT NULL DEFAULT FALSE,
    show_condition BOOLEAN NOT NULL DEFAULT FALSE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, list_type),
    UNIQUE INDEX idx_list_shares_token (share_token),
    CONSTRAINT fk_list_shares_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
