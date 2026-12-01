-- Horizon 4: Tamper-Evident Hash-Chained Audit Log.
-- Safe to run repeatedly. Preserves legacy audit_log rows while chaining all new entries.

ALTER TABLE audit_log
    ADD COLUMN IF NOT EXISTS prev_hash CHAR(64),
    ADD COLUMN IF NOT EXISTS entry_hash CHAR(64);

CREATE INDEX IF NOT EXISTS idx_audit_log_entry_hash
    ON audit_log(id ASC)
    WHERE entry_hash IS NOT NULL;
