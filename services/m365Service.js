/* global URL */
const crypto = require('crypto');
const { ATTACHMENT_CATEGORIES } = require('./documentVault');

function escapeIcsText(value) {
    return String(value ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/\r\n|\r|\n/g, '\\n')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,');
}

function formatIcsDate(dateLike) {
    const d = dateLike instanceof Date ? dateLike : new Date(dateLike);
    if (Number.isNaN(d.getTime())) return null;
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    return `${yyyy}${mm}${dd}`;
}

function formatIcsUtcStamp(dateLike = new Date()) {
    const d = dateLike instanceof Date ? dateLike : new Date(dateLike);
    return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function nextDayIcsDate(dateLike) {
    const d = dateLike instanceof Date ? new Date(dateLike.getTime()) : new Date(dateLike);
    if (Number.isNaN(d.getTime())) return null;
    d.setUTCDate(d.getUTCDate() + 1);
    return formatIcsDate(d);
}

function buildIcsCalendar({ calendarName = 'Procurement Tracker Deadlines', events = [], generatedAt = new Date() }) {
    const stamp = formatIcsUtcStamp(generatedAt);
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Procurement Tracking System//M365 Calendar Feed//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
        'X-PUBLISHED-TTL:PT1H'
    ];

    for (const ev of events) {
        const dtStart = formatIcsDate(ev.date);
        const dtEnd = nextDayIcsDate(ev.date);
        if (!dtStart || !dtEnd) continue;
        lines.push('BEGIN:VEVENT');
        lines.push(`UID:${escapeIcsText(ev.uid)}`);
        lines.push(`DTSTAMP:${stamp}`);
        lines.push(`DTSTART;VALUE=DATE:${dtStart}`);
        lines.push(`DTEND;VALUE=DATE:${dtEnd}`);
        lines.push(`SUMMARY:${escapeIcsText(ev.summary)}`);
        if (ev.description) lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
        if (ev.category) lines.push(`CATEGORIES:${escapeIcsText(ev.category)}`);
        lines.push('BEGIN:VALARM');
        lines.push('ACTION:DISPLAY');
        lines.push('TRIGGER:-P2D');
        lines.push(`DESCRIPTION:${escapeIcsText(ev.summary)}`);
        lines.push('END:VALARM');
        lines.push('END:VEVENT');
    }

    lines.push('END:VCALENDAR');
    return `${lines.join('\r\n')}\r\n`;
}

function detectM365Provider(hostname) {
    const host = String(hostname || '').toLowerCase();
    if (host.endsWith('.sharepoint.com') || host === 'sharepoint.com' || host.endsWith('.sharepoint-df.com')) {
        return 'sharepoint';
    }
    if (host === '1drv.ms' || host.endsWith('.onedrive.live.com') || host === 'onedrive.live.com') {
        return 'onedrive';
    }
    if (host.endsWith('.teams.microsoft.com') || host === 'teams.microsoft.com') {
        return 'teams';
    }
    return 'other';
}

function validateExternalLink({ url, title, category = 'Other', version_note = null }) {
    let parsed;
    try {
        parsed = new URL(String(url || '').trim());
    } catch (_err) {
        throw new Error('url must be a valid https URL');
    }
    if (parsed.protocol !== 'https:') {
        throw new Error('External document links must use https://');
    }
    const host = parsed.hostname.toLowerCase();
    if (['localhost', '127.0.0.1', '::1', '0.0.0.0', '169.254.169.254'].includes(host) || host.startsWith('127.') || host.startsWith('169.254.')) {
        throw new Error('Loopback and link-local URLs are not permitted');
    }
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle || cleanTitle.length > 200) {
        throw new Error('title is required (max 200 characters)');
    }
    const cleanCategory = String(category || 'Other').trim();
    if (!ATTACHMENT_CATEGORIES.includes(cleanCategory)) {
        throw new Error(`Invalid category. Must be one of: ${ATTACHMENT_CATEGORIES.join(', ')}`);
    }
    const cleanVersion = typeof version_note === 'string' && version_note.trim()
        ? version_note.trim().slice(0, 255)
        : null;

    return {
        url: parsed.toString(),
        title: cleanTitle,
        category: cleanCategory,
        provider: detectM365Provider(host),
        version_note: cleanVersion
    };
}

function buildTeamsAdaptiveCard(item) {
    const eventLabels = {
        missing_docs: 'Missing Intake Documents',
        overdue_step: 'Overdue Workflow Step (SLA Breach)',
        expiring_contract: 'Expiring Contract / Certificate (60d)',
        pg5_review: 'PG-5 Gate Review Update'
    };
    const heading = eventLabels[item.event_type] || 'Procurement Tracker Alert';
    const facts = [
        { title: 'PR Number', value: String(item.pr_number || 'N/A') },
        { title: 'File', value: String(item.title || 'Untitled') },
        { title: 'Owner / Officer', value: String(item.recipient_label || 'Unassigned') }
    ];
    if (item.step_name) facts.push({ title: 'Current Step', value: `${item.step_name} (${item.days_elapsed ?? '?'}d / ${item.sla_days ?? '?'}d SLA)` });
    if (item.doc_deadline) facts.push({ title: 'Doc Deadline', value: String(item.doc_deadline).slice(0, 10) });
    if (Array.isArray(item.pending_docs) && item.pending_docs.length) {
        facts.push({ title: 'Pending Docs', value: item.pending_docs.join(', ') });
    }
    if (item.contract_number) facts.push({ title: 'Contract #', value: String(item.contract_number) });
    if (item.final_end_date) facts.push({ title: 'Expiry Date', value: String(item.final_end_date).slice(0, 10) });

    return {
        type: 'message',
        attachments: [
            {
                contentType: 'application/vnd.microsoft.card.adaptive',
                contentUrl: null,
                content: {
                    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
                    type: 'AdaptiveCard',
                    version: '1.4',
                    body: [
                        {
                            type: 'TextBlock',
                            text: heading,
                            weight: 'Bolder',
                            size: 'Medium',
                            color: item.event_type === 'overdue_step' ? 'Attention' : 'Accent',
                            wrap: true
                        },
                        {
                            type: 'FactSet',
                            facts
                        }
                    ]
                }
            }
        ]
    };
}

function hashCalendarToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

function generateCalendarToken() {
    const raw = crypto.randomBytes(32).toString('hex');
    return { raw, hash: hashCalendarToken(raw) };
}

module.exports = {
    escapeIcsText,
    formatIcsDate,
    buildIcsCalendar,
    detectM365Provider,
    validateExternalLink,
    buildTeamsAdaptiveCard,
    hashCalendarToken,
    generateCalendarToken
};
