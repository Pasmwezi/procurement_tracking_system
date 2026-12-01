const express = require('express');
const pool = require('../db/pool');
const { canAccessFile } = require('../services/fileAccess');
const { logAction } = require('../services/auditLogger');
const {
    CHECKLIST_STATUSES,
    validateRulepackPayload,
    getActiveRulepack,
    selectProcessRule,
    evaluateFileCompliance
} = require('../services/policyRulepacks');

const router = express.Router();

// GET /api/policy/rulepacks — list all rulepacks
router.get('/rulepacks', async (_req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, slug, version, name, description, is_active, rules, created_at, updated_at
             FROM policy_rulepacks
             ORDER BY is_active DESC, created_at DESC, id DESC`
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/policy/rulepacks/active — get active rulepack
router.get('/rulepacks/active', async (_req, res) => {
    try {
        res.json(await getActiveRulepack(pool));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/policy/rulepacks — admin only: create versioned rulepack
router.post('/rulepacks', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Administrator access required' });
    }
    let validated;
    try {
        validated = validateRulepackPayload(req.body);
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
    const activate = Boolean(req.body.activate);

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (activate) {
            await client.query('UPDATE policy_rulepacks SET is_active = FALSE, updated_at = NOW() WHERE is_active = TRUE');
        }
        const inserted = await client.query(
            `INSERT INTO policy_rulepacks (slug, version, name, description, is_active, rules, created_by)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
             RETURNING *`,
            [validated.slug, validated.version, validated.name, validated.description, activate, JSON.stringify(validated.rules), req.user.id]
        );
        await logAction({
            userId: req.user.id,
            action: 'policy_rulepack.create',
            entityType: 'policy_rulepack',
            entityId: inserted.rows[0].id,
            newValue: { slug: validated.slug, version: validated.version, is_active: activate },
            ipAddress: req.ip,
            db: client,
            required: true
        });
        await client.query('COMMIT');
        res.status(201).json(inserted.rows[0]);
    } catch (err) {
        await client.query('ROLLBACK');
        if (err.code === '23505') return res.status(409).json({ error: 'A rulepack with this slug and version already exists' });
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// PUT /api/policy/rulepacks/:id/activate — admin only: switch active rulepack
router.put('/rulepacks/:id/activate', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Administrator access required' });
    }
    const rulepackId = Number(req.params.id);
    if (!Number.isInteger(rulepackId) || rulepackId <= 0) {
        return res.status(400).json({ error: 'Invalid rulepack ID' });
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const target = await client.query('SELECT id, slug, version FROM policy_rulepacks WHERE id = $1 FOR UPDATE', [rulepackId]);
        if (!target.rowCount) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Rulepack not found' });
        }
        await client.query('UPDATE policy_rulepacks SET is_active = FALSE, updated_at = NOW() WHERE is_active = TRUE');
        const updated = await client.query(
            'UPDATE policy_rulepacks SET is_active = TRUE, updated_at = NOW() WHERE id = $1 RETURNING *',
            [rulepackId]
        );
        await logAction({
            userId: req.user.id,
            action: 'policy_rulepack.activate',
            entityType: 'policy_rulepack',
            entityId: rulepackId,
            newValue: target.rows[0],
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

// GET /api/policy/files/:fileId/readiness — live compliance readiness for one file
router.get('/files/:fileId/readiness', async (req, res) => {
    const fileId = Number(req.params.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) {
        return res.status(400).json({ error: 'Invalid file ID' });
    }
    try {
        if (!(await canAccessFile(req.user, fileId))) {
            return res.status(403).json({ error: 'Access denied' });
        }
        const fileRes = await pool.query('SELECT id, pr_number, process_name, status, estimated_value FROM files WHERE id = $1', [fileId]);
        if (!fileRes.rowCount) return res.status(404).json({ error: 'File not found' });

        const [rulepack, reviewsRes, attachmentsRes, checklistRes] = await Promise.all([
            getActiveRulepack(pool),
            pool.query('SELECT id, gate, status, updated_at FROM pg5_reviews WHERE file_id = $1 ORDER BY updated_at DESC, id DESC', [fileId]),
            pool.query('SELECT id, category, original_filename, version FROM file_attachments WHERE file_id = $1', [fileId]),
            pool.query(
                `SELECT c.*, u.display_name AS updated_by_name
                 FROM file_checklist_items c
                 LEFT JOIN users u ON u.id = c.updated_by
                 WHERE c.file_id = $1`,
                [fileId]
            )
        ]);

        const report = evaluateFileCompliance({
            file: fileRes.rows[0],
            reviews: reviewsRes.rows,
            attachments: attachmentsRes.rows,
            checklistStates: checklistRes.rows,
            rulepack
        });
        res.json(report);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/policy/files/:fileId/checklist/:itemKey — update a compliance checklist item
router.put('/files/:fileId/checklist/:itemKey', async (req, res) => {
    const fileId = Number(req.params.fileId);
    const itemKey = String(req.params.itemKey || '').trim();
    const status = String(req.body?.status || '').trim();
    const note = typeof req.body?.note === 'string' && req.body.note.trim() ? req.body.note.trim() : null;

    if (!Number.isInteger(fileId) || fileId <= 0) {
        return res.status(400).json({ error: 'Invalid file ID' });
    }
    if (!CHECKLIST_STATUSES.includes(status)) {
        return res.status(400).json({ error: `status must be one of: ${CHECKLIST_STATUSES.join(', ')}` });
    }
    if (status === 'waived') {
        if (!['admin', 'team_leader'].includes(req.user.role)) {
            return res.status(403).json({ error: 'Only team leaders or administrators can waive a policy control' });
        }
        if (!note) {
            return res.status(400).json({ error: 'A rationale note is required when waiving a policy control' });
        }
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (!(await canAccessFile(req.user, fileId, client))) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Access denied' });
        }
        const fileRes = await client.query('SELECT id, process_name FROM files WHERE id = $1 FOR UPDATE', [fileId]);
        if (!fileRes.rowCount) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'File not found' });
        }

        const rulepack = await getActiveRulepack(client);
        const procRule = selectProcessRule(rulepack, fileRes.rows[0].process_name);
        const allowedKeys = new Set((procRule.checklist || []).map(i => i.key));
        if (!allowedKeys.has(itemKey)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Checklist item "${itemKey}" is not defined in the active rulepack for this process` });
        }

        const existing = await client.query(
            'SELECT * FROM file_checklist_items WHERE file_id = $1 AND item_key = $2 FOR UPDATE',
            [fileId, itemKey]
        );
        const saved = await client.query(
            `INSERT INTO file_checklist_items (file_id, rulepack_id, item_key, status, note, updated_by, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, NOW())
             ON CONFLICT (file_id, item_key) DO UPDATE SET
                 rulepack_id = EXCLUDED.rulepack_id,
                 status = EXCLUDED.status,
                 note = EXCLUDED.note,
                 updated_by = EXCLUDED.updated_by,
                 updated_at = NOW()
             RETURNING *`,
            [fileId, rulepack.id || null, itemKey, status, note, req.user.id]
        );

        await logAction({
            userId: req.user.id,
            action: 'file_checklist.update',
            entityType: 'file',
            entityId: fileId,
            oldValue: existing.rows[0] || null,
            newValue: { item_key: itemKey, status, note, rulepack: `${rulepack.slug}@${rulepack.version}` },
            ipAddress: req.ip,
            db: client,
            required: true
        });

        await client.query('COMMIT');
        res.json(saved.rows[0]);
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

module.exports = router;
