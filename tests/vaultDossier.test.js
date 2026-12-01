const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    sanitizeFilename,
    validateAttachmentUpload,
    computeSha256,
    verifySha256
} = require('../services/documentVault');
const { renderDossierHtml } = require('../services/auditDossier');

function source(relativePath) {
    return fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
}

test('document vault sanitizes filenames and enforces extension, size, and category rules', () => {
    assert.equal(sanitizeFilename('../../secret/SOW Draft (Final).docx'), 'SOW Draft (Final).docx');
    const ok = validateAttachmentUpload({
        originalname: 'RFP-2026-001.pdf',
        size: 1024,
        category: 'Solicitation'
    });
    assert.equal(ok.safeName, 'RFP-2026-001.pdf');
    assert.equal(ok.ext, '.pdf');

    assert.throws(() => validateAttachmentUpload({
        originalname: 'payload.html',
        size: 500,
        category: 'Other'
    }), /not permitted/i);
    assert.throws(() => validateAttachmentUpload({
        originalname: 'empty.pdf',
        size: 0,
        category: 'SOW'
    }), /empty/i);
    assert.throws(() => validateAttachmentUpload({
        originalname: 'huge.pdf',
        size: 20 * 1024 * 1024,
        category: 'SOW'
    }), /15 MB/i);
    assert.throws(() => validateAttachmentUpload({
        originalname: 'doc.pdf',
        size: 100,
        category: 'UnknownCategory'
    }), /Invalid category/i);
});

test('document vault SHA-256 hashing verifies intact buffers and rejects tampering', () => {
    const buf = Buffer.from('Statement of Work v1 — Roof Replacement');
    const hash = computeSha256(buf);
    assert.equal(hash.length, 64);
    assert.equal(verifySha256(buf, hash), true);
    assert.equal(verifySha256(Buffer.from('Tampered content'), hash), false);
});

test('audit dossier HTML escapes dynamic fields and includes integrity hash and all sections', () => {
    const html = renderDossierHtml({
        dossier_version: '1.0',
        generated_at: '2026-12-01T02:00:00.000Z',
        generated_by: 'Tester <script>alert(1)</script>',
        integrity_sha256: 'a'.repeat(64),
        file: {
            pr_number: 'PR-2026-<b>99</b>',
            title: 'Roof Repair <img src=x onerror=alert(1)>',
            process_name: 'one_phase_over_threshold',
            officer_name: 'Jane Doe',
            officer_classification: 'PG-3',
            current_step_name: 'Solicitation',
            status: 'Active',
            team_name: 'Construction',
            estimated_value: 250000,
            created_at: '2026-11-01T12:00:00.000Z',
            completed_at: null,
            notes: 'Safe <script>x</script> note'
        },
        triage: null,
        step_log: [],
        pg5_reviews: [],
        bids: [],
        contracts: [],
        attachments: [],
        audit_log: []
    });
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.doesNotMatch(html, /<img src=x onerror=alert\(1\)>/);
    assert.match(html, /Dossier Integrity SHA-256/);
    assert.match(html, /7\. Document Vault Manifest \(SHA-256\)/);
    assert.match(html, /8\. Audit Trail/);
});

test('vault migration and routes are wired behind authentication and canAccessFile', () => {
    const server = source('server.js');
    const vault = source('routes/vault.js');
    const migration = source('db/migrate-v6-vault-dossier.sql');
    assert.match(server, /\/api\/vault.*requireAuth/s);
    assert.match(server, /migrate-v6-vault-dossier\.sql/);
    assert.match(vault, /canAccessFile/);
    assert.match(vault, /verifySha256/);
    assert.match(vault, /buildFileDossier/);
    assert.match(migration, /CREATE TABLE IF NOT EXISTS file_attachments/);
    assert.match(migration, /CREATE TABLE IF NOT EXISTS file_attachment_blobs/);
});
