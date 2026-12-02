const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const cron = require('node-cron');
const path = require('path');
const fs = require('fs');

const pool = require('./db/pool');
const { requireAuth, requireRole } = require('./middleware/auth');
const authRouter = require('./routes/auth');
const adminRouter = require('./routes/admin');
const officersRouter = require('./routes/officers');
const filesRouter = require('./routes/files');
const processesRouter = require('./routes/processes');
const notificationsRouter = require('./routes/notifications');
const triageRouter = require('./routes/triage');
const { checkSLAs } = require('./services/slaChecker');
const vendorsRouter = require('./routes/vendors');
const bidsRouter = require('./routes/bids');
const purchaseOrdersRouter = require('./routes/purchaseOrders');
const reportsRouter = require('./routes/reports');
const teamLeadershipRouter = require('./routes/teamLeadership');
const vaultRouter = require('./routes/vault');
const policyRouter = require('./routes/policy');
const briefingsRouter = require('./routes/briefings');
const reviewBotsRouter = require('./routes/reviewBots');
const contractAdminRouter = require('./routes/contractAdmin');
const intelligenceRouter = require('./routes/intelligence');
const m365Router = require('./routes/m365');
const { validatePg5Schema, recordSchemaRevision } = require('./services/schemaReadiness');
const { ensureDefaultRulepack } = require('./services/policyRulepacks');

const app = express();
const PORT = process.env.PORT || 3000;

// Trust first reverse-proxy hop (e.g. Nginx Proxy Manager) for accurate req.ip and rate limiting
app.set('trust proxy', 1);

// Security headers
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
});

// Middleware
app.use(cors({ origin: false }));
app.use(express.json());
app.use(cookieParser());

// Serve SheetJS locally from installed package (removes external CDN dependency)
app.get('/vendor/xlsx.full.min.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'node_modules', 'xlsx', 'dist', 'xlsx.full.min.js'));
});

app.use(express.static(path.join(__dirname, 'public')));

// Public UI config (non-secret runtime display metadata)
app.get('/api/config', (_req, res) => {
    res.json({
        envLabel: process.env.APP_ENV_LABEL || null,
        outboundEmailDisabled: String(process.env.DISABLE_OUTBOUND_EMAIL || '').toLowerCase() === 'true'
    });
});

// Public routes (no auth required)
app.use('/api/auth', authRouter);

// Health check (public)
app.get('/api/health', async (req, res) => {
    try {
        await validatePg5Schema(pool, { requireRevision: true });
        res.json({ status: 'ok', timestamp: new Date().toISOString() });
    } catch (err) {
        console.error('[Health] Database readiness check failed:', err.message);
        res.status(503).json({ status: 'error', message: 'Database unavailable' });
    }
});

// Admin-only routes
app.use('/api/admin', requireAuth, requireRole('admin'), adminRouter);

// Protected API routes. Admins can read operational data across all teams.
app.use('/api/officers', requireAuth, requireRole('admin', 'team_leader', 'officer'), officersRouter);
app.use('/api/files', requireAuth, requireRole('admin', 'team_leader', 'officer'), filesRouter);
app.use('/api/processes', requireAuth, processesRouter);
app.use('/api/notifications', requireAuth, requireRole('admin', 'team_leader', 'officer'), notificationsRouter);
app.use('/api/triage', requireAuth, requireRole('admin', 'team_leader'), triageRouter);

// Priority-2 routes
app.use('/api/vendors', requireAuth, requireRole('admin', 'team_leader', 'officer'), vendorsRouter);
app.use('/api/bids', requireAuth, requireRole('admin', 'team_leader', 'officer'), bidsRouter);
app.use('/api/purchase-orders', requireAuth, requireRole('admin', 'team_leader', 'officer'), purchaseOrdersRouter);
app.use('/api/reports', requireAuth, requireRole('admin', 'team_leader'), reportsRouter);
app.use('/api/team-leadership', requireAuth, requireRole('admin', 'team_leader', 'officer'), teamLeadershipRouter);
app.use('/api/vault', requireAuth, requireRole('admin', 'team_leader', 'officer'), vaultRouter);
app.use('/api/policy', requireAuth, requireRole('admin', 'team_leader', 'officer'), policyRouter);
app.use('/api/briefings', requireAuth, requireRole('admin', 'team_leader'), briefingsRouter);
app.use('/api/review-bots', requireAuth, requireRole('admin', 'team_leader', 'officer'), reviewBotsRouter);
app.use('/api/contract-admin', requireAuth, requireRole('admin', 'team_leader', 'officer'), contractAdminRouter);
app.use('/api/intelligence', requireAuth, requireRole('admin', 'team_leader'), intelligenceRouter);
app.use('/api/m365', m365Router);

