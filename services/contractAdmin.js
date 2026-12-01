const CONTRACT_EVENT_TYPES = Object.freeze([
    'change_order',
    'extension_of_time',
    'holdback',
    'insurance_cert',
    'bonding_cert',
    'deficiency_notice',
    'option_exercise',
    'closeout'
]);

const CONTRACT_EVENT_STATUSES = Object.freeze([
    'open',
    'approved',
    'released',
    'closed',
    'rejected'
]);

function validateContractEvent(payload) {
    const event_type = String(payload?.event_type || '').trim();
    if (!CONTRACT_EVENT_TYPES.includes(event_type)) {
        throw new Error(`event_type must be one of: ${CONTRACT_EVENT_TYPES.join(', ')}`);
    }
    const title = String(payload?.title || '').trim();
    if (!title) throw new Error('title is required');

    const status = payload?.status ? String(payload.status).trim() : 'open';
    if (!CONTRACT_EVENT_STATUSES.includes(status)) {
        throw new Error(`status must be one of: ${CONTRACT_EVENT_STATUSES.join(', ')}`);
    }

    let cost_delta = null;
    if (payload?.cost_delta !== undefined && payload?.cost_delta !== null && payload?.cost_delta !== '') {
        cost_delta = Number(payload.cost_delta);
        if (!Number.isFinite(cost_delta)) throw new Error('cost_delta must be a finite number');
    }

    let time_delta_days = null;
    if (payload?.time_delta_days !== undefined && payload?.time_delta_days !== null && payload?.time_delta_days !== '') {
        time_delta_days = Number(payload.time_delta_days);
        if (!Number.isInteger(time_delta_days)) throw new Error('time_delta_days must be an integer');
    }

    const reference_number = payload?.reference_number ? String(payload.reference_number).trim().slice(0, 100) : null;
    const description = payload?.description ? String(payload.description).trim() : null;
    const effective_date = payload?.effective_date || null;
    const expiry_date = payload?.expiry_date || null;

    return {
        event_type,
        reference_number,
        title: title.slice(0, 250),
        description,
        cost_delta,
        time_delta_days,
        effective_date,
        expiry_date,
        status
    };
}

function riskBandForScore(score) {
    if (score < 2.5) return 'high';
    if (score < 3.75) return 'moderate';
    return 'low';
}

function scoreVendorPerformance(payload) {
    const dims = [
        'quality_score',
        'schedule_score',
        'cost_control_score',
        'safety_compliance_score',
        'communication_score'
    ];
    const parsed = {};
    let total = 0;
    for (const key of dims) {
        const val = Number(payload?.[key]);
        if (!Number.isInteger(val) || val < 1 || val > 5) {
            throw new Error(`${key} must be an integer between 1 and 5`);
        }
        parsed[key] = val;
        total += val;
    }

    const deficiency_count = payload?.deficiency_count !== undefined && payload?.deficiency_count !== null && payload?.deficiency_count !== ''
        ? Number(payload.deficiency_count)
        : 0;
    if (!Number.isInteger(deficiency_count) || deficiency_count < 0) {
        throw new Error('deficiency_count must be a non-negative integer');
    }

    const overall_score = Number((total / dims.length).toFixed(2));
    const risk_band = riskBandForScore(overall_score);

    return {
        ...parsed,
        overall_score,
        risk_band,
        deficiency_count,
        review_period: payload?.review_period ? String(payload.review_period).trim().slice(0, 100) : null,
        summary: payload?.summary ? String(payload.summary).trim() : null
    };
}

function summarizeContractEvents(events = []) {
    let approved_cost_delta = 0;
    let approved_time_delta_days = 0;
    let open_holdbacks = 0;
    let open_deficiencies = 0;
    for (const e of events) {
        if (['approved', 'closed'].includes(e.status) && e.cost_delta !== null && e.cost_delta !== undefined) {
            approved_cost_delta += Number(e.cost_delta) || 0;
        }
        if (['approved', 'closed'].includes(e.status) && e.time_delta_days !== null && e.time_delta_days !== undefined) {
            approved_time_delta_days += Number(e.time_delta_days) || 0;
        }
        if (e.event_type === 'holdback' && e.status === 'open') open_holdbacks += 1;
        if (e.event_type === 'deficiency_notice' && e.status === 'open') open_deficiencies += 1;
    }
    return {
        total_events: events.length,
        approved_cost_delta: Number(approved_cost_delta.toFixed(2)),
        approved_time_delta_days,
        open_holdbacks,
        open_deficiencies
    };
}

module.exports = {
    CONTRACT_EVENT_TYPES,
    CONTRACT_EVENT_STATUSES,
    validateContractEvent,
    riskBandForScore,
    scoreVendorPerformance,
    summarizeContractEvents
};
