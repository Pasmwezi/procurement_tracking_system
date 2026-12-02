/* global api, token, API, currentUser, escapeHtml, showToast */

// ===== Horizon 1 Batch 3 & Horizon 2: Document Vault (SHA-256) + Audit Dossier =====
const VAULT_CATEGORIES = [
    'SOW', 'Solicitation', 'Addendum', 'Evaluation',
    'Insurance/Bonding', 'Contract', 'Amendment', 'Correspondence', 'Other'
];

function renderVaultSectionHtml(fileId) {
    const categoryOptions = VAULT_CATEGORIES.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    return `
    <div style="margin: 20px 0 24px; padding: 16px; border-radius: var(--radius); border: 1px solid var(--border-color); background: var(--bg-tertiary);">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:12px;">
            <div>
                <h3 style="margin:0; font-size:1rem; color:var(--text-primary);">Document Vault (SHA-256) &amp; Audit Dossier</h3>
                <div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">Versioned file evidence with integrity checksums and one-click audit export.</div>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="btn btn-sm btn-primary" onclick="downloadAuditDossier(${fileId}, 'html')">Download Audit Dossier (HTML/PDF)</button>
                <button type="button" class="btn btn-sm btn-secondary" onclick="downloadAuditDossier(${fileId}, 'json')">Export JSON</button>
            </div>
        </div>
        <form id="formVaultUpload_${fileId}" onsubmit="uploadVaultAttachment(event, ${fileId})" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:12px;">
            <select id="vaultCategory_${fileId}" class="select-input" style="max-width:180px;">${categoryOptions}</select>
            <input type="file" id="vaultFile_${fileId}" class="text-input" style="max-width:260px;" required>
            <input type="text" id="vaultNotes_${fileId}" class="text-input" placeholder="Notes (optional)" style="flex:1; min-width:160px;">
            <button type="submit" class="btn btn-sm btn-secondary">Upload Document</button>
        </form>
        <div id="vaultList_${fileId}" style="font-size:0.88rem; color:var(--text-muted);">Loading documents...</div>
        <div style="margin-top:16px; padding-top:14px; border-top:1px solid var(--border-color);">
            <h4 style="margin:0 0 8px; font-size:0.92rem; color:var(--text-primary);">SharePoint / OneDrive Reference Links</h4>
            <form id="formExternalLink_${fileId}" onsubmit="addExternalDocumentLink(event, ${fileId})" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:10px;">
                <select id="extLinkCat_${fileId}" class="select-input" style="max-width:160px;">${categoryOptions}</select>
                <input type="text" id="extLinkTitle_${fileId}" class="text-input" placeholder="Document title" style="max-width:200px;" required>
                <input type="url" id="extLinkUrl_${fileId}" class="text-input" placeholder="https://tenant.sharepoint.com/..." style="flex:1; min-width:220px;" required>
                <button type="submit" class="btn btn-sm btn-secondary">Attach Link</button>
            </form>
            <div id="extLinksList_${fileId}" style="font-size:0.86rem; color:var(--text-muted);">Loading external links...</div>
        </div>
    </div>`;
}

async function loadVaultAttachments(fileId) {
    loadExternalDocumentLinks(fileId);
    const container = document.getElementById(`vaultList_${fileId}`);
    if (!container) return;
    try {
        const items = await api(`/api/vault/files/${fileId}/attachments`);
        if (!items || !items.length) {
            container.innerHTML = '<div style="color:var(--text-muted);">No documents uploaded to this file vault yet.</div>';
            return;
        }
        const canDelete = currentUser && ['admin', 'team_leader'].includes(currentUser.role);
        container.innerHTML = items.map(item => `
            <div style="padding:10px 12px; border:1px solid var(--border-color); border-radius:var(--radius); margin-bottom:8px; background:var(--bg-secondary); display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap;">
                <div style="min-width:220px; flex:1;">
                    <div>
                        <span class="badge">${escapeHtml(item.category)}</span>
                        <strong style="margin-left:6px;">${escapeHtml(item.original_filename)}</strong>
                        <span style="color:var(--text-muted); font-size:0.8rem;">v${escapeHtml(item.version)} · ${(item.size_bytes / 1024).toFixed(1)} KB</span>
                    </div>
                    ${item.notes ? `<div style="font-size:0.83rem; margin-top:4px; color:var(--text-secondary);">${escapeHtml(item.notes)}</div>` : ''}
                    <div style="font-size:0.75rem; margin-top:4px; color:var(--text-muted); font-family:ui-monospace, SFMono-Regular, Menlo, monospace; word-break:break-all;">
                        SHA-256: ${escapeHtml(item.sha256)}
                    </div>
                    <div style="font-size:0.76rem; margin-top:2px; color:var(--text-muted);">
                        Uploaded by ${escapeHtml(item.uploaded_by_name || 'Unknown')} on ${new Date(item.created_at).toLocaleDateString()}
                    </div>
                </div>
                <div style="display:flex; gap:6px;">
                    <button type="button" class="btn btn-sm btn-secondary" onclick="downloadVaultAttachment(${item.id}, '${escapeHtml(item.original_filename).replace(/'/g, '&#39;')}')">Download</button>
                    ${canDelete ? `<button type="button" class="btn btn-sm btn-secondary" onclick="deleteVaultAttachment(${item.id}, ${fileId})" style="color:var(--danger);">Delete</button>` : ''}
                </div>
            </div>
        `).join('');
    } catch (err) {
        container.innerHTML = `<div style="color:var(--danger);">${escapeHtml(err.message)}</div>`;
    }
}

