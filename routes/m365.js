const express = require('express');
const pool = require('../db/pool');
const { requireAuth, requireRole } = require('../middleware/auth');
const { canAccessFile } = require('../services/fileAccess');
const { logAction } = require('../services/auditLogger');
const { calculateSlaDeadline } = require('../services/slaDeadline');
const {
    buildIcsCalendar,
    validateExternalLink,
    buildTeamsAdaptiveCard,
    hashCalendarToken,
    generateCalendarToken
} = require('../services/m365Service');

const router = express.Router();

// ===== Public Token-Authenticated Outlook / Teams Calendar Feed =====
// GET /api/m365/calendar.ics?token=<rawToken>
router.get('/calendar.ics', async (req, res) => {
    const rawToken = String(req.query.token || '').trim();
    if (!/^[a-f0-9]{64}$/i.test(rawToken)) {
        return res.status(401).type('text/plain').send('Invalid or missing calendar subscription token.');
    }
    try {
        const tokenHash = hashCalendarToken(rawToken);
        const userRes = await pool.query(
            `SELECT u.id, u.display_name, u.role, u.team_id
             FROM user_calendar_tokens t
             JOIN users u ON u.id = t.user_id
             WHERE t.token_hash = $1 AND u.is_active = TRUE`,
            [tokenHash]
        );
        if (!userRes.rows.length) {
            return res.status(401).type('text/plain').send('Calendar subscription token revoked or invalid.');
        }
        const user = userRes.rows[0];
        const params = [];
        let fileWhere = "f.status = 'Active' AND ps.sla_days > 0";
        if (user.role === 'officer') {
            params.push(user.id);
            fileWhere += ` AND f.officer_id = $${params.length}`;
        } else if (user.role === 'team_leader' && user.team_id) {
            params.push(user.team_id);
            fileWhere += ` AND u.team_id = $${params.length}`;
        }

        const [filesRes, contractsRes, checkpointsRes] = await Promise.all([
            pool.query(
                `SELECT f.id, f.pr_number, f.title, f.step_started_at, ps.step_name, ps.sla_days,
                        u.display_name AS officer_name
                 FROM files f
                 JOIN users u ON u.id = f.officer_id
                 JOIN process_steps ps ON ps.id = f.current_step_id
                 WHERE ${fileWhere}`,
                params
            ),
            pool.query(
                `SELECT c.id, c.contract_number, c.contractor_name,
                        COALESCE(c.amended_end_date, c.end_date) AS final_end_date,
                        f.pr_number, f.title
                 FROM contracts c
                 JOIN files f ON f.id = c.file_id
                 JOIN users u ON u.id = f.officer_id
                 WHERE COALESCE(c.amended_end_date, c.end_date) >= CURRENT_DATE - INTERVAL '7 days'
                 ${user.role === 'officer' ? 'AND f.officer_id = $1' : (user.role === 'team_leader' && user.team_id ? 'AND u.team_id = $1' : '')}`,
                params
            ),
            user.role === 'officer'
                ? Promise.resolve({ rows: [] })
                : pool.query(
                    `SELECT pc.id, pc.checkpoint_type, pc.due_date, u.display_name AS officer_name
                     FROM performance_checkpoints pc
                     JOIN users u ON u.id = pc.officer_id
                     WHERE pc.completion_date IS NULL
                       AND pc.due_date >= CURRENT_DATE - INTERVAL '14 days'
                       ${user.role === 'team_leader' && user.team_id ? 'AND u.team_id = $1' : ''}`,
                    user.role === 'team_leader' && user.team_id ? [user.team_id] : []
                )
        ]);

        const events = [];
        for (const f of filesRes.rows) {
            const deadline = calculateSlaDeadline(f.step_started_at, f.sla_days);
            if (!deadline) continue;
            events.push({
                uid: `pts-file-${f.id}-sla@procurement-tracker`,
                date: deadline,
                summary: `[SLA] ${f.pr_number} — ${f.step_name}`,
                description: `File: ${f.title}\nOfficer: ${f.officer_name}\nStep SLA: ${f.sla_days} days`,
                category: 'Procurement SLA'
            });
        }
        for (const c of contractsRes.rows) {
            if (!c.final_end_date) continue;
            events.push({
                uid: `pts-contract-${c.id}-expiry@procurement-tracker`,
                date: c.final_end_date,
                summary: `[Contract Expiry] ${c.contract_number} (${c.pr_number})`,
                description: `Contractor: ${c.contractor_name}\nFile: ${c.title}`,
                category: 'Contract Expiry'
            });
        }
        for (const cp of checkpointsRes.rows) {
            if (!cp.due_date) continue;
            events.push({
                uid: `pts-checkpoint-${cp.id}@procurement-tracker`,
                date: cp.due_date,
                summary: `[PG-5 Checkpoint] ${cp.officer_name} — ${cp.checkpoint_type}`,
                description: `Scheduled PG-5 performance checkpoint for ${cp.officer_name}.`,
                category: 'PG-5 Leadership'
            });
        }

        const ics = buildIcsCalendar({
            calendarName: `Procurement Deadlines (${user.display_name})`,
            events
        });
        res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
        res.setHeader('Content-Disposition', 'inline; filename="procurement-deadlines.ics"');
        return res.send(ics);
    } catch (err) {
        return res.status(500).type('text/plain').send(err.message);
    }
});

