-- Horizon 2 Part 2: Automated Chasing Webhooks & Dispatch Audit Log.
-- Safe to run repeatedly.

CREATE TABLE IF NOT EXISTS chasing_webhooks (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    target_url TEXT NOT NULL,
    event_types TEXT[] NOT NULL DEFAULT ARRAY['missing_docs', 'overdue_step', 'expiring_contract'],
    secret_hmac TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chasing_dispatch_log (
    id SERIAL PRIMARY KEY,
    webhook_id INTEGER REFERENCES chasing_webhooks(id) ON DELETE SET NULL,
    event_type VARCHAR(40) NOT NULL CHECK (event_type IN ('missing_docs', 'overdue_step', 'expiring_contract')),
    entity_type VARCHAR(40) NOT NULL,
    entity_id INTEGER NOT NULL,
    recipient_label VARCHAR(300),
    payload JSONB NOT NULL,
    status VARCHAR(20) NOT NULL CHECK (status IN ('queued', 'sent', 'suppressed', 'failed')),
    response_code INTEGER,
    error_message TEXT,
    triggered_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chasing_dispatch_log_created
    ON chasing_dispatch_log(created_at DESC);