async function uploadVaultAttachment(event, fileId) {
    event.preventDefault();
    const fileInput = document.getElementById(`vaultFile_${fileId}`);
    const categoryEl = document.getElementById(`vaultCategory_${fileId}`);
    const notesEl = document.getElementById(`vaultNotes_${fileId}`);
    if (!fileInput?.files?.length) return;

    const formData = new FormData();
    formData.append('file', fileInput.files[0]);
    formData.append('category', categoryEl.value);
    if (notesEl?.value?.trim()) formData.append('notes', notesEl.value.trim());

    try {
        const res = await fetch(`${API}/api/vault/files/${fileId}/attachments`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` },
            body: formData
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Upload failed');
        fileInput.value = '';
        if (notesEl) notesEl.value = '';
        showToast(`Uploaded ${data.original_filename} (v${data.version})`);
        loadVaultAttachments(fileId);
        loadPolicyReadiness(fileId);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function downloadVaultAttachment(attachmentId, fallbackName) {
    try {
        const res = await fetch(`${API}/api/vault/attachments/${attachmentId}/download`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.error || 'Download failed');
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fallbackName || `attachment-${attachmentId}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function deleteVaultAttachment(attachmentId, fileId) {
    if (!window.confirm('Remove this document version from the vault? This action is audit-logged.')) return;
    try {
        await api(`/api/vault/attachments/${attachmentId}`, { method: 'DELETE' });
        showToast('Document removed from vault');
        loadVaultAttachments(fileId);
        loadPolicyReadiness(fileId);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function downloadAuditDossier(fileId, format = 'html') {
    try {
        const res = await fetch(`${API}/api/vault/files/${fileId}/dossier?format=${encodeURIComponent(format)}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.error || 'Failed to generate dossier');
        }
        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="([^"]+)"/);
        const filename = match ? match[1] : `audit_dossier_${fileId}.${format}`;
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        showToast(`Audit dossier downloaded (${format.toUpperCase()})`);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

// ===== Policy Rulepack Readiness & Compliance Checklist =====
function renderPolicyReadinessHtml(fileId) {
    return `
    <div style="margin: 20px 0 24px; padding: 16px; border-radius: var(--radius); border: 1px solid var(--border-color); background: var(--bg-tertiary);">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
            <div>
                <h3 style="margin:0; font-size:1rem; color:var(--text-primary);">Policy Rulepack Readiness &amp; Compliance Controls</h3>
                <div id="policyRulepackMeta_${fileId}" style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">Evaluating active policy rulepack...</div>
            </div>
            <span id="policyReadinessBadge_${fileId}" class="badge">—</span>
        </div>
        <div id="policyReadinessBody_${fileId}" style="font-size:0.88rem; color:var(--text-muted);">Loading compliance checks...</div>
    </div>`;
}

async function loadPolicyReadiness(fileId) {
    const body = document.getElementById(`policyReadinessBody_${fileId}`);
    const meta = document.getElementById(`policyRulepackMeta_${fileId}`);
    const badge = document.getElementById(`policyReadinessBadge_${fileId}`);
    if (!body) return;
    try {
        const r = await api(`/api/policy/files/${fileId}/readiness`);
        if (meta) {
            meta.textContent = `${r.rulepack.name} (${r.rulepack.slug}@${r.rulepack.version}) · ${r.passed_checks}/${r.total_checks} controls satisfied`;
        }
        if (badge) {
            badge.textContent = `${r.readiness_percent}% · ${r.overall_status.replace(/_/g, ' ')}`;
            badge.style.background = r.overall_status === 'ready'
                ? 'var(--success)'
                : (r.overall_status === 'attention_required' ? 'var(--danger)' : 'var(--warning)');
            badge.style.color = '#fff';
        }
        const canWaive = currentUser && ['admin', 'team_leader'].includes(currentUser.role);
        const gateChips = (r.gates || []).map(g => `
            <span class="badge" style="margin:0 6px 6px 0; background:${g.satisfied ? 'rgba(16,185,129,0.16)' : (g.attention ? 'rgba(239,68,68,0.16)' : 'rgba(245,158,11,0.16)')}; color:${g.satisfied ? 'var(--success)' : (g.attention ? 'var(--danger)' : 'var(--warning)')};">
                ${g.satisfied ? '✓' : '○'} ${escapeHtml(g.gate)} (${escapeHtml(g.status)})
            </span>
        `).join('');
        const vaultChips = (r.vault_evidence || []).map(v => `
            <span class="badge" style="margin:0 6px 6px 0; background:${v.present ? 'rgba(16,185,129,0.16)' : 'rgba(148,163,184,0.16)'}; color:${v.present ? 'var(--success)' : 'var(--text-muted)'};">
                ${v.present ? '✓' : '○'} ${escapeHtml(v.category)} (${v.count})
            </span>
        `).join('');
        const checklistRows = (r.checklist || []).map(c => `
            <div style="padding:8px 10px; border:1px solid var(--border-color); border-radius:var(--radius); margin-bottom:6px; background:var(--bg-secondary); display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
                <div style="flex:1; min-width:220px;">
                    <div style="color:var(--text-primary); font-weight:500;">${c.satisfied ? '✓' : '○'} ${escapeHtml(c.label)}</div>
                    ${c.note ? `<div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">Note: ${escapeHtml(c.note)}</div>` : ''}
                </div>
                <select class="select-input" style="max-width:150px;" onchange="updatePolicyChecklistItem(${fileId}, '${escapeHtml(c.key)}', this.value, this)">
                    <option value="pending" ${c.status === 'pending' ? 'selected' : ''}>Pending</option>
                    <option value="verified" ${c.status === 'verified' ? 'selected' : ''}>Verified</option>
                    <option value="na" ${c.status === 'na' ? 'selected' : ''}>N/A</option>
                    ${canWaive ? `<option value="waived" ${c.status === 'waived' ? 'selected' : ''}>Waived</option>` : ''}
                </select>
            </div>
        `).join('');

        body.innerHTML = `
            <div style="height:8px; background:var(--bg-secondary); border-radius:999px; overflow:hidden; margin-bottom:12px;">
                <div style="height:100%; width:${r.readiness_percent}%; background:${r.overall_status === 'ready' ? 'var(--success)' : 'var(--accent)'}; transition:width 0.2s;"></div>
            </div>
            <div style="margin-bottom:10px;">
                <div style="font-size:0.78rem; text-transform:uppercase; color:var(--text-muted); margin-bottom:4px;">Required Gate Reviews</div>
                <div>${gateChips || '<span style="color:var(--text-muted);">None</span>'}</div>
            </div>
            <div style="margin-bottom:12px;">
                <div style="font-size:0.78rem; text-transform:uppercase; color:var(--text-muted); margin-bottom:4px;">Required Vault Evidence</div>
                <div>${vaultChips || '<span style="color:var(--text-muted);">None</span>'}</div>
            </div>
            <div>
                <div style="font-size:0.78rem; text-transform:uppercase; color:var(--text-muted); margin-bottom:6px;">Compliance Controls</div>
                ${checklistRows || '<div style="color:var(--text-muted);">No checklist controls configured.</div>'}
            </div>
        `;
    } catch (err) {
        body.innerHTML = `<div style="color:var(--danger);">${escapeHtml(err.message)}</div>`;
    }
}

async function updatePolicyChecklistItem(fileId, itemKey, status, selectEl) {
    const saveItem = async (note) => {
        try {
            await api(`/api/policy/files/${fileId}/checklist/${encodeURIComponent(itemKey)}`, {
                method: 'PUT',
                body: JSON.stringify({ status, note })
            });
            showToast(`Control updated to "${status}"`);
            loadPolicyReadiness(fileId);
        } catch (err) {
            if (selectEl) loadPolicyReadiness(fileId);
            showToast(err.message, 'error');
        }
    };

    if (status === 'waived') {
        if (typeof openPg5NoteModal === 'function') {
            openPg5NoteModal({
                title: 'Policy Waiver Rationale',
                subtitle: 'A written rationale is required before waiving this compliance control.',
                required: true,
                onConfirm: async (note) => saveItem(note)
            });
            loadPolicyReadiness(fileId);
            return;
        }
        return;
    }
    await saveItem(null);
}

// ===== Horizon 2 Part 2: Briefing Packs & Chasing Queue =====
async function downloadProtectedFile(path, fallbackFilename) {
    try {
        const res = await fetch(`${API}${path}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.error || 'Download failed');
        }
        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="([^"]+)"/);
        const filename = match ? match[1] : fallbackFilename;
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        showToast(`Downloaded ${filename}`);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function downloadExecutiveBrief(format = 'html') {
    return downloadProtectedFile(`/api/briefings/executive?format=${encodeURIComponent(format)}`, `executive_brief.${format}`);
}

function downloadWeeklyBrief(format = 'html') {
    const officerId = document.getElementById('tlBriefOfficer')?.value;
    if (!officerId) return showToast('Select an officer first', 'error');
    return downloadProtectedFile(`/api/briefings/weekly-1on1/${officerId}?format=${encodeURIComponent(format)}`, `weekly_1on1.${format}`);
}

function downloadOwnerBrief(format = 'html') {
    const owner = document.getElementById('tlBriefOwner')?.value;
    if (!owner) return showToast('Select a business owner first', 'error');
    return downloadProtectedFile(`/api/briefings/business-owner?owner=${encodeURIComponent(owner)}&format=${encodeURIComponent(format)}`, `owner_pack.${format}`);
}

async function loadBriefingsAndChasing() {
    const ownerSel = document.getElementById('tlBriefOwner');
    const chasingEl = document.getElementById('tlChasingSummary');
    if (!ownerSel && !chasingEl) return;
    try {
        const [owners, queue] = await Promise.all([
            api('/api/briefings/business-owners'),
            api('/api/briefings/chasing/queue')
        ]);
        if (ownerSel && Array.isArray(owners)) {
            ownerSel.innerHTML = '<option value="">Select business owner</option>' +
                owners.map(o => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('');
        }
        if (chasingEl && queue) {
            const c = queue.counts;
            chasingEl.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
                    <div>
                        <strong style="color:var(--text-primary);">Live Chasing Queue:</strong>
                        <span style="margin-left:8px;">Missing Intake Docs: <strong>${c.missing_docs}</strong></span> ·
                        <span>Overdue Active Files: <strong>${c.overdue_steps}</strong></span> ·
                        <span>Expiring Contracts (60d): <strong>${c.expiring_contracts}</strong></span>
                    </div>
                    <button type="button" class="btn btn-sm btn-secondary" onclick="triggerChasingDispatch(true)">Preview Chasing Dispatch (Dry Run)</button>
                </div>
            `;
        }
        loadCapacityForecast();
        loadM365CalendarStatus();
    } catch (err) {
        if (chasingEl) chasingEl.textContent = err.message;
    }
}

// ===== Horizon 4: Capacity Forecast & Audit Chain Verification =====
async function loadCapacityForecast() {
    const body = document.getElementById('tlForecastBody');
    if (!body) return;
    try {
        const f = await api('/api/intelligence/forecast');
        const recParts = ['PG-2', 'PG-3', 'PG-4']
            .map(lvl => f.recommended_next_assignee?.[lvl]
                ? `<strong>${lvl}:</strong> ${escapeHtml(f.recommended_next_assignee[lvl].officer_name)} (${f.recommended_next_assignee[lvl].utilization_percent}%)`
                : null)
            .filter(Boolean);
        const rows = (f.officer_capacity || []).map(o => {
            const barColor = o.load_band === 'overloaded'
                ? 'var(--danger)'
                : (o.load_band === 'elevated' ? 'var(--warning)' : 'var(--success)');
            const width = Math.min(100, o.utilization_percent);
            return `
            <div style="margin-bottom:8px; padding:8px 10px; border:1px solid var(--border-color); border-radius:var(--radius); background:var(--bg-secondary);">
                <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; font-size:0.85rem;">
                    <span><strong>${escapeHtml(o.officer_name)}</strong> (${escapeHtml(o.classification)}) · ${o.active_files} active (${o.overdue_files} overdue)</span>
                    <span class="badge" style="background:${barColor}; color:#fff;">${o.utilization_percent}% · ${escapeHtml(o.load_band)}</span>
                </div>
                <div style="height:6px; background:var(--bg-tertiary); border-radius:999px; overflow:hidden; margin-top:6px;">
                    <div style="height:100%; width:${width}%; background:${barColor};"></div>
                </div>
            </div>`;
        }).join('');

        body.innerHTML = `
            <div style="margin-bottom:10px; font-size:0.84rem;">
                <strong>Next-File Recommendations:</strong> ${recParts.length ? recParts.join(' · ') : 'No classified officers yet'} ·
                <strong>Due in 14d/30d:</strong> ${f.summary.upcoming_14d_deadlines} / ${f.summary.upcoming_30d_deadlines}
            </div>
            ${rows || '<p class="form-hint">No active officers in scope.</p>'}
        `;
    } catch (err) {
        body.innerHTML = `<div style="color:var(--danger);">${escapeHtml(err.message)}</div>`;
    }
}

async function verifyAuditChainNow() {
    const statusEl = document.getElementById('tlAuditChainStatus');
    if (statusEl) statusEl.textContent = 'Verifying SHA-256 audit chain...';
    try {
        const v = await api('/api/intelligence/audit-chain/verify');
        if (statusEl) {
            statusEl.innerHTML = v.valid
                ? `<span class="badge" style="background:var(--success); color:#fff;">AUDIT CHAIN VALID</span> <span style="margin-left:6px;">${v.total_chained} hash-chained entries verified (${v.legacy_unchained} legacy pre-v11 entries).${v.head_hash ? ` Head: <code>${escapeHtml(v.head_hash.slice(0, 16))}…</code>` : ''}</span>`
                : `<span class="badge" style="background:var(--danger); color:#fff;">TAMPER DETECTED</span> <span style="margin-left:6px;">Broken at audit_log #${escapeHtml(v.broken_at_id)} (${escapeHtml(v.reason)})</span>`;
        }
    } catch (err) {
        if (statusEl) statusEl.innerHTML = `<span style="color:var(--danger);">${escapeHtml(err.message)}</span>`;
    }
}

window.loadCapacityForecast = loadCapacityForecast;
window.verifyAuditChainNow = verifyAuditChainNow;

// ===== UX Polish: File Detail Tabs, PG-5 Workspace Tabs, Dashboard Strip, & Quick PR# Jump =====
function switchFileDetailTab(tabKey) {
    const tabBar = document.getElementById('fileDetailTabs');
    if (!tabBar) return;
    tabBar.querySelectorAll('[data-fd-tab]').forEach(btn => {
        const active = btn.dataset.fdTab === tabKey;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-fd-panel]').forEach(panel => {
        panel.classList.toggle('active', panel.dataset.fdPanel === tabKey);
    });
    if (tabKey === 'overview' && typeof setupGanttTooltips === 'function') {
        setTimeout(() => { setupGanttTooltips(); }, 40);
    }
}

function switchTlTab(tabKey) {
    const tabBar = document.getElementById('tlWorkspaceTabs');
    if (!tabBar) return;
    const isOfficerOnly = typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'officer';
    const resolved = isOfficerOnly ? 'reviews' : tabKey;
    tabBar.querySelectorAll('[data-tl-tab]').forEach(btn => {
        const active = btn.dataset.tlTab === resolved;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-tl-panel]').forEach(panel => {
        panel.classList.toggle('active', panel.dataset.tlPanel === resolved);
    });
}

async function loadDashboardGovernanceStrip() {
    const pendingEl = document.getElementById('govPendingReviews');
    const chasingEl = document.getElementById('govChasingCount');
    const upcomingEl = document.getElementById('govUpcoming14d');
    if (!pendingEl && !chasingEl && !upcomingEl) return;
    try {
        const [summary, chasing, forecast] = await Promise.all([
            api('/api/team-leadership/management-summary').catch(() => null),
            api('/api/briefings/chasing/queue').catch(() => null),
            api('/api/intelligence/forecast').catch(() => null)
        ]);
        if (pendingEl && summary?.reviews) {
            pendingEl.textContent = summary.reviews.pending ?? 0;
        }
        if (chasingEl && chasing?.counts) {
            chasingEl.textContent = chasing.counts.total ?? ((chasing.counts.missing_docs || 0) + (chasing.counts.overdue_steps || 0) + (chasing.counts.expiring_contracts || 0));
        }
        if (upcomingEl && forecast?.summary) {
            upcomingEl.textContent = forecast.summary.upcoming_14d_deadlines ?? 0;
        }
    } catch (_err) {
        // Optional governance strip; keep placeholder dashes
    }
}

function initQuickJump() {
    const input = document.getElementById('quickJumpInput');
    const dropdown = document.getElementById('quickJumpDropdown');
    if (!input || !dropdown || input.dataset.bound === '1') return;
    input.dataset.bound = '1';

    let timer = null;
    const closeDropdown = () => {
        dropdown.classList.remove('open');
        dropdown.innerHTML = '';
    };

    input.addEventListener('input', () => {
        clearTimeout(timer);
        const q = input.value.trim();
        if (q.length < 2) {
            closeDropdown();
            return;
        }
        timer = setTimeout(async () => {
            try {
                const payload = await api(`/api/files?search=${encodeURIComponent(q)}&limit=8`);
                const rows = Array.isArray(payload) ? payload : (payload?.files || []);
                if (!rows.length) {
                    dropdown.innerHTML = '<div style="padding:10px 12px; font-size:0.84rem; color:var(--text-muted);">No matching files.</div>';
                } else {
                    dropdown.innerHTML = rows.map(f => `
                        <button type="button" class="quick-jump-item" role="option" data-jump-file="${Number(f.id)}">
                            <span style="font-weight:650; color:var(--accent-light); font-size:0.86rem;">${escapeHtml(f.pr_number)} <span style="font-weight:400; color:var(--text-muted);">· ${escapeHtml(f.status)}</span></span>
                            <span style="font-size:0.82rem; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(f.title)}</span>
                        </button>
                    `).join('');
                    dropdown.querySelectorAll('[data-jump-file]').forEach(btn => {
                        btn.addEventListener('click', () => {
                            const id = Number(btn.dataset.jumpFile);
                            closeDropdown();
                            input.value = '';
                            if (typeof viewFileDetail === 'function') viewFileDetail(id);
                        });
                    });
                }
                dropdown.classList.add('open');
            } catch (_err) {
                closeDropdown();
            }
        }, 180);
    });

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeDropdown();
            input.blur();
        }
    });

    document.addEventListener('click', (e) => {
        if (!e.target.closest('#quickJumpWrap')) closeDropdown();
    });

    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            if (document.body.classList.contains('authenticated')) {
                e.preventDefault();
                input.focus();
                input.select();
            }
        }
    });
}

