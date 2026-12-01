-- Horizon 2: Configurable Policy Rulepacks & Per-File Compliance Checklists.
-- Safe to run repeatedly.

CREATE TABLE IF NOT EXISTS policy_rulepacks (
    id SERIAL PRIMARY KEY,
    slug VARCHAR(100) NOT NULL,
    version VARCHAR(30) NOT NULL,
    name VARCHAR(200) NOT NULL,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    rules JSONB NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE (slug, version)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_policy_rulepacks_single_active
    ON policy_rulepacks (is_active)
    WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS file_checklist_items (
    id SERIAL PRIMARY KEY,
    file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    rulepack_id INTEGER REFERENCES policy_rulepacks(id) ON DELETE SET NULL,
    item_key VARCHAR(100) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'verified', 'na', 'waived')),
    note TEXT,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE (file_id, item_key)
);

CREATE INDEX IF NOT EXISTS idx_file_checklist_items_file
    ON file_checklist_items(file_id);
