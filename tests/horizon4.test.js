const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.DATABASE_URL ||= 'postgres://tracker:test@127.0.0.1:5432/file_tracking';

const { computeAuditEntryHash, verifyAuditChain, GENESIS_HASH } = require('../services/auditLogger');
const { computeWorkloadForecast, classifyLoadBand } = require('../services/forecastingService');

function source(relativePath) {
    return fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
}

test('audit chain detects intact chains and flags tampered entries', async () => {
    const row1 = {
        id: 101, user_id: 1, action: 'file.create', entity_type: 'file', entity_id: 5,
        old_value: null, new_value: { pr: 'PR-1' }, ip_address: '10.0.0.1', prev_hash: GENESIS_HASH
    };
    row1.entry_hash = computeAuditEntryHash({
        userId: row1.user_id, action: row1.action, entityType: row1.entity_type, entityId: row1.entity_id,
        oldValue: row1.old_value, newValue: row1.new_value, ipAddress: row1.ip_address, prevHash: row1.prev_hash
    });
    const row2 = {
        id: 102, user_id: 1, action: 'file.advance', entity_type: 'file', entity_id: 5,
        old_value: null, new_value: { step: 2 }, ip_address: '10.0.0.1', prev_hash: row1.entry_hash
    };
    row2.entry_hash = computeAuditEntryHash({
        userId: row2.user_id, action: row2.action, entityType: row2.entity_type, entityId: row2.entity_id,
        oldValue: row2.old_value, newValue: row2.new_value, ipAddress: row2.ip_address, prevHash: row2.prev_hash
    });

    const mockDb = rows => ({
        async query(sql) {
            if (sql.includes('COUNT(*)')) return { rows: [{ count: 10 }] };
            return { rows };
        }
    });

    const ok = await verifyAuditChain(mockDb([row1, row2]));
    assert.equal(ok.valid, true);
    assert.equal(ok.total_chained, 2);
    assert.equal(ok.head_hash, row2.entry_hash);

    const tampered = { ...row2, new_value: { step: 99 } };
    const bad = await verifyAuditChain(mockDb([row1, tampered]));
    assert.equal(bad.valid, false);
    assert.equal(bad.broken_at_id, 102);
});

test('workload forecast ranks officer capacity, recommends next assignee, and flags upcoming deadlines', () => {
    assert.equal(classifyLoadBand(110), 'overloaded');
    assert.equal(classifyLoadBand(80), 'elevated');
    assert.equal(classifyLoadBand(50), 'balanced');

    const ref = new Date('2026-12-01T12:00:00Z');
    const forecast = computeWorkloadForecast({
        officers: [
            { id: 1, display_name: 'Alice', officer_classification: 'PG-3' },
            { id: 2, display_name: 'Bob', officer_classification: 'PG-3' }
        ],
        activeFiles: [
            { id: 10, pr_number: 'PR-10', title: 'Roof', process_name: 'two_phase_over_threshold', complexity: 'High', officer_id: 1, officer_name: 'Alice', step_name: 'Solicitation', sla_days: 10, step_started_at: '2026-11-28T12:00:00Z' },
            { id: 11, pr_number: 'PR-11', title: 'HVAC', process_name: 'sole_source', complexity: 'Low', officer_id: 1, officer_name: 'Alice', step_name: 'Drafting', sla_days: 5, step_started_at: '2026-11-01T12:00:00Z' }
        ],
        historicalSteps: [
            { process_name: 'sole_source', step_name: 'Drafting', sla_met: false },
            { process_name: 'sole_source', step_name: 'Drafting', sla_met: false }
        ],
        referenceDate: ref
    });

    assert.equal(forecast.recommended_next_assignee['PG-3'].officer_name, 'Bob');
    assert.equal(forecast.summary.upcoming_14d_deadlines, 1);
    assert.equal(forecast.historical_bottlenecks[0].miss_rate_percent, 100);
});

test('Horizon 4 intelligence routes, audit-chain migration, and EN/FR i18n are wired', () => {
    const server = source('server.js');
    const html = source('public/index.html');
    const migration = source('db/migrate-v11-audit-chain.sql');
    assert.match(server, /\/api\/intelligence.*requireRole\('admin', 'team_leader'\)/s);
    assert.match(server, /migrate-v11-audit-chain\.sql/);
    assert.match(html, /id="btnLangToggle"/);
    assert.match(html, /src="\/js\/i18n\.js/);
    assert.match(migration, /ADD COLUMN IF NOT EXISTS entry_hash/);
});

test('UX reorganization adds tabbed File Detail, tabbed PG-5 workspace, governance strip, Quick Jump, and removes window.prompt', () => {
    const html = source('public/index.html');
    const appJs = source('public/js/app.js');
    const govJs = source('public/js/governance.js');
    assert.match(html, /id="quickJumpInput"/);
    assert.match(html, /id="dashboardGovernanceStrip"/);
    assert.match(html, /id="tlWorkspaceTabs"/);
    assert.match(html, /\/css\/workspace\.css\?v=/);
    assert.match(appJs, /id="fileDetailTabs"/);
    assert.match(appJs, /class="file-detail-sticky"/);
    assert.match(govJs, /\/api\/briefings\/chasing\/queue/);
    assert.match(govJs, /summary\?\.reviews/);
    assert.doesNotMatch(govJs, /window\.prompt\(/);
});