window.switchFileDetailTab = switchFileDetailTab;
window.switchTlTab = switchTlTab;
window.loadDashboardGovernanceStrip = loadDashboardGovernanceStrip;
window.initQuickJump = initQuickJump;

// ===== Microsoft 365 Tier 1 (Outlook .ics, SharePoint/OneDrive Links, Teams Adaptive Cards) =====
function downloadFileOutlookIcs(fileId) {
    return downloadProtectedFile(`/api/m365/files/${fileId}/calendar.ics`, `file_${fileId}_deadline.ics`);
}

async function loadM365CalendarStatus() {
    const statusEl = document.getElementById('m365CalStatus');
    if (!statusEl) return;
    try {
        const s = await api('/api/m365/calendar/subscription');
        statusEl.textContent = s.active
            ? `Active subscription token (last rotated ${new Date(s.rotated_at).toLocaleDateString()}).`
            : 'No active Outlook subscription token yet. Click Generate to create one.';
    } catch (err) {
        statusEl.textContent = err.message;
    }
}

async function generateM365CalendarFeed() {
    try {
        const data = await api('/api/m365/calendar/token', { method: 'POST' });
        const box = document.getElementById('m365CalUrlBox');
        const input = document.getElementById('m365CalUrlInput');
        if (input) input.value = data.feed_url;
        if (box) box.style.display = 'flex';
        showToast('Outlook calendar feed URL generated');
        loadM365CalendarStatus();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function revokeM365CalendarFeed() {
    try {
        await api('/api/m365/calendar/token', { method: 'DELETE' });
        const box = document.getElementById('m365CalUrlBox');
        if (box) box.style.display = 'none';
        showToast('Outlook calendar feed revoked');
        loadM365CalendarStatus();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function copyM365CalendarUrl() {
    const input = document.getElementById('m365CalUrlInput');
    if (!input?.value) return;
    try {
        await navigator.clipboard.writeText(input.value);
        showToast('Calendar feed URL copied');
    } catch (_err) {
        input.select();
        showToast('Select and copy the URL from the box');
    }
}

async function registerTeamsWebhook(event) {
    event.preventDefault();
    const name = document.getElementById('m365TeamsName')?.value?.trim();
    const targetUrl = document.getElementById('m365TeamsUrl')?.value?.trim();
    if (!name || !targetUrl) return;
    try {
        await api('/api/briefings/chasing/webhooks', {
            method: 'POST',
            body: JSON.stringify({
                name,
                target_url: targetUrl,
                payload_format: 'teams_adaptive_card'
            })
        });
        document.getElementById('m365TeamsName').value = '';
        document.getElementById('m365TeamsUrl').value = '';
        showToast('Teams Adaptive Card webhook saved');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function previewTeamsAdaptiveCard() {
    const pre = document.getElementById('m365TeamsPreview');
    if (!pre) return;
    try {
        const card = await api('/api/m365/teams/preview', { method: 'POST', body: JSON.stringify({}) });
        pre.textContent = JSON.stringify(card, null, 2);
        pre.style.display = 'block';
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function loadExternalDocumentLinks(fileId) {
    const container = document.getElementById(`extLinksList_${fileId}`);
    if (!container) return;
    try {
        const links = await api(`/api/m365/files/${fileId}/links`);
        if (!links || !links.length) {
            container.innerHTML = '<div style="color:var(--text-muted);">No SharePoint / OneDrive links attached yet.</div>';
            return;
        }
        const canDelete = currentUser && ['admin', 'team_leader'].includes(currentUser.role);
        container.innerHTML = links.map(l => `
            <div style="padding:8px 10px; border:1px solid var(--border-color); border-radius:var(--radius); margin-bottom:6px; background:var(--bg-secondary); display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
                <div>
                    <span class="badge">${escapeHtml(l.provider)}</span>
                    <span class="badge" style="margin-left:4px;">${escapeHtml(l.category)}</span>
                    <a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer" style="margin-left:6px; font-weight:600; color:var(--accent-light);">${escapeHtml(l.title)}</a>
                </div>
                ${canDelete ? `<button type="button" class="btn btn-sm btn-secondary" onclick="deleteExternalDocumentLink(${l.id}, ${fileId})" style="color:var(--danger);">Remove</button>` : ''}
            </div>
        `).join('');
    } catch (err) {
        container.innerHTML = `<div style="color:var(--danger);">${escapeHtml(err.message)}</div>`;
    }
}

async function addExternalDocumentLink(event, fileId) {
    event.preventDefault();
    const category = document.getElementById(`extLinkCat_${fileId}`)?.value || 'Other';
    const title = document.getElementById(`extLinkTitle_${fileId}`)?.value?.trim();
    const url = document.getElementById(`extLinkUrl_${fileId}`)?.value?.trim();
    if (!title || !url) return;
    try {
        await api(`/api/m365/files/${fileId}/links`, {
            method: 'POST',
            body: JSON.stringify({ category, title, url })
        });
        document.getElementById(`extLinkTitle_${fileId}`).value = '';
        document.getElementById(`extLinkUrl_${fileId}`).value = '';
        showToast('External document link attached');
        loadExternalDocumentLinks(fileId);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function deleteExternalDocumentLink(linkId, fileId) {
    try {
        await api(`/api/m365/links/${linkId}`, { method: 'DELETE' });
        showToast('External link removed');
        loadExternalDocumentLinks(fileId);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

window.downloadFileOutlookIcs = downloadFileOutlookIcs;
window.loadM365CalendarStatus = loadM365CalendarStatus;
window.generateM365CalendarFeed = generateM365CalendarFeed;
window.revokeM365CalendarFeed = revokeM365CalendarFeed;
window.copyM365CalendarUrl = copyM365CalendarUrl;
window.registerTeamsWebhook = registerTeamsWebhook;
window.previewTeamsAdaptiveCard = previewTeamsAdaptiveCard;
window.loadExternalDocumentLinks = loadExternalDocumentLinks;
window.addExternalDocumentLink = addExternalDocumentLink;
window.deleteExternalDocumentLink = deleteExternalDocumentLink;

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initQuickJump);
} else {
    initQuickJump();
}

async function triggerChasingDispatch(dryRun = true) {
    try {
        const res = await api('/api/briefings/chasing/dispatch', {
            method: 'POST',
            body: JSON.stringify({ dry_run: dryRun })
        });
        showToast(`Chasing ${dryRun ? 'dry run' : 'dispatch'} logged ${res.dispatched} item(s)${res.suppressed ? ' (outbound suppressed)' : ''}`);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

// ===== Horizon 3 Part 1: Embedded Completeness-Review Bots (Advisory Pre-Screen) =====
function renderReviewBotsSectionHtml(fileId) {
    return `
    <div style="margin: 20px 0 24px; padding: 16px; border-radius: var(--radius); border: 1px solid var(--border-color); background: var(--bg-tertiary);">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
            <div>
                <h3 style="margin:0; font-size:1rem; color:var(--text-primary);">Completeness-Review Bots (Advisory Pre-Screen)</h3>
                <div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">Returns cited Pass / Fail / Unclear checks stored immutably with SHA-256 hashes. Bots never approve or award.</div>
            </div>
        </div>
        <form id="formReviewBotRun_${fileId}" onsubmit="triggerReviewBotRun(event, ${fileId})" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:12px;">
            <select id="botProfile_${fileId}" class="select-input" style="max-width:260px;">
                <option value="sow_completeness">SOW Completeness &amp; Consistency Bot</option>
                <option value="solicitation_alignment">Solicitation &amp; Evaluation Alignment Bot</option>
                <option value="insurance_cgl">Insurance &amp; Liability (CGL) Review Bot</option>
                <option value="policy_compliance">Policy &amp; Integrity Compliance Bot</option>
            </select>
            <select id="botAttachment_${fileId}" class="select-input" style="max-width:260px;">
                <option value="">Scan File Metadata &amp; Notes</option>
            </select>
            <button type="submit" class="btn btn-sm btn-primary">Run Pre-Screen</button>
        </form>
        <div id="botRunsList_${fileId}" style="font-size:0.86rem; color:var(--text-muted);">Loading review-bot runs...</div>
    </div>`;
}

async function loadReviewBotRuns(fileId) {
    const listEl = document.getElementById(`botRunsList_${fileId}`);
    const attSel = document.getElementById(`botAttachment_${fileId}`);
    if (!listEl) return;
    try {
        const [runs, attachments] = await Promise.all([
            api(`/api/review-bots/files/${fileId}/runs`),
            api(`/api/vault/files/${fileId}/attachments`)
        ]);
        if (attSel && Array.isArray(attachments)) {
            attSel.innerHTML = '<option value="">Scan File Metadata &amp; Notes</option>' +
                attachments.map(a => `<option value="${a.id}">${escapeHtml(a.category)}: ${escapeHtml(a.original_filename)} (v${a.version})</option>`).join('');
        }
        if (!runs || !runs.length) {
            listEl.innerHTML = '<div style="color:var(--text-muted);">No completeness-review bot runs recorded for this file yet.</div>';
            return;
        }
        listEl.innerHTML = runs.map(r => {
            const verdictColor = r.summary_verdict === 'pass'
                ? 'var(--success)'
                : (r.summary_verdict === 'fail' ? 'var(--danger)' : 'var(--warning)');
            const findingsHtml = (r.findings || []).map(f => {
                const badgeBg = f.verdict === 'pass'
                    ? 'rgba(16,185,129,0.16)'
                    : (f.verdict === 'fail' ? 'rgba(239,68,68,0.16)' : 'rgba(245,158,11,0.16)');
                const badgeFg = f.verdict === 'pass'
                    ? 'var(--success)'
                    : (f.verdict === 'fail' ? 'var(--danger)' : 'var(--warning)');
                return `
                    <div style="padding:6px 8px; border-top:1px solid var(--border-color); font-size:0.82rem;">
                        <span class="badge" style="background:${badgeBg}; color:${badgeFg}; text-transform:uppercase;">${escapeHtml(f.verdict)}</span>
                        <strong style="margin-left:6px; color:var(--text-primary);">${escapeHtml(f.label)}</strong>
                        ${f.reference ? `<span style="color:var(--text-muted);"> · ${escapeHtml(f.reference)}</span>` : ''}
                        ${f.evidence ? `<div style="color:var(--text-secondary); margin-top:2px;"><em>“${escapeHtml(f.evidence)}”</em></div>` : ''}
                        ${f.recommendation ? `<div style="color:var(--warning); margin-top:2px;">Follow-up: ${escapeHtml(f.recommendation)}</div>` : ''}
                    </div>`;
            }).join('');

            return `
            <details style="margin-bottom:8px; border:1px solid var(--border-color); border-radius:var(--radius); background:var(--bg-secondary); padding:8px 12px;">
                <summary style="cursor:pointer; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span>
                        <strong style="color:var(--text-primary);">${escapeHtml(r.bot_profile)}</strong>
                        <span style="color:var(--text-muted);"> · ${escapeHtml(r.input_label)}</span>
                    </span>
                    <span>
                        <span class="badge" style="background:${verdictColor}; color:#fff;">${escapeHtml(r.summary_verdict.replace(/_/g, ' '))}</span>
                        <span style="margin-left:6px; font-size:0.78rem; color:var(--text-muted);">P:${r.pass_count} F:${r.fail_count} U:${r.unclear_count}</span>
                    </span>
                </summary>
                <div style="font-size:0.74rem; color:var(--text-muted); margin:6px 0; font-family:ui-monospace, SFMono-Regular, Menlo, monospace;">
                    Checklist v${escapeHtml(r.checklist_version)} · ${escapeHtml(r.engine_mode)} · Input SHA-256: ${escapeHtml(String(r.input_sha256 || '').slice(0, 16))}… · Run Hash: ${escapeHtml(String(r.run_hash_sha256 || '').slice(0, 16))}…
                </div>
                ${findingsHtml}
            </details>`;
        }).join('');
    } catch (err) {
        listEl.innerHTML = `<div style="color:var(--danger);">${escapeHtml(err.message)}</div>`;
    }
}

async function triggerReviewBotRun(event, fileId) {
    event.preventDefault();
    const botProfile = document.getElementById(`botProfile_${fileId}`)?.value;
    const attVal = document.getElementById(`botAttachment_${fileId}`)?.value;
    try {
        const res = await api(`/api/review-bots/files/${fileId}/runs`, {
            method: 'POST',
            body: JSON.stringify({
                bot_profile: botProfile,
                attachment_id: attVal ? Number(attVal) : null
            })
        });
        showToast(`Pre-screen complete: ${res.pass_count} pass, ${res.fail_count} fail, ${res.unclear_count} unclear`);
        loadReviewBotRuns(fileId);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

// ===== Horizon 3 Part 2: Supplier Performance Modal =====
async function openVendorPerformanceModal(vendorId) {
    const modal = document.getElementById('modalVendorPerformance');
    const title = document.getElementById('vendorPerfModalTitle');
    const body = document.getElementById('vendorPerfModalBody');
    if (!modal || !body) return;
    modal.classList.add('open');
    body.innerHTML = 'Loading supplier performance...';
    try {
        const data = await api(`/api/contract-admin/vendors/${vendorId}/performance`);
        if (title) title.textContent = `Supplier Performance — ${data.vendor.name}`;
        const canRate = currentUser && ['admin', 'team_leader'].includes(currentUser.role);
        const s = data.summary;
        const scoreOpts = [5, 4, 3, 2, 1].map(n => `<option value="${n}">${n}</option>`).join('');

        const formHtml = canRate ? `
            <form onsubmit="submitVendorPerformanceReview(event, ${vendorId})" style="margin-bottom:16px; padding:12px; border:1px solid var(--border-color); border-radius:var(--radius); background:var(--bg-tertiary);">
                <strong style="display:block; margin-bottom:8px;">Record Delivery Evaluation (1 = Poor, 5 = Excellent)</strong>
                <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(120px, 1fr)); gap:8px; margin-bottom:8px;">
                    <label>Quality<select id="vpQuality" class="select-input">${scoreOpts}</select></label>
                    <label>Schedule<select id="vpSchedule" class="select-input">${scoreOpts}</select></label>
                    <label>Cost Control<select id="vpCost" class="select-input">${scoreOpts}</select></label>
                    <label>Safety/Compliance<select id="vpSafety" class="select-input">${scoreOpts}</select></label>
                    <label>Communication<select id="vpComm" class="select-input">${scoreOpts}</select></label>
                    <label>Deficiencies<input id="vpDefic" type="number" min="0" value="0" class="text-input"></label>
                </div>
                <input id="vpPeriod" class="text-input" placeholder="Review period (e.g. 2026 Q4 / Close-out)" style="margin-bottom:8px;">
                <textarea id="vpSummary" class="text-input" rows="2" placeholder="Objective delivery summary (optional)" style="margin-bottom:8px;"></textarea>
                <button type="submit" class="btn btn-primary btn-sm">Save Evaluation</button>
            </form>` : '';

        const listHtml = data.reviews.length ? data.reviews.map(r => `
            <div style="padding:10px 12px; border:1px solid var(--border-color); border-radius:var(--radius); margin-bottom:8px; background:var(--bg-secondary);">
                <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                    <strong>Score: ${escapeHtml(r.overall_score)}/5 (${escapeHtml(r.risk_band)} risk)</strong>
                    <span style="font-size:0.8rem; color:var(--text-muted);">${escapeHtml(r.review_period || new Date(r.created_at).toLocaleDateString())}</span>
                </div>
                <div style="font-size:0.8rem; color:var(--text-muted); margin-top:4px;">
                    Q:${r.quality_score} · S:${r.schedule_score} · C:${r.cost_control_score} · Safety:${r.safety_compliance_score} · Comm:${r.communication_score} · Deficiencies:${r.deficiency_count}
                </div>
                ${r.summary ? `<div style="font-size:0.85rem; margin-top:4px;">${escapeHtml(r.summary)}</div>` : ''}
            </div>
        `).join('') : '<p class="form-hint">No performance evaluations recorded for this vendor yet.</p>';

        body.innerHTML = `
            <div style="margin-bottom:12px; font-size:0.9rem;">
                <strong>Reviews:</strong> ${s.review_count} ·
                <strong>Average:</strong> ${s.avg_score !== null ? `${s.avg_score}/5` : '—'} ·
                <strong>Risk Band:</strong> ${escapeHtml(s.risk_band || 'Unrated')} ·
                <strong>Total Deficiencies:</strong> ${s.total_deficiencies}
            </div>
            ${formHtml}
            ${listHtml}
        `;
    } catch (err) {
        body.innerHTML = `<div style="color:var(--danger);">${escapeHtml(err.message)}</div>`;
    }
}

async function submitVendorPerformanceReview(event, vendorId) {
    event.preventDefault();
    try {
        await api(`/api/contract-admin/vendors/${vendorId}/performance`, {
            method: 'POST',
            body: JSON.stringify({
                quality_score: Number(document.getElementById('vpQuality').value),
                schedule_score: Number(document.getElementById('vpSchedule').value),
                cost_control_score: Number(document.getElementById('vpCost').value),
                safety_compliance_score: Number(document.getElementById('vpSafety').value),
                communication_score: Number(document.getElementById('vpComm').value),
                deficiency_count: Number(document.getElementById('vpDefic').value || 0),
                review_period: document.getElementById('vpPeriod').value,
                summary: document.getElementById('vpSummary').value
            })
        });
        showToast('Supplier performance evaluation saved');
        openVendorPerformanceModal(vendorId);
        if (typeof window.loadVendors === 'function') window.loadVendors();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

window.openVendorPerformanceModal = openVendorPerformanceModal;
window.submitVendorPerformanceReview = submitVendorPerformanceReview;
window.renderReviewBotsSectionHtml = renderReviewBotsSectionHtml;
window.loadReviewBotRuns = loadReviewBotRuns;
window.triggerReviewBotRun = triggerReviewBotRun;
window.downloadExecutiveBrief = downloadExecutiveBrief;
window.downloadWeeklyBrief = downloadWeeklyBrief;
window.downloadOwnerBrief = downloadOwnerBrief;
window.loadBriefingsAndChasing = loadBriefingsAndChasing;
window.triggerChasingDispatch = triggerChasingDispatch;
window.renderPolicyReadinessHtml = renderPolicyReadinessHtml;
window.loadPolicyReadiness = loadPolicyReadiness;
window.updatePolicyChecklistItem = updatePolicyChecklistItem;
window.renderVaultSectionHtml = renderVaultSectionHtml;
window.loadVaultAttachments = loadVaultAttachments;
window.uploadVaultAttachment = uploadVaultAttachment;
window.downloadVaultAttachment = downloadVaultAttachment;
window.deleteVaultAttachment = deleteVaultAttachment;
window.downloadAuditDossier = downloadAuditDossier;
