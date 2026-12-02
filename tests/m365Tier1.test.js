const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    buildIcsCalendar,
    detectM365Provider,
    validateExternalLink,
    buildTeamsAdaptiveCard,
    generateCalendarToken,
    hashCalendarToken
} = require('../services/m365Service');

function source(relativePath) {
    return fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
}

test('buildIcsCalendar emits valid RFC 5545 VCALENDAR with CRLF, escaped text, and 2-day alarm', () => {
    const ics = buildIcsCalendar({
        calendarName: 'Procurement, Deadlines; Team',
        events: [
            {
                uid: 'pts-file-1-sla@procurement-tracker',
                date: new Date('2026-12-15T12:00:00Z'),
                summary: '[SLA] PR-100 — Solicitation, Phase 1',
                description: 'Line 1\nLine 2; detail',
                category: 'Procurement SLA'
            }
        ],
        generatedAt: new Date('2026-12-01T00:00:00Z')
    });
    assert.ok(ics.includes('BEGIN:VCALENDAR\r\n'));
    assert.ok(ics.includes('DTSTART;VALUE=DATE:20261215\r\n'));
    assert.ok(ics.includes('DTEND;VALUE=DATE:20261216\r\n'));
    assert.ok(ics.includes('SUMMARY:[SLA] PR-100 — Solicitation\\, Phase 1\r\n'));
    assert.ok(ics.includes('DESCRIPTION:Line 1\\nLine 2\\; detail\r\n'));
    assert.ok(ics.includes('TRIGGER:-P2D\r\n'));
    assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

test('validateExternalLink detects SharePoint/OneDrive/Teams providers and blocks non-https or loopback URLs', () => {
    assert.equal(detectM365Provider('contoso.sharepoint.com'), 'sharepoint');
    assert.equal(detectM365Provider('1drv.ms'), 'onedrive');
    assert.equal(detectM365Provider('teams.microsoft.com'), 'teams');

    const ok = validateExternalLink({
        url: 'https://contoso.sharepoint.com/sites/procurement/SOW.docx',
        title: 'Approved SOW v2',
        category: 'SOW'
    });
    assert.equal(ok.provider, 'sharepoint');
    assert.throws(() => validateExternalLink({ url: 'http://contoso.sharepoint.com/a', title: 'Bad' }), /https/);
    assert.throws(() => validateExternalLink({ url: 'https://127.0.0.1/secret', title: 'Loopback' }), /not permitted/);
});

test('buildTeamsAdaptiveCard produces Teams Workflows Adaptive Card v1.4 message payload', () => {
    const card = buildTeamsAdaptiveCard({
        event_type: 'overdue_step',
        pr_number: 'PR-2026-42',
        title: 'Roof Replacement',
        recipient_label: 'Jane Doe',
        step_name: 'Solicitation',
        sla_days: 10,
        days_elapsed: 14
    });
    assert.equal(card.type, 'message');
    assert.equal(card.attachments[0].contentType, 'application/vnd.microsoft.card.adaptive');
    assert.equal(card.attachments[0].content.version, '1.4');
    assert.equal(card.attachments[0].content.body[0].color, 'Attention');
});

test('calendar token generation and M365 routes/migration are wired', () => {
    const { raw, hash } = generateCalendarToken();
    assert.equal(raw.length, 64);
    assert.equal(hashCalendarToken(raw), hash);

    const server = source('server.js');
    const html = source('public/index.html');
    const migration = source('db/migrate-v12-m365-tier1.sql');
    assert.match(server, /app\.use\('\/api\/m365', m365Router\)/);
    assert.match(server, /migrate-v12-m365-tier1\.sql/);
    assert.match(html, /id="m365CalStatus"/);
    assert.match(html, /id="formM365TeamsWebhook"/);
    assert.match(migration, /CREATE TABLE IF NOT EXISTS user_calendar_tokens/);
    assert.match(migration, /CREATE TABLE IF NOT EXISTS file_external_links/);
});
