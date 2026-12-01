const crypto = require('crypto');
const { getActiveRulepack, evaluateFileCompliance } = require('./policyRulepacks');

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
    return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function fmtMoney(value) {
    if (value === null || value === undefined || value === '') return '—';
    const num = Number(value);
    if (!Number.isFinite(num)) return esc(value);
    return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(num);
}

async function buildFileDossier(db, fileId, generatedBy) {
    const fileRes = await db.query(
        `SELECT f.*, u.display_name AS officer_name, u.email AS officer_email,
                u.officer_classification, t.name AS team_name,
                ps.step_name AS current_step_name, ps.step_order, ps.sla_days
         FROM files f
         JOIN users u ON u.id = f.officer_id
         LEFT JOIN teams t ON t.id = u.team_id
         LEFT JOIN process_steps ps ON ps.id = f.current_step_id
         WHERE f.id = $1`,
        [fileId]
    );
    if (!fileRes.rowCount) return null;
    const file = fileRes.rows[0];

    const [
        triageRes,
        stepLogRes,
        reviewsRes,
        bidsRes,
        contractsRes,
        attachmentsRes,
        checklistRes,
        activeRulepack,
        botRunsRes,
        auditRes
    ] = await Promise.all([
        db.query(
            `SELECT tf.*, u.display_name AS created_by_name
             FROM triage_files tf
             LEFT JOIN users u ON u.id = tf.created_by
             WHERE tf.file_id = $1
             ORDER BY tf.id DESC LIMIT 1`,
            [fileId]
        ),
        db.query(
            `SELECT l.*, ps.step_order, ps.step_name, ps.sla_days
             FROM file_step_log l
             JOIN process_steps ps ON ps.id = l.step_id
             WHERE l.file_id = $1
             ORDER BY ps.step_order ASC, l.started_at ASC`,
            [fileId]
        ),
        db.query(
            `SELECT r.*, sb.display_name AS submitted_by_name, db.display_name AS decided_by_name
             FROM pg5_reviews r
             LEFT JOIN users sb ON sb.id = r.submitted_by
             LEFT JOIN users db ON db.id = r.decided_by
             WHERE r.file_id = $1
             ORDER BY r.submitted_at ASC, r.id ASC`,
            [fileId]
        ),
        db.query(
            `SELECT b.*, COALESCE(v.name, b.vendor_name_free) AS vendor_name
             FROM bids b
             LEFT JOIN vendors v ON v.id = b.vendor_id
             WHERE b.file_id = $1
             ORDER BY b.is_winner DESC, b.bid_amount ASC NULLS LAST, b.id ASC`,
            [fileId]
        ),
        db.query(
            `SELECT c.*,
                    COALESCE((SELECT json_agg(po ORDER BY po.po_date ASC) FROM purchase_orders po WHERE po.contract_id = c.id), '[]'::json) AS purchase_orders,
                    COALESCE((SELECT json_agg(inv ORDER BY inv.invoice_date ASC) FROM invoices inv WHERE inv.contract_id = c.id), '[]'::json) AS invoices,
                    COALESCE((SELECT json_agg(ce ORDER BY ce.created_at ASC) FROM contract_events ce WHERE ce.contract_id = c.id), '[]'::json) AS contract_events
             FROM contracts c
             WHERE c.file_id = $1
             ORDER BY c.created_at ASC`,
            [fileId]
        ),
        db.query(
            `SELECT a.id, a.category, a.original_filename, a.mime_type, a.size_bytes,
                    a.sha256, a.version, a.notes, a.review_id, a.created_at,
                    u.display_name AS uploaded_by_name
             FROM file_attachments a
             LEFT JOIN users u ON u.id = a.uploaded_by
             WHERE a.file_id = $1
             ORDER BY a.category ASC, a.original_filename ASC, a.version DESC`,
            [fileId]
        ),
        db.query(
            `SELECT c.*, u.display_name AS updated_by_name
             FROM file_checklist_items c
             LEFT JOIN users u ON u.id = c.updated_by
             WHERE c.file_id = $1`,
            [fileId]
        ),
        getActiveRulepack(db),
        db.query(
            `SELECT r.id, r.bot_profile, r.checklist_version, r.engine_mode, r.model_id,
                    r.input_label, r.input_sha256, r.summary_verdict, r.pass_count, r.fail_count,
                    r.unclear_count, r.findings, r.run_hash_sha256, r.created_at,
                    u.display_name AS triggered_by_name
             FROM review_bot_runs r
             LEFT JOIN users u ON u.id = r.triggered_by
             WHERE r.file_id = $1
             ORDER BY r.created_at DESC, r.id DESC`,
            [fileId]
        ),
        db.query(
            `SELECT a.id, a.action, a.entity_type, a.entity_id, a.old_value, a.new_value,
                    a.ip_address, a.created_at, u.display_name AS user_name
             FROM audit_log a
             LEFT JOIN users u ON u.id = a.user_id
             WHERE (a.entity_type = 'file' AND a.entity_id = $1)
                OR (a.entity_type = 'pg5_review' AND a.entity_id IN (SELECT id FROM pg5_reviews WHERE file_id = $1))
                OR (a.entity_type = 'file_attachment' AND a.entity_id IN (SELECT id FROM file_attachments WHERE file_id = $1))
                OR (a.entity_type = 'contract' AND a.entity_id IN (SELECT id FROM contracts WHERE file_id = $1))
                OR (a.entity_type = 'triage_file' AND a.entity_id IN (SELECT id FROM triage_files WHERE file_id = $1))
             ORDER BY a.created_at ASC, a.id ASC`,
            [fileId]
        )
    ]);

    const policyReadiness = evaluateFileCompliance({
        file,
        reviews: [...reviewsRes.rows].reverse(),
        attachments: attachmentsRes.rows,
        checklistStates: checklistRes.rows,
        rulepack: activeRulepack
    });

    let triageMissingDocs = [];
    let triageHistory = [];
    const triage = triageRes.rows[0] || null;
    if (triage) {
        const [docsRes, histRes] = await Promise.all([
            db.query('SELECT * FROM triage_missing_docs WHERE triage_file_id = $1 ORDER BY id ASC', [triage.id]),
            db.query(
                `SELECT h.*, u.display_name AS changed_by_name
                 FROM triage_status_history h
                 LEFT JOIN users u ON u.id = h.changed_by
                 WHERE h.triage_file_id = $1 ORDER BY h.created_at ASC`,
                [triage.id]
            )
        ]);
        triageMissingDocs = docsRes.rows;
        triageHistory = histRes.rows;
    }

    const payload = {
        dossier_version: '1.0',
        generated_at: new Date().toISOString(),
        generated_by: generatedBy,
        file,
        triage: triage ? { ...triage, missing_docs: triageMissingDocs, status_history: triageHistory } : null,
        step_log: stepLogRes.rows,
        pg5_reviews: reviewsRes.rows,
        bids: bidsRes.rows,
        contracts: contractsRes.rows,
        attachments: attachmentsRes.rows,
        policy_readiness: policyReadiness,
        review_bot_runs: botRunsRes.rows,
        audit_log: auditRes.rows
    };

    const integritySha256 = crypto
        .createHash('sha256')
        .update(JSON.stringify(payload))
        .digest('hex');

    return { ...payload, integrity_sha256: integritySha256 };
}

