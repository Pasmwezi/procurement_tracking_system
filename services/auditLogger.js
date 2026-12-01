const crypto = require('crypto');
const pool = require('../db/pool');

const GENESIS_HASH = '0'.repeat(64);

function canonicalAuditPayload({ userId, action, entityType, entityId, oldValue, newValue, ipAddress, prevHash }) {
    return JSON.stringify({
        user_id: userId ?? null,
        action: String(action || ''),
        entity_type: String(entityType || ''),
        entity_id: entityId ?? null,
        old_value: oldValue ?? null,
        new_value: newValue ?? null,
        ip_address: ipAddress ?? null,
        prev_hash: prevHash || GENESIS_HASH
    });
}

function computeAuditEntryHash(entry) {
    return crypto
        .createHash('sha256')
        .update(canonicalAuditPayload(entry))
        .digest('hex');
}

/**
 * Log an action to the audit_log table with tamper-evident hash chaining.
 */
async function logAction({ userId, action, entityType, entityId, oldValue = null, newValue = null, ipAddress = null, db = pool, required = false }) {
    try {
        let prevHash = GENESIS_HASH;
        try {
            const latest = await db.query(
                'SELECT entry_hash FROM audit_log WHERE entry_hash IS NOT NULL ORDER BY id DESC LIMIT 1'
            );
            if (latest?.rows?.[0]?.entry_hash) {
                prevHash = latest.rows[0].entry_hash;
            }
        } catch (_lookupErr) {
            prevHash = GENESIS_HASH;
        }

        const entryHash = computeAuditEntryHash({
            userId,
            action,
            entityType,
            entityId,
            oldValue,
            newValue,
            ipAddress,
            prevHash
        });

        await db.query(`
            INSERT INTO audit_log 
            (user_id, action, entity_type, entity_id, old_value, new_value, ip_address, prev_hash, entry_hash)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `, [
            userId,
            action,
            entityType,
            entityId,
            oldValue ? JSON.stringify(oldValue) : null,
            newValue ? JSON.stringify(newValue) : null,
            ipAddress,
            prevHash,
            entryHash
        ]);
    } catch (err) {
        console.error('[Audit Logger] Failed to insert audit log:', err.message);
        if (required) throw err;
    }
}

async function verifyAuditChain(db = pool) {
    const [legacyRes, chainedRes] = await Promise.all([
        db.query('SELECT COUNT(*)::int AS count FROM audit_log WHERE entry_hash IS NULL'),
        db.query(
            `SELECT id, user_id, action, entity_type, entity_id, old_value, new_value, ip_address, prev_hash, entry_hash
             FROM audit_log
             WHERE entry_hash IS NOT NULL
             ORDER BY id ASC`
        )
    ]);

    let expectedPrev = GENESIS_HASH;
    let brokenAtId = null;
    let reason = null;

    for (const row of chainedRes.rows) {
        if (row.prev_hash !== expectedPrev) {
            brokenAtId = row.id;
            reason = 'prev_hash link mismatch';
            break;
        }
        const recomputed = computeAuditEntryHash({
            userId: row.user_id,
            action: row.action,
            entityType: row.entity_type,
            entityId: row.entity_id,
            oldValue: row.old_value,
            newValue: row.new_value,
            ipAddress: row.ip_address,
            prevHash: row.prev_hash
        });
        if (recomputed !== row.entry_hash) {
            brokenAtId = row.id;
            reason = 'entry_hash payload mismatch';
            break;
        }
        expectedPrev = row.entry_hash;
    }

    return {
        valid: brokenAtId === null,
        total_chained: chainedRes.rows.length,
        legacy_unchained: legacyRes.rows[0]?.count || 0,
        broken_at_id: brokenAtId,
        reason,
        head_hash: chainedRes.rows.length ? chainedRes.rows[chainedRes.rows.length - 1].entry_hash : null
    };
}

module.exports = {
    GENESIS_HASH,
    computeAuditEntryHash,
    logAction,
    verifyAuditChain
};
