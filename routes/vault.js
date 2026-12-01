const express = require('express');
const multer = require('multer');
const pool = require('../db/pool');
const { canAccessFile } = require('../services/fileAccess');
const { logAction } = require('../services/auditLogger');
const {
    ATTACHMENT_CATEGORIES,
    MAX_ATTACHMENT_BYTES,
    validateAttachmentUpload,
    computeSha256,
    verifySha256
} = require('../services/documentVault');
const { buildFileDossier, renderDossierHtml } = require('../services/auditDossier');

const router = express.Router();

const uploadVault = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_ATTACHMENT_BYTES }
});

router.get('/metadata', (_req, res) => {
    res.json({
        categories: ATTACHMENT_CATEGORIES,
        max_bytes: MAX_ATTACHMENT_BYTES
    });
});

// GET /api/vault/files/:fileId/attachments — list versioned document metadata (no blobs)
router.get('/files/:fileId/attachments', async (req, res) => {
    const fileId = Number(req.params.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) {
        return res.status(400).json({ error: 'Invalid file ID' });
    }
    try {
        if (!(await canAccessFile(req.user, fileId))) {
            return res.status(403).json({ error: 'Access denied' });
        }
        const result = await pool.query(
            `SELECT a.id, a.file_id, a.review_id, a.category, a.original_filename,
                    a.mime_type, a.size_bytes, a.sha256, a.version, a.notes,
                    a.uploaded_by, a.created_at, u.display_name AS uploaded_by_name
             FROM file_attachments a
             LEFT JOIN users u ON u.id = a.uploaded_by
             WHERE a.file_id = $1
             ORDER BY a.created_at DESC, a.id DESC`,
            [fileId]
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/vault/files/:fileId/attachments — upload a versioned document with SHA-256 checksum
router.post('/files/:fileId/attachments', (req, res, next) => {
    uploadVault.single('file')(req, res, err => {
        if (err) {
            const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
            return res.status(status).json({ error: err.message });
        }
        next();
    });
}, async (req, res) => {
    const fileId = Number(req.params.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) {
        return res.status(400).json({ error: 'Invalid file ID' });
    }
    if (!req.file) {
        return res.status(400).json({ error: 'File upload is required' });
    }

    const category = String(req.body.category || 'Other').trim();
    const notes = typeof req.body.notes === 'string' && req.body.notes.trim() ? req.body.notes.trim() : null;
    const reviewId = req.body.review_id ? Number(req.body.review_id) : null;
    if (reviewId !== null && (!Number.isInteger(reviewId) || reviewId <= 0)) {
        return res.status(400).json({ error: 'Invalid review_id' });
    }

    let safeName;
    try {
        ({ safeName } = validateAttachmentUpload({
            originalname: req.file.originalname,
            size: req.file.size,
            category
        }));
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }

    const sha256 = computeSha256(req.file.buffer);
    const mimeType = String(req.file.mimetype || 'application/octet-stream').slice(0, 150);

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (!(await canAccessFile(req.user, fileId, client))) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Access denied' });
        }

        // Lock parent file row to serialize version numbering per file
        const lockedFile = await client.query('SELECT id FROM files WHERE id = $1 FOR UPDATE', [fileId]);
        if (!lockedFile.rowCount) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'File not found' });
        }

        if (reviewId !== null) {
            const reviewCheck = await client.query(
                'SELECT id FROM pg5_reviews WHERE id = $1 AND file_id = $2',
                [reviewId, fileId]
            );
            if (!reviewCheck.rowCount) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Referenced PG-5 review does not belong to this file' });
            }
        }

        const versionRes = await client.query(
            `SELECT COALESCE(MAX(version), 0)::int + 1 AS next_version
             FROM file_attachments
             WHERE file_id = $1 AND category = $2 AND LOWER(original_filename) = LOWER($3)`,
            [fileId, category, safeName]
        );
        const nextVersion = versionRes.rows[0].next_version;

        const inserted = await client.query(
            `INSERT INTO file_attachments
             (file_id, review_id, category, original_filename, mime_type, size_bytes, sha256, version, notes, uploaded_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             RETURNING id, file_id, review_id, category, original_filename, mime_type, size_bytes, sha256, version, notes, uploaded_by, created_at`,
            [fileId, reviewId, category, safeName, mimeType, req.file.size, sha256, nextVersion, notes, req.user.id]
        );
        const attachment = inserted.rows[0];

        await client.query(
            'INSERT INTO file_attachment_blobs (attachment_id, content) VALUES ($1, $2)',
            [attachment.id, req.file.buffer]
        );

        await logAction({
            userId: req.user.id,
            action: 'file_attachment.upload',
            entityType: 'file_attachment',
            entityId: attachment.id,
            newValue: {
                file_id: fileId,
                category,
                original_filename: safeName,
                version: nextVersion,
                size_bytes: req.file.size,
                sha256
            },
            ipAddress: req.ip,
            db: client,
            required: true
        });

        await client.query('COMMIT');
        res.status(201).json(attachment);
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// GET /api/vault/attachments/:attachmentId/download — SHA-256 verified download
router.get('/attachments/:attachmentId/download', async (req, res) => {
    const attachmentId = Number(req.params.attachmentId);
    if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
        return res.status(400).json({ error: 'Invalid attachment ID' });
    }
    try {
        const result = await pool.query(
            `SELECT a.id, a.file_id, a.original_filename, a.mime_type, a.sha256, b.content
             FROM file_attachments a
             JOIN file_attachment_blobs b ON b.attachment_id = a.id
             WHERE a.id = $1`,
            [attachmentId]
        );
        if (!result.rowCount) {
            return res.status(404).json({ error: 'Attachment not found' });
        }
        const row = result.rows[0];
        if (!(await canAccessFile(req.user, row.file_id))) {
            return res.status(403).json({ error: 'Access denied' });
        }
        if (!verifySha256(row.content, row.sha256)) {
            return res.status(500).json({ error: 'Attachment integrity verification failed (SHA-256 mismatch)' });
        }
        const safeDispositionName = row.original_filename.replace(/["\\\r\n]/g, '_');
        res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${safeDispositionName}"`);
        res.setHeader('X-Content-SHA256', row.sha256);
        res.send(row.content);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/vault/attachments/:attachmentId — team_leader or admin only
router.delete('/attachments/:attachmentId', async (req, res) => {
    if (!['admin', 'team_leader'].includes(req.user.role)) {
        return res.status(403).json({ error: 'Only team leaders or administrators can remove vault documents' });
    }
    const attachmentId = Number(req.params.attachmentId);
    if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
        return res.status(400).json({ error: 'Invalid attachment ID' });
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const existing = await client.query(
            'SELECT id, file_id, category, original_filename, version, sha256 FROM file_attachments WHERE id = $1 FOR UPDATE',
            [attachmentId]
        );
        if (!existing.rowCount) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Attachment not found' });
        }
        const row = existing.rows[0];
        if (!(await canAccessFile(req.user, row.file_id, client))) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: 'Access denied' });
        }
        await client.query('DELETE FROM file_attachments WHERE id = $1', [attachmentId]);
        await logAction({
            userId: req.user.id,
            action: 'file_attachment.delete',
            entityType: 'file_attachment',
            entityId: attachmentId,
            oldValue: row,
            ipAddress: req.ip,
            db: client,
            required: true
        });
        await client.query('COMMIT');
        res.json({ success: true });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// GET /api/vault/files/:fileId/dossier — One-click Audit-Ready File Dossier (?format=html|json)
router.get('/files/:fileId/dossier', async (req, res) => {
    const fileId = Number(req.params.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) {
        return res.status(400).json({ error: 'Invalid file ID' });
    }
    const format = String(req.query.format || 'html').toLowerCase();
    if (!['html', 'json'].includes(format)) {
        return res.status(400).json({ error: 'format must be html or json' });
    }
    try {
        if (!(await canAccessFile(req.user, fileId))) {
            return res.status(403).json({ error: 'Access denied' });
        }
        const userRes = await pool.query('SELECT display_name, email FROM users WHERE id = $1', [req.user.id]);
        const actor = userRes.rows[0] ? `${userRes.rows[0].display_name} (${userRes.rows[0].email})` : `User #${req.user.id}`;
        const dossier = await buildFileDossier(pool, fileId, actor);
        if (!dossier) {
            return res.status(404).json({ error: 'File not found' });
        }

        await logAction({
            userId: req.user.id,
            action: 'file.dossier_export',
            entityType: 'file',
            entityId: fileId,
            newValue: { format, integrity_sha256: dossier.integrity_sha256 },
            ipAddress: req.ip
        });

        const safePr = String(dossier.file.pr_number || `file-${fileId}`).replace(/[^\w.-]+/g, '_');
        const dateStamp = new Date().toISOString().split('T')[0];

        if (format === 'json') {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="audit_dossier_${safePr}_${dateStamp}.json"`);
            res.setHeader('X-Dossier-SHA256', dossier.integrity_sha256);
            return res.send(JSON.stringify(dossier, null, 2));
        }

        const html = renderDossierHtml(dossier);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="audit_dossier_${safePr}_${dateStamp}.html"`);
        res.setHeader('X-Dossier-SHA256', dossier.integrity_sha256);
        res.send(html);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
