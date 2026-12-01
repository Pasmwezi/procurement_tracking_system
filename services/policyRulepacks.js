const { REVIEW_GATES } = require('./teamLeadership');
const { ATTACHMENT_CATEGORIES } = require('./documentVault');

const CHECKLIST_STATUSES = Object.freeze(['pending', 'verified', 'na', 'waived']);

const DEFAULT_RULEPACK = Object.freeze({
    slug: 'public-procurement-standard',
    version: '1.0.0',
    name: 'Public Procurement Governance Standard (Org-Neutral)',
    description: 'Baseline organization-neutral governance rulepack covering required review gates, document vault evidence, and compliance controls by procurement process.',
    rules: {
        thresholds: {
            trade_agreement_cad: 100000,
            high_value_cad: 250000
        },
        process_rules: {
            sole_source: {
                required_gates: ['strategy', 'pre-award'],
                required_vault_categories: ['SOW', 'Contract'],
                checklist: [
                    { key: 'sole_source_justification', label: 'Written sole-source justification & exception authority documented' },
                    { key: 'sow_finalized', label: 'Statement of Work / technical requirements finalized' },
                    { key: 'price_reasonableness', label: 'Price reasonableness / cost support verified' },
                    { key: 'integrity_verification', label: 'Supplier integrity & conflict-of-interest controls verified' },
                    { key: 'insurance_bonding', label: 'Applicable insurance / liability coverage verified' }
                ]
            },
            one_phase_over_threshold: {
                required_gates: ['strategy', 'pre-solicitation', 'evaluation approach', 'pre-award'],
                required_vault_categories: ['SOW', 'Solicitation', 'Evaluation', 'Insurance/Bonding'],
                checklist: [
                    { key: 'sow_finalized', label: 'Statement of Work / specifications reviewed for internal consistency' },
                    { key: 'trade_agreement_notice', label: 'Trade-agreement notice period & posting rules confirmed' },
                    { key: 'evaluation_criteria_aligned', label: 'Mandatory & rated evaluation criteria aligned with SOW and basis of selection' },
                    { key: 'integrity_verification', label: 'Bidder integrity, compliance & policy controls verified' },
                    { key: 'insurance_bonding', label: 'Commercial General Liability insurance & bonding requirements verified' },
                    { key: 'delegated_authority', label: 'Contracting authority & financial approval limits confirmed' }
                ]
            },
            two_phase_over_threshold: {
                required_gates: ['strategy', 'pre-solicitation', 'evaluation approach', 'pre-award'],
                required_vault_categories: ['SOW', 'Solicitation', 'Evaluation', 'Insurance/Bonding'],
                checklist: [
                    { key: 'sow_finalized', label: 'Statement of Work / two-phase specifications reviewed for consistency' },
                    { key: 'trade_agreement_notice', label: 'Trade-agreement notice period & two-phase posting rules confirmed' },
                    { key: 'evaluation_criteria_aligned', label: 'Phase 1 qualification & Phase 2 evaluation criteria aligned with SOW' },
                    { key: 'integrity_verification', label: 'Bidder integrity, compliance & policy controls verified' },
                    { key: 'insurance_bonding', label: 'Commercial General Liability insurance & bonding requirements verified' },
                    { key: 'delegated_authority', label: 'Contracting authority & financial approval limits confirmed' }
                ]
            },
            services_over_threshold: {
                required_gates: ['strategy', 'pre-solicitation', 'evaluation approach', 'pre-award'],
                required_vault_categories: ['SOW', 'Solicitation', 'Evaluation', 'Insurance/Bonding'],
                checklist: [
                    { key: 'sow_finalized', label: 'Service SOW, deliverables & acceptance criteria finalized' },
                    { key: 'trade_agreement_notice', label: 'Trade-agreement notice period & posting rules confirmed' },
                    { key: 'evaluation_criteria_aligned', label: 'Technical & financial evaluation criteria aligned with SOW' },
                    { key: 'integrity_verification', label: 'Bidder integrity, security & policy controls verified' },
                    { key: 'insurance_bonding', label: 'Commercial General Liability / professional liability coverage verified' },
                    { key: 'delegated_authority', label: 'Contracting authority & financial approval limits confirmed' }
                ]
            },
            default: {
                required_gates: ['pre-solicitation', 'pre-award'],
                required_vault_categories: ['SOW', 'Solicitation'],
                checklist: [
                    { key: 'sow_finalized', label: 'Statement of Work / requirements finalized' },
                    { key: 'evaluation_criteria_aligned', label: 'Evaluation criteria & basis of selection confirmed' },
                    { key: 'integrity_verification', label: 'Supplier integrity & compliance controls verified' },
                    { key: 'delegated_authority', label: 'Contracting authority & budget approval confirmed' }
                ]
            }
        }
    }
});

