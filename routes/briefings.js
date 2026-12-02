const express = require('express');
const pool = require('../db/pool');
const { logAction } = require('../services/auditLogger');
const {
    buildWeeklyOneOnOneBrief,
    renderWeeklyOneOnOneHtml,
    buildBusinessOwnerPack,
    renderBusinessOwnerPackHtml,
    buildExecutiveBrief,
    renderExecutiveBriefHtml
} = require('../services/briefingPacks');
const {
    CHASING_EVENT_TYPES,
    validateWebhookUrl,
    buildChasingQueue,
    dispatchChasingItems
} = require('../services/chasingService');

const router = express.Router();

function scopeTeamId(user) {
    return user.role === 'team_leader' ? user.teamId : null;
}

async function actorLabel(userId) {
    const res = await pool.query('SELECT display_name, email FROM users WHERE id = $1', [userId]);
    return res.rows[0] ? `${res.rows[0].display_name} (${res.rows[0].email})` : `User #${userId}`;
}

function sendBrief(res, { format, filenameBase, jsonData, renderHtml }) {
    const dateStamp = new Date().toISOString().split('T')[0];
    const safeName = filenameBase.replace(/[^\w.-]+/g, '_');
    if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}_${dateStamp}.json"`);
        return res.send(JSON.stringify(jsonData, null, 2));
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}_${dateStamp}.html"`);
    return res.send(renderHtml(jsonData));
}

