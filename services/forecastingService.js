const { calculateSlaDeadline, isStepOverdue } = require('./slaDeadline');

const CAPACITY_TARGETS = Object.freeze({
    'PG-2': 6,
    'PG-3': 9,
    'PG-4': 11,
    Unclassified: 8
});

function fileComplexityWeight(file) {
    let base = 1.2;
    if (file.complexity === 'High') base = 2.0;
    else if (file.complexity === 'Low') base = 1.0;
    else if (String(file.process_name || '').includes('two_phase')) base = 1.9;
    else if (String(file.process_name || '').includes('over_threshold')) base = 1.6;
    else if (file.process_name === 'sole_source') base = 1.0;
    return base;
}

function classifyLoadBand(utilizationPercent) {
    if (utilizationPercent >= 100) return 'overloaded';
    if (utilizationPercent >= 75) return 'elevated';
    return 'balanced';
}

function computeWorkloadForecast({ officers = [], activeFiles = [], historicalSteps = [], referenceDate = new Date() }) {
    const refMs = new Date(referenceDate).getTime();
    const dayMs = 86400000;

    const officerMap = new Map(officers.map(o => {
        const classification = o.officer_classification || 'Unclassified';
        const target = CAPACITY_TARGETS[classification] || CAPACITY_TARGETS.Unclassified;
        return [o.id, {
            officer_id: o.id,
            officer_name: o.display_name,
            classification,
            target_points: target,
            active_files: 0,
            overdue_files: 0,
            weighted_points: 0,
            due_within_14d: 0,
            due_within_30d: 0
        }];
    }));

    const upcomingSlips = [];

    for (const f of activeFiles) {
        const overdue = isStepOverdue(f.step_started_at, f.sla_days, referenceDate);
        const deadline = calculateSlaDeadline(f.step_started_at, f.sla_days);
        const daysUntilDue = deadline ? Math.ceil((deadline.getTime() - refMs) / dayMs) : null;
        const weight = fileComplexityWeight(f) + (overdue ? 0.75 : 0);

        const bucket = officerMap.get(f.officer_id);
        if (bucket) {
            bucket.active_files += 1;
            if (overdue) bucket.overdue_files += 1;
            bucket.weighted_points = Number((bucket.weighted_points + weight).toFixed(2));
            if (!overdue && daysUntilDue !== null && daysUntilDue <= 14) bucket.due_within_14d += 1;
            if (!overdue && daysUntilDue !== null && daysUntilDue <= 30) bucket.due_within_30d += 1;
        }

        if (!overdue && daysUntilDue !== null && daysUntilDue <= 30) {
            upcomingSlips.push({
                file_id: f.id,
                pr_number: f.pr_number,
                title: f.title,
                officer_name: f.officer_name,
                step_name: f.step_name,
                days_until_due: daysUntilDue,
                due_date: deadline.toISOString().split('T')[0],
                window: daysUntilDue <= 14 ? '14d' : '30d'
            });
        }
    }

    upcomingSlips.sort((a, b) => a.days_until_due - b.days_until_due);

    const officer_capacity = [...officerMap.values()].map(o => {
        const utilization_percent = Math.round((o.weighted_points / o.target_points) * 100);
        return {
            ...o,
            utilization_percent,
            load_band: classifyLoadBand(utilization_percent)
        };
    }).sort((a, b) => b.utilization_percent - a.utilization_percent);

    // Recommend the lowest-utilization officer per classification
    const recommended_next_assignee = {};
    for (const level of ['PG-2', 'PG-3', 'PG-4']) {
        const candidates = officer_capacity
            .filter(o => o.classification === level)
            .sort((a, b) => a.utilization_percent - b.utilization_percent);
        recommended_next_assignee[level] = candidates[0]
            ? {
                officer_id: candidates[0].officer_id,
                officer_name: candidates[0].officer_name,
                utilization_percent: candidates[0].utilization_percent
            }
            : null;
    }

    // Historical step bottleneck risk (top steps by SLA miss rate)
    const stepStats = new Map();
    for (const row of historicalSteps) {
        const key = `${row.process_name} :: ${row.step_name}`;
        if (!stepStats.has(key)) {
            stepStats.set(key, { process_name: row.process_name, step_name: row.step_name, total: 0, missed: 0 });
        }
        const entry = stepStats.get(key);
        entry.total += 1;
        if (row.sla_met === false) entry.missed += 1;
    }
    const historical_bottlenecks = [...stepStats.values()]
        .filter(s => s.total >= 2 && s.missed > 0)
        .map(s => ({ ...s, miss_rate_percent: Math.round((s.missed / s.total) * 100) }))
        .sort((a, b) => b.miss_rate_percent - a.miss_rate_percent || b.missed - a.missed)
        .slice(0, 8);

    return {
        generated_at: new Date(referenceDate).toISOString(),
        summary: {
            officers_count: officer_capacity.length,
            overloaded_officers: officer_capacity.filter(o => o.load_band === 'overloaded').length,
            elevated_officers: officer_capacity.filter(o => o.load_band === 'elevated').length,
            upcoming_14d_deadlines: upcomingSlips.filter(u => u.window === '14d').length,
            upcoming_30d_deadlines: upcomingSlips.length
        },
        officer_capacity,
        recommended_next_assignee,
        upcoming_deadlines: upcomingSlips.slice(0, 15),
        historical_bottlenecks
    };
}

module.exports = {
    CAPACITY_TARGETS,
    fileComplexityWeight,
    classifyLoadBand,
    computeWorkloadForecast
};
