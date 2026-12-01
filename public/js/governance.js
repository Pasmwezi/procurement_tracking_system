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
    </div>`;
}

async function loadVaultAttachments(fileId) {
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

window.renderVaultSectionHtml = renderVaultSectionHtml;
window.loadVaultAttachments = loadVaultAttachments;
window.uploadVaultAttachment = uploadVaultAttachment;
window.downloadVaultAttachment = downloadVaultAttachment;
window.deleteVaultAttachment = deleteVaultAttachment;
window.downloadAuditDossier = downloadAuditDossier;
