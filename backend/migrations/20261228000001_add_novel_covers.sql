-- Cover of the publication in which a novel appeared before the series existed, for example
-- "Gespenster-Krimi 66". It stands in for issues without a cover of their own or of the main edition.
ALTER TABLE novels
    ADD COLUMN cover_publication VARCHAR(100) NULL AFTER source_record_id,
    ADD COLUMN cover_local_path VARCHAR(500) NULL AFTER cover_publication,
    ADD COLUMN cover_source_file VARCHAR(255) NULL AFTER cover_local_path,
    ADD COLUMN cover_source_sha1 CHAR(40) NULL AFTER cover_source_file,
    ADD COLUMN cover_source_updated_at DATETIME NULL AFTER cover_source_sha1,
    -- The interface always names the origin of such a cover.
    ADD CONSTRAINT chk_novels_cover_publication
        CHECK ((cover_local_path IS NULL) = (cover_publication IS NULL));
