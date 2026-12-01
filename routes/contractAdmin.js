const express = require('express');
const pool = require('../db/pool');
const { canAccessFile, canAccessContract } = require('../services/fileAccess');
const { logAction } = require('../services/auditLogger');
const {
    CONTRACT_EVENT_STATUSES,
    validateContractEvent,
    riskBandForScore,
    scoreVendorPerformance,
    summarizeContractEvents
} = require('../services/contractAdmin');

const router = express.Router();
const isLeader = user => ['admin', 'team_leader'].includes(user.role);

// GET /api/contract-admin/contracts/:contractId/events — list events + financial/time rollup
router.get('/contracts/:contractId/events', async (req, res) => {
    const contractId = Number(req.params.contractId);
    if (!Number.isInteger(contractId) || contractId <= 0) return res.status(400).json({ error: 'Invalid contractId' });
    try {
        if (!(await canAccessContract(req.user, contractId))) return res.status(403).json({ error: 'Access denied' });
        const result = await pool.query(
            `SELECT e.*, u.display_name AS created_by_name
             FROM contract_events e
             LEFT JOIN users u ON u.id = e.created_by
             WHERE e.contract_id = $1
             ORDER BY e.created_at DESC, e.id DESC`,
            [contractId]
        );
        res.json({
            summary: summarizeContractEvents(result.rows),
            events: result.rows
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/contract-admin/contracts/:contractId/events — record change order, EOT, holdback, cert, etc.
router.post('/contracts/:contractId/events', async (req, res) => {
    if (!isLeader(req.user)) return res.status(403).json({ error: 'Team leader or administrator access required' });
    const contractId = Number(req.params.contractId);
    if (!Number.isInteger(contractId) || contractId <= 0) return res.status(400).json({ error: 'Invalid contractId' });

    let validated;
    try {
        validated = validateContractEvent(req.body);
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (!(await canAccessContract(req.user, contractId, client))) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Access denied' });
        }
        const inserted = await client.query(
            `INSERT INTO contract_events
             (contract_id, event_type, reference_number, title, description, cost_delta, time_delta_days,
              effective_date, expiry_date, status, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
             RETURNING *`,
            [
                contractId, validated.event_type, validated.reference_number, validated.title,
                validated.description, validated.cost_delta, validated.time_delta_days,
                validated.effective_date, validated.expiry_date, validated.status, req.user.id
            ]
        );
        await logAction({
            userId: req.user.id,
            action: 'contract_event.create',
            entityType: 'contract',
            entityId: contractId,
            newValue: inserted.rows[0],
            ipAddress: req.ip,
            db: client,
            required: true
        });
        await client.query('COMMIT');
        res.status(201).json(inserted.rows[0]);
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// PUT /api/contract-admin/events/:eventId/status — update event status
router.put('/events/:eventId/status', async (req, res) => {
    if (!isLeader(req.user)) return res.status(403).json({ error: 'Team leader or administrator access required' });
    const eventId = Number(req.params.eventId);
    const status = String(req.body?.status || '').trim();
    if (!Number.isInteger(eventId) || eventId <= 0) return res.status(400).json({ error: 'Invalid eventId' });
    if (!CONTRACT_EVENT_STATUSES.includes(status)) {
        return res.status(400).json({ error: `status must be one of: ${CONTRACT_EVENT_STATUSES.join(', ')}` });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const existing = await client.query('SELECT * FROM contract_events WHERE id = $1 FOR UPDATE', [eventId]);
        if (!existing.rowCount) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Contract event not found' });
        }
        const row = existing.rows[0];
        if (!(await canAccessContract(req.user, row.contract_id, client))) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Access denied' });
        }
        const updated = await client.query(
            'UPDATE contract_events SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
            [status, eventId]
        );
        await logAction({
            userId: req.user.id,
            action: 'contract_event.status_change',
            entityType: 'contract',
            entityId: row.contract_id,
            oldValue: { event_id: eventId, status: row.status },
            newValue: { event_id: eventId, status },
            ipAddress: req.ip,
            db: client,
            required: true
        });
        await client.query('COMMIT');
        res.json(updated.rows[0]);
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// GET /api/contract-admin/expiring-certificates — insurance & bonding certificates expiring within 60d
router.get('/expiring-certificates', async (req, res) => {
    if (!isLeader(req.user)) return res.status(403).json({ error: 'Team leader or administrator access required' });
    try {
        const params = [];
        let scope = '';
        if (req.user.role === 'team_leader') {
            params.push(req.user.teamId);
            scope = ' AND u.team_id = $1';
        }
        const result = await pool.query(
            `SELECT e.id, e.contract_id, e.event_type, e.reference_number, e.title, e.expiry_date, e.status,
                    c.contract_number, c.contractor_name, f.id AS file_id, f.pr_number, f.title AS file_title
             FROM contract_events e
             JOIN contracts c ON c.id = e.contract_id
             JOIN files f ON f.id = c.file_id
             JOIN users u ON u.id = f.officer_id
             WHERE e.event_type IN ('insurance_cert', 'bonding_cert')
               AND e.status NOT IN ('closed', 'rejected')
               AND e.expiry_date IS NOT NULL
               AND e.expiry_date <= CURRENT_DATE + INTERVAL '60 days'${scope}
             ORDER BY e.expiry_date ASC`,
            params
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/contract-admin/vendors/performance-summary — closed-loop vendor risk summary map
router.get('/vendors/performance-summary', async (_req, res) => {
    try {
        const result = await pool.query(
            `SELECT vendor_id,
                    COUNT(*)::int AS review_count,
                    ROUND(AVG(overall_score), 2)::float AS avg_score,
                    COALESCE(SUM(deficiency_count), 0)::int AS total_deficiencies,
                    MAX(created_at) AS last_reviewed_at
             FROM vendor_performance_reviews
             GROUP BY vendor_id`
        );
        const rows = result.rows.map(r => ({
            ...r,
            risk_band: riskBandForScore(Number(r.avg_score))
        }));
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/contract-admin/vendors/:vendorId/performance — vendor score history
router.get('/vendors/:vendorId/performance', async (req, res) => {
    const vendorId = Number(req.params.vendorId);
    if (!Number.isInteger(vendorId) || vendorId <= 0) return res.status(400).json({ error: 'Invalid vendorId' });
    try {
        const vendorRes = await pool.query('SELECT id, name, status FROM vendors WHERE id = $1', [vendorId]);
        if (!vendorRes.rowCount) return res.status(404).json({ error: 'Vendor not found' });

        const reviewsRes = await pool.query(
            `SELECT r.*, u.display_name AS reviewed_by_name, f.pr_number, c.contract_number
             FROM vendor_performance_reviews r
             LEFT JOIN users u ON u.id = r.reviewed_by
             LEFT JOIN files f ON f.id = r.file_id
             LEFT JOIN contracts c ON c.id = r.contract_id
             WHERE r.vendor_id = $1
             ORDER BY r.created_at DESC, r.id DESC`,
            [vendorId]
        );
        const rows = reviewsRes.rows;
        const avg_score = rows.length
            ? Number((rows.reduce((sum, r) => sum + Number(r.overall_score), 0) / rows.length).toFixed(2))
            : null;
        res.json({
            vendor: vendorRes.rows[0],
            summary: {
                review_count: rows.length,
                avg_score,
                risk_band: avg_score !== null ? riskBandForScore(avg_score) : null,
                total_deficiencies: rows.reduce((sum, r) => sum + Number(r.deficiency_count || 0), 0)
            },
            reviews: rows
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/contract-admin/vendors/:vendorId/performance — record supplier performance evaluation
router.post('/vendors/:vendorId/performance', async (req, res) => {
    if (!isLeader(req.user)) return res.status(403).json({ error: 'Team leader or administrator access required' });
    const vendorId = Number(req.params.vendorId);
    if (!Number.isInteger(vendorId) || vendorId <= 0) return res.status(400).json({ error: 'Invalid vendorId' });

    let scored;
    try {
        scored = scoreVendorPerformance(req.body);
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }

    const fileId = req.body?.file_id ? Number(req.body.file_id) : null;
    const contractId = req.body?.contract_id ? Number(req.body.contract_id) : null;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const vendor = await client.query('SELECT id FROM vendors WHERE id = $1 FOR SHARE', [vendorId]);
        if (!vendor.rowCount) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Vendor not found' });
        }
        if (fileId !== null && !(await canAccessFile(req.user, fileId, client))) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'File access denied' });
        }
        if (contractId !== null && !(await canAccessContract(req.user, contractId, client))) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Contract access denied' });
        }

        const inserted = await client.query(
            `INSERT INTO vendor_performance_reviews
             (vendor_id, file_id, contract_id, review_period, quality_score, schedule_score,
              cost_control_score, safety_compliance_score, communication_score,
              overall_score, risk_band, deficiency_count, summary, reviewed_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
             RETURNING *`,
            [
                vendorId, fileId, contractId, scored.review_period,
                scored.quality_score, scored.schedule_score, scored.cost_control_score,
                scored.safety_compliance_score, scored.communication_score,
                scored.overall_score, scored.risk_band, scored.deficiency_count,
                scored.summary, req.user.id
            ]
        );

        await logAction({
            userId: req.user.id,
            action: 'vendor_performance.create',
            entityType: 'vendor',
            entityId: vendorId,
            newValue: {
                review_id: inserted.rows[0].id,
                overall_score: scored.overall_score,
                risk_band: scored.risk_band,
                deficiency_count: scored.deficiency_count
            },
            ipAddress: req.ip,
            db: client,
            required: true
        });

        await client.query('COMMIT');
        res.status(201).json(inserted.rows[0]);
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

module.exports = router;
