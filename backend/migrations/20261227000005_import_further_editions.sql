-- An import now covers several editions, which can contain the same numbers (DI-042).
-- Existing rows describe the main edition, whose key is '1' in every series.
ALTER TABLE import_job_results
    ADD COLUMN edition_key VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '1'
        AFTER job_id,
    -- Last number of an issue that carries several.
    ADD COLUMN issue_number_end INT UNSIGNED NULL AFTER issue_number,
    ADD UNIQUE INDEX uq_import_job_results_issue (job_id, edition_key, issue_number),
    DROP INDEX idx_import_job_results_job_issue,
    ADD CONSTRAINT chk_import_job_results_number_range
        CHECK (issue_number_end IS NULL OR issue_number_end > issue_number);

ALTER TABLE import_job_errors
    ADD COLUMN edition_key VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '1'
        AFTER source_key;

-- Further editions are released one by one. The main edition is released with its series.
ALTER TABLE series_publication_events
    ADD COLUMN edition_key VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '1'
        AFTER series_id;