function validateRulepackPayload(payload) {
    const slug = String(payload?.slug || '').trim().toLowerCase();
    const version = String(payload?.version || '').trim();
    const name = String(payload?.name || '').trim();
    const description = payload?.description ? String(payload.description).trim() : null;
    const rules = payload?.rules;

    if (!/^[a-z0-9][a-z0-9_-]{1,98}$/.test(slug)) {
        throw new Error('slug must be 2-99 lowercase letters, numbers, hyphens, or underscores');
    }
    if (!/^[a-zA-Z0-9._-]{1,30}$/.test(version)) {
        throw new Error('version must be 1-30 alphanumeric/dot/dash characters');
    }
    if (!name) throw new Error('name is required');
    if (!rules || typeof rules !== 'object' || !rules.process_rules || typeof rules.process_rules !== 'object') {
        throw new Error('rules.process_rules object is required');
    }
    if (!rules.process_rules.default) {
        throw new Error('rules.process_rules.default fallback is required');
    }

    for (const [procName, procRule] of Object.entries(rules.process_rules)) {
        if (!procRule || typeof procRule !== 'object') {
            throw new Error(`Invalid rule definition for process "${procName}"`);
        }
        const gates = Array.isArray(procRule.required_gates) ? procRule.required_gates : [];
        for (const g of gates) {
            if (!REVIEW_GATES.includes(g)) {
                throw new Error(`Invalid review gate "${g}" in process "${procName}"`);
            }
        }
        const cats = Array.isArray(procRule.required_vault_categories) ? procRule.required_vault_categories : [];
        for (const c of cats) {
            if (!ATTACHMENT_CATEGORIES.includes(c)) {
                throw new Error(`Invalid vault category "${c}" in process "${procName}"`);
            }
        }
        const checklist = Array.isArray(procRule.checklist) ? procRule.checklist : [];
        const seenKeys = new Set();
        for (const item of checklist) {
            const key = String(item?.key || '').trim();
            const label = String(item?.label || '').trim();
            if (!/^[a-z0-9_]{2,80}$/.test(key) || !label) {
                throw new Error(`Invalid checklist item in process "${procName}"`);
            }
            if (seenKeys.has(key)) {
                throw new Error(`Duplicate checklist key "${key}" in process "${procName}"`);
            }
            seenKeys.add(key);
        }
    }

    return { slug, version, name, description, rules };
}

async function ensureDefaultRulepack(db) {
    const existing = await db.query('SELECT id FROM policy_rulepacks LIMIT 1');
    if (existing.rowCount > 0) return;
    await db.query(
        `INSERT INTO policy_rulepacks (slug, version, name, description, is_active, rules)
         VALUES ($1, $2, $3, $4, TRUE, $5::jsonb)
         ON CONFLICT (slug, version) DO NOTHING`,
        [
            DEFAULT_RULEPACK.slug,
            DEFAULT_RULEPACK.version,
            DEFAULT_RULEPACK.name,
            DEFAULT_RULEPACK.description,
            JSON.stringify(DEFAULT_RULEPACK.rules)
        ]
    );
}

