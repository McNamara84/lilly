-- Editions of a series, the novels they contain, and the issues that belong to them (DI-041).
CREATE TABLE editions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    series_id INT UNSIGNED NOT NULL,
    -- Stable identity within the series, for example "2". Names can change.
    edition_key VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    name VARCHAR(100) NOT NULL,
    -- How collectors recognise a copy, for example a green border.
    identification VARCHAR(255) NULL,
    sort_order SMALLINT UNSIGNED NOT NULL,
    is_main BOOLEAN NOT NULL DEFAULT FALSE,
    active BOOLEAN NOT NULL DEFAULT FALSE,
    source_url VARCHAR(500) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    -- NULL for all other editions, which the unique index therefore ignores.
    main_marker TINYINT UNSIGNED AS (IF(is_main, 1, NULL)) VIRTUAL,
    UNIQUE INDEX uq_editions_key (series_id, edition_key),
    UNIQUE INDEX uq_editions_main (series_id, main_marker),
    -- Target of the foreign key that keeps issues within their own series.
    UNIQUE INDEX uq_editions_series (id, series_id),
    CONSTRAINT fk_editions_series FOREIGN KEY (series_id)
        REFERENCES series(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The story itself, independent of the editions in which it appeared.
CREATE TABLE novels (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(500) NOT NULL,
    source_key VARCHAR(64) NULL,
    source_record_id VARCHAR(255) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Only needed while this migration links existing issues; removed below.
    migrated_issue_id INT UNSIGNED NULL,
    UNIQUE INDEX uq_novels_source_identity (source_key, source_record_id),
    UNIQUE INDEX uq_novels_migrated_issue (migrated_issue_id),
    CONSTRAINT chk_novels_source_identity_complete
        CHECK ((source_key IS NULL) = (source_record_id IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE issue_novels (
    issue_id INT UNSIGNED NOT NULL,
    -- Order within the issue, starting at 1.
    position TINYINT UNSIGNED NOT NULL,
    novel_id INT UNSIGNED NOT NULL,
    PRIMARY KEY (issue_id, position),
    UNIQUE INDEX uq_issue_novels_novel (issue_id, novel_id),
    INDEX idx_issue_novels_novel (novel_id, issue_id),
    CONSTRAINT chk_issue_novels_position CHECK (position >= 1),
    CONSTRAINT fk_issue_novels_issue FOREIGN KEY (issue_id)
        REFERENCES issues(id) ON DELETE CASCADE,
    CONSTRAINT fk_issue_novels_novel FOREIGN KEY (novel_id)
        REFERENCES novels(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The catalogue so far contains first editions only.
INSERT INTO editions (series_id, edition_key, name, sort_order, is_main, active)
SELECT id, '1', '1. Auflage', 1, TRUE, TRUE FROM series ORDER BY id;

ALTER TABLE issues
    ADD COLUMN edition_id INT UNSIGNED NULL AFTER series_id,
    -- Last number of an issue that carries several, for example 751 for the double issue 750/751.
    ADD COLUMN issue_number_end INT UNSIGNED NULL AFTER issue_number,
    ADD CONSTRAINT chk_issues_number_range
        CHECK (issue_number_end IS NULL OR issue_number_end > issue_number);

UPDATE issues i
JOIN editions e ON e.series_id = i.series_id AND e.is_main
SET i.edition_id = e.id;

INSERT INTO novels (title, source_key, source_record_id, migrated_issue_id)
SELECT title, source_key, source_record_id, id FROM issues ORDER BY id;

INSERT INTO issue_novels (issue_id, position, novel_id)
SELECT migrated_issue_id, 1, id FROM novels ORDER BY id;

ALTER TABLE novels
    DROP INDEX uq_novels_migrated_issue,
    DROP COLUMN migrated_issue_id;

-- The foreign key to series needs an index at all times, so the replacement comes first.
ALTER TABLE issues
    ADD INDEX idx_issues_series_edition_number (series_id, edition_id, issue_number);

ALTER TABLE issues
    DROP INDEX idx_issues_series_number,
    ADD UNIQUE INDEX uq_issues_edition_number (edition_id, issue_number);

ALTER TABLE issues
    MODIFY COLUMN edition_id INT UNSIGNED NOT NULL,
    ADD CONSTRAINT fk_issues_edition FOREIGN KEY (edition_id, series_id)
        REFERENCES editions(id, series_id) ON DELETE CASCADE;

-- Together with uq_editions_main, these triggers guarantee exactly one main edition per series.
-- Deleting a series still removes its editions, because cascades do not fire triggers.
CREATE TRIGGER trg_series_create_main_edition
AFTER INSERT ON series
FOR EACH ROW
INSERT INTO editions (series_id, edition_key, name, sort_order, is_main, active)
VALUES (NEW.id, '1', '1. Auflage', 1, TRUE, TRUE);

CREATE TRIGGER trg_editions_keep_main_update
BEFORE UPDATE ON editions
FOR EACH ROW
BEGIN
    IF OLD.is_main AND (NOT NEW.is_main OR NEW.series_id <> OLD.series_id) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A series must keep its main edition';
    END IF;
END;

CREATE TRIGGER trg_editions_keep_main_delete
BEFORE DELETE ON editions
FOR EACH ROW
BEGIN
    IF OLD.is_main THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A series must keep its main edition';
    END IF;
END;
