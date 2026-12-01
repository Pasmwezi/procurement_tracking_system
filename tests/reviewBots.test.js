const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    listBotProfiles,
    runDeterministicReview,
    finalizeRunRecord
} = require('../services/reviewBotEngine');

function source(relativePath) {
    return fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
}

test('SOW completeness bot cites passing sections and flags missing sections as unclear', () => {
    const sampleSow = [
        '1.0 Scope of Work: Replace roof membrane at Building B.',
        '2.0 Deliverables: Provide shop drawings and final inspection report.',
        '3.0 Schedule: Completion date is 60 business days from award.'
    ].join('\n');

    const run = runDeterministicReview({
        botProfileId: 'sow_completeness',
        text: sampleSow,
        readable: true,
        inputLabel: 'sow-draft.txt (v1)',
        inputSha256: 'a'.repeat(64)
    });

    assert.equal(run.pass_count, 4);
    assert.equal(run.fail_count, 0);
    assert.equal(run.unclear_count, 2);
    assert.equal(run.summary_verdict, 'needs_human_review');
    assert.equal(run.run_hash_sha256.length, 64);
    assert.equal(run.findings[0].reference, 'Line 1');
});

test('Insurance CGL bot flags improper "as is / sole risk" liability-shift clauses as fail', () => {
    const badClause = [
        'Commercial General Liability coverage of $2,000,000 per occurrence.',
        'Client accepts the facility as-is and at its sole risk.'
    ].join('\n');

    const run = runDeterministicReview({
        botProfileId: 'insurance_cgl',
        text: badClause,
        readable: true,
        inputLabel: 'supplier-terms.txt',
        inputSha256: 'b'.repeat(64)
    });

    assert.equal(run.summary_verdict, 'fail');
    assert.equal(run.fail_count, 1);
    const waiverFinding = run.findings.find(f => f.item_key === 'no_improper_waiver');
    assert.equal(waiverFinding.verdict, 'fail');
    assert.equal(waiverFinding.reference, 'Line 2');
});

test('finalizeRunRecord validates findings schema and produces deterministic run hash', () => {
    assert.equal(listBotProfiles().length, 4);
    const r1 = finalizeRunRecord({
        bot_profile: 'policy_compliance',
        checklist_version: '1.0.0',
        engine_mode: 'manual_import',
        model_id: 'external-bot',
        input_label: 'pkg.pdf',
        input_sha256: 'c'.repeat(64),
        findings: [{ item_key: 'integrity', label: 'Integrity clause present', verdict: 'pass', reference: 'Page 4' }]
    });
    assert.equal(r1.summary_verdict, 'pass');
    assert.equal(r1.run_hash_sha256.length, 64);
    assert.throws(() => finalizeRunRecord({
        bot_profile: 'policy_compliance',
        checklist_version: '1.0.0',
        engine_mode: 'manual_import',
        input_label: 'pkg.pdf',
        input_sha256: 'c'.repeat(64),
        findings: [{ label: 'Bad verdict', verdict: 'approved' }]
    }), /verdict must be one of/i);
});

test('review bot migration, routes, and dossier Section 10 are wired', () => {
    const server = source('server.js');
    const route = source('routes/reviewBots.js');
    const dossier = source('services/auditDossier.js');
    const migration = source('db/migrate-v9-review-bots.sql');
    assert.match(server, /\/api\/review-bots.*requireAuth/s);
    assert.match(server, /migrate-v9-review-bots\.sql/);
    assert.match(route, /canAccessFile/);
    assert.match(route, /verifySha256/);
    assert.match(dossier, /10\. Completeness-Review Bot Pre-Screens/);
    assert.match(migration, /CREATE TABLE IF NOT EXISTS review_bot_runs/);
});
