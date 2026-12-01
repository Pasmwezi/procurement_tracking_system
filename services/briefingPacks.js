const { isStepOverdue } = require('./slaDeadline');

function esc(value) {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function fmtDate(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return esc(value);
    return d.toISOString().split('T')[0];
}

function fmtMoney(value) {
    if (value === null || value === undefined || value === '') return '—';
    const num = Number(value);
    if (!Number.isFinite(num)) return esc(value);
    return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 }).format(num);
}

function daysSince(value) {
    if (!value) return 0;
    const ms = Date.now() - new Date(value).getTime();
    return Math.max(0, Math.floor(ms / 86400000));
}

function wrapBriefHtml({ title, subtitle, generatedBy, generatedAt, bodyHtml }) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${esc(title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 28px auto; max-width: 1020px; padding: 0 20px; line-height: 1.45; }
  header { border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
  header h1 { margin: 0 0 4px; font-size: 1.45rem; }
  .meta { font-size: 0.84rem; color: #475569; margin-top: 4px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin: 16px 0; }
  .kpi { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; }
  .kpi .k { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; display: block; }
  .kpi .v { font-size: 1.3rem; font-weight: 700; margin-top: 2px; display: block; }
  section { margin: 22px 0; page-break-inside: avoid; }
  h2 { font-size: 1.05rem; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 0.84rem; }
  th, td { border: 1px solid #e2e8f0; padding: 7px 9px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 600; }
  .badge { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 0.74rem; font-weight: 600; background: #e2e8f0; }
  .badge-danger { background: #fee2e2; color: #b91c1c; }
  .badge-warn { background: #fef3c7; color: #92400e; }
  .badge-ok { background: #dcfce7; color: #166534; }
  .muted { color: #64748b; font-size: 0.88rem; }
  @media print { body { margin: 0; max-width: none; } .no-print { display: none; } }
</style>
</head>
<body>
<header>
  <div>
    <h1>${esc(title)}</h1>
    <div>${esc(subtitle)}</div>
    <div class="meta">Generated ${esc(fmtDate(generatedAt))} by ${esc(generatedBy)}</div>
  </div>
  <button class="no-print" onclick="window.print()" style="padding:8px 14px; border:1px solid #0f172a; background:#0f172a; color:#fff; border-radius:6px; cursor:pointer;">Print / Save PDF</button>
</header>
${bodyHtml}
</body>
</html>`;
}

function renderTable(headers, rows, emptyText) {
    if (!rows.length) return `<p class="muted">${esc(emptyText)}</p>`;
    return `<table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

async function buildWeeklyOneOnOneBrief(db, { officerId, teamId = null, generatedBy }) {
    const params = [officerId];
    let scope = '';
    if (teamId) {
        params.push(teamId);
        scope = ' AND u.team_id = $2';
    }
    const officerRes = await db.query(
        `SELECT u.id, u.display_name, u.email, u.officer_classification, u.team_id, t.name AS team_name
         FROM users u LEFT JOIN teams t ON t.id = u.team_id
         WHERE u.id = $1 AND u.role = 'officer'${scope}`,
        params
    );
    if (!officerRes.rowCount) return null;
    const officer = officerRes.rows[0];

    const [filesRes, reviewsRes, checkinsRes, checkpointsRes] = await Promise.all([
        db.query(
            `SELECT f.id, f.pr_number, f.title, f.process_name, f.status, f.step_started_at,
                    f.estimated_value, ps.step_name, ps.sla_days
             FROM files f
             LEFT JOIN process_steps ps ON ps.id = f.current_step_id
             WHERE f.officer_id = $1 AND f.status = 'Active'
             ORDER BY f.step_started_at ASC`,
            [officerId]
        ),
        db.query(
            `SELECT r.*, f.pr_number, f.title
             FROM pg5_reviews r JOIN files f ON f.id = r.file_id
             WHERE f.officer_id = $1 AND r.status IN ('submitted','reviewing','returned','resubmitted','escalated')
             ORDER BY r.updated_at DESC`,
            [officerId]
        ),
        db.query(
            `SELECT * FROM weekly_checkins
             WHERE officer_id = $1
             ORDER BY week_start DESC LIMIT 4`,
            [officerId]
        ),
        db.query(
            `SELECT * FROM performance_checkpoints
             WHERE officer_id = $1
             ORDER BY year DESC, due_date ASC LIMIT 6`,
            [officerId]
        )
    ]);

    const activeFiles = filesRes.rows.map(f => ({
        ...f,
        days_on_step: daysSince(f.step_started_at),
        is_overdue: isStepOverdue(f.step_started_at, f.sla_days)
    }));

    return {
        brief_type: 'weekly_1on1',
        generated_at: new Date().toISOString(),
        generated_by: generatedBy,
        officer,
        summary: {
            active_files: activeFiles.length,
            overdue_files: activeFiles.filter(f => f.is_overdue).length,
            open_reviews: reviewsRes.rows.length
        },
        active_files: activeFiles,
        open_reviews: reviewsRes.rows,
        recent_checkins: checkinsRes.rows,
        checkpoints: checkpointsRes.rows
    };
}

function renderWeeklyOneOnOneHtml(brief) {
    const o = brief.officer;
    const bodyHtml = `
      <div class="kpi-grid">
        <div class="kpi"><span class="k">Classification</span><span class="v">${esc(o.officer_classification || 'Unclassified')}</span></div>
        <div class="kpi"><span class="k">Active Files</span><span class="v">${esc(brief.summary.active_files)}</span></div>
        <div class="kpi"><span class="k">Overdue Files</span><span class="v">${esc(brief.summary.overdue_files)}</span></div>
        <div class="kpi"><span class="k">Open PG-5 Reviews</span><span class="v">${esc(brief.summary.open_reviews)}</span></div>
      </div>
      <section>
        <h2>1. Active File Portfolio</h2>
        ${renderTable(['PR #', 'Title', 'Current Step', 'Days / SLA', 'Status'], brief.active_files.map(f => `
          <tr>
            <td><strong>${esc(f.pr_number)}</strong></td>
            <td>${esc(f.title)}</td>
            <td>${esc(f.step_name || '—')}</td>
            <td>${esc(f.days_on_step)}d / ${esc(f.sla_days || 0)}d</td>
            <td><span class="badge ${f.is_overdue ? 'badge-danger' : 'badge-ok'}">${f.is_overdue ? 'Overdue' : 'On track'}</span></td>
          </tr>`), 'No active files assigned.')}
      </section>
      <section>
        <h2>2. Open / Returned PG-5 Review Gates</h2>
        ${renderTable(['File', 'Gate', 'Status', 'Submission / Decision Notes', 'Updated'], brief.open_reviews.map(r => `
          <tr>
            <td>${esc(r.pr_number)} — ${esc(r.title)}</td>
            <td>${esc(r.gate)}</td>
            <td><span class="badge badge-warn">${esc(r.status)}</span></td>
            <td>${esc(r.decision_note || r.submission_note || '—')}</td>
            <td>${fmtDate(r.updated_at)}</td>
          </tr>`), 'No open PG-5 reviews.')}
      </section>
      <section>
        <h2>3. Recent Weekly Check-ins (Carry-Over)</h2>
        ${renderTable(['Week', 'Operational Summary', 'Blockers', 'Decisions / Actions'], brief.recent_checkins.map(c => `
          <tr>
            <td>${fmtDate(c.week_start)}</td>
            <td>${esc(c.operational_summary)}</td>
            <td>${esc(c.blockers || 'None')}</td>
            <td>${esc([c.decisions, c.actions].filter(Boolean).join(' · ') || 'None')}</td>
          </tr>`), 'No recent check-ins recorded.')}
      </section>
      <section>
        <h2>4. Performance Checkpoints Schedule</h2>
        ${renderTable(['Year', 'Checkpoint', 'Due Date', 'Completed', 'HR Record'], brief.checkpoints.map(p => `
          <tr>
            <td>${esc(p.year)}</td>
            <td>${esc(p.checkpoint_type)}</td>
            <td>${fmtDate(p.due_date)}</td>
            <td>${fmtDate(p.completion_date)}</td>
            <td>${fmtDate(p.hr_record_date)}</td>
          </tr>`), 'No performance checkpoints scheduled.')}
      </section>`;

    return wrapBriefHtml({
        title: `Weekly 1:1 Brief — ${o.display_name}`,
        subtitle: `${o.team_name || 'Team'} · ${o.officer_classification || 'Unclassified'}`,
        generatedBy: brief.generated_by,
        generatedAt: brief.generated_at,
        bodyHtml
    });
}

async function buildBusinessOwnerPack(db, { businessOwner, teamId = null, generatedBy }) {
    const triageParams = [businessOwner];
    let triageScope = '';
    const actionParams = [businessOwner];
    let actionScope = '';
    if (teamId) {
        triageParams.push(teamId);
        triageScope = ' AND tf.team_id = $2';
        actionParams.push(teamId);
        actionScope = ' AND a.team_id = $2';
    }

    const [triageRes, actionsRes] = await Promise.all([
        db.query(
            `SELECT tf.*, f.status AS file_status, ps.step_name AS current_step_name,
                    u.display_name AS officer_name,
                    COALESCE((SELECT json_agg(d.document_name ORDER BY d.id)
                              FROM triage_missing_docs d
                              WHERE d.triage_file_id = tf.id AND d.provided = FALSE), '[]'::json) AS pending_docs
             FROM triage_files tf
             LEFT JOIN files f ON f.id = tf.file_id
             LEFT JOIN process_steps ps ON ps.id = f.current_step_id
             LEFT JOIN users u ON u.id = f.officer_id
             WHERE LOWER(tf.business_owner) = LOWER($1)${triageScope}
             ORDER BY tf.updated_at DESC`,
            triageParams
        ),
        db.query(
            `SELECT a.*, f.pr_number
             FROM business_owner_actions a
             LEFT JOIN files f ON f.id = a.file_id
             WHERE LOWER(a.business_owner) = LOWER($1)${actionScope}
             ORDER BY a.completed_at IS NOT NULL, a.due_date NULLS LAST, a.action_month DESC`,
            actionParams
        )
    ]);

    return {
        brief_type: 'business_owner_pack',
        generated_at: new Date().toISOString(),
        generated_by: generatedBy,
        business_owner: businessOwner,
        summary: {
            triage_total: triageRes.rows.length,
            missing_docs_count: triageRes.rows.filter(r => r.status === 'Missing Document(s)').length,
            open_actions: actionsRes.rows.filter(a => !a.completed_at).length
        },
        pipeline: triageRes.rows,
        actions: actionsRes.rows
    };
}

function renderBusinessOwnerPackHtml(pack) {
    const bodyHtml = `
      <div class="kpi-grid">
        <div class="kpi"><span class="k">Total Requests</span><span class="v">${esc(pack.summary.triage_total)}</span></div>
        <div class="kpi"><span class="k">Missing Documents</span><span class="v">${esc(pack.summary.missing_docs_count)}</span></div>
        <div class="kpi"><span class="k">Open Actions</span><span class="v">${esc(pack.summary.open_actions)}</span></div>
      </div>
      <section>
        <h2>1. Procurement Pipeline &amp; Missing Documents</h2>
        ${renderTable(['PR #', 'Title', 'Triage Status', 'Linked File / Step', 'Officer', 'Pending Docs'], pack.pipeline.map(r => `
          <tr>
            <td><strong>${esc(r.pr_number)}</strong></td>
            <td>${esc(r.title)}</td>
            <td><span class="badge ${r.status === 'Missing Document(s)' ? 'badge-warn' : ''}">${esc(r.status)}</span></td>
            <td>${esc(r.file_status ? `${r.file_status} — ${r.current_step_name || ''}` : 'Not assigned yet')}</td>
            <td>${esc(r.officer_name || '—')}</td>
            <td>${(r.pending_docs || []).length ? esc(r.pending_docs.join(', ')) : '—'}</td>
          </tr>`), 'No procurement requests found for this business owner.')}
      </section>
      <section>
        <h2>2. Action Items</h2>
        ${renderTable(['Month', 'Linked File', 'Action', 'Due Date', 'Status'], pack.actions.map(a => `
          <tr>
            <td>${fmtDate(a.action_month)}</td>
            <td>${esc(a.pr_number || '—')}</td>
            <td>${esc(a.action)}</td>
            <td>${fmtDate(a.due_date)}</td>
            <td><span class="badge ${a.completed_at ? 'badge-ok' : 'badge-warn'}">${a.completed_at ? 'Completed' : 'Open'}</span></td>
          </tr>`), 'No action items recorded.')}
      </section>`;

    return wrapBriefHtml({
        title: `Monthly Business-Owner Pack — ${pack.business_owner}`,
        subtitle: 'Procurement Pipeline, Intake Gaps & Action Items',
        generatedBy: pack.generated_by,
        generatedAt: pack.generated_at,
        bodyHtml
    });
}

async function buildExecutiveBrief(db, { teamId = null, generatedBy }) {
    const params = teamId ? [teamId] : [];
    const teamWhere = teamId ? 'WHERE u.team_id = $1' : '';
    const actionWhere = teamId ? 'WHERE a.team_id = $1' : '';

    const [filesRes, officersRes, reviewsRes, actionsRes, contractsRes] = await Promise.all([
        db.query(
            `SELECT f.id, f.pr_number, f.title, f.status, f.process_name, f.estimated_value,
                    f.step_started_at, f.officer_id, ps.step_name, ps.sla_days,
                    u.display_name AS officer_name, u.officer_classification
             FROM files f
             JOIN users u ON u.id = f.officer_id
             LEFT JOIN process_steps ps ON ps.id = f.current_step_id
             ${teamWhere}`,
            params
        ),
        db.query(
            `SELECT u.id, u.display_name, u.officer_classification
             FROM users u
             WHERE u.role = 'officer' AND u.is_active = TRUE ${teamId ? 'AND u.team_id = $1' : ''}
             ORDER BY u.officer_classification NULLS LAST, u.display_name`,
            params
        ),
        db.query(
            `SELECT r.status, COUNT(*)::int AS count
             FROM pg5_reviews r
             JOIN files f ON f.id = r.file_id
             JOIN users u ON u.id = f.officer_id
             ${teamWhere}
             GROUP BY r.status`,
            params
        ),
        db.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE a.completed_at IS NULL)::int AS open,
                    COUNT(*) FILTER (WHERE a.completed_at IS NULL AND a.due_date < CURRENT_DATE)::int AS overdue
             FROM business_owner_actions a ${actionWhere}`,
            params
        ),
        db.query(
            `SELECT c.contract_number, c.contractor_name, COALESCE(c.amended_end_date, c.end_date) AS final_end_date,
                    f.pr_number, f.title
             FROM contracts c
             JOIN files f ON f.id = c.file_id
             JOIN users u ON u.id = f.officer_id
             WHERE COALESCE(c.amended_end_date, c.end_date) BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '90 days'
             ${teamId ? 'AND u.team_id = $1' : ''}
             ORDER BY final_end_date ASC`,
            params
        )
    ]);

    const files = filesRes.rows.map(f => ({
        ...f,
        is_overdue: f.status === 'Active' && isStepOverdue(f.step_started_at, f.sla_days)
    }));

    const active = files.filter(f => f.status === 'Active');
    const overdue = active.filter(f => f.is_overdue);

    const workloadMap = new Map(officersRes.rows.map(o => [o.id, {
        officer_id: o.id,
        officer_name: o.display_name,
        classification: o.officer_classification || 'Unclassified',
        active_files: 0,
        overdue_files: 0,
        estimated_value: 0
    }]));
    for (const f of active) {
        const entry = workloadMap.get(f.officer_id);
        if (entry) {
            entry.active_files += 1;
            if (f.is_overdue) entry.overdue_files += 1;
            entry.estimated_value += Number(f.estimated_value) || 0;
        }
    }

    const bottleneckMap = new Map();
    for (const f of overdue) {
        const key = f.step_name || 'Unknown Step';
        bottleneckMap.set(key, (bottleneckMap.get(key) || 0) + 1);
    }
    const bottlenecks = [...bottleneckMap.entries()]
        .map(([step_name, overdue_count]) => ({ step_name, overdue_count }))
        .sort((a, b) => b.overdue_count - a.overdue_count)
        .slice(0, 8);

    return {
        brief_type: 'executive_portfolio',
        generated_at: new Date().toISOString(),
        generated_by: generatedBy,
        portfolio: {
            total: files.length,
            active: active.length,
            completed: files.filter(f => f.status === 'Completed').length,
            cancelled: files.filter(f => f.status === 'Cancelled').length,
            overdue: overdue.length
        },
        officer_workload: [...workloadMap.values()],
        bottlenecks,
        reviews_by_status: reviewsRes.rows,
        owner_actions: actionsRes.rows[0],
        expiring_contracts: contractsRes.rows
    };
}

function renderExecutiveBriefHtml(brief) {
    const p = brief.portfolio;
    const bodyHtml = `
      <div class="kpi-grid">
        <div class="kpi"><span class="k">Active Files</span><span class="v">${esc(p.active)}</span></div>
        <div class="kpi"><span class="k">Overdue Active</span><span class="v">${esc(p.overdue)}</span></div>
        <div class="kpi"><span class="k">Completed</span><span class="v">${esc(p.completed)}</span></div>
        <div class="kpi"><span class="k">Cancelled</span><span class="v">${esc(p.cancelled)}</span></div>
        <div class="kpi"><span class="k">Open Owner Actions</span><span class="v">${esc(brief.owner_actions.open)} (${esc(brief.owner_actions.overdue)} overdue)</span></div>
      </div>
      <section>
        <h2>1. Officer Workload by Classification</h2>
        ${renderTable(['Officer', 'Level', 'Active Files', 'Overdue', 'Active Est. Value'], brief.officer_workload.map(w => `
          <tr>
            <td><strong>${esc(w.officer_name)}</strong></td>
            <td><span class="badge">${esc(w.classification)}</span></td>
            <td>${esc(w.active_files)}</td>
            <td><span class="badge ${w.overdue_files > 0 ? 'badge-danger' : 'badge-ok'}">${esc(w.overdue_files)}</span></td>
            <td>${fmtMoney(w.estimated_value)}</td>
          </tr>`), 'No active officers found.')}
      </section>
      <section>
        <h2>2. Top Workflow Bottlenecks (Overdue Active Steps)</h2>
        ${renderTable(['Workflow Step', 'Overdue Files'], brief.bottlenecks.map(b => `
          <tr><td>${esc(b.step_name)}</td><td><strong>${esc(b.overdue_count)}</strong></td></tr>`), 'No overdue workflow bottlenecks.')}
      </section>
      <section>
        <h2>3. Contracts Expiring Within 90 Days</h2>
        ${renderTable(['PR #', 'Contract #', 'Contractor', 'End Date'], brief.expiring_contracts.map(c => `
          <tr>
            <td>${esc(c.pr_number)}</td>
            <td>${esc(c.contract_number || '—')}</td>
            <td>${esc(c.contractor_name || '—')}</td>
            <td>${fmtDate(c.final_end_date)}</td>
          </tr>`), 'No contracts expiring in the next 90 days.')}
      </section>`;

    return wrapBriefHtml({
        title: 'Executive Procurement Portfolio Brief',
        subtitle: 'Capacity, SLA Bottlenecks, Gate Health & Expiring Contracts',
        generatedBy: brief.generated_by,
        generatedAt: brief.generated_at,
        bodyHtml
    });
}

module.exports = {
    buildWeeklyOneOnOneBrief,
    renderWeeklyOneOnOneHtml,
    buildBusinessOwnerPack,
    renderBusinessOwnerPackHtml,
    buildExecutiveBrief,
    renderExecutiveBriefHtml
};