// ===== Authenticated M365 Endpoints =====
router.use(requireAuth);

// GET /api/m365/calendar/subscription — check if current user has an active Outlook feed token
router.get('/calendar/subscription', async (req, res) => {
    try {
        const result = await pool.query(
            'SELECT created_at, rotated_at FROM user_calendar_tokens WHERE user_id = $1',
            [req.user.id]
        );
        res.json({
            active: result.rows.length > 0,
            created_at: result.rows[0]?.created_at || null,
            rotated_at: result.rows[0]?.rotated_at || null
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/m365/calendar/token — generate or rotate user's Outlook/Teams .ics subscription URL
router.post('/calendar/token', async (req, res) => {
    try {
        const { raw, hash } = generateCalendarToken();
        await pool.query(
            `INSERT INTO user_calendar_tokens (user_id, token_hash)
             VALUES ($1, $2)
             ON CONFLICT (user_id)
             DO UPDATE SET token_hash = EXCLUDED.token_hash, rotated_at = CURRENT_TIMESTAMP`,
            [req.user.id, hash]
        );
        await logAction({
            userId: req.user.id,
            action: 'm365.calendar_token.rotate',
            entityType: 'user',
            entityId: req.user.id,
            ipAddress: req.ip
        });
        const baseUrl = `${req.protocol}://${req.get('host')}`;
        res.status(201).json({
            feed_url: `${baseUrl}/api/m365/calendar.ics?token=${raw}`,
            note: 'Store this URL safely and add it in Outlook via Calendar -> Add calendar -> Subscribe from web. Rotating replaces the prior URL.'
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/m365/calendar/token — revoke user's Outlook/Teams .ics feed
router.delete('/calendar/token', async (req, res) => {
    try {
        await pool.query('DELETE FROM user_calendar_tokens WHERE user_id = $1', [req.user.id]);
        await logAction({
            userId: req.user.id,
            action: 'm365.calendar_token.revoke',
            entityType: 'user',
            entityId: req.user.id,
            ipAddress: req.ip
        });
        res.json({ revoked: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/m365/files/:fileId/calendar.ics — one-click Add to Outlook (.ics) for a single file
router.get('/files/:fileId/calendar.ics', async (req, res) => {
    const fileId = Number(req.params.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) return res.status(400).json({ error: 'Invalid file ID' });
    try {
        if (!(await canAccessFile(req.user, fileId))) return res.status(403).json({ error: 'Access denied' });
        const fileRes = await pool.query(
            `SELECT f.id, f.pr_number, f.title, f.step_started_at, ps.step_name, ps.sla_days,
                    u.display_name AS officer_name
             FROM files f
             JOIN users u ON u.id = f.officer_id
             LEFT JOIN process_steps ps ON ps.id = f.current_step_id
             WHERE f.id = $1`,
            [fileId]
        );
        if (!fileRes.rows.length) return res.status(404).json({ error: 'File not found' });
        const f = fileRes.rows[0];
        const events = [];
        const deadline = f.sla_days ? calculateSlaDeadline(f.step_started_at, f.sla_days) : new Date();
        if (deadline) {
            events.push({
                uid: `pts-file-${f.id}-sla@procurement-tracker`,
                date: deadline,
                summary: `[SLA] ${f.pr_number} — ${f.step_name || 'Active Milestone'}`,
                description: `File: ${f.title}\nOfficer: ${f.officer_name}`,
                category: 'Procurement SLA'
            });
        }
        const safePr = String(f.pr_number || fileId).replace(/[^\w.-]+/g, '_');
        res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safePr}_deadline.ics"`);
        return res.send(buildIcsCalendar({ calendarName: `${f.pr_number} Deadline`, events }));
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// ===== SharePoint / OneDrive External Document Links =====
router.get('/files/:fileId/links', async (req, res) => {
    const fileId = Number(req.params.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) return res.status(400).json({ error: 'Invalid file ID' });
    try {
        if (!(await canAccessFile(req.user, fileId))) return res.status(403).json({ error: 'Access denied' });
        const result = await pool.query(
            `SELECT l.id, l.file_id, l.category, l.title, l.url, l.provider, l.version_note,
                    l.created_at, u.display_name AS added_by_name
             FROM file_external_links l
             LEFT JOIN users u ON u.id = l.added_by
             WHERE l.file_id = $1
             ORDER BY l.created_at DESC, l.id DESC`,
            [fileId]
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/files/:fileId/links', async (req, res) => {
    const fileId = Number(req.params.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) return res.status(400).json({ error: 'Invalid file ID' });
    let validated;
    try {
        validated = validateExternalLink(req.body || {});
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
    try {
        if (!(await canAccessFile(req.user, fileId))) return res.status(403).json({ error: 'Access denied' });
        const inserted = await pool.query(
            `INSERT INTO file_external_links (file_id, category, title, url, provider, version_note, added_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *`,
            [fileId, validated.category, validated.title, validated.url, validated.provider, validated.version_note, req.user.id]
        );
        await logAction({
            userId: req.user.id,
            action: 'm365.external_link.add',
            entityType: 'file',
            entityId: fileId,
            newValue: { link_id: inserted.rows[0].id, provider: validated.provider, category: validated.category, title: validated.title },
            ipAddress: req.ip
        });
        res.status(201).json(inserted.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/links/:linkId', requireRole('admin', 'team_leader'), async (req, res) => {
    const linkId = Number(req.params.linkId);
    if (!Number.isInteger(linkId) || linkId <= 0) return res.status(400).json({ error: 'Invalid link ID' });
    try {
        const existing = await pool.query('SELECT * FROM file_external_links WHERE id = $1', [linkId]);
        if (!existing.rows.length) return res.status(404).json({ error: 'Link not found' });
        if (!(await canAccessFile(req.user, existing.rows[0].file_id))) {
            return res.status(403).json({ error: 'Access denied' });
        }
        await pool.query('DELETE FROM file_external_links WHERE id = $1', [linkId]);
        await logAction({
            userId: req.user.id,
            action: 'm365.external_link.delete',
            entityType: 'file',
            entityId: existing.rows[0].file_id,
            oldValue: { link_id: linkId, title: existing.rows[0].title },
            ipAddress: req.ip
        });
        res.json({ deleted: true, id: linkId });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/m365/teams/preview — render an Adaptive Card preview payload for Teams Workflows
router.post('/teams/preview', requireRole('admin', 'team_leader'), (req, res) => {
    const sample = req.body && Object.keys(req.body).length ? req.body : {
        event_type: 'overdue_step',
        pr_number: 'PR-2026-001',
        title: 'Sample Construction Requirement',
        recipient_label: 'Procurement Officer',
        step_name: 'Solicitation',
        sla_days: 15,
        days_elapsed: 18
    };
    res.json(buildTeamsAdaptiveCard(sample));
});

module.exports = router;
