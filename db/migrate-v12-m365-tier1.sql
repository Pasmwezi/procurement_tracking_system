-- Microsoft 365 Tier 1 (Zero-Admin-Consent):
-- 1. Personal revocable Outlook/Teams .ics calendar subscription tokens
-- 2. SharePoint / OneDrive external document reference links per file
-- 3. Native Microsoft Teams Adaptive Card format on chasing webhooks

CREATE TABLE IF NOT EXISTS user_calendar_tokens (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    token_hash CHAR(64) NOT NULL UNIQUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    rotated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS file_external_links (
    id SERIAL PRIMARY KEY,
    file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    category VARCHAR(60) NOT NULL DEFAULT 'Other',
    title VARCHAR(200) NOT NULL,
    url TEXT NOT NULL,
    provider VARCHAR(32) NOT NULL DEFAULT 'sharepoint'
        CHECK (provider IN ('sharepoint', 'onedrive', 'teams', 'other')),
    version_note VARCHAR(255),
    added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_file_external_links_file
    ON file_external_links(file_id, created_at DESC);

ALTER TABLE chasing_webhooks
    ADD COLUMN IF NOT EXISTS payload_format VARCHAR(32) NOT NULL DEFAULT 'json';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chasing_webhooks_payload_format_check'
    ) THEN
        ALTER TABLE chasing_webhooks
            ADD CONSTRAINT chasing_webhooks_payload_format_check
            CHECK (payload_format IN ('json', 'teams_adaptive_card'));
    END IF;
END $$;
