/* global URL, fetch, AbortSignal */
const crypto = require('crypto');
const { isStepOverdue } = require('./slaDeadline');
const { buildTeamsAdaptiveCard } = require('./m365Service');

const CHASING_EVENT_TYPES = Object.freeze(['missing_docs', 'overdue_step', 'expiring_contract']);

function validateWebhookUrl(rawUrl) {
    let parsed;
    try {
        parsed = new URL(String(rawUrl || '').trim());
    } catch (_err) {
        throw new Error('target_url must be a valid http or https URL');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('target_url must use http or https');
    }
    const host = parsed.hostname.toLowerCase();
    const blockedHosts = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', '169.254.169.254']);
    if (blockedHosts.has(host) || host.startsWith('127.') || host.startsWith('169.254.')) {
        throw new Error('Loopback and link-local metadata webhook targets are not permitted');
    }
    return parsed.toString();
}

function signWebhookPayload(payloadString, secret) {
    if (!secret) return null;
    return 'sha256=' + crypto.createHmac('sha256', secret).update(payloadString).digest('hex');
}

async function buildChasingQueue(db, { teamId = null } = {}) {
    const params = teamId ? [teamId] : [];
    const [missingRes, activeFilesRes, expiringRes] = await Promise.all([
        db.query(
            `SELECT tf.id, tf.pr_number, tf.title, tf.business_owner, tf.doc_deadline, tf.updated_at,
                    COALESCE((SELECT json_agg(d.document_name ORDER BY d.id)
                              FROM triage_missing_docs d
                              WHERE d.triage_file_id = tf.id AND d.provided = FALSE), '[]'::json) AS pending_docs
             FROM triage_files tf
             WHERE tf.status = 'Missing Document(s)' ${teamId ? 'AND tf.team_id = $1' : ''}
             ORDER BY tf.doc_deadline ASC NULLS LAST, tf.updated_at ASC`,
            params
        ),
        db.query(
            `SELECT f.id, f.pr_number, f.title, f.step_started_at, ps.step_name, ps.sla_days,
                    u.display_name AS officer_name, u.email AS officer_email
             FROM files f
             JOIN users u ON u.id = f.officer_id
             JOIN process_steps ps ON ps.id = f.current_step_id
             WHERE f.status = 'Active' AND ps.sla_days > 0 ${teamId ? 'AND u.team_id = $1' : ''}
             ORDER BY f.step_started_at ASC`,
            params
        ),
        db.query(
            `SELECT c.id, c.contract_number, c.contractor_name,
                    COALESCE(c.amended_end_date, c.end_date) AS final_end_date,
                    f.id AS file_id, f.pr_number, f.title, u.display_name AS officer_name
             FROM contracts c
             JOIN files f ON f.id = c.file_id
             JOIN users u ON u.id = f.officer_id
             WHERE COALESCE(c.amended_end_date, c.end_date) BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '60 days'
             ${teamId ? 'AND u.team_id = $1' : ''}
             ORDER BY final_end_date ASC`,
            params
        )
    ]);

    const missing_docs = missingRes.rows.map(row => ({
        event_type: 'missing_docs',
        entity_type: 'triage_file',
        entity_id: row.id,
        pr_number: row.pr_number,
        title: row.title,
        recipient_label: row.business_owner,
        doc_deadline: row.doc_deadline,
        pending_docs: row.pending_docs || []
    }));

    const overdue_steps = activeFilesRes.rows
        .filter(row => isStepOverdue(row.step_started_at, row.sla_days))
        .map(row => ({
            event_type: 'overdue_step',
            entity_type: 'file',
            entity_id: row.id,
            pr_number: row.pr_number,
            title: row.title,
            recipient_label: row.officer_name,
            step_name: row.step_name,
            sla_days: row.sla_days,
            days_elapsed: Math.floor((Date.now() - new Date(row.step_started_at).getTime()) / 86400000)
        }));

    const expiring_contracts = expiringRes.rows.map(row => ({
        event_type: 'expiring_contract',
        entity_type: 'contract',
        entity_id: row.id,
        pr_number: row.pr_number,
        title: row.title,
        recipient_label: row.officer_name,
        contract_number: row.contract_number,
        contractor_name: row.contractor_name,
        final_end_date: row.final_end_date
    }));

    return {
        generated_at: new Date().toISOString(),
        counts: {
            missing_docs: missing_docs.length,
            overdue_steps: overdue_steps.length,
            expiring_contracts: expiring_contracts.length,
            total: missing_docs.length + overdue_steps.length + expiring_contracts.length
        },
        missing_docs,
        overdue_steps,
        expiring_contracts
    };
}

