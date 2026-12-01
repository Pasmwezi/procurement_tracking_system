const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    renderWeeklyOneOnOneHtml,
    renderBusinessOwnerPackHtml,
    renderExecutiveBriefHtml
} = require('../services/briefingPacks');
const {
    validateWebhookUrl,
    signWebhookPayload
} = require('../services/chasingService');

function source(relativePath) {
    return fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
}

test('webhook URL validator permits http/https targets and blocks loopback/metadata SSRF', () => {
    assert.equal(validateWebhookUrl('https://n8n.consulat.ca/webhook/chasing'), 'https://n8n.consulat.ca/webhook/chasing');
    assert.throws(() => validateWebhookUrl('http://127.0.0.1:8080/hook'), /not permitted/i);
    assert.throws(() => validateWebhookUrl('http://169.254.169.254/latest/meta-data/'), /not permitted/i);
    assert.throws(() => validateWebhookUrl('file:///etc/passwd'), /http or https/i);
});

test('webhook HMAC signer produces deterministic sha256 signature', () => {
    const sig = signWebhookPayload('{"event":"missing_docs"}', 'top-secret');
    assert.match(sig, /^sha256=[a-f0-9]{64}$/);
    assert.equal(signWebhookPayload('{"event":"missing_docs"}', null), null);
});

test('briefing HTML renderers escape XSS payloads and render all sections', () => {
    const weekly = renderWeeklyOneOnOneHtml({
        generated_at: '2026-12-01T00:00:00Z',
        generated_by: 'Leader <script>x</script>',
        officer: { display_name: 'Officer <b>A</b>', officer_classification: 'PG-3', team_name: 'Construction' },
        summary: { active_files: 1, overdue_files: 1, open_reviews: 0 },
        active_files: [{ pr_number: 'PR-1', title: '<img src=x onerror=1>', step_name: 'Solicitation', days_on_step: 10, sla_days: 5, is_overdue: true }],
        open_reviews: [],
        recent_checkins: [],
        checkpoints: []
    });
    assert.doesNotMatch(weekly, /<script>x<\/script>/);
    assert.doesNotMatch(weekly, /<img src=x onerror=1>/);
    assert.match(weekly, /Weekly 1:1 Brief/);

    const owner = renderBusinessOwnerPackHtml({
        generated_at: '2026-12-01T00:00:00Z',
        generated_by: 'Leader',
        business_owner: 'Facilities <script>y</script>',
        summary: { triage_total: 1, missing_docs_count: 1, open_actions: 0 },
        pipeline: [{ pr_number: 'PR-2', title: 'HVAC', status: 'Missing Document(s)', pending_docs: ['SOW'] }],
        actions: []
    });
    assert.doesNotMatch(owner, /<script>y<\/script>/);
    assert.match(owner, /Monthly Business-Owner Pack/);

    const exec = renderExecutiveBriefHtml({
        generated_at: '2026-12-01T00:00:00Z',
        generated_by: 'Leader',
        portfolio: { total: 10, active: 6, completed: 3, cancelled: 1, overdue: 2 },
        officer_workload: [{ officer_name: 'Officer A', classification: 'PG-3', active_files: 6, overdue_files: 2, estimated_value: 500000 }],
        bottlenecks: [{ step_name: 'Solicitation', overdue_count: 2 }],
        reviews_by_status: [],
        owner_actions: { total: 2, open: 1, overdue: 0 },
        expiring_contracts: []
    });
    assert.match(exec, /Executive Procurement Portfolio Brief/);
    assert.match(exec, /Officer Workload by Classification/);
});

test('briefings routes and chasing migration are mounted behind management roles', () => {
    const server = source('server.js');
    const migration = source('db/migrate-v8-chasing-webhooks.sql');
    assert.match(server, /\/api\/briefings.*requireRole\('admin', 'team_leader'\)/s);
    assert.match(server, /migrate-v8-chasing-webhooks\.sql/);
    assert.match(migration, /CREATE TABLE IF NOT EXISTS chasing_webhooks/);
    assert.match(migration, /CREATE TABLE IF NOT EXISTS chasing_dispatch_log/);
});