async function getActiveRulepack(db) {
    const res = await db.query(
        'SELECT * FROM policy_rulepacks WHERE is_active = TRUE ORDER BY id DESC LIMIT 1'
    );
    if (res.rowCount > 0) return res.rows[0];
    return { id: null, ...DEFAULT_RULEPACK };
}

function selectProcessRule(rulepack, processName) {
    const processRules = rulepack?.rules?.process_rules || DEFAULT_RULEPACK.rules.process_rules;
    const key = String(processName || '').trim().toLowerCase();
    return processRules[key] || processRules[processName] || processRules.default || {
        required_gates: [],
        required_vault_categories: [],
        checklist: []
    };
}

function evaluateFileCompliance({ file, reviews = [], attachments = [], checklistStates = [], rulepack }) {
    const activePack = rulepack || { id: null, ...DEFAULT_RULEPACK };
    const procRule = selectProcessRule(activePack, file?.process_name);

    const reviewsByGate = new Map();
    for (const r of reviews) {
        if (!reviewsByGate.has(r.gate)) reviewsByGate.set(r.gate, r);
    }

    const attachmentCounts = new Map();
    for (const a of attachments) {
        attachmentCounts.set(a.category, (attachmentCounts.get(a.category) || 0) + 1);
    }

    const stateByKey = new Map(checklistStates.map(s => [s.item_key, s]));

    const gates = (procRule.required_gates || []).map(gate => {
        const latest = reviewsByGate.get(gate) || null;
        const satisfied = Boolean(latest && ['cleared', 'conditionally cleared'].includes(latest.status));
        const attention = Boolean(latest && ['returned', 'escalated'].includes(latest.status));
        return {
            gate,
            status: latest ? latest.status : 'missing',
            satisfied,
            attention,
            review_id: latest ? latest.id : null
        };
    });

    const vault_evidence = (procRule.required_vault_categories || []).map(category => {
        const count = attachmentCounts.get(category) || 0;
        return { category, count, present: count > 0 };
    });

    const checklist = (procRule.checklist || []).map(item => {
        const saved = stateByKey.get(item.key) || null;
        const status = saved ? saved.status : 'pending';
        const satisfied = ['verified', 'na', 'waived'].includes(status);
        return {
            key: item.key,
            label: item.label,
            status,
            satisfied,
            note: saved ? saved.note : null,
            updated_at: saved ? saved.updated_at : null,
            updated_by_name: saved ? saved.updated_by_name || null : null
        };
    });

    const totalChecks = gates.length + vault_evidence.length + checklist.length;
    const passedChecks =
        gates.filter(g => g.satisfied).length +
        vault_evidence.filter(v => v.present).length +
        checklist.filter(c => c.satisfied).length;

    const readiness_percent = totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 100) : 100;
    const hasAttention = gates.some(g => g.attention);
    const overall_status = hasAttention
        ? 'attention_required'
        : (readiness_percent === 100 ? 'ready' : 'in_progress');

    const blockers = [];
    for (const g of gates) {
        if (!g.satisfied) blockers.push(`Gate "${g.gate}" is ${g.status}`);
    }
    for (const v of vault_evidence) {
        if (!v.present) blockers.push(`Missing vault document: ${v.category}`);
    }
    for (const c of checklist) {
        if (!c.satisfied) blockers.push(`Unverified control: ${c.label}`);
    }

    return {
        rulepack: {
            id: activePack.id || null,
            slug: activePack.slug,
            version: activePack.version,
            name: activePack.name
        },
        readiness_percent,
        passed_checks: passedChecks,
        total_checks: totalChecks,
        overall_status,
        gates,
        vault_evidence,
        checklist,
        blockers
    };
}

module.exports = {
    CHECKLIST_STATUSES,
    DEFAULT_RULEPACK,
    validateRulepackPayload,
    ensureDefaultRulepack,
    getActiveRulepack,
    selectProcessRule,
    evaluateFileCompliance
};