// GET /api/briefings/business-owners — distinct business owners in scope for dropdowns
router.get('/business-owners', async (req, res) => {
    try {
        const teamId = scopeTeamId(req.user);
        const params = teamId ? [teamId] : [];
        const result = await pool.query(
            `SELECT DISTINCT business_owner FROM (
                SELECT business_owner FROM triage_files ${teamId ? 'WHERE team_id = $1' : ''}
                UNION
                SELECT business_owner FROM business_owner_actions ${teamId ? 'WHERE team_id = $1' : ''}
             ) owners
             WHERE NULLIF(BTRIM(business_owner), '') IS NOT NULL
             ORDER BY business_owner ASC`,
            params
        );
        res.json(result.rows.map(r => r.business_owner));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/briefings/weekly-1on1/:officerId?format=html|json
router.get('/weekly-1on1/:officerId', async (req, res) => {
    const officerId = Number(req.params.officerId);
    const format = String(req.query.format || 'html').toLowerCase();
    if (!Number.isInteger(officerId) || officerId <= 0) return res.status(400).json({ error: 'Invalid officerId' });
    if (!['html', 'json'].includes(format)) return res.status(400).json({ error: 'format must be html or json' });
    try {
        const brief = await buildWeeklyOneOnOneBrief(pool, {
            officerId,
            teamId: scopeTeamId(req.user),
            generatedBy: await actorLabel(req.user.id)
        });
        if (!brief) return res.status(404).json({ error: 'Officer not found in scope' });
        return sendBrief(res, {
            format,
            filenameBase: `weekly_1on1_${brief.officer.display_name}`,
            jsonData: brief,
            renderHtml: renderWeeklyOneOnOneHtml
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/briefings/business-owner?owner=<name>&format=html|json
router.get('/business-owner', async (req, res) => {
    const owner = String(req.query.owner || '').trim();
    const format = String(req.query.format || 'html').toLowerCase();
    if (!owner) return res.status(400).json({ error: 'owner query parameter is required' });
    if (!['html', 'json'].includes(format)) return res.status(400).json({ error: 'format must be html or json' });
    try {
        const pack = await buildBusinessOwnerPack(pool, {
            businessOwner: owner,
            teamId: scopeTeamId(req.user),
            generatedBy: await actorLabel(req.user.id)
        });
        return sendBrief(res, {
            format,
            filenameBase: `business_owner_pack_${owner}`,
            jsonData: pack,
            renderHtml: renderBusinessOwnerPackHtml
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/briefings/executive?format=html|json
router.get('/executive', async (req, res) => {
    const format = String(req.query.format || 'html').toLowerCase();
    if (!['html', 'json'].includes(format)) return res.status(400).json({ error: 'format must be html or json' });
    try {
        const brief = await buildExecutiveBrief(pool, {
            teamId: scopeTeamId(req.user),
            generatedBy: await actorLabel(req.user.id)
        });
        return sendBrief(res, {
            format,
            filenameBase: 'executive_portfolio_brief',
            jsonData: brief,
            renderHtml: renderExecutiveBriefHtml
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/briefings/chasing/queue — live actionable chasing queue
router.get('/chasing/queue', async (req, res) => {
    try {
        const queue = await buildChasingQueue(pool, { teamId: scopeTeamId(req.user) });
        res.json(queue);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/briefings/chasing/dispatch — trigger chasing dispatch (supports dry_run: true)
router.post('/chasing/dispatch', async (req, res) => {
    try {
        const dryRun = Boolean(req.body?.dry_run);
        const eventType = req.body?.event_type ? String(req.body.event_type) : null;
        if (eventType && !CHASING_EVENT_TYPES.includes(eventType)) {
            return res.status(400).json({ error: `event_type must be one of: ${CHASING_EVENT_TYPES.join(', ')}` });
        }
        const queue = await buildChasingQueue(pool, { teamId: scopeTeamId(req.user) });
        const allItems = [
            ...queue.missing_docs,
            ...queue.overdue_steps,
            ...queue.expiring_contracts
        ];
        const items = eventType ? allItems.filter(i => i.event_type === eventType) : allItems;
        const outcome = await dispatchChasingItems(pool, {
            items,
            triggeredBy: req.user.id,
            dryRun
        });
        await logAction({
            userId: req.user.id,
            action: dryRun ? 'chasing.dry_run' : 'chasing.dispatch',
            entityType: 'chasing_queue',
            entityId: null,
            newValue: { event_type: eventType || 'all', count: items.length, suppressed: outcome.suppressed },
            ipAddress: req.ip
        });
        res.json(outcome);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/briefings/chasing/webhooks — admin-only list (secrets masked)
router.get('/chasing/webhooks', async (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Administrator access required' });
    try {
        const result = await pool.query(
            `SELECT id, name, target_url, event_types, payload_format,
                    (secret_hmac IS NOT NULL AND secret_hmac <> '') AS has_secret,
                    is_active, created_at, updated_at
             FROM chasing_webhooks ORDER BY id ASC`
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/briefings/chasing/webhooks — admin-only register webhook
router.post('/chasing/webhooks', async (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Administrator access required' });
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name is required' });
    let targetUrl;
    try {
        targetUrl = validateWebhookUrl(req.body?.target_url);
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
    const eventTypes = Array.isArray(req.body?.event_types) && req.body.event_types.length
        ? req.body.event_types
        : [...CHASING_EVENT_TYPES];
    if (eventTypes.some(t => !CHASING_EVENT_TYPES.includes(t))) {
        return res.status(400).json({ error: `event_types must be subset of: ${CHASING_EVENT_TYPES.join(', ')}` });
    }
    const secret = typeof req.body?.secret_hmac === 'string' && req.body.secret_hmac.trim()
        ? req.body.secret_hmac.trim()
        : null;
    const payloadFormat = String(req.body?.payload_format || 'json').trim();
    if (!['json', 'teams_adaptive_card'].includes(payloadFormat)) {
        return res.status(400).json({ error: 'payload_format must be json or teams_adaptive_card' });
    }

    try {
        const inserted = await pool.query(
            `INSERT INTO chasing_webhooks (name, target_url, event_types, secret_hmac, payload_format, created_by)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id, name, target_url, event_types, payload_format, (secret_hmac IS NOT NULL) AS has_secret, is_active, created_at`,
            [name, targetUrl, eventTypes, secret, payloadFormat, req.user.id]
        );
        await logAction({
            userId: req.user.id,
            action: 'chasing_webhook.create',
            entityType: 'chasing_webhook',
            entityId: inserted.rows[0].id,
            newValue: { name, target_url: targetUrl, event_types: eventTypes, payload_format: payloadFormat },
            ipAddress: req.ip
        });
        res.status(201).json(inserted.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/briefings/chasing/logs — recent dispatch logs
router.get('/chasing/logs', async (_req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, webhook_id, event_type, entity_type, entity_id, recipient_label,
                    status, response_code, error_message, created_at
             FROM chasing_dispatch_log
             ORDER BY created_at DESC LIMIT 50`
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
