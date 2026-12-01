-- Horizon 3 Part 1: Embedded Completeness-Review Bot Run Records (Advisory Pre-Screens).
-- Safe to run repeatedly.

CREATE TABLE IF NOT EXISTS review_bot_runs (
    id SERIAL PRIMARY KEY,
    file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    review_id INTEGER REFERENCES pg5_reviews(id) ON DELETE SET NULL,
    attachment_id INTEGER REFERENCES file_attachments(id) ON DELETE SET NULL,
    bot_profile VARCHAR(60) NOT NULL CHECK (bot_profile IN (
        'sow_completeness', 'solicitation_alignment', 'insurance_cgl', 'policy_compliance'
    )),
    checklist_version VARCHAR(30) NOT NULL,
    engine_mode VARCHAR(30) NOT NULL CHECK (engine_mode IN (
        'deterministic_offline', 'external_worker', 'manual_import'
    )),
    model_id VARCHAR(120),
    input_label VARCHAR(255) NOT NULL,
    input_sha256 CHAR(64) NOT NULL,
    summary_verdict VARCHAR(30) NOT NULL CHECK (summary_verdict IN (
        'pass', 'fail', 'needs_human_review'
    )),
    pass_count INTEGER NOT NULL DEFAULT 0 CHECK (pass_count >= 0),
    fail_count INTEGER NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
    unclear_count INTEGER NOT NULL DEFAULT 0 CHECK (unclear_count >= 0),
    findings JSONB NOT NULL,
    run_hash_sha256 CHAR(64) NOT NULL,
    triggered_by INTEGER NOT NULL REFERENCES users(id),
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_review_bot_runs_file
    ON review_bot_runs(file_id, created_at DESC);
