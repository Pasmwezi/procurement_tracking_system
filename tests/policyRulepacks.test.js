const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    DEFAULT_RULEPACK,
    validateRulepackPayload,
    evaluateFileCompliance
} = require('../services/policyRulepacks');

function source(relativePath) {
    return fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
}

test('validateRulepackPayload accepts valid org-neutral rulepacks and rejects invalid gates/categories', () => {
    const valid = validateRulepackPayload(DEFAULT_RULEPACK);
    assert.equal(valid.slug, 'public-procurement-standard');

    assert.throws(() => validateRulepackPayload({
        ...DEFAULT_RULEPACK,
        slug: 'BAD SLUG!'
    }), /slug/i);

    assert.throws(() => validateRulepackPayload({
        ...DEFAULT_RULEPACK,
        rules: { process_rules: {} }
    }), /default fallback/i);

    assert.throws(() => validateRulepackPayload({
        ...DEFAULT_RULEPACK,
        rules: {
            process_rules: {
                default: {
                    required_gates: ['not-a-real-gate'],
                    required_vault_categories: [],
                    checklist: []
                }
            }
        }
    }), /Invalid review gate/i);
});

test('evaluateFileCompliance computes accurate readiness, blockers, and attention state', () => {
    const baseFile = { id: 10, process_name: 'sole_source', status: 'Active' };
    // Nothing satisfied yet: 2 gates + 2 vault categories + 5 checklist items = 9 checks
    const empty = evaluateFileCompliance({ file: baseFile, rulepack: DEFAULT_RULEPACK });
    assert.equal(empty.total_checks, 9);
    assert.equal(empty.passed_checks, 0);
    assert.equal(empty.readiness_percent, 0);
    assert.equal(empty.overall_status, 'in_progress');
    assert.equal(empty.blockers.length, 9);

    // Returned gate triggers attention_required
    const returned = evaluateFileCompliance({
        file: baseFile,
        reviews: [{ id: 1, gate: 'strategy', status: 'returned' }],
        rulepack: DEFAULT_RULEPACK
    });
    assert.equal(returned.overall_status, 'attention_required');

    // All satisfied -> 100% ready
    const ready = evaluateFileCompliance({
        file: baseFile,
        reviews: [
            { id: 1, gate: 'strategy', status: 'cleared' },
            { id: 2, gate: 'pre-award', status: 'conditionally cleared' }
        ],
        attachments: [
            { id: 1, category: 'SOW' },
            { id: 2, category: 'Contract' }
        ],
        checklistStates: [
            { item_key: 'sole_source_justification', status: 'verified' },
            { item_key: 'sow_finalized', status: 'verified' },
            { item_key: 'price_reasonableness', status: 'verified' },
            { item_key: 'integrity_verification', status: 'na' },
            { item_key: 'insurance_bonding', status: 'waived', note: 'Low-risk desk study' }
        ],
        rulepack: DEFAULT_RULEPACK
    });
    assert.equal(ready.readiness_percent, 100);
    assert.equal(ready.overall_status, 'ready');
    assert.equal(ready.blockers.length, 0);
});

test('policy rulepack migration, routes, and dossier integration are wired', () => {
    const server = source('server.js');
    const policy = source('routes/policy.js');
    const dossier = source('services/auditDossier.js');
    const migration = source('db/migrate-v7-policy-rulepacks.sql');
    assert.match(server, /\/api\/policy.*requireAuth/s);
    assert.match(server, /migrate-v7-policy-rulepacks\.sql/);
    assert.match(server, /ensureDefaultRulepack/);
    assert.match(policy, /canAccessFile/);
    assert.match(policy, /waived/);
    assert.match(dossier, /9\. Policy Rulepack Readiness & Compliance Checklist/);
    assert.match(migration, /uq_policy_rulepacks_single_active/);
});