function isOutboundSuppressed() {
    return String(process.env.DISABLE_OUTBOUND_EMAIL || '').toLowerCase() === 'true'
        || String(process.env.DISABLE_OUTBOUND_WEBHOOKS || '').toLowerCase() === 'true';
}

async function dispatchChasingItems(db, { items, triggeredBy, dryRun = false }) {
    const webhooksRes = await db.query(
        'SELECT * FROM chasing_webhooks WHERE is_active = TRUE ORDER BY id ASC'
    );
    const webhooks = webhooksRes.rows;
    const suppressed = dryRun || isOutboundSuppressed();
    const results = [];

    for (const item of items) {
        const matching = webhooks.filter(w => Array.isArray(w.event_types) && w.event_types.includes(item.event_type));
        if (!matching.length) {
            const log = await db.query(
                `INSERT INTO chasing_dispatch_log
                 (webhook_id, event_type, entity_type, entity_id, recipient_label, payload, status, error_message, triggered_by)
                 VALUES (NULL, $1, $2, $3, $4, $5::jsonb, 'suppressed', $6, $7)
                 RETURNING id, event_type, entity_id, status`,
                [item.event_type, item.entity_type, item.entity_id, item.recipient_label || null,
                    JSON.stringify(item), 'No active webhook subscribed', triggeredBy]
            );
            results.push(log.rows[0]);
            continue;
        }

        for (const hook of matching) {
            if (suppressed) {
                const reason = dryRun ? 'Dry run preview' : 'Suppressed by DISABLE_OUTBOUND_EMAIL / DISABLE_OUTBOUND_WEBHOOKS';
                const log = await db.query(
                    `INSERT INTO chasing_dispatch_log
                     (webhook_id, event_type, entity_type, entity_id, recipient_label, payload, status, error_message, triggered_by)
                     VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'suppressed', $7, $8)
                     RETURNING id, webhook_id, event_type, entity_id, status`,
                    [hook.id, item.event_type, item.entity_type, item.entity_id, item.recipient_label || null,
                        JSON.stringify(item), reason, triggeredBy]
                );
                results.push(log.rows[0]);
                continue;
            }

            const body = hook.payload_format === 'teams_adaptive_card'
                ? JSON.stringify(buildTeamsAdaptiveCard(item))
                : JSON.stringify({ event: item.event_type, data: item, dispatched_at: new Date().toISOString() });
            const sig = signWebhookPayload(body, hook.secret_hmac);
            let status = 'sent';
            let responseCode = null;
            let errorMessage = null;
            try {
                const resp = await fetch(hook.target_url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(sig ? { 'X-PTS-Signature': sig } : {})
                    },
                    body,
                    signal: AbortSignal.timeout(8000)
                });
                responseCode = resp.status;
                if (!resp.ok) {
                    status = 'failed';
                    errorMessage = `HTTP ${resp.status}`;
                }
            } catch (err) {
                status = 'failed';
                errorMessage = err.message;
            }

            const log = await db.query(
                `INSERT INTO chasing_dispatch_log
                 (webhook_id, event_type, entity_type, entity_id, recipient_label, payload, status, response_code, error_message, triggered_by)
                 VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)
                 RETURNING id, webhook_id, event_type, entity_id, status, response_code`,
                [hook.id, item.event_type, item.entity_type, item.entity_id, item.recipient_label || null,
                    JSON.stringify(item), status, responseCode, errorMessage, triggeredBy]
            );
            results.push(log.rows[0]);
        }
    }

    return {
        suppressed,
        dispatched: results.length,
        results
    };
}

module.exports = {
    CHASING_EVENT_TYPES,
    validateWebhookUrl,
    signWebhookPayload,
    buildChasingQueue,
    dispatchChasingItems
};
