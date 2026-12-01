const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    validateContractEvent,
    scoreVendorPerformance,
    summarizeContractEvents
} = require('../services/contractAdmin');

function source(relativePath) {
    return fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
}

test('validateContractEvent validates post-award change orders, EOTs, and certificates', () => {
    const co = validateContractEvent({
        event_type: 'change_order',
        reference_number: 'CO-01',
        title: 'Additional structural reinforcement',
        cost_delta: 18500.5,
        time_delta_days: 14,
        status: 'approved'
    });
    assert.equal(co.cost_delta, 18500.5);
    assert.equal(co.time_delta_days, 14);
    assert.equal(co.status, 'approved');

    assert.throws(() => validateContractEvent({
        event_type: 'unknown_type',
        title: 'Bad'
    }), /event_type/i);

    assert.throws(() => validateContractEvent({
        event_type: 'extension_of_time',
        title: 'Half day',
        time_delta_days: 1.5
    }), /integer/i);
});

test('scoreVendorPerformance computes deterministic average and risk band', () => {
    const highRisk = scoreVendorPerformance({
        quality_score: 2,
        schedule_score: 2,
        cost_control_score: 2,
        safety_compliance_score: 3,
        communication_score: 2,
        deficiency_count: 3
    });
    assert.equal(highRisk.overall_score, 2.2);
    assert.equal(highRisk.risk_band, 'high');

    const lowRisk = scoreVendorPerformance({
        quality_score: 5,
        schedule_score: 4,
        cost_control_score: 4,
        safety_compliance_score: 5,
        communication_score: 5
    });
    assert.equal(lowRisk.overall_score, 4.6);
    assert.equal(lowRisk.risk_band, 'low');

    assert.throws(() => scoreVendorPerformance({
        quality_score: 6,
        schedule_score: 4,
        cost_control_score: 4,
        safety_compliance_score: 4,
        communication_score: 4
    }), /between 1 and 5/i);
});

test('summarizeContractEvents rolls up approved cost/time deltas and open holdbacks', () => {
    const summary = summarizeContractEvents([
        { event_type: 'change_order', status: 'approved', cost_delta: '10000.00', time_delta_days: 7 },
        { event_type: 'change_order', status: 'rejected', cost_delta: '50000.00', time_delta_days: 30 },
        { event_type: 'holdback', status: 'open', cost_delta: '-5000.00', time_delta_days: null },
        { event_type: 'deficiency_notice', status: 'open', cost_delta: null, time_delta_days: null }
    ]);
    assert.deepEqual(summary, {
        total_events: 4,
        approved_cost_delta: 10000,
        approved_time_delta_days: 7,
        open_holdbacks: 1,
        open_deficiencies: 1
    });
});

test('contract admin migration, routes, and dossier integration are wired', () => {
    const server = source('server.js');
    const route = source('routes/contractAdmin.js');
    const migration = source('db/migrate-v10-contract-admin-supplier-perf.sql');
    assert.match(server, /\/api\/contract-admin.*requireAuth/s);
    assert.match(server, /migrate-v10-contract-admin-supplier-perf\.sql/);
    assert.match(route, /canAccessContract/);
    assert.match(route, /scoreVendorPerformance/);
    assert.match(migration, /CREATE TABLE IF NOT EXISTS contract_events/);
    assert.match(migration, /CREATE TABLE IF NOT EXISTS vendor_performance_reviews/);
});
