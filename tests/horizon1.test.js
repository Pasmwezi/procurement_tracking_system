const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { calculateSlaDeadline, isStepOverdue, isSlaMet } = require('../services/slaDeadline');
const { validateReviewTransition } = require('../services/teamLeadership');

function source(relativePath) {
    return fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
}

test('SLA deadline rolls Saturday and Sunday deadlines forward to Monday', () => {
    // 2026-12-03 (Thu) + 2 days = 2026-12-05 (Sat) -> rolls to 2026-12-07 (Mon)
    const satRoll = calculateSlaDeadline('2026-12-03T12:00:00Z', 2);
    assert.equal(satRoll.getDay(), 1);
    assert.equal(isStepOverdue('2026-12-03T12:00:00Z', 2, '2026-12-06T12:00:00Z'), false);
    assert.equal(isStepOverdue('2026-12-03T12:00:00Z', 2, '2026-12-08T12:00:00Z'), true);
    assert.equal(isSlaMet('2026-12-03T12:00:00Z', '2026-12-07T11:00:00Z', 2), true);

    // 2026-12-04 (Fri) + 2 days = 2026-12-06 (Sun) -> rolls to 2026-12-07 (Mon)
    const sunRoll = calculateSlaDeadline('2026-12-04T12:00:00Z', 2);
    assert.equal(sunRoll.getDay(), 1);
});

test('conditionally cleared and escalated PG-5 reviews can be resolved by leaders', () => {
    assert.equal(validateReviewTransition('conditionally cleared', 'cleared', 'team_leader'), true);
    assert.equal(validateReviewTransition('conditionally cleared', 'returned', 'team_leader'), true);
    assert.equal(validateReviewTransition('escalated', 'cleared', 'admin'), true);
    assert.equal(validateReviewTransition('escalated', 'reviewing', 'team_leader'), true);
    assert.throws(() => validateReviewTransition('conditionally cleared', 'cleared', 'officer'), /not allowed/i);
    assert.throws(() => validateReviewTransition('cleared', 'returned', 'team_leader'), /not allowed/i);
});

test('server configures trust proxy, security headers, local SheetJS, and config endpoint', () => {
    const server = source('server.js');
    const html = source('public/index.html');
    assert.match(server, /app\.set\('trust proxy', 1\)/);
    assert.match(server, /X-Content-Type-Options/);
    assert.match(server, /X-Frame-Options/);
    assert.match(server, /\/vendor\/xlsx\.full\.min\.js/);
    assert.match(server, /\/api\/config/);
    assert.doesNotMatch(html, /cdn\.jsdelivr\.net\/npm\/xlsx/);
    assert.match(html, /src="\/vendor\/xlsx\.full\.min\.js"/);
});

test('email service escapes HTML fields and honors DISABLE_OUTBOUND_EMAIL', () => {
    const email = source('services/emailService.js');
    assert.match(email, /function escapeEmailHtml/);
    assert.match(email, /DISABLE_OUTBOUND_EMAIL/);
    assert.match(email, /escapeEmailHtml\(prNumber\)/);
    assert.match(email, /escapeEmailHtml\(title\)/);
});

test('PG-5 UI renders notes, uses modal instead of window.prompt, and exposes filters', () => {
    const html = source('public/index.html');
    const app = source('public/js/app.js');
    assert.match(html, /id="modalPg5Note"/);
    assert.match(html, /id="tlReviewFilterStatus"/);
    assert.match(html, /id="tlActionFilterStatus"/);
    assert.match(html, /id="tlActionFile"/);
    assert.doesNotMatch(app, /window\.prompt\(/);
    assert.match(app, /formatPg5ReviewNotes/);
    assert.match(app, /PG-5 Gate Reviews/);
});