function renderDossierHtml(dossier) {
    const f = dossier.file;
    const t = dossier.triage;

    const section = (title, body) => `
        <section>
            <h2>${esc(title)}</h2>
            ${body}
        </section>`;

    const table = (headers, rows, emptyMsg) => {
        if (!rows.length) return `<p class="muted">${esc(emptyMsg)}</p>`;
        return `<table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
    };

    const triageBody = t ? `
        <div class="kv-grid">
            <div><span class="k">Business Owner</span><span class="v">${esc(t.business_owner)}</span></div>
            <div><span class="k">Triage Status</span><span class="v">${esc(t.status)}</span></div>
            <div><span class="k">Estimated Value</span><span class="v">${fmtMoney(t.estimated_value)}</span></div>
            <div><span class="k">Value / Complexity</span><span class="v">${esc(t.value_classification || '—')} / ${esc(t.complexity || '—')}</span></div>
            <div><span class="k">Recommended vs Assigned</span><span class="v">${esc(t.recommended_classification || '—')} → ${esc(t.assigned_officer_classification || '—')}</span></div>
            <div><span class="k">Override Rationale</span><span class="v">${esc(t.assignment_override_rationale || 'None')}</span></div>
        </div>
        ${t.missing_docs.length ? `<h3>Intake Document Checklist</h3>${table(['Document', 'Provided', 'Logged'], t.missing_docs.map(d => `<tr><td>${esc(d.document_name)}</td><td>${d.provided ? 'Yes' : 'No'}</td><td>${fmtDate(d.created_at)}</td></tr>`), '')}` : ''}
    ` : '<p class="muted">No linked triage intake record.</p>';

    const stepRows = dossier.step_log.map(s => `
        <tr>
            <td>${esc(s.step_order)}. ${esc(s.step_name)}</td>
            <td>${fmtDate(s.started_at)}</td>
            <td>${fmtDate(s.completed_at)}</td>
            <td>${esc(s.sla_days)} d</td>
            <td>${s.completed_at ? (s.sla_met ? 'Met' : 'Missed') : 'In progress'}</td>
            <td>${esc(s.comment || '—')}</td>
        </tr>`);

    const reviewRows = dossier.pg5_reviews.map(r => `
        <tr>
            <td>${esc(r.gate)}</td>
            <td><strong>${esc(r.status)}</strong></td>
            <td>${esc(r.submitted_by_name || '—')}<br><small>${fmtDate(r.submitted_at)}</small></td>
            <td>${esc(r.submission_note || '—')}</td>
            <td>${esc(r.decided_by_name || '—')}<br><small>${fmtDate(r.decided_at)}</small></td>
            <td>${esc(r.decision_note || '—')}</td>
        </tr>`);

    const bidRows = dossier.bids.map(b => `
        <tr>
            <td>${esc(b.vendor_name || '—')}${b.is_winner ? ' ★ Winner' : ''}</td>
            <td>${fmtMoney(b.bid_amount)}</td>
            <td>${esc(b.technical_score ?? '—')}</td>
            <td>${esc(b.financial_score ?? '—')}</td>
            <td>${b.disqualified ? `Disqualified: ${esc(b.disqualification_reason || '')}` : 'Compliant'}</td>
        </tr>`);

    const contractRows = dossier.contracts.map(c => `
        <tr>
            <td>${esc(c.contract_number || '—')}</td>
            <td>${esc(c.contractor_name || '—')}</td>
            <td>${fmtDate(c.start_date)} → ${fmtDate(c.amended_end_date || c.end_date)}</td>
            <td>${c.has_options ? `${esc(c.number_of_options || 0)} option(s)` : 'No'}</td>
            <td>${(c.purchase_orders || []).length} PO(s) / ${(c.invoices || []).length} Invoice(s) / ${(c.contract_events || []).length} Admin Event(s)</td>
        </tr>`);

    const attachmentRows = dossier.attachments.map(a => `
        <tr>
            <td>${esc(a.category)}</td>
            <td>${esc(a.original_filename)} (v${esc(a.version)})</td>
            <td>${(a.size_bytes / 1024).toFixed(1)} KB</td>
            <td><code>${esc(a.sha256)}</code></td>
            <td>${esc(a.uploaded_by_name || '—')}<br><small>${fmtDate(a.created_at)}</small></td>
        </tr>`);

    const auditRows = dossier.audit_log.map(a => `
        <tr>
            <td>${fmtDate(a.created_at)}</td>
            <td>${esc(a.user_name || 'System')}</td>
            <td><code>${esc(a.action)}</code></td>
            <td>${esc(a.entity_type)} #${esc(a.entity_id ?? '—')}</td>
            <td><code>${esc(a.new_value ? JSON.stringify(a.new_value).slice(0, 200) : '—')}</code></td>
        </tr>`);

    const pr = dossier.policy_readiness;
    const policySection = pr ? section('9. Policy Rulepack Readiness & Compliance Checklist', `
        <p><strong>Rulepack:</strong> ${esc(pr.rulepack.name)} (<code>${esc(pr.rulepack.slug)}@${esc(pr.rulepack.version)}</code>) ·
           <strong>Readiness:</strong> ${esc(pr.readiness_percent)}% (${esc(pr.passed_checks)}/${esc(pr.total_checks)}) ·
           <strong>Status:</strong> ${esc(pr.overall_status)}</p>
        ${table(['Control', 'Status', 'Verified By / Updated', 'Note'], (pr.checklist || []).map(c => `
            <tr>
                <td>${esc(c.label)}</td>
                <td><strong>${esc(c.status)}</strong></td>
                <td>${esc(c.updated_by_name || '—')}<br><small>${fmtDate(c.updated_at)}</small></td>
                <td>${esc(c.note || '—')}</td>
            </tr>`), 'No checklist items configured.')}
    `) : '';

    const botRuns = dossier.review_bot_runs || [];
    const botSection = section('10. Completeness-Review Bot Pre-Screens (Advisory Only)', table(
        ['Bot & Checklist', 'Input & SHA-256', 'Verdict', 'Pass / Fail / Unclear', 'Run Hash & Timestamp'],
        botRuns.map(b => `
            <tr>
                <td><strong>${esc(b.bot_profile)}</strong> (v${esc(b.checklist_version)})<br><small>${esc(b.engine_mode)}</small></td>
                <td>${esc(b.input_label)}<br><code>${esc(String(b.input_sha256 || '').slice(0, 16))}…</code></td>
                <td><strong>${esc(b.summary_verdict)}</strong></td>
                <td>${esc(b.pass_count)} / ${esc(b.fail_count)} / ${esc(b.unclear_count)}</td>
                <td><code>${esc(String(b.run_hash_sha256 || '').slice(0, 16))}…</code><br><small>${esc(b.triggered_by_name || '—')} · ${fmtDate(b.created_at)}</small></td>
            </tr>`),
        'No completeness-review bot runs recorded.'
    ));

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Audit Dossier — ${esc(f.pr_number)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 28px auto; max-width: 1020px; padding: 0 20px; line-height: 1.45; }
  header { border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 20px; }
  header h1 { margin: 0 0 6px; font-size: 1.5rem; }
  .meta-bar { font-size: 0.85rem; color: #475569; display: flex; flex-wrap: wrap; gap: 16px; }
  .hash-box { margin-top: 10px; padding: 8px 12px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 0.78rem; word-break: break-all; }
  section { margin: 22px 0; page-break-inside: avoid; }
  h2 { font-size: 1.05rem; color: #0f172a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 10px; }
  h3 { font-size: 0.92rem; color: #334155; margin: 12px 0 6px; }
  .kv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
  .kv-grid > div { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; }
  .k { display: block; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; }
  .v { display: block; font-weight: 600; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 0.84rem; margin-top: 6px; }
  th, td { border: 1px solid #e2e8f0; padding: 7px 9px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 600; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.76rem; }
  .muted { color: #64748b; font-size: 0.88rem; }
  @media print { body { margin: 0; max-width: none; } .no-print { display: none; } }
</style>
</head>
<body>
<header>
  <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px;">
    <div>
      <h1>Procurement Audit Dossier — ${esc(f.pr_number)}</h1>
      <div>${esc(f.title)}</div>
    </div>
    <button class="no-print" onclick="window.print()" style="padding:8px 14px; border:1px solid #0f172a; background:#0f172a; color:#fff; border-radius:6px; cursor:pointer;">Print / Save PDF</button>
  </div>
  <div class="meta-bar" style="margin-top:8px;">
    <span><strong>Generated:</strong> ${fmtDate(dossier.generated_at)}</span>
    <span><strong>Generated By:</strong> ${esc(dossier.generated_by)}</span>
    <span><strong>Status:</strong> ${esc(f.status)}</span>
    <span><strong>Team:</strong> ${esc(f.team_name || '—')}</span>
  </div>
  <div class="hash-box"><strong>Dossier Integrity SHA-256:</strong> <code>${esc(dossier.integrity_sha256)}</code></div>
</header>

${section('1. File Overview', `
  <div class="kv-grid">
    <div><span class="k">PR Number</span><span class="v">${esc(f.pr_number)}</span></div>
    <div><span class="k">Process</span><span class="v">${esc(String(f.process_name || '').replace(/_/g, ' '))}</span></div>
    <div><span class="k">Assigned Officer</span><span class="v">${esc(f.officer_name)} (${esc(f.officer_classification || 'Unclassified')})</span></div>
    <div><span class="k">Current Step</span><span class="v">${esc(f.current_step_name || '—')}</span></div>
    <div><span class="k">Estimated Value</span><span class="v">${fmtMoney(f.estimated_value)}</span></div>
    <div><span class="k">Created / Completed</span><span class="v">${fmtDate(f.created_at)} / ${fmtDate(f.completed_at)}</span></div>
  </div>
  ${f.notes ? `<p style="margin-top:10px;"><strong>Notes:</strong> ${esc(f.notes)}</p>` : ''}
  ${f.cancellation_reason ? `<p style="margin-top:6px;color:#b91c1c;"><strong>Cancellation Reason:</strong> ${esc(f.cancellation_reason)}</p>` : ''}
`)}

${section('2. Intake & Triage Record', triageBody)}
${section('3. Workflow & SLA Timeline', table(['Step', 'Started', 'Completed', 'SLA', 'Result', 'Comment'], stepRows, 'No step log entries.'))}
${section('4. PG-5 Gate Reviews', table(['Gate', 'Status', 'Submitted', 'Submission Note', 'Decided', 'Decision Note'], reviewRows, 'No PG-5 gate reviews recorded.'))}
${section('5. Bids & Evaluation', `${f.basis_of_selection ? `<p><strong>Basis of Selection:</strong> ${esc(f.basis_of_selection.replace(/_/g, ' '))}</p>` : ''}${table(['Vendor', 'Bid Amount', 'Technical', 'Financial', 'Compliance'], bidRows, 'No bids recorded.')}`)}
${section('6. Contracts, POs & Invoices', table(['Contract #', 'Contractor', 'Term', 'Options', 'POs / Invoices'], contractRows, 'No contracts recorded.'))}
${section('7. Document Vault Manifest (SHA-256)', table(['Category', 'Filename & Version', 'Size', 'SHA-256 Checksum', 'Uploaded'], attachmentRows, 'No vault documents uploaded.'))}
${section('8. Audit Trail', table(['Timestamp', 'User', 'Action', 'Entity', 'Details'], auditRows, 'No audit log entries recorded.'))}
${policySection}
${botSection}
</body>
</html>`;
}

module.exports = {
    buildFileDossier,
    renderDossierHtml
};