// Manual SLA check trigger (team_leader only)
app.post('/api/sla-check', requireAuth, requireRole('team_leader'), async (req, res) => {
    try {
        await checkSLAs();
        res.json({ success: true, message: 'SLA check completed' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// SPA fallback
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// SLA checker cron — every hour
cron.schedule('0 * * * *', async () => {
    console.log('[CRON] Running SLA check at', new Date().toISOString());
    try {
        await checkSLAs();
    } catch (err) {
        console.error('[CRON] SLA check error:', err.message);
    }
});

// Start server with retry logic for DB connection
async function start() {
    let retries = 10;
    while (retries > 0) {
        try {
            await pool.query('SELECT 1');
            console.log('✅ Database connected');
            break;
        } catch (_err) {
            retries--;
            console.log(`⏳ Waiting for database... (${retries} retries left)`);
            await new Promise(r => setTimeout(r, 3000));
        }
    }

    if (retries === 0) {
        console.error('❌ Could not connect to database');
        process.exit(1);
    }

    // Run migrations for existing databases
    try {
        await pool.query(`
            ALTER TABLE users
            ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0
        `);
        await pool.query(`
            CREATE OR REPLACE FUNCTION increment_user_token_version()
            RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF OLD.password_hash IS DISTINCT FROM NEW.password_hash THEN
                    NEW.token_version := OLD.token_version + 1;
                END IF;
                RETURN NEW;
            END;
            $$;
            DROP TRIGGER IF EXISTS users_password_revokes_sessions ON users;
            CREATE TRIGGER users_password_revokes_sessions
            BEFORE UPDATE OF password_hash ON users
            FOR EACH ROW EXECUTE FUNCTION increment_user_token_version();
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS app_settings (
                key VARCHAR(100) PRIMARY KEY,
                value TEXT,
                updated_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS audit_log (
                id SERIAL PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                action VARCHAR(100) NOT NULL,
                entity_type VARCHAR(100) NOT NULL,
                entity_id INTEGER,
                old_value JSONB,
                new_value JSONB,
                ip_address VARCHAR(100),
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_audit_log_created_at
            ON audit_log(created_at DESC)
        `);

        // Triage tables
        await pool.query(`
            CREATE TABLE IF NOT EXISTS triage_files (
                id SERIAL PRIMARY KEY,
                pr_number VARCHAR(100) NOT NULL UNIQUE,
                title VARCHAR(500) NOT NULL,
                team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
                estimated_value DECIMAL(15,2),
                business_owner VARCHAR(300) NOT NULL,
                status VARCHAR(50) NOT NULL DEFAULT 'Triaged'
                    CHECK (status IN ('Triaged', 'Missing Document(s)', 'Assigned', 'Awarded', 'Cancelled')),
                file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                doc_deadline TIMESTAMP,
                created_at TIMESTAMP DEFAULT NOW(),
                updated_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS triage_missing_docs (
                id SERIAL PRIMARY KEY,
                triage_file_id INTEGER NOT NULL REFERENCES triage_files(id) ON DELETE CASCADE,
                document_name VARCHAR(300) NOT NULL,
                provided BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS triage_status_history (
                id SERIAL PRIMARY KEY,
                triage_file_id INTEGER NOT NULL REFERENCES triage_files(id) ON DELETE CASCADE,
                from_status VARCHAR(50),
                to_status VARCHAR(50) NOT NULL,
                changed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                note TEXT,
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS contracts (
                id SERIAL PRIMARY KEY,
                file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
                contract_number VARCHAR(100),
                start_date DATE NOT NULL,
                end_date DATE NOT NULL,
                has_options BOOLEAN DEFAULT FALSE,
                number_of_options INTEGER,
                contractor_name VARCHAR(300),
                optional_period_months INTEGER DEFAULT 12,
                amended_end_date DATE,
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query(`
            ALTER TABLE contracts 
            ADD COLUMN IF NOT EXISTS contract_number VARCHAR(100),
            ADD COLUMN IF NOT EXISTS has_options BOOLEAN DEFAULT FALSE,
            ADD COLUMN IF NOT EXISTS number_of_options INTEGER,
            ADD COLUMN IF NOT EXISTS contractor_name VARCHAR(300);
        `);
        await pool.query(`
            ALTER TABLE notifications
            ADD COLUMN IF NOT EXISTS contract_id INTEGER REFERENCES contracts(id) ON DELETE CASCADE;
            CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_contract_expiry
            ON notifications(contract_id) WHERE contract_id IS NOT NULL;
        `);
        // Priority-1 schema additions
        await pool.query(`
            ALTER TABLE files
            ADD COLUMN IF NOT EXISTS estimated_value DECIMAL(15,2),
            ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
            ADD COLUMN IF NOT EXISTS notes TEXT,
            ADD COLUMN IF NOT EXISTS basis_of_selection VARCHAR(50),
            ADD COLUMN IF NOT EXISTS minimum_points_threshold NUMERIC(10, 4),
            ADD COLUMN IF NOT EXISTS technical_weight_percent NUMERIC(5, 2),
            ADD COLUMN IF NOT EXISTS price_weight_percent NUMERIC(5, 2),
            ADD COLUMN IF NOT EXISTS maximum_technical_points NUMERIC(10, 4);
        `);
        await pool.query(`
            ALTER TABLE triage_files
            ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
            ADD COLUMN IF NOT EXISTS notes TEXT;
        `);
        // Priority-2 schema additions
        await pool.query(`
            CREATE TABLE IF NOT EXISTS vendors (
                id SERIAL PRIMARY KEY,
                name VARCHAR(300) NOT NULL UNIQUE,
                registration_number VARCHAR(100),
                contact_email VARCHAR(200),
                contact_phone VARCHAR(50),
                address TEXT,
                category VARCHAR(100),
                status VARCHAR(20) DEFAULT 'Active' CHECK (status IN ('Active','Blacklisted','Inactive')),
                notes TEXT,
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS bids (
                id SERIAL PRIMARY KEY,
                file_id INTEGER REFERENCES files(id) ON DELETE CASCADE,
                vendor_id INTEGER REFERENCES vendors(id) ON DELETE SET NULL,
                vendor_name_free TEXT,
                submission_date DATE,
                bid_amount DECIMAL(15,2),
                technical_score DECIMAL(5,2),
                financial_score DECIMAL(5,2),
                disqualified BOOLEAN DEFAULT FALSE,
                disqualification_reason TEXT,
                is_winner BOOLEAN DEFAULT FALSE,
                notes TEXT,
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS purchase_orders (
                id SERIAL PRIMARY KEY,
                contract_id INTEGER REFERENCES contracts(id) ON DELETE CASCADE,
                po_number VARCHAR(100) NOT NULL UNIQUE,
                po_date DATE NOT NULL,
                amount DECIMAL(15,2) NOT NULL,
                description TEXT,
                status VARCHAR(30) DEFAULT 'Open' CHECK (status IN ('Open','Received','Closed','Cancelled')),
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS goods_receipts (
                id SERIAL PRIMARY KEY,
                po_id INTEGER REFERENCES purchase_orders(id) ON DELETE CASCADE,
                receipt_date DATE NOT NULL,
                received_quantity DECIMAL(10,2),
                received_by_name VARCHAR(200),
                notes TEXT,
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS invoices (
                id SERIAL PRIMARY KEY,
                contract_id INTEGER REFERENCES contracts(id) ON DELETE CASCADE,
                po_id INTEGER REFERENCES purchase_orders(id) ON DELETE SET NULL,
                invoice_number VARCHAR(100) NOT NULL,
                invoice_date DATE NOT NULL,
                amount DECIMAL(15,2) NOT NULL,
                status VARCHAR(30) DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Rejected','Paid')),
                due_date DATE,
                paid_date DATE,
                notes TEXT,
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        const pg5Migration = fs.readFileSync(
            path.join(__dirname, 'db', 'migrate-v5-team-leadership.sql'),
            'utf8'
        );
        await pool.query(pg5Migration);
        await validatePg5Schema(pool);
        await recordSchemaRevision(pool);
        const v6Migration = fs.readFileSync(
            path.join(__dirname, 'db', 'migrate-v6-vault-dossier.sql'),
            'utf8'
        );
        await pool.query(v6Migration);
        await pool.query(
            `INSERT INTO schema_migrations(revision) VALUES('v6-vault-dossier')
             ON CONFLICT (revision) DO NOTHING`
        );
        const v7Migration = fs.readFileSync(
            path.join(__dirname, 'db', 'migrate-v7-policy-rulepacks.sql'),
            'utf8'
        );
        await pool.query(v7Migration);
        await ensureDefaultRulepack(pool);
        await pool.query(
            `INSERT INTO schema_migrations(revision) VALUES('v7-policy-rulepacks')
             ON CONFLICT (revision) DO NOTHING`
        );
        const v8Migration = fs.readFileSync(
            path.join(__dirname, 'db', 'migrate-v8-chasing-webhooks.sql'),
            'utf8'
        );
        await pool.query(v8Migration);
        await pool.query(
            `INSERT INTO schema_migrations(revision) VALUES('v8-chasing-webhooks')
             ON CONFLICT (revision) DO NOTHING`
        );
        const v9Migration = fs.readFileSync(
            path.join(__dirname, 'db', 'migrate-v9-review-bots.sql'),
            'utf8'
        );
        await pool.query(v9Migration);
        await pool.query(
            `INSERT INTO schema_migrations(revision) VALUES('v9-review-bots')
             ON CONFLICT (revision) DO NOTHING`
        );
        const v10Migration = fs.readFileSync(
            path.join(__dirname, 'db', 'migrate-v10-contract-admin-supplier-perf.sql'),
            'utf8'
        );
        await pool.query(v10Migration);
        await pool.query(
            `INSERT INTO schema_migrations(revision) VALUES('v10-contract-admin-supplier-perf')
             ON CONFLICT (revision) DO NOTHING`
        );
        const v11Migration = fs.readFileSync(
            path.join(__dirname, 'db', 'migrate-v11-audit-chain.sql'),
            'utf8'
        );
        await pool.query(v11Migration);
        await pool.query(
            `INSERT INTO schema_migrations(revision) VALUES('v11-audit-chain')
             ON CONFLICT (revision) DO NOTHING`
        );
        const v12Migration = fs.readFileSync(
            path.join(__dirname, 'db', 'migrate-v12-m365-tier1.sql'),
            'utf8'
        );
        await pool.query(v12Migration);
        await pool.query(
            `INSERT INTO schema_migrations(revision) VALUES('v12-m365-tier1')
             ON CONFLICT (revision) DO NOTHING`
        );
        console.log('✅ Migrations applied');
    } catch (err) {
        console.error('❌ Migration failed:', err.message);
        process.exit(1);
        return;
    }

    // Bootstrap the first administrator only from operator-supplied credentials.
    try {
        const bcrypt = require('bcryptjs');
        const existing = await pool.query("SELECT id, password_hash FROM users WHERE role = 'admin' AND is_active = TRUE ORDER BY id");
        const initialEmail = process.env.ADMIN_INITIAL_EMAIL;
        const initialPassword = process.env.ADMIN_INITIAL_PASSWORD;
        if (existing.rows.length === 0) {
            if (!initialEmail || !initialPassword || initialPassword.length < 12) {
                throw new Error('ADMIN_INITIAL_EMAIL and ADMIN_INITIAL_PASSWORD (minimum 12 characters) are required for first startup');
            }
            const hash = await bcrypt.hash(initialPassword, 10);
            await pool.query(
                "INSERT INTO users (email, password_hash, display_name, role, password_changed) VALUES ($1, $2, $3, 'admin', TRUE)",
                [initialEmail.toLowerCase().trim(), hash, 'App Administrator']
            );
            console.log('✅ Initial administrator created');
        } else {
            const legacyPassword = ['admin', '123'].join('');
            const unsafeAdmins = [];
            for (const row of existing.rows) {
                const isValidHash = row.password_hash && row.password_hash.startsWith('$2');
                const usesLegacyPassword = isValidHash && await bcrypt.compare(legacyPassword, row.password_hash);
                if (!isValidHash || usesLegacyPassword) unsafeAdmins.push(row.id);
            }
            if (unsafeAdmins.length > 0) {
                if (!initialPassword || initialPassword.length < 12) {
                    throw new Error('ADMIN_INITIAL_PASSWORD (minimum 12 characters) is required to replace an unsafe legacy administrator credential');
                }
                const hash = await bcrypt.hash(initialPassword, 10);
                await pool.query(
                    'UPDATE users SET password_hash = $1, password_changed = TRUE WHERE id = ANY($2::int[])',
                    [hash, unsafeAdmins]
                );
                console.log('✅ Unsafe administrator credential replaced');
            } else {
                console.log('✅ Admin account ready');
            }
        }
    } catch (err) {
        console.error('❌ Administrator initialization failed:', err.message);
        process.exit(1);
        return;
    }

    app.listen(PORT,'0.0.0.0', () => {
        console.log(`🚀 Server running on port ${PORT}`);
    });
}

start();
