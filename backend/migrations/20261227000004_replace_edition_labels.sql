-- Copies and wishes refer to the issue of an edition instead of carrying free text (SV-013).
-- LILLY has no production data yet, so existing texts are dropped without a replacement.

ALTER TABLE collection_entries
    DROP COLUMN edition_label,
    -- FALSE means "edition unknown" for a copy and "any edition" for a wish. The entry then
    -- points to the issue that stands for all editions with the same novels.
    ADD COLUMN edition_specified BOOLEAN NOT NULL DEFAULT TRUE AFTER copy_number;

-- An offered issue can now fulfil a wish for another edition of the same novel. Both issues are
-- part of the agreement, so a later change of either one is detected.
ALTER TABLE trade_items
    DROP COLUMN edition_label_snapshot,
    DROP COLUMN wanted_edition_label_snapshot,
    ADD COLUMN edition_specified_snapshot BOOLEAN NOT NULL DEFAULT TRUE AFTER copy_number_snapshot,
    ADD COLUMN wanted_issue_id_snapshot INT UNSIGNED NULL AFTER edition_specified_snapshot,
    ADD COLUMN wanted_edition_specified_snapshot BOOLEAN NOT NULL DEFAULT TRUE
        AFTER wanted_issue_id_snapshot;

UPDATE trade_items SET wanted_issue_id_snapshot = issue_id;

ALTER TABLE trade_items
    MODIFY COLUMN wanted_issue_id_snapshot INT UNSIGNED NOT NULL,
    -- New rows always state what was agreed; the defaults above only served existing rows.
    ALTER COLUMN edition_specified_snapshot DROP DEFAULT,
    ALTER COLUMN wanted_edition_specified_snapshot DROP DEFAULT,
    ADD CONSTRAINT fk_trade_item_wanted_issue FOREIGN KEY (wanted_issue_id_snapshot)
        REFERENCES issues(id) ON DELETE RESTRICT;
