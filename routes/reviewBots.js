const express = require('express');
const crypto = require('crypto');
const pool = require('../db/pool');
const { canAccessFile } = require('../services/fileAccess');
const { logAction } = require('../services/auditLogger');
const { verifySha256 } = require('../services/documentVault');
const {
    BOT_PROFILES,
    listBotProfiles,
    extractReadableText,
    runDeterministicReview,
    finalizeRunRecord
} = require('../services/reviewBotEngine');

const router = express.Router();

// GET /api/review-bots/profiles — list available specialist review bots
router.get('/profiles', (_req, res) => {
    res.json(listBotProfiles());
});

// GET /api/review-bots/files/:fileId/runs — list immutable review-bot run records for a file
router.get('/files/:fileId/runs', async (req, res) => {
    const fileId = Number(req.params.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) return res.status(400).json({ error: 'Invalid file ID' });
    try {
        if (!(await canAccessFile(req.user, fileId))) return res.status(403).json({ error: 'Access denied' });
        const result = await pool.query(
            `SELECT r.*, u.display_name AS triggered_by_name, a.original_filename AS attachment_filename
             FROM review_bot_runs r
             LEFT JOIN users u ON u.id = r.triggered_by
             LEFT JOIN file_attachments a ON a.id = r.attachment_id
             WHERE r.file_id = $1
             ORDER BY r.created_at DESC, r.id DESC`,
            [fileId]
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/review-bots/files/:fileId/runs — run a specialist completeness-review bot (advisory only)
router.post('/files/:fileId/runs', async (req, res) => {
    const fileId = Number(req.params.fileId);
    const botProfile = String(req.body?.bot_profile || '').trim();
    const attachmentId = req.body?.attachment_id ? Number(req.body.attachment_id) : null;
    const reviewId = req.body?.review_id ? Number(req.body.review_id) : null;

    if (!Number.isInteger(fileId) || fileId <= 0) return res.status(400).json({ error: 'Invalid file ID' });
    if (!BOT_PROFILES[botProfile]) {
        return res.status(400).json({ error: `Invalid bot_profile. Must be one of: ${Object.keys(BOT_PROFILES).join(', ')}` });
    }
    if (attachmentId !== null && (!Number.isInteger(attachmentId) || attachmentId <= 0)) {
        return res.status(400).json({ error: 'Invalid attachment_id' });
    }
    if (reviewId !== null && (!Number.isInteger(reviewId) || reviewId <= 0)) {
        return res.status(400).json({ error: 'Invalid review_id' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (!(await canAccessFile(req.user, fileId, client))) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Access denied' });
        }

        const fileRes = await client.query(
            'SELECT id, pr_number, title, process_name, basis_of_selection, notes FROM files WHERE id = $1',
            [fileId]
        );
        if (!fileRes.rowCount) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'File not found' });
        }
        const file = fileRes.rows[0];

        if (reviewId !== null) {
            const rev = await client.query('SELECT id FROM pg5_reviews WHERE id = $1 AND file_id = $2', [reviewId, fileId]);
            if (!rev.rowCount) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Referenced PG-5 review does not belong to this file' });
            }
        }

        let inputLabel = `${file.pr_number} — File Metadata & Notes`;
        let inputSha256;
        let text;
        let readable;

        if (attachmentId !== null) {
            const attRes = await client.query(
                `SELECT a.id, a.original_filename, a.version, a.mime_type, a.sha256, b.content
                 FROM file_attachments a
                 JOIN file_attachment_blobs b ON b.attachment_id = a.id
                 WHERE a.id = $1 AND a.file_id = $2`,
                [attachmentId, fileId]
            );
            if (!attRes.rowCount) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Vault attachment not found on this file' });
            }
            const att = attRes.rows[0];
            if (!verifySha256(att.content, att.sha256)) {
                await client.query('ROLLBACK');
                return res.status(500).json({ error: 'Attachment SHA-256 verification failed before review' });
            }
            inputLabel = `${att.original_filename} (v${att.version})`;
            inputSha256 = att.sha256;
            ({ readable, text } = extractReadableText(att.content, att.original_filename, att.mime_type));
        } else {
            const metaSnapshot = [
                `PR Number: ${file.pr_number}`,
                `Title: ${file.title}`,
                `Process: ${file.process_name}`,
                file.basis_of_selection ? `Basis of Selection: ${file.basis_of_selection.replace(/_/g, ' ')}` : '',
                file.notes || ''
            ].filter(Boolean).join('\n');
            inputSha256 = crypto.createHash('sha256').update(metaSnapshot).digest('hex');
            readable = metaSnapshot.length > 0;
            text = metaSnapshot;
        }

        const run = runDeterministicReview({
            botProfileId: botProfile,
            text,
            readable,
            inputLabel,
            inputSha256
        });

        const inserted = await client.query(
            `INSERT INTO review_bot_runs
             (file_id, review_id, attachment_id, bot_profile, checklist_version, engine_mode, model_id,
              input_label, input_sha256, summary_verdict, pass_count, fail_count, unclear_count,
              findings, run_hash_sha256, triggered_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16)
             RETURNING *`,
            [
                fileId, reviewId, attachmentId, run.bot_profile, run.checklist_version,
                run.engine_mode, run.model_id, run.input_label, run.input_sha256,
                run.summary_verdict, run.pass_count, run.fail_count, run.unclear_count,
                JSON.stringify(run.findings), run.run_hash_sha256, req.user.id
            ]
        );

        await logAction({
            userId: req.user.id,
            action: 'review_bot.run',
            entityType: 'file',
            entityId: fileId,
            newValue: {
                run_id: inserted.rows[0].id,
                bot_profile: run.bot_profile,
                summary_verdict: run.summary_verdict,
                input_sha256: run.input_sha256,
                run_hash_sha256: run.run_hash_sha256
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

// POST /api/review-bots/files/:fileId/runs/import — ingest an external specialist bot run record
router.post('/files/:fileId/runs/import', async (req, res) => {
    const fileId = Number(req.params.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) return res.status(400).json({ error: 'Invalid file ID' });

    let run;
    try {
        const inputSha = String(req.body?.input_sha256 || '').trim().toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(inputSha)) throw new Error('input_sha256 must be a 64-character hex SHA-256');
        const inputLabel = String(req.body?.input_label || '').trim();
        if (!inputLabel) throw new Error('input_label is required');
        run = finalizeRunRecord({
            bot_profile: String(req.body?.bot_profile || '').trim(),
            checklist_version: String(req.body?.checklist_version || '1.0.0').trim(),
            engine_mode: req.body?.engine_mode === 'external_worker' ? 'external_worker' : 'manual_import',
            model_id: req.body?.model_id ? String(req.body.model_id).trim().slice(0, 120) : null,
            input_label: inputLabel.slice(0, 255),
            input_sha256: inputSha,
            findings: req.body?.findings
        });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (!(await canAccessFile(req.user, fileId, client))) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Access denied' });
        }
        const inserted = await client.query(
            `INSERT INTO review_bot_runs
             (file_id, review_id, attachment_id, bot_profile, checklist_version, engine_mode, model_id,
              input_label, input_sha256, summary_verdict, pass_count, fail_count, unclear_count,
              findings, run_hash_sha256, triggered_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16)
             RETURNING *`,
            [
                fileId,
                req.body?.review_id ? Number(req.body.review_id) : null,
                req.body?.attachment_id ? Number(req.body.attachment_id) : null,
                run.bot_profile, run.checklist_version, run.engine_mode, run.model_id,
                run.input_label, run.input_sha256, run.summary_verdict,
                run.pass_count, run.fail_count, run.unclear_count,
                JSON.stringify(run.findings), run.run_hash_sha256, req.user.id
            ]
        );
        await logAction({
            userId: req.user.id,
            action: 'review_bot.import',
            entityType: 'file',
            entityId: fileId,
            newValue: { run_id: inserted.rows[0].id, bot_profile: run.bot_profile, run_hash_sha256: run.run_hash_sha256 },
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
