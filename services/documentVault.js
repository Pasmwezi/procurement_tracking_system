const crypto = require('crypto');
const path = require('path');

const ATTACHMENT_CATEGORIES = Object.freeze([
    'SOW',
    'Solicitation',
    'Addendum',
    'Evaluation',
    'Insurance/Bonding',
    'Contract',
    'Amendment',
    'Correspondence',
    'Other'
]);

const ALLOWED_EXTENSIONS = new Set([
    '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.txt', '.md',
    '.png', '.jpg', '.jpeg', '.webp', '.ppt', '.pptx', '.rtf', '.odt', '.ods', '.zip'
]);

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15 MB

function sanitizeFilename(rawName) {
    const base = path.basename(String(rawName || 'document')).trim();
    const cleaned = base.replace(/[^\w.\- ()[\]]+/g, '_').replace(/\s+/g, ' ').slice(0, 200);
    return cleaned || 'document';
}

function validateAttachmentUpload({ originalname, size, category }) {
    if (!ATTACHMENT_CATEGORIES.includes(category)) {
        throw new Error(`Invalid category. Must be one of: ${ATTACHMENT_CATEGORIES.join(', ')}`);
    }
    const safeName = sanitizeFilename(originalname);
    const ext = path.extname(safeName).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
        throw new Error(`File type "${ext || 'unknown'}" is not permitted in the document vault`);
    }
    if (!Number.isInteger(size) || size <= 0) {
        throw new Error('Uploaded file cannot be empty');
    }
    if (size > MAX_ATTACHMENT_BYTES) {
        throw new Error('Uploaded file exceeds the 15 MB limit');
    }
    return { safeName, ext };
}

function computeSha256(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

function verifySha256(buffer, expectedHex) {
    const actual = computeSha256(buffer);
    const expected = String(expectedHex || '').trim().toLowerCase();
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

module.exports = {
    ATTACHMENT_CATEGORIES,
    ALLOWED_EXTENSIONS,
    MAX_ATTACHMENT_BYTES,
    sanitizeFilename,
    validateAttachmentUpload,
    computeSha256,
    verifySha256
};
