-- Horizon 3 Part 2: Post-Award Contract Administration & Closed-Loop Supplier Performance.
-- Safe to run repeatedly.

CREATE TABLE IF NOT EXISTS contract_events (
    id SERIAL PRIMARY KEY,
    contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
    event_type VARCHAR(30) NOT NULL CHECK (event_type IN (
        'change_order', 'extension_of_time', 'holdback',
        'insurance_cert', 'bonding_cert', 'deficiency_notice',
        'option_exercise', 'closeout'
    )),
    reference_number VARCHAR(100),
    title VARCHAR(250) NOT NULL,
    description TEXT,
    cost_delta DECIMAL(15, 2),
    time_delta_days INTEGER,
    effective_date DATE,
    expiry_date DATE,
    status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN (
        'open', 'approved', 'released', 'closed', 'rejected'
    )),
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contract_events_contract
    ON contract_events(contract_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_contract_events_expiry
    ON contract_events(expiry_date)
    WHERE expiry_date IS NOT NULL;

CREATE TABLE IF NOT EXISTS vendor_performance_reviews (
    id SERIAL PRIMARY KEY,
    vendor_id INTEGER NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
    file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
    contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL,
    review_period VARCHAR(100),
    quality_score INTEGER NOT NULL CHECK (quality_score BETWEEN 1 AND 5),
    schedule_score INTEGER NOT NULL CHECK (schedule_score BETWEEN 1 AND 5),
    cost_control_score INTEGER NOT NULL CHECK (cost_control_score BETWEEN 1 AND 5),
    safety_compliance_score INTEGER NOT NULL CHECK (safety_compliance_score BETWEEN 1 AND 5),
    communication_score INTEGER NOT NULL CHECK (communication_score BETWEEN 1 AND 5),
    overall_score NUMERIC(3, 2) NOT NULL CHECK (overall_score BETWEEN 1.00 AND 5.00),
    risk_band VARCHAR(20) NOT NULL CHECK (risk_band IN ('low', 'moderate', 'high')),
    deficiency_count INTEGER NOT NULL DEFAULT 0 CHECK (deficiency_count >= 0),
    summary TEXT,
    reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vendor_perf_vendor
    ON vendor_performance_reviews(vendor_id, created_at DESC);
