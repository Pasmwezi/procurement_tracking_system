-- Horizon 1 Batch 3 + Horizon 2: Versioned Document Vault (SHA-256) & Audit Dossier support.
-- Safe to run repeatedly.

CREATE TABLE IF NOT EXISTS file_attachments (
    id SERIAL PRIMARY KEY,
    file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    review_id INTEGER REFERENCES pg5_reviews(id) ON DELETE SET NULL,
    category VARCHAR(40) NOT NULL CHECK (category IN (
        'SOW', 'Solicitation', 'Addendum', 'Evaluation',
        'Insurance/Bonding', 'Contract', 'Amendment', 'Correspondence', 'Other'
    )),
    original_filename VARCHAR(255) NOT NULL,
    mime_type VARCHAR(150) NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    sha256 CHAR(64) NOT NULL,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    notes TEXT,
    uploaded_by INTEGER NOT NULL REFERENCES users(id),
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_file_attachments_file
    ON file_attachments(file_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_file_attachments_version
    ON file_attachments(file_id, category, LOWER(original_filename), version);

CREATE TABLE IF NOT EXISTS file_attachment_blobs (
    attachment_id INTEGER PRIMARY KEY REFERENCES file_attachments(id) ON DELETE CASCADE,
    content BYTEA NOT NULL
);
