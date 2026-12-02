// ===== Utility =====
const $ = sel => document.querySelector(sel);
const $$ = sel => document.querySelectorAll(sel);
function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}
const API = '';
let token = localStorage.getItem('token');
let currentUser = null; // { id, email, displayName, role, teamId, teamName, passwordChanged }
let teamLeaderViewScope = 'me';

// ===== Team Toggle Handlers =====
function setupTeamToggles() {
    const switchScope = (scope) => {
        teamLeaderViewScope = scope;
        // Update UI Dashboard
        $('#btnDashTeamMe').classList.toggle('active', scope === 'me');
        $('#btnDashTeamAll').classList.toggle('active', scope === 'all');
        // Update UI Officers
        $('#btnOfficerTeamMe').classList.toggle('active', scope === 'me');
        $('#btnOfficerTeamAll').classList.toggle('active', scope === 'all');

        // Refresh active views
        const activePage = document.querySelector('.page.active');
        const activePageId = activePage ? activePage.id.replace('page', '').toLowerCase() : '';
        if (activePageId === 'dashboard') loadDashboard();
        if (activePageId === 'officers') loadOfficers();
    };

    $('#btnDashTeamMe').addEventListener('click', () => switchScope('me'));
    $('#btnDashTeamAll').addEventListener('click', () => switchScope('all'));
    $('#btnOfficerTeamMe').addEventListener('click', () => switchScope('me'));
    $('#btnOfficerTeamAll').addEventListener('click', () => switchScope('all'));
}

function authHeaders() { return { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }; }

let isRefreshing = false;
let refreshSubscribers = [];

function onRefreshed(newToken) {
    refreshSubscribers.forEach(cb => cb(newToken));
    refreshSubscribers = [];
}

async function api(path, options = {}) {
    let res = await fetch(API + path, { ...options, headers: { ...authHeaders(), ...options.headers } });
    
    if (res.status === 401) { 
        // If already refreshing, queue the request
        if (isRefreshing) {
            return new Promise((resolve, reject) => {
                refreshSubscribers.push(async (newToken) => {
                    if (newToken) {
                        try {
                            const newHeaders = { ...authHeaders(), ...options.headers };
                            const retryRes = await fetch(API + path, { ...options, headers: newHeaders });
                            if (retryRes.status === 401) {
                                logout();
                                resolve(null);
                                return;
                            }
                            const retryData = await retryRes.json().catch(() => ({}));
                            if (!retryRes.ok) throw new Error(retryData.error || 'Request failed');
                            resolve(retryData);
                        } catch (err) {
                            reject(err);
                        }
                    } else {
                        resolve(null);
                    }
                });
            });
        }

        // Start refreshing process
        isRefreshing = true;
        try {
            const refreshRes = await fetch(API + '/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
            if (refreshRes.ok) {
                const data = await refreshRes.json();
                token = data.token;
                localStorage.setItem('token', token);
                
                // Retry original request before triggering subscribers
                const newHeaders = { ...authHeaders(), ...options.headers };
                const retryRes = await fetch(API + path, { ...options, headers: newHeaders });
                const retryData = await retryRes.json().catch(() => ({}));

                // Notify subscribers waiting in queue
                onRefreshed(token);
                isRefreshing = false;

                if (!retryRes.ok) throw new Error(retryData.error || 'Request failed');
                return retryData;
            } else {
                onRefreshed(null);
                isRefreshing = false;
                logout();
                return null;
            }
        } catch (err) {
            onRefreshed(null);
            isRefreshing = false;
            logout();
            return null;
        }
    }
    
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
}

function escHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function initials(name) {
    if (!name) return 'U';
    return name.split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase();
}

function statusChip(status, isOverdue) {
    if (status === 'Completed') return '<span class="badge badge-completed">Completed</span>';
    if (status === 'Cancelled') return '<span class="badge badge-cancelled">Cancelled</span>';
    if (isOverdue) return '<span class="badge badge-overdue">Overdue</span>';
    return '<span class="badge badge-active">Active</span>';
}

function timeAgo(dateString) {
    if (!dateString) return '';
    const past = new Date(dateString);
    const now = new Date();
    const diffDays = Math.floor((now - past) / 86400000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 0) return `In ${Math.abs(diffDays)} days`;
    return `${diffDays} days ago`;
}

// ===== Auth =====
function logout() {
    token = null;
    currentUser = null;
    localStorage.removeItem('token');
    showLogin();
}

function showLogin() {
    $('#loginScreen').classList.add('active');
    document.body.classList.remove('authenticated');
}

async function showApp(userData) {
    currentUser = userData;
    token = localStorage.getItem('token');
    $('#loginScreen').classList.remove('active');
    document.body.classList.add('authenticated');

    // Update user UI
    const initials = currentUser.displayName.split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase();
    const roleLbl = { admin: 'App Admin', team_leader: 'Team Leader', officer: 'Officer' }[currentUser.role] || currentUser.role;
    $('#sidebarAvatar').textContent = initials;
    $('#sidebarUserName').textContent = currentUser.displayName;
    $('#sidebarUserRole').textContent = roleLbl;
    $('#headerAvatar').textContent = initials;
    $('#dropdownName').textContent = currentUser.displayName;
    $('#dropdownRole').textContent = roleLbl;

    // Role-based nav visibility
    applyRoleVisibility();

    // Initialize Team Leader View Toggles
    if (currentUser.role === 'team_leader') setupTeamToggles();

    // Navigate to first visible page
    const visibleNavs = [...$$('.nav-item')].filter(el => el.style.display !== 'none');
    if (visibleNavs.length > 0) {
        navigateTo(visibleNavs[0].dataset.page);
    } else {
        console.warn('No visible nav items found for role:', currentUser.role);
    }

    // Check forced password change
    if (currentUser.passwordChanged === false) { // Explicit check
        forcePasswordChange();
    }
}

function applyRoleVisibility() {
    $$('[data-roles]').forEach(el => {
        const roles = el.dataset.roles.split(' ');
        const isVisible = roles.includes(currentUser.role);
        el.style.display = isVisible ? '' : 'none';
        // console.log(`Element ${el.tagName}.${el.className} [data-roles="${el.dataset.roles}"] -> ${isVisible ? 'VISIBLE' : 'HIDDEN'}`);
    });
}

// ===== Login Form =====
const loginForm = $('#formLogin');
if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = $('#loginEmail').value.trim();
        const password = $('#loginPassword').value;
        const errDiv = $('#loginError');

        if (!errDiv) {
            console.error('Login error div not found!');
            alert('Internal Error: Missing UI element #loginError');
            return;
        }

        errDiv.style.display = 'none';
        const btn = $('#loginBtn');
        btn.disabled = true;
        btn.textContent = 'Signing in...';

        try {
            const res = await fetch(API + '/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
            });

            const data = await res.json();
            if (!res.ok) {
                errDiv.textContent = data.error || 'Login failed';
                errDiv.style.display = 'block';
                btn.disabled = false;
                btn.textContent = 'Sign In';
                return;
            }

            token = data.token;
            localStorage.setItem('token', token);
            // IMPORTANT: await showApp so errors are caught by catch block
            try {
                await showApp(data.user);
            } catch (uiErr) {
                console.error('showApp failed:', uiErr);
                throw new Error('UI Initialization Failed: ' + uiErr.message);
            }
        } catch (err) {
            console.error('Login error:', err);
            errDiv.textContent = 'Error: ' + err.message;
            errDiv.style.display = 'block';
            btn.disabled = false;
            btn.textContent = 'Sign In';

            // If internal error, show alert too
            if (err.message.includes('UI Initialization Failed')) {
                alert('Login successful but UI crashed. Check console logs.');
            }
        }
    });
} else {
    console.error('Login Form #formLogin not found in DOM');
}

// ===== Init on load =====
async function init() {
    if (!token) { showLogin(); return; }
    try {
        const me = await api('/api/auth/me');
        if (!me) return;
        showApp(me);
    } catch {
        logout();
    }
}

// ===== Navigation =====
const pageTitles = {
    dashboard: 'Dashboard',
    triage: 'File Triage',
    files: 'Procurement Files',
    contracts: 'Contracts',
    officers: 'Contracting Officers',
    notifications: 'Notifications',
    reports: 'Executive Dashboard',
    teamLeadership: 'Team Leader',
    admin: 'Administration'
};

function navigateTo(page) {
    $$('.page').forEach(p => p.classList.remove('active'));
    $$('.nav-item').forEach(n => n.classList.remove('active'));
    const pageEl = $(`#page${page.charAt(0).toUpperCase() + page.slice(1)}`);
    const navEl = $(`.nav-item[data-page="${page}"]`);
    if (pageEl) pageEl.classList.add('active');
    if (navEl) navEl.classList.add('active');
    if (page === 'dashboard' && currentUser) {
        const roleLbl = { admin: 'Admin', team_leader: 'Team Leader', officer: 'Officer' }[currentUser.role] || currentUser.role;
        $('#pageTitle').innerHTML = `Dashboard <span class="title-role-badge">${escapeHtml(roleLbl)}</span>`;
    } else {
        $('#pageTitle').textContent = pageTitles[page] || page;
    }

    // Load page data
    if (page === 'dashboard') loadDashboard();
    else if (page === 'triage') loadTriage();
    else if (page === 'files') loadFiles();
    else if (page === 'contracts') loadContracts();
    else if (page === 'officers') loadOfficers();
    else if (page === 'notifications') loadNotifications();
    else if (page === 'reports') loadReports();
    else if (page === 'teamLeadership') loadTeamLeadership();
    else if (page === 'admin') loadAdmin();
    else if (typeof window[`load${page.charAt(0).toUpperCase() + page.slice(1)}`] === 'function') {
        window[`load${page.charAt(0).toUpperCase() + page.slice(1)}`]();
    }
}

$$('.nav-item').forEach(item => {
    item.addEventListener('click', () => navigateTo(item.dataset.page));
});

// ===== Modal =====
function openModal(id) {
    $$('.modal').forEach(m => m.style.display = 'none');

    const target = $(`#${id}`);
    if (target) {
        target.style.display = 'block';
    } else {
        console.error('Target modal not found:', id);
        alert('Internal Error: Modal ' + id + ' not found');
        return;
    }

    const overlay = $('#modalOverlay');
    if (overlay) {
        overlay.classList.add('active');
    } else {
        console.error('Overlay not found!');
        alert('Internal Error: Overlay not found');
    }
}

function closeModal() {
    if ($('#modalOverlay').classList.contains('locked')) return;
    $('#modalOverlay').classList.remove('active');
    $$('.modal').forEach(m => m.style.display = 'none');
}

$$('[data-close]').forEach(btn => btn.addEventListener('click', closeModal));
$('#modalOverlay').addEventListener('click', (e) => {
    if (e.target === $('#modalOverlay')) closeModal();
});

function escHtml(str) {
    const p = document.createElement('p');
    p.textContent = str;
    return p.innerHTML;
}

function adjustForWeekend(date) {
    const d = new Date(date);
    const day = d.getDay();
    if (day === 6) d.setDate(d.getDate() + 2); // Saturday -> Monday
    else if (day === 0) d.setDate(d.getDate() + 1); // Sunday -> Monday
    return d;
}

// ===== Toast =====
function showToast(msg, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = msg;
    $('#toastContainer').appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));
    setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 300); }, 3500);
}

// ===== Notification Badge =====
async function updateNotifBadge() {
    try {
        const data = await api('/api/notifications/count');
        if (!data) return;
        const c = parseInt(data.count);
        const badge = $('#headerNotifBadge');
        const navBadge = $('#navNotifBadge');
        if (c > 0) {
            badge.textContent = c;
            badge.style.display = '';
            navBadge.textContent = c;
            navBadge.style.display = '';
        } else {
            badge.style.display = 'none';
            navBadge.style.display = 'none';
        }
    } catch { }
}

// ===== Dashboard =====
async function loadDashboard() {
    try {
        const url = '/api/files/stats/summary' + (currentUser.role === 'team_leader' && teamLeaderViewScope === 'me' ? '?team_id=me' : '');
        const stats = await api(url);
        if (!stats) return;
        $('#statTotal').textContent = stats.total_files || 0;
        $('#statActive').textContent = stats.active_files || 0;
        $('#statOverdue').textContent = stats.overdue_files || 0;
        $('#statCompleted').textContent = stats.completed_files || 0;

        // Triage stats for team_leader dashboard card
        if (currentUser.role === 'team_leader') {
            try {
                const ts = await api('/api/triage/stats');
                if (ts) {
                    const pending = (parseInt(ts.triaged) || 0) + (parseInt(ts.missing_docs) || 0);
                    $('#statPendingTriage').textContent = pending;
                    const missingEl = $('#statTriageMissing');
                    if (parseInt(ts.missing_docs) > 0) {
                        missingEl.textContent = `${ts.missing_docs} missing docs`;
                    } else {
                        missingEl.textContent = '';
                    }
                }
            } catch (e) { /* triage stats optional */ }
        }
        if (typeof window.loadDashboardGovernanceStrip === 'function' && ['admin', 'team_leader'].includes(currentUser.role)) {
            window.loadDashboardGovernanceStrip();
        }

        // Officer chart (only for team_leader)
        const chart = $('#officerChart');
        if (stats.by_officer && stats.by_officer.length > 0) {
            const max = Math.max(...stats.by_officer.map(o => parseInt(o.active_count) || 0));
            chart.innerHTML = stats.by_officer.map(o => {
                const count = parseInt(o.active_count) || 0;
                const width = max ? (count / max * 100) : 0;
                return `
                <div class="officer-bar">
                    <div class="officer-bar-info">
                        <div class="officer-bar-avatar">${escapeHtml(initials(o.officer_name))}</div>
                        <span class="officer-bar-name">${escHtml(o.officer_name)}</span>
                    </div>
                    <div class="officer-bar-track">
                        <div class="officer-bar-fill" style="width:${width}%">
                            <span class="officer-bar-inner-label">${count}</span>
                        </div>
                    </div>
                    <span class="officer-bar-detail">${count} active</span>
                </div>
                `;
            }).join('');
        } else {
            chart.innerHTML = '<p class="empty-hint">No officer data</p>';
        }

        // Process chart
        const pChart = $('#processChart');
        if (stats.by_process && stats.by_process.length > 0) {
            const total = stats.by_process.reduce((sum, p) => sum + parseInt(p.file_count), 0);
            const pMax = Math.max(...stats.by_process.map(p => parseInt(p.file_count)));

            pChart.innerHTML = stats.by_process.map(p => {
                const count = parseInt(p.file_count);
                const activeCount = parseInt(p.active_count) || 0;
                const pct = total ? Math.round((count / total) * 100) : 0;
                const width = pMax ? (count / pMax * 100) : 0;
                return `
                <div class="process-bar">
                    <div class="process-bar-header">
                        <span class="process-bar-badge process-${escapeHtml(p.process_name)}">${escapeHtml(p.process_name.replace(/_/g, ' '))}</span>
                    </div>
                    <div class="process-bar-track">
                        <div class="process-bar-fill process-${escapeHtml(p.process_name)}" style="width:${width}%">
                            <span class="process-bar-pct">${pct}%</span>
                        </div>
                    </div>
                    <div class="process-bar-footer">
                        <span>${count} files</span>
                        <span>${activeCount} active</span>
                    </div>
                </div>
                `;
            }).join('');
        } else {
            pChart.innerHTML = '<p class="empty-hint">No data</p>';
        }

        // Upcoming deadlines
        const deadlines = $('#upcomingDeadlines');
        if (stats.upcoming_deadlines && stats.upcoming_deadlines.length > 0) {
            deadlines.innerHTML = stats.upcoming_deadlines.map(d => {
                const startStr = d.step_started_at.includes('T') ? d.step_started_at : `${d.step_started_at}T12:00:00`;
                let deadline = new Date(startStr);
                deadline.setDate(deadline.getDate() + d.sla_days);
                deadline = adjustForWeekend(deadline);
                const now = new Date();
                const daysLeft = Math.ceil((deadline - now) / 86400000);

                let statusClass = 'deadline-safe';
                let labelText = `${daysLeft} DAYS REMAINING`;
                if (daysLeft < 0) {
                    statusClass = 'deadline-overdue';
                    labelText = `${Math.abs(daysLeft)} DAYS OVERDUE`;
                } else if (daysLeft <= 2) {
                    statusClass = 'deadline-critical';
                } else if (daysLeft <= 5) {
                    statusClass = 'deadline-warning';
                }

                return `
                <div class="deadline-item ${statusClass}">
                    <div class="deadline-left">
                        <div class="deadline-urgency">
                            <div class="deadline-dot"></div>
                            <span class="deadline-days">${labelText}</span>
                        </div>
                        <div class="deadline-pr">${escapeHtml(d.pr_number)}</div>
                        <div class="deadline-meta">${escHtml(d.step_name)} · ${escHtml(d.officer_name)}</div>
                    </div>
                    <div class="deadline-right">
                        <div class="deadline-date">${deadline.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</div>
                    </div>
                </div>`;
            }).join('');
        } else {
            deadlines.innerHTML = '<p class="empty-hint">No upcoming deadlines</p>';
        }

        // Recent files
        const recent = $('#recentFiles');
        const filesRes = await api('/api/files?status=Active');
        const files = (filesRes && filesRes.data) ? filesRes.data : [];
        if (files.length > 0) {
            recent.innerHTML = files.slice(0, 5).map(f => `
                <div class="recent-file-item" style="cursor:pointer" onclick="viewFileDetail(${f.id})">
                    <div class="recent-file-left">
                        <div class="recent-file-avatar">${escapeHtml(initials(f.officer_name))}</div>
                        <div class="recent-file-info">
                            <div class="recent-file-pr">${escapeHtml(f.pr_number)}</div>
                            <div class="recent-file-title">${escHtml(f.title)}</div>
                        </div>
                    </div>
                    <div class="recent-file-right">
                        <span class="process-tag process-${escapeHtml(f.process_name)}">${escapeHtml(f.process_name.replace(/_/g, ' '))}</span>
                        ${statusChip(f.status, f.is_overdue)}
                    </div>
                </div>
            `).join('');
        } else {
            recent.innerHTML = '<p class="empty-hint">No active files</p>';
        }

        updateNotifBadge();
    } catch (err) {
        console.error('Dashboard error:', err);
    }
}

// ===== Files =====
let allOfficers = [];
let allProcesses = [];

async function loadFiles() {
    try {
        // Load officer filter
        if (currentUser.role === 'team_leader') {
            allOfficers = await api('/api/officers') || [];
            const sel = $('#filterOfficer');
            sel.innerHTML = '<option value="team_me">My Team</option>' +
                '<option value="">All Officers</option>' +
                allOfficers.map(o => `<option value="${o.id}">${escapeHtml(o.name)}${escapeHtml(o.team_name ? ' (' + o.team_name + ')' : '')}</option>`).join('');
        }

        // Load process filter
        allProcesses = await api('/api/processes') || [];
        const pSel = $('#filterProcess');
        pSel.innerHTML = '<option value="">All Processes</option>' +
            allProcesses.map(p => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name.replace(/_/g, ' '))}</option>`).join('');

        await refreshFilesTable();
    } catch (err) {
        console.error('Files load error:', err);
    }
}

async function refreshFilesTable() {
    const params = new URLSearchParams();
    const officer = $('#filterOfficer').value;
    const process = $('#filterProcess').value;
    const status  = $('#filterStatus').value;
    const search  = $('#searchFiles').value;

    if (officer === 'team_me' && currentUser.role === 'team_leader') {
        params.set('team_id', 'me');
    } else if (officer && officer !== 'team_me') {
        params.set('officer_id', officer);
    }

    if (process) params.set('process_name', process);
    if (status)  params.set('status', status);
    if (search)  params.set('search', search);

    const res = await api(`/api/files?${params}`);
    if (!res) return;
    const files = res.data || [];

    const tbody = $('#filesBody');
    const empty = $('#filesEmpty');
    if (files.length === 0) {
        tbody.innerHTML = '';
        empty.style.display = 'flex';
        return;
    }
    empty.style.display = 'none';

    tbody.innerHTML = files.map(f => {
        const rowCls = f.status === 'Completed' ? 'row-completed' : f.status === 'Cancelled' ? 'row-cancelled' : f.is_overdue ? 'row-overdue' : 'row-active';
        const statusDotCls = f.status === 'Completed' ? 'status-dot-completed' : f.status === 'Cancelled' ? 'status-dot-cancelled' : f.is_overdue ? 'status-dot-overdue' : 'status-dot-active';
        const statusLbl = f.status === 'Completed' ? 'Completed' : f.status === 'Cancelled' ? 'Cancelled' : f.is_overdue ? 'Overdue' : 'Active';
        const canAdvance = currentUser.role === 'team_leader' && f.status === 'Active';

        const dateObj = new Date(f.created_at);
        const dateStr = dateObj.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
        const relTime = timeAgo(f.created_at);

        const progressPct = f.total_steps ? Math.round((f.step_order / f.total_steps) * 100) : 0;

        let dueDateHtml = '<span style="color:var(--text-muted)">—</span>';
        if (f.status === 'Active' && f.step_due_date) {
            const dueObj = new Date(f.step_due_date);
            const dueStr = dueObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
            const dueRel = timeAgo(f.step_due_date);
            const dueColor = f.is_overdue ? 'var(--danger)' : 'var(--text-muted)';
            const fw = f.is_overdue ? '600' : 'normal';
            dueDateHtml = `
            <div class="date-cell">
                <div class="date-main">${dueStr}</div>
                <div class="date-sub" style="color: ${dueColor}; font-weight: ${fw}">${dueRel}</div>
            </div>`;
        } else if (f.status === 'Completed') {
            dueDateHtml = '<span style="color:var(--text-muted)">Completed</span>';
        } else if (f.status === 'Cancelled') {
            dueDateHtml = '<span style="color:var(--text-muted)">Cancelled</span>';
        }

        return `<tr class="${rowCls}">
            <td><span class="pr-number">${escapeHtml(f.pr_number)}</span></td>
            <td><div class="file-title-cell">${escHtml(f.title)}</div></td>
            <td><span class="process-tag process-${escapeHtml(f.process_name)}">${escapeHtml(f.process_name.replace(/_/g, ' '))}</span></td>
            <td>
                <div class="officer-identity">
                    <div class="officer-avatar-sm">${escapeHtml(initials(f.officer_name))}</div>
                    <span>${escHtml(f.officer_name)}</span>
                </div>
            </td>
            <td>
                <div class="date-cell">
                    <div class="date-main">${dateStr}</div>
                    <div class="date-sub">${relTime}</div>
                </div>
            </td>
            <td>
                <div class="step-cell">
                    <div class="step-name">${escHtml(f.current_step_name) || '—'}</div>
                    <div class="step-progress-wrapper">
                        <div class="step-progress-bar" style="width: ${progressPct}%"></div>
                    </div>
                    <div class="step-count">${f.step_order || 0}/${f.total_steps || 0}</div>
                </div>
            </td>
            <td>${dueDateHtml}</td>
            <td>
                <div class="status-indicator">
                    <div class="status-dot ${statusDotCls}"></div>
                    <span>${statusLbl}</span>
                </div>
            </td>
            <td>
                <div class="btn-action-group">
                    <button class="btn-action btn-view" onclick="viewFileDetail(${f.id})">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                        View
                    </button>
                    ${canAdvance ? `<button class="btn-action btn-advance" onclick="advanceFile(${f.id})">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"></polyline></svg>
                        Advance
                    </button>` : ''}
                </div>
            </td>
        </tr>`;
    }).join('');
}

// ===== Gantt Timeline =====
let timelineViewMode = 'gantt'; // 'vertical' or 'gantt'

function renderGanttTimeline(steps, stepLog, fileCreatedAt, fileStatus, isOverdue) {
    const dateFmt = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const dayMs = 86400000;

    // Build step data with actual dates
    const stepData = steps.map((step, idx) => {
        const log = stepLog.find(l => l.step_id === step.id);
        let status = 'pending';
        let startDate = null;
        let endDate = null;
        let actualDays = 0;

        if (log && log.completed_at) {
            status = 'completed';
            startDate = new Date(log.started_at);
            endDate = new Date(log.completed_at);
            actualDays = Math.max(1, Math.round((endDate - startDate) / dayMs));
        } else if (log && !log.completed_at) {
            status = isOverdue ? 'overdue' : 'active';
            startDate = new Date(log.started_at);
            endDate = null; // Still in progress
            actualDays = Math.max(1, Math.round((new Date() - startDate) / dayMs));
        }

        return {
            ...step,
            log,
            status,
            startDate,
            endDate,
            actualDays,
            slaDays: Math.max(step.sla_days || 1, 1)
        };
    });

    // Calculate timeline range
    const fileStart = new Date(fileCreatedAt);
    fileStart.setHours(0, 0, 0, 0);

    // Find the earliest and latest dates
    let timelineStart = new Date(fileStart);
    let timelineEnd = new Date(fileStart);

    // Calculate projected end from cumulative SLA days
    const totalSlaDays = steps.reduce((sum, s) => sum + (s.sla_days || 0), 0);
    const projectedEnd = new Date(fileStart);
    projectedEnd.setDate(projectedEnd.getDate() + totalSlaDays + 7); // +7 buffer

    const now = new Date();
    now.setHours(0, 0, 0, 0);

    // Extend timeline to encompass all actual dates
    for (const sd of stepData) {
        if (sd.startDate && sd.startDate < timelineStart) timelineStart = new Date(sd.startDate);
        if (sd.endDate && sd.endDate > timelineEnd) timelineEnd = new Date(sd.endDate);
        if (sd.startDate && !sd.endDate) {
            // Active step: extend to today + some buffer
            const activeEnd = new Date(Math.max(now.getTime(), sd.startDate.getTime() + sd.slaDays * dayMs));
            if (activeEnd > timelineEnd) timelineEnd = new Date(activeEnd);
        }
    }

    // Ensure timeline goes at least to projected end or today
    if (projectedEnd > timelineEnd) timelineEnd = new Date(projectedEnd);
    if (now > timelineEnd) timelineEnd = new Date(now);

    // Add buffer
    timelineStart.setDate(timelineStart.getDate() - 3);
    timelineEnd.setDate(timelineEnd.getDate() + 5);

    const totalDays = Math.max(Math.round((timelineEnd - timelineStart) / dayMs), 14);
    const pxPerDay = Math.max(8, Math.min(20, 700 / totalDays)); // Adaptive pixel width
    const totalWidth = totalDays * pxPerDay;

    // Helper: date to percentage position
    const dateToLeft = (d) => {
        const dayOffset = (new Date(d).getTime() - timelineStart.getTime()) / dayMs;
        return (dayOffset / totalDays) * 100;
    };

    // Build month/week header
    const months = [];
    const cursor = new Date(timelineStart);
    cursor.setDate(1); // Start from 1st of month
    while (cursor <= timelineEnd) {
        const monthStart = new Date(cursor);
        cursor.setMonth(cursor.getMonth() + 1);
        const monthEnd = new Date(Math.min(cursor.getTime(), timelineEnd.getTime()));
        const mName = monthStart.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
        const mDays = Math.round((monthEnd - monthStart) / dayMs);
        const mWidth = (mDays / totalDays) * 100;

        // Weeks within this month
        const weeks = [];
        const wCursor = new Date(monthStart);
        while (wCursor < monthEnd) {
            const wStart = new Date(wCursor);
            wCursor.setDate(wCursor.getDate() + 7);
            const wEnd = new Date(Math.min(wCursor.getTime(), monthEnd.getTime()));
            const wDays = Math.round((wEnd - wStart) / dayMs);
            weeks.push({
                label: wStart.getDate(),
                widthPct: (wDays / mDays) * 100
            });
        }

        months.push({ name: mName, widthPct: mWidth, weeks });
    }

    // Summary stats
    const completedSteps = stepData.filter(s => s.status === 'completed').length;
    const totalSteps = stepData.filter(s => s.step_name !== 'Completed').length;
    const elapsedDays = Math.round((now - fileStart) / dayMs);

    let summaryHtml = `
    <div class="gantt-summary">
        <div class="gantt-summary-stat">
            <span class="gantt-summary-value">${completedSteps}/${totalSteps}</span>
            <span class="gantt-summary-label">Steps Done</span>
        </div>
        <div class="gantt-summary-stat">
            <span class="gantt-summary-value">${elapsedDays}d</span>
            <span class="gantt-summary-label">Elapsed</span>
        </div>
        <div class="gantt-summary-stat">
            <span class="gantt-summary-value">${totalSlaDays}d</span>
            <span class="gantt-summary-label">Total SLA</span>
        </div>
        <div class="gantt-summary-stat">
            <span class="gantt-summary-value" style="color:${fileStatus === 'Completed' ? 'var(--success)' : isOverdue ? 'var(--danger)' : 'var(--accent-light)'}">${fileStatus === 'Completed' ? 'Done' : isOverdue ? 'Overdue' : 'On Track'}</span>
            <span class="gantt-summary-label">Status</span>
        </div>
    </div>`;

    // Legend
    let legendHtml = `
    <div class="gantt-legend">
        <div class="gantt-legend-item"><div class="gantt-legend-swatch swatch-completed"></div>Completed</div>
        <div class="gantt-legend-item"><div class="gantt-legend-swatch swatch-active"></div>In Progress</div>
        <div class="gantt-legend-item"><div class="gantt-legend-swatch swatch-overdue"></div>Overdue</div>
        <div class="gantt-legend-item"><div class="gantt-legend-swatch swatch-pending"></div>Pending</div>
    </div>`;

    // Time axis header
    let timeAxisHtml = `
    <div class="gantt-time-axis">
        <div class="gantt-time-label-col">Step</div>
        <div class="gantt-time-bar-area" style="width:${totalWidth}px; min-width:${totalWidth}px;">
            <div style="display:flex; width:100%;">
                ${months.map(m => `
                <div class="gantt-month-block" style="width:${m.widthPct}%; flex-shrink:0;">
                    <div class="gantt-month-label">${m.name}</div>
                    <div class="gantt-week-row">
                        ${m.weeks.map(w => `
                        <div class="gantt-week-cell" style="width:${w.widthPct}%">${w.label}</div>
                        `).join('')}
                    </div>
                </div>
                `).join('')}
            </div>
        </div>
    </div>`;

    // Today line position
    const todayLeft = dateToLeft(now);
    const todayInRange = todayLeft >= 0 && todayLeft <= 100;

    // Step rows
    let bodyHtml = `<div class="gantt-body" style="position:relative;">`;

    for (const sd of stepData) {
        // Skip the "Completed" pseudo-step
        if (sd.step_name === 'Completed') continue;

        const rowCls = sd.status === 'completed' ? 'gantt-row-completed' :
                       sd.status === 'active' ? 'gantt-row-active' :
                       sd.status === 'overdue' ? 'gantt-row-overdue' : '';

        let barHtml = '';

        if (sd.status === 'completed' && sd.startDate) {
            // Completed: show actual bar
            const left = dateToLeft(sd.startDate);
            const barDays = Math.max(1, Math.round((sd.endDate - sd.startDate) / dayMs));
            const width = (barDays / totalDays) * 100;
            barHtml = `<div class="gantt-bar gantt-bar-completed"
                style="left:${left}%; width:${width}%;"
                data-step="${escHtml(sd.step_name)}"
                data-sla="${sd.slaDays}"
                data-start="${dateFmt(sd.startDate)}"
                data-end="${dateFmt(sd.endDate)}"
                data-actual="${barDays}"
                data-status="Completed">
                <span class="gantt-bar-label">${barDays}d</span>
            </div>`;
        } else if ((sd.status === 'active' || sd.status === 'overdue') && sd.startDate) {
            // Active/overdue: show bar from start to now
            const left = dateToLeft(sd.startDate);
            const barDays = Math.max(1, sd.actualDays);
            const width = (barDays / totalDays) * 100;
            const barCls = sd.status === 'overdue' ? 'gantt-bar-overdue' : 'gantt-bar-active';
            barHtml = `<div class="gantt-bar ${barCls}"
                style="left:${left}%; width:${width}%;"
                data-step="${escHtml(sd.step_name)}"
                data-sla="${sd.slaDays}"
                data-start="${dateFmt(sd.startDate)}"
                data-end="In Progress"
                data-actual="${barDays}"
                data-status="${sd.status === 'overdue' ? 'Overdue' : 'Active'}">
                <span class="gantt-bar-label">${barDays}d</span>
            </div>`;

            // Show the planned SLA boundary as an extension stripe if overdue
            if (sd.status === 'overdue') {
                const plannedEnd = new Date(sd.startDate);
                plannedEnd.setDate(plannedEnd.getDate() + sd.slaDays);
                const plannedLeft = dateToLeft(plannedEnd);
                const overdueWidth = ((barDays - sd.slaDays) / totalDays) * 100;
                if (overdueWidth > 0) {
                    barHtml += `<div class="gantt-bar-overdue-extension"
                        style="left:${plannedLeft}%; width:${overdueWidth}%;">
                    </div>`;
                }
            }
        } else {
            // Pending: show projected bar based on where previous step ends
            const prevCompleted = stepData.filter(s => s.status === 'completed');
            const lastCompleted = prevCompleted.length > 0 ? prevCompleted[prevCompleted.length - 1] : null;
            const activeStep = stepData.find(s => s.status === 'active' || s.status === 'overdue');

            let projStart;
            if (activeStep && activeStep.startDate) {
                // Project from active step's start + its SLA
                projStart = new Date(activeStep.startDate);
                // Sum SLA days of steps between active and this pending step
                let gapDays = 0;
                let counting = false;
                for (const s of stepData) {
                    if (s === activeStep) { counting = true; gapDays = s.slaDays; continue; }
                    if (counting && s !== sd) { gapDays += s.slaDays; }
                    if (s === sd) break;
                }
                projStart.setDate(projStart.getDate() + gapDays);
            } else if (lastCompleted && lastCompleted.endDate) {
                projStart = new Date(lastCompleted.endDate);
                let gapDays = 0;
                let counting = false;
                for (const s of stepData) {
                    if (s === lastCompleted) { counting = true; continue; }
                    if (counting && s !== sd) { gapDays += s.slaDays; }
                    if (s === sd) break;
                }
                projStart.setDate(projStart.getDate() + gapDays);
            } else {
                projStart = new Date(fileStart);
                projStart.setDate(projStart.getDate() + (sd.cum_days - sd.sla_days));
            }

            const left = dateToLeft(projStart);
            const width = (sd.slaDays / totalDays) * 100;
            barHtml = `<div class="gantt-bar gantt-bar-pending"
                style="left:${left}%; width:${Math.max(width, 0.5)}%;"
                data-step="${escHtml(sd.step_name)}"
                data-sla="${sd.slaDays}"
                data-start="Projected: ${dateFmt(projStart)}"
                data-end="Pending"
                data-actual="—"
                data-status="Pending">
                <span class="gantt-bar-label">${sd.slaDays}d</span>
            </div>`;
        }

        bodyHtml += `
        <div class="gantt-row ${rowCls}">
            <div class="gantt-step-label" title="${escHtml(sd.step_name)}">
                <span class="gantt-step-number">${sd.step_order}</span>
                <span class="gantt-step-name">${escHtml(sd.step_name)}</span>
            </div>
            <div class="gantt-bar-area" style="width:${totalWidth}px; min-width:${totalWidth}px;">
                ${barHtml}
            </div>
        </div>`;
    }

    // Today line across the body
    if (todayInRange) {
        const todayPx = 180 + (totalWidth * todayLeft / 100);
        bodyHtml += `<div class="gantt-today-line" style="left:${todayPx}px;"></div>`;
    }

    bodyHtml += `</div>`;

    return `
    <div class="gantt-wrapper" id="ganttWrapper">
        ${summaryHtml}
        ${legendHtml}
        <div class="gantt-scroll-container" id="ganttScrollContainer">
            ${timeAxisHtml}
            ${bodyHtml}
        </div>
    </div>`;
}

// Setup Gantt tooltips (called after DOM is rendered)
function setupGanttTooltips() {
    const bars = document.querySelectorAll('.gantt-bar');
    let tooltip = null;

    bars.forEach(bar => {
        bar.addEventListener('mouseenter', (e) => {
            if (tooltip) tooltip.remove();
            tooltip = document.createElement('div');
            tooltip.className = 'gantt-tooltip';
            tooltip.innerHTML = `
                <div class="gantt-tooltip-title">${escapeHtml(bar.dataset.step)}</div>
                <div class="gantt-tooltip-row"><span class="gantt-tooltip-label">SLA</span><span class="gantt-tooltip-value">${escapeHtml(bar.dataset.sla)} days</span></div>
                <div class="gantt-tooltip-row"><span class="gantt-tooltip-label">Started</span><span class="gantt-tooltip-value">${escapeHtml(bar.dataset.start)}</span></div>
                <div class="gantt-tooltip-row"><span class="gantt-tooltip-label">Ended</span><span class="gantt-tooltip-value">${escapeHtml(bar.dataset.end)}</span></div>
                <div class="gantt-tooltip-row"><span class="gantt-tooltip-label">Actual</span><span class="gantt-tooltip-value">${escapeHtml(bar.dataset.actual)} days</span></div>
                <div class="gantt-tooltip-row"><span class="gantt-tooltip-label">Status</span><span class="gantt-tooltip-value">${escapeHtml(bar.dataset.status)}</span></div>
            `;
            document.body.appendChild(tooltip);
            const rect = bar.getBoundingClientRect();
            tooltip.style.left = Math.min(rect.left, window.innerWidth - 320) + 'px';
            tooltip.style.top = (rect.bottom + 8) + 'px';
        });

        bar.addEventListener('mouseleave', () => {
            if (tooltip) { tooltip.remove(); tooltip = null; }
        });
    });
}

// Auto-scroll Gantt to active step
function scrollGanttToActive() {
    const container = document.getElementById('ganttScrollContainer');
    const activeBar = container?.querySelector('.gantt-bar-active, .gantt-bar-overdue');
    if (container && activeBar) {
        const barLeft = activeBar.offsetLeft;
        const containerWidth = container.clientWidth;
        container.scrollLeft = Math.max(0, barLeft - containerWidth / 3);
    }
}

// Switch between Gantt and vertical timeline views
function switchTimelineView(mode, fileId) {
    timelineViewMode = mode;

    const ganttContainer = document.getElementById('ganttViewContainer');
    const verticalContainer = document.getElementById('verticalViewContainer');
    const toggleBtns = document.querySelectorAll('.timeline-view-toggle .btn-toggle-view');

    if (ganttContainer) ganttContainer.style.display = mode === 'gantt' ? 'block' : 'none';
    if (verticalContainer) verticalContainer.style.display = mode === 'vertical' ? 'block' : 'none';

    // Update active state on toggle buttons
    toggleBtns.forEach((btn, idx) => {
        if ((idx === 0 && mode === 'gantt') || (idx === 1 && mode === 'vertical')) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });

    // Re-initialize Gantt tooltips when switching to Gantt view
    if (mode === 'gantt') {
        setTimeout(() => {
            setupGanttTooltips();
            scrollGanttToActive();
        }, 50);
    }
}

// File detail
async function viewFileDetail(id) {
    try {
        const f = await api(`/api/files/${id}`);
        if (!f) return;
        const contracts = f.status === 'Completed' ? await api(`/api/files/${id}/contracts`) : [];

        $('#detailTitle').innerHTML = `<span class="pr-accent">${escapeHtml(f.pr_number)}</span> &mdash; ${escHtml(f.title)}`;

        const statusDotCls = f.status === 'Completed' ? 'status-dot-completed' : f.status === 'Cancelled' ? 'status-dot-cancelled' : f.is_overdue ? 'status-dot-overdue' : 'status-dot-active';
        const statusLbl = f.status === 'Completed' ? 'Completed' : f.status === 'Cancelled' ? 'Cancelled' : f.is_overdue ? 'Overdue' : 'Active';
        const dateStr = new Date(f.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

        // Determine canAdvanceCurrent up front so sticky bar and timeline share it
        let canAdvanceCurrent = false;
        for (const step of f.steps) {
            const log = f.step_log.find(l => l.step_id === step.id);
            if (log && !log.completed_at && currentUser.role === 'team_leader') {
                canAdvanceCurrent = true;
            }
        }
        const fileReviews = Array.isArray(f.pg5_reviews) ? f.pg5_reviews : [];
        const openFileReviews = fileReviews.filter(r => ['submitted', 'reviewing', 'returned', 'resubmitted', 'escalated'].includes(r.status));

        let html = `
        <div class="file-detail-sticky">
            <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                <span class="pr-number" style="font-size:0.95rem;">${escapeHtml(f.pr_number)}</span>
                <span class="status-indicator" style="padding:3px 8px; border-radius:4px; background:var(--bg-tertiary);">
                    <span class="status-dot ${statusDotCls}"></span>
                    <span>${statusLbl}</span>
                </span>
                <span style="font-size:0.84rem; color:var(--text-secondary);">${escHtml(f.current_step_name) || 'None'}</span>
            </div>
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <button type="button" class="btn btn-sm btn-secondary" onclick="downloadFileOutlookIcs(${f.id})">Add to Outlook (.ics)</button>
                <button type="button" class="btn btn-sm btn-secondary" onclick="downloadFileDossier(${f.id}, 'html')">Download Dossier</button>
                ${canAdvanceCurrent ? `<button type="button" class="btn btn-sm btn-primary" onclick="advanceFile(${f.id})">Advance Step</button>` : ''}
            </div>
        </div>
        <div class="modal-meta-grid">
            <div class="meta-box">
                <span class="meta-label">PR NUMBER</span>
                <span class="meta-value">${escapeHtml(f.pr_number)}</span>
            </div>
            <div class="meta-box">
                <span class="meta-label">PROCESS</span>
                <span class="meta-value">${escapeHtml(f.process_name.replace(/_/g, ' '))}</span>
            </div>
            <div class="meta-box">
                <span class="meta-label">OFFICER</span>
                <span class="meta-value">${escHtml(f.officer_name)}</span>
            </div>
            <div class="meta-box">
                <span class="meta-label">STATUS</span>
                <span class="meta-value">
                    <div class="status-indicator" style="background: rgba(255,255,255,0.05); padding: 4px 8px; border-radius: 4px;">
                        <div class="status-dot ${statusDotCls}"></div>
                        <span>${statusLbl}</span>
                    </div>
                </span>
            </div>
            <div class="meta-box">
                <span class="meta-label">CREATED</span>
                <span class="meta-value">${dateStr}</span>
            </div>
            <div class="meta-box">
                <span class="meta-label">CURRENT STEP</span>
                <span class="meta-value">${escHtml(f.current_step_name) || 'None'}</span>
            </div>
        </div>
        <div class="ux-tabs" id="fileDetailTabs" role="tablist" aria-label="File detail sections">
            <button type="button" class="ux-tab active" role="tab" aria-selected="true" data-fd-tab="overview" onclick="switchFileDetailTab('overview', ${f.id})">Timeline &amp; Notes</button>
            <button type="button" class="ux-tab" role="tab" aria-selected="false" data-fd-tab="compliance" onclick="switchFileDetailTab('compliance', ${f.id})">Compliance &amp; Gates${openFileReviews.length ? `<span class="ux-tab-badge">${openFileReviews.length}</span>` : ''}</button>
            <button type="button" class="ux-tab" role="tab" aria-selected="false" data-fd-tab="vault" onclick="switchFileDetailTab('vault', ${f.id})">Document Vault</button>
            <button type="button" class="ux-tab" role="tab" aria-selected="false" data-fd-tab="bots" onclick="switchFileDetailTab('bots', ${f.id})">Review Bots</button>
            <button type="button" class="ux-tab" role="tab" aria-selected="false" data-fd-tab="bids" onclick="switchFileDetailTab('bids', ${f.id})">Bids &amp; Evaluation</button>
        </div>`;

        // ===== Tab 5: Bids & Evaluation =====
        let bidsTabHtml = '';
        const canManageBids = currentUser.role === 'team_leader' || (currentUser.role === 'officer' && currentUser.id === f.officer_id);
        if (canManageBids || f.status === 'Completed' || f.status === 'Active') {
            let bidActionsHtml = '';
            if (f.can_enter_bids) {
                bidActionsHtml = `
                    <div style="display:flex; gap:8px;">
                        ${canManageBids && currentUser.role === 'team_leader' ? `
                        <button class="btn btn-sm btn-secondary" onclick="openBasisOfSelection(${f.id})">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
                            Selection Config
                        </button>` : ''}
                        ${f.basis_of_selection && canManageBids ? `
                        <button class="btn btn-sm btn-primary" onclick="evaluateBids(${f.id})" style="background:var(--accent); border-color:var(--accent);">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>
                            Evaluate
                        </button>` : ''}
                        ${canManageBids ? `<button class="btn btn-sm btn-secondary" onclick="openAddBid(${f.id})">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                            Add Bid
                        </button>` : ''}
                    </div>`;
            } else {
                bidActionsHtml = `
                    <div style="font-size:0.85rem; color:var(--warning); background:rgba(245, 158, 11, 0.1); padding:6px 12px; border-radius:var(--radius); border:1px solid rgba(245, 158, 11, 0.2);">
                        ⚠️ Bids can only be entered during or after the Solicitation step.
                    </div>`;
            }

            bidsTabHtml = `
            <div style="margin: 8px 0 16px; padding: 20px; border-radius: var(--radius); border: 1px solid var(--border-color); background: var(--bg-tertiary);">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:16px;">
                    <div>
                        <h3 style="margin:0; font-size:1.1rem; color:var(--text-primary); display:flex; align-items:center; gap:8px;">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
                            Bids & Evaluation
                        </h3>
                        ${f.basis_of_selection ? `<div style="font-size:0.85rem; color:var(--text-muted); margin-top:6px;">Selection Method: <strong style="color:var(--text-primary); text-transform:capitalize;">${escapeHtml(f.basis_of_selection.replace(/_/g, ' '))}</strong></div>` : ''}
                    </div>
                    ${bidActionsHtml}
                </div>
                <div id="evaluationResults_${f.id}" style="display:none; margin-bottom: 16px; padding: 16px; background: rgba(59, 130, 246, 0.05); border: 1px solid rgba(59, 130, 246, 0.2); border-radius: var(--radius);"></div>
                <div id="fileBidsList_${f.id}" class="bids-container" style="display:grid; gap:12px;">
                    <div style="color:var(--text-muted); font-size:0.9rem;">Loading bids...</div>
                </div>
            </div>`;
            setTimeout(() => renderBidsForFile(f.id, canManageBids && f.can_enter_bids), 0);
        }

        // ===== Tab 2: Compliance & Gates (PG-5 Reviews + Policy Rulepack) =====
        let complianceTabHtml = `
        <div style="margin: 8px 0 16px; padding: 16px; border-radius: var(--radius); border: 1px solid var(--border-color); background: var(--bg-tertiary);">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:10px;">
                <h3 style="margin:0; font-size:1rem; color:var(--text-primary);">PG-5 Gate Reviews (${fileReviews.length})</h3>
                <button type="button" class="btn btn-sm btn-secondary" onclick="$('#modalFileDetail').classList.remove('open'); navigateTo('teamLeadership');">Open PG-5 Workspace</button>
            </div>
            ${openFileReviews.length > 0 && f.status === 'Active' ? `
                <div style="margin-bottom:12px; padding:10px 12px; border-radius:var(--radius); background:rgba(245, 158, 11, 0.12); border:1px solid rgba(245, 158, 11, 0.35); color:var(--warning); font-size:0.86rem;">
                    ⚠️ This file has ${openFileReviews.length} open/returned PG-5 review gate(s): ${openFileReviews.map(r => `${escapeHtml(r.gate)} (${escapeHtml(r.status)})`).join(', ')}. Review before advancing.
                </div>
            ` : ''}
            ${fileReviews.length > 0 ? fileReviews.map(r => `
                <div style="padding:10px 12px; border:1px solid var(--border-color); border-radius:var(--radius); margin-bottom:8px; background:var(--bg-secondary);">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                        <strong>${escapeHtml(r.gate)}</strong>
                        <span class="badge">${escapeHtml(r.status)}</span>
                    </div>
                    ${r.submission_note ? `<div style="font-size:0.85rem; margin-top:4px; color:var(--text-secondary);"><strong>Submitted:</strong> ${escapeHtml(r.submission_note)}</div>` : ''}
                    ${r.decision_note ? `<div style="font-size:0.85rem; margin-top:4px; color:var(--text-primary);"><strong>Decision:</strong> ${escapeHtml(r.decision_note)}</div>` : ''}
                    <div style="font-size:0.78rem; margin-top:4px; color:var(--text-muted);">Updated ${new Date(r.updated_at).toLocaleDateString()}</div>
                </div>
            `).join('') : '<div style="font-size:0.88rem; color:var(--text-muted);">No PG-5 gate reviews recorded for this file yet.</div>'}
        </div>`;

        if (typeof window.renderPolicyReadinessHtml === 'function') {
            complianceTabHtml += window.renderPolicyReadinessHtml(f.id);
            setTimeout(() => window.loadPolicyReadiness && window.loadPolicyReadiness(f.id), 0);
        }

        // ===== Tab 3: Document Vault (SHA-256) & Audit Dossier =====
        let vaultTabHtml = '';
        if (typeof window.renderVaultSectionHtml === 'function') {
            vaultTabHtml = window.renderVaultSectionHtml(f.id);
            setTimeout(() => window.loadVaultAttachments && window.loadVaultAttachments(f.id), 0);
        }

        // ===== Tab 4: Completeness-Review Bots (Advisory Pre-Screen) =====
        let botsTabHtml = '';
        if (typeof window.renderReviewBotsSectionHtml === 'function') {
            botsTabHtml = window.renderReviewBotsSectionHtml(f.id);
            setTimeout(() => window.loadReviewBotRuns && window.loadReviewBotRuns(f.id), 0);
        }

        // ===== Tab 1 (default active): Timeline & Notes =====
        html += `<div class="ux-tab-panel active" id="fdTabPanel_overview" data-fd-panel="overview">`;

        // Build toggle buttons
        html += `
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:4px;">
            <h3 class="timeline-title" style="margin-bottom:0; border-bottom:none; padding-bottom:0;">Progress Timeline</h3>
            <div class="timeline-view-toggle">
                <button class="btn-toggle-view ${timelineViewMode === 'gantt' ? 'active' : ''}" onclick="switchTimelineView('gantt', ${f.id})">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="3" y1="6" x2="15" y2="6"></line>
                        <line x1="3" y1="12" x2="21" y2="12"></line>
                        <line x1="3" y1="18" x2="12" y2="18"></line>
                    </svg>
                    Project Timeline
                </button>
                <button class="btn-toggle-view ${timelineViewMode === 'vertical' ? 'active' : ''}" onclick="switchTimelineView('vertical', ${f.id})">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="12" y1="5" x2="12" y2="19"></line>
                        <circle cx="12" cy="5" r="2"></circle>
                        <circle cx="12" cy="12" r="2"></circle>
                        <circle cx="12" cy="19" r="2"></circle>
                    </svg>
                    Step Details
                </button>
            </div>
        </div>`;

        // ===== Gantt view =====
        const ganttHtml = renderGanttTimeline(f.steps, f.step_log, f.created_at, f.status, f.is_overdue);
        html += `<div id="ganttViewContainer" style="display:${timelineViewMode === 'gantt' ? 'block' : 'none'};">
            ${ganttHtml}
        </div>`;

        // ===== Vertical timeline view =====
        html += `<div id="verticalViewContainer" style="display:${timelineViewMode === 'vertical' ? 'block' : 'none'};">`;
        html += `<div class="timeline-vertical">`;

        for (const step of f.steps) {
            const log = f.step_log.find(l => l.step_id === step.id);
            let stateCls = 'timeline-pending';
            let dateInfo = '';

            if (log && log.completed_at) {
                stateCls = 'timeline-completed';
                const sDate = new Date(log.started_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                const dDate = new Date(log.completed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                dateInfo = `Started: ${sDate} &nbsp; Done: ${dDate}`;
            } else if (log && !log.completed_at) {
                stateCls = 'timeline-active';
                const sDate = new Date(log.started_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                dateInfo = `Started: ${sDate} &nbsp; <span class="${f.is_overdue ? 'text-danger' : 'text-accent'}">${f.is_overdue ? 'Overdue' : 'In Progress'}</span>`;
            }

            let commentHtml = '';
            if (log) {
                const isTeamLeader = currentUser.role === 'team_leader';
                commentHtml = `
                <div class="timeline-comment-box">
                    <div class="comment-icon">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg> 
                        COMMENT
                    </div>
                    <textarea class="comment-input" placeholder="${isTeamLeader ? 'Add a comment about SLA status...' : 'No comment provided.'}" id="stepComment_${log.id}" ${!isTeamLeader ? 'readonly' : ''}>${escapeHtml(log.comment || '')}</textarea>
                    ${isTeamLeader ? `<button class="btn-save-comment" onclick="saveStepComment(${f.id}, ${log.id})">Save Comment</button>` : ''}
                </div>`;
            }

            html += `
            <div class="timeline-item ${stateCls}">
                <div class="timeline-dot"></div>
                <div class="timeline-content">
                    <div class="timeline-header">
                        <span class="step-name">${escHtml(step.step_name)}</span>
                    </div>
                    <div class="timeline-meta">
                        <span>SLA: ${step.sla_days} days</span>
                        <span>Cumulative: ${step.cum_days} days</span>
                        <span class="timeline-dates">${dateInfo}</span>
                    </div>
                    ${commentHtml}
                </div>
            </div>`;
        }

        html += `</div></div>`; // Close timeline-vertical + verticalViewContainer

        if (canAdvanceCurrent) {
            html += `
            <div class="modal-advance-area">
                <button class="btn btn-primary btn-full" onclick="advanceFile(${f.id})">Advance to Next Step</button>
            </div>`;
        }
        if (currentUser.role === 'team_leader' && f.status === 'Active') {
            html += `
            <div class="modal-advance-area" style="margin-top: 10px;">
                <button class="btn btn-danger btn-full" onclick="cancelFile(${f.id})">Cancel File</button>
            </div>`;
        }

        // Cancellation reason (for cancelled files)
        if (f.status === 'Cancelled' && f.cancellation_reason) {
            html += `
            <div class="modal-advance-area" style="margin-top: 16px; background: rgba(239,68,68,0.08); border: 1px solid rgba(239,68,68,0.2); border-radius: var(--radius); padding: 14px 18px;">
                <div style="font-size:0.75rem; text-transform:uppercase; color: var(--danger); font-weight:600; margin-bottom:6px;">Cancellation Reason</div>
                <div style="color: var(--text-secondary);">${escHtml(f.cancellation_reason)}</div>
            </div>`;
        }

        // Notes section (end of Overview tab) + remaining 4 tabs
        const isLeaderOrOfficer = currentUser.role === 'team_leader' || currentUser.role === 'officer';
        html += `
        <div style="margin-top: 24px;">
            <h3 class="timeline-title">Notes</h3>
            <div style="display:flex; flex-direction:column; gap:10px;">
                <textarea id="fileNotesInput" class="comment-input" style="min-height:90px;" placeholder="Add any notes or comments...">${escHtml(f.notes || '')}</textarea>
                ${isLeaderOrOfficer ? `<button class="btn-save-comment" onclick="saveFileNotes(${f.id})">Save Notes</button>` : ''}
            </div>
        </div>
        </div>
        <div class="ux-tab-panel" id="fdTabPanel_compliance" data-fd-panel="compliance">${complianceTabHtml}</div>
        <div class="ux-tab-panel" id="fdTabPanel_vault" data-fd-panel="vault">${vaultTabHtml}</div>
        <div class="ux-tab-panel" id="fdTabPanel_bots" data-fd-panel="bots">${botsTabHtml}</div>
        <div class="ux-tab-panel" id="fdTabPanel_bids" data-fd-panel="bids">${bidsTabHtml || '<p class="form-hint">No bids available for this file.</p>'}</div>`;

        $('#detailBody').innerHTML = html;
        openModal('modalFileDetail');

        // Post-render: setup Gantt tooltips and scroll
        if (timelineViewMode === 'gantt') {
            setTimeout(() => {
                setupGanttTooltips();
                scrollGanttToActive();
            }, 100);
        }
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function saveFileNotes(fileId) {
    const notes = $('#fileNotesInput').value;
    try {
        await api(`/api/files/${fileId}/notes`, { method: 'POST', body: JSON.stringify({ notes }) });
        showToast('Notes saved');
    } catch (err) { showToast(err.message, 'error'); }
}

async function saveStepComment(fileId, logId) {
    const input = $(`#stepComment_${logId}`);
    try {
        await api(`/api/files/${fileId}/steps/${logId}/comment`, {
            method: 'PUT', body: JSON.stringify({ comment: input.value })
        });
        showToast('Comment saved');
        viewFileDetail(fileId);
    } catch (err) { showToast(err.message, 'error'); }
}

async function advanceFile(id) {
    try {
        await api(`/api/files/${id}/advance`, { method: 'PUT', body: JSON.stringify({}) });
        showToast('File advanced to next step');
        closeModal();
        refreshFilesTable();
    } catch (err) { showToast(err.message, 'error'); }
}

async function cancelFile(id) {
    const reason = prompt("Enter cancellation reason:");
    if (!reason || !reason.trim()) {
        showToast('Cancellation requires a reason', 'info');
        return;
    }
    try {
        await api(`/api/files/${id}/cancel`, { method: 'PUT', body: JSON.stringify({ reason: reason.trim() }) });
        showToast('File cancelled successfully');
        closeModal();
        refreshFilesTable();
        // Since dashboard metrics may have changed
        const activePage = document.querySelector('.page.active');
        const activePageId = activePage ? activePage.id.replace('page', '').toLowerCase() : '';
        if (activePageId === 'dashboard') loadDashboard();
    } catch (err) { showToast(err.message, 'error'); }
}

// Event: filter changes
['filterOfficer', 'filterProcess', 'filterStatus'].forEach(id => {
    $(`#${id}`).addEventListener('change', refreshFilesTable);
});

// Live search on files
$('#searchFiles').addEventListener('input', refreshFilesTable);

// Export files (JWT-authenticated download)
$('#btnExportFiles').addEventListener('click', async () => {
    const params = new URLSearchParams();
    const officer = $('#filterOfficer').value;
    const process = $('#filterProcess').value;
    const status  = $('#filterStatus').value;
    const search  = $('#searchFiles').value;
    if (officer === 'team_me' && currentUser.role === 'team_leader') params.set('team_id', 'me');
    else if (officer && officer !== 'team_me') params.set('officer_id', officer);
    if (process) params.set('process_name', process);
    if (status)  params.set('status', status);
    if (search)  params.set('search', search);
    try {
        const res = await fetch(`/api/files/export?${params}`, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) { showToast('Export failed', 'error'); return; }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `procurement_files_${new Date().toISOString().split('T')[0]}.xlsx`;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        URL.revokeObjectURL(url);
    } catch (err) { showToast(err.message, 'error'); }
});

// New file button
$('#btnNewFile').addEventListener('click', async () => {
    // Populate process select
    const procs = await api('/api/processes');
    const pSel = $('#inputProcess');
    pSel.innerHTML = procs.map(p => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name.replace(/_/g, ' '))}</option>`).join('');

    // Populate officer select
    const officers = await api('/api/officers');
    const oSel = $('#inputOfficer');
    oSel.innerHTML = officers.map(o => `<option value="${o.id}">${escapeHtml(o.name)}${escapeHtml(o.team_name ? ' (' + o.team_name + ')' : '')}</option>`).join('');

    // Populate step select based on process
    async function updateSteps() {
        const pName = pSel.value;
        const steps = procs.find(p => p.name === pName);
        if (pName) {
            const stepsData = await api(`/api/processes/${pName}/steps`);
            const sSel = $('#inputCurrentStep');
            sSel.innerHTML = '<option value="">Step 1 (start from beginning)</option>' +
                stepsData.filter(s => s.step_name !== 'Completed').map(s =>
                    `<option value="${s.step_order}">Step ${s.step_order}: ${escapeHtml(s.step_name)}</option>`
                ).join('');
        }
    }
    pSel.addEventListener('change', updateSteps);
    updateSteps();

    openModal('modalNewFile');
});

// Submit new file
$('#formNewFile').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await api('/api/files', {
            method: 'POST',
            body: JSON.stringify({
                pr_number: $('#inputPR').value,
                title: $('#inputTitle').value,
                process_name: $('#inputProcess').value,
                officer_id: parseInt($('#inputOfficer').value),
                assigned_date: $('#inputAssignedDate').value || undefined,
                current_step_order: $('#inputCurrentStep').value || undefined,
                estimated_value: $('#inputEstimatedValue').value ? parseFloat($('#inputEstimatedValue').value) : undefined
            })
        });
        closeModal();
        e.target.reset();
        showToast('File created');
        refreshFilesTable();
    } catch (err) { showToast(err.message, 'error'); }
});

// ===== Contracts Page =====
let contractFiles = [];
let currentContractFile = null;

async function loadContracts() {
    try {
        // Fetch only completed files for contract management
        const baseUrl = currentUser.role === 'team_leader' && teamLeaderViewScope === 'team'
            ? '/api/files?status=Completed'
            : '/api/files?team_id=me&status=Completed';
        const res = await api(baseUrl);
        if (!res) return;

        contractFiles = (res.data || []).filter(f => f.status === 'Completed');
        renderContractFilesList(contractFiles);
        
        // Clear detail panel if current file is no longer in the list
        if (currentContractFile && !contractFiles.find(f => f.id === currentContractFile.id)) {
            currentContractFile = null;
        }
        
        if (currentContractFile) {
            // Re-select to refresh its info and contracts
            selectContractFile(currentContractFile.id);
        } else {
            $('#contractDetailPanel').innerHTML = `
                <div class="empty-state">
                    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                        <polyline points="14 2 14 8 20 8"></polyline>
                        <line x1="16" y1="13" x2="8" y2="13"></line>
                        <line x1="16" y1="17" x2="8" y2="17"></line>
                        <polyline points="10 9 9 9 8 9"></polyline>
                    </svg>
                    <h3>Select a completed file</h3>
                    <p>Choose a file from the list to manage its contracts.</p>
                </div>
            `;
        }
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function renderContractFilesList(filesToRender) {
    const list = $('#contractFilesList');
    if (filesToRender.length === 0) {
        list.innerHTML = `<div style="padding: 2rem; text-align: center; color: var(--text-muted)">No completed files found.</div>`;
        return;
    }
    
    list.innerHTML = filesToRender.map(f => `
        <div class="list-item ${currentContractFile && currentContractFile.id === f.id ? 'active' : ''}" onclick="selectContractFile(${f.id})">
            <div class="list-item-title">${escapeHtml(f.pr_number)} — ${escHtml(f.title)}</div>
            <div class="list-item-sub">
                Officer: ${escHtml(f.officer_name)} &bull; ${new Date(f.created_at).toLocaleDateString()}
            </div>
        </div>
    `).join('');
}

$('#contractFileSearch').addEventListener('input', (e) => {
    const term = e.target.value.toLowerCase();
    const filtered = contractFiles.filter(f => 
        f.title.toLowerCase().includes(term) ||
        f.pr_number.toLowerCase().includes(term) ||
        (f.officer_name && f.officer_name.toLowerCase().includes(term))
    );
    renderContractFilesList(filtered);
});

async function selectContractFile(id) {
    const file = contractFiles.find(f => f.id === id);
    if (!file) return;
    currentContractFile = file;
    renderContractFilesList(contractFiles); // updates active state
    
    try {
        const contracts = await api(`/api/files/${id}/contracts`);
        const bids = await api(`/api/bids?file_id=${id}`);
        const winningBid = bids.find(b => b.is_winner);
        renderContractDetail(file, contracts || [], winningBid);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function renderContractDetail(file, contracts, winningBid) {
    const panel = $('#contractDetailPanel');
    const isLeader = currentUser.role === 'team_leader';
    
    let html = `
        <div class="card" style="margin-bottom: 24px; box-shadow: var(--shadow-sm);">
            <div class="card-header" style="flex-direction: column; align-items: flex-start; gap: 6px; border-bottom: none; padding-bottom: 8px;">
                <div style="display: flex; align-items: center; justify-content: space-between; width: 100%;">
                    <h2 style="font-size: 1.35rem; font-weight: 700; color: var(--text-primary); margin: 0; letter-spacing: -0.01em;">
                        <span style="color: var(--accent-light); font-family: 'SF Mono', 'Fira Code', monospace; margin-right: 4px;">${escapeHtml(file.pr_number)}</span> &mdash; ${escHtml(file.title)}
                    </h2>
                    <span class="process-tag process-${escapeHtml(file.process_name || 'sole_source')}">${escapeHtml((file.process_name || 'Standard').replace(/_/g, ' ').toUpperCase())}</span>
                </div>
                <div style="font-size: 0.85rem; color: var(--text-muted); display: flex; align-items: center; gap: 12px; margin-top: 4px;">
                    <div style="display: flex; align-items: center; gap: 6px;">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                            <circle cx="12" cy="7" r="4"></circle>
                        </svg>
                        <span style="font-weight: 500;">${escHtml(file.officer_name)}</span>
                    </div>
                </div>
            </div>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
            <h3 style="font-size: 1.15rem; font-weight: 600; color: var(--text-primary); margin: 0; display: flex; align-items: center; gap: 8px;">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--accent-light)" stroke-width="2">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                    <line x1="16" y1="13" x2="8" y2="13"></line>
                    <line x1="16" y1="17" x2="8" y2="17"></line>
                    <polyline points="10 9 9 9 8 9"></polyline>
                </svg>
                Associated Contracts
            </h3>
            ${isLeader ? `<button class="btn btn-sm btn-primary" onclick="document.getElementById('addContractBlock').style.display='block'">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <line x1="12" y1="5" x2="12" y2="19"></line>
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                </svg> Add Contract
            </button>` : ''}
        </div>
        
        ${isLeader ? `
        <div id="addContractBlock" class="card" style="display:none; margin-bottom: 24px; border-color: var(--border-accent); box-shadow: var(--shadow-glow);">
            <div class="card-body">
                <h4 style="margin: 0 0 16px; color: var(--text-primary); font-size: 1.05rem; display: flex; align-items: center; gap: 8px;">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                    </svg>
                    Create New Contract
                </h4>
                ${winningBid ? `
                <div style="padding: 12px; background: rgba(16, 185, 129, 0.1); border-left: 4px solid #10b981; margin-bottom: 16px; border-radius: 4px;">
                    <strong style="color: #10b981; display: block; margin-bottom: 4px;">Winning Bid Selected</strong>
                    <p style="margin: 0; font-size: 0.9rem; color: var(--text-secondary);">
                        Contractor: <strong>${escHtml(winningBid.vendor_name || winningBid.vendor_name_free || 'Unknown')}</strong> 
                        (Amount: $${parseFloat(winningBid.bid_amount || 0).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})})
                    </p>
                </div>
                ` : `
                <div style="padding: 12px; background: rgba(245, 158, 11, 0.1); border-left: 4px solid #f59e0b; margin-bottom: 16px; border-radius: 4px;">
                    <strong style="color: #f59e0b; display: block; margin-bottom: 4px;">No Winning Bid</strong>
                    <p style="margin: 0; font-size: 0.9rem; color: var(--text-secondary);">
                        Warning: There is no winning bid recorded for this procurement file yet.
                    </p>
                </div>
                `}
                <div class="form-group" style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px;">
                    <div style="grid-column: 1 / -1;">
                        <label>Contract Number</label>
                        <input type="text" id="newContractNumber" class="text-input" placeholder="e.g. CON-2026-001" required>
                    </div>
                    <div>
                        <label>Start Date</label>
                        <input type="date" id="newContractStart" class="text-input" required>
                    </div>
                    <div>
                        <label>End Date</label>
                        <input type="date" id="newContractEnd" class="text-input" required>
                    </div>
                    <div>
                        <label>Option Period?</label>
                        <select id="newContractHasOptions" class="text-input" onchange="document.getElementById('optionsCountBlock').style.display = this.value === 'yes' ? 'block' : 'none';" required>
                            <option value="no" selected>No</option>
                            <option value="yes">Yes</option>
                        </select>
                    </div>
                    <div id="optionsCountBlock" style="display: none;">
                        <label>Number of option</label>
                        <input type="number" id="newContractOptionsCount" class="text-input" min="1" placeholder="e.g. 2">
                    </div>
                    <div style="grid-column: 1 / -1;">
                        <label>Contractor name</label>
                        <input type="text" id="newContractContractor" class="text-input" placeholder="e.g. Acme Corp" value="${winningBid ? escHtml(winningBid.vendor_name || winningBid.vendor_name_free || '') : ''}">
                    </div>
                </div>
                <div style="display: flex; gap: 12px; justify-content: flex-end;">
                    <button class="btn btn-sm btn-secondary" onclick="document.getElementById('addContractBlock').style.display='none'">Cancel</button>
                    <button class="btn btn-sm btn-primary" onclick="submitNewContract(${file.id})">Save Contract</button>
                </div>
            </div>
        </div>
        ` : ''}
        
        <div id="contractsList">
    `;
    
    if (contracts.length === 0) {
        html += `
            <div class="empty-state" style="padding: 48px 20px; text-align: center; border: 1px dashed var(--border-color); border-radius: var(--radius); background: rgba(255,255,255,0.01);">
                <div style="width: 56px; height: 56px; border-radius: 50%; background: var(--bg-tertiary); display: flex; align-items: center; justify-content: center; margin: 0 auto 16px; border: 1px solid var(--border-color);">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="1.5">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                        <polyline points="14 2 14 8 20 8"></polyline>
                        <line x1="16" y1="13" x2="8" y2="13"></line>
                        <line x1="16" y1="17" x2="8" y2="17"></line>
                        <polyline points="10 9 9 9 8 9"></polyline>
                    </svg>
                </div>
                <h4 style="color: var(--text-secondary); margin: 0 0 8px; font-size: 1.1rem;">No Contracts Found</h4>
                <p style="color: var(--text-muted); font-size: 0.9rem; margin: 0; max-width: 300px; margin: 0 auto;">This file is completed but no contract segments have been linked yet.</p>
            </div>
        `;
    } else {
        html += `<div style="display: grid; gap: 16px;">`;
        contracts.forEach((c, idx) => {
            const startStr = new Date(c.start_date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
            const effectiveEnd = c.amended_end_date || c.end_date;
            const endStr = new Date(effectiveEnd).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
            const origEnd = c.amended_end_date ? `<span style="text-decoration:line-through; font-size:0.75rem; opacity:0.5; margin-left:8px;" title="Original End Date">${new Date(c.end_date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}</span>` : '';
            const amendedBadge = c.amended_end_date ? `<span class="badge" style="background: rgba(245, 158, 11, 0.15); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.25); margin-left: 10px;">Amended</span>` : '';
            
            html += `
            <div class="card" style="border-left: 3px solid var(--accent); transition: transform 0.2s;">
                <div class="card-body" style="padding: 20px;">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px;">
                        <div style="display: flex; align-items: center;">
                            <div style="width: 36px; height: 36px; border-radius: 8px; background: rgba(114, 57, 234, 0.1); display: flex; justify-content: center; align-items: center; border: 1px solid var(--border-accent); margin-right: 14px; color: var(--accent-light); font-weight: bold; font-size: 1.1rem; box-shadow: 0 2px 8px rgba(114, 57, 234, 0.1);">
                                ${idx + 1}
                            </div>
                            <h4 style="margin: 0; font-size: 1.1rem; color: var(--text-primary); font-weight: 600;">Contract ${c.contract_number ? escapeHtml(c.contract_number) : `Segment #${idx + 1}`}</h4>
                            ${amendedBadge}
                        </div>
                        ${isLeader ? `
                        <button class="btn btn-sm btn-secondary" onclick="document.getElementById('amendBlock_${c.id}').style.display='block'" title="Extend contract end date">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right: 4px;">
                                <path d="M12 20h9"></path>
                                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                            </svg> Amend
                        </button>
                        ` : ''}
                    </div>
                    
                    <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; background: var(--bg-primary); padding: 14px 18px; border-radius: var(--radius-sm); border: 1px solid var(--border-color);">
                        <div>
                            <div style="font-size: 0.72rem; text-transform: uppercase; color: var(--text-muted); font-weight: 600; margin-bottom: 6px; letter-spacing: 0.05em;">Start Date</div>
                            <div style="color: var(--text-primary); font-weight: 500; font-size: 0.95rem;">${startStr}</div>
                        </div>
                        <div>
                            <div style="font-size: 0.72rem; text-transform: uppercase; color: var(--text-muted); font-weight: 600; margin-bottom: 6px; letter-spacing: 0.05em;">End Date</div>
                            <div style="color: var(--text-primary); font-weight: 500; font-size: 0.95rem; display: flex; align-items: center;">
                                ${endStr} ${origEnd}
                            </div>
                        </div>
                        <div>
                            <div style="font-size: 0.72rem; text-transform: uppercase; color: var(--text-muted); font-weight: 600; margin-bottom: 6px; letter-spacing: 0.05em;">Options</div>
                            <div style="color: var(--text-primary); font-weight: 500; font-size: 0.95rem;">
                                ${c.has_options ? `Yes (${c.number_of_options || 0})` : '<span style="color:var(--text-muted)">No</span>'}
                            </div>
                        </div>
                        <div>
                            <div style="font-size: 0.72rem; text-transform: uppercase; color: var(--text-muted); font-weight: 600; margin-bottom: 6px; letter-spacing: 0.05em;">Contractor</div>
                            <div style="color: var(--text-primary); font-weight: 500; font-size: 0.95rem;">
                                ${c.contractor_name ? escapeHtml(c.contractor_name) : '<span style="color:var(--text-muted)">N/A</span>'}
                            </div>
                        </div>
                    </div>
                    
                    ${isLeader ? `
                    <div id="amendBlock_${c.id}" style="display:none; margin-top: 20px; padding-top: 20px; border-top: 1px dashed var(--border-color);">
                        <div class="form-group" style="margin: 0;">
                            <label style="color: var(--text-secondary); margin-bottom: 8px; font-size: 0.85rem;">New End Date</label>
                            <div style="display: flex; gap: 12px; align-items: stretch;">
                                <input type="date" id="amendDate_${c.id}" class="text-input" style="flex: 1; max-width: 220px;" value="${effectiveEnd.split('T')[0]}">
                                <button class="btn btn-primary" onclick="submitAmendContract(${c.id}, ${file.id})">Confirm Date</button>
                                ${(c.has_options && c.number_of_options > 0) ? `<button type="button" class="btn btn-outline" style="border: 1px solid var(--accent); color: var(--accent); background: transparent;" onclick="exerciseOption(${c.id}, ${file.id}, '${effectiveEnd.split('T')[0]}')">Exercise Option (+1 Year)</button>` : ''}
                                <button class="btn btn-secondary" onclick="document.getElementById('amendBlock_${c.id}').style.display='none'">Cancel</button>
                            </div>
                        </div>
                    </div>
                    ` : ''}

                    <!-- PO / Receipts / Invoices sub-panel -->
                    <div style="margin-top: 20px; padding-top: 20px; border-top: 1px dashed var(--border-color);">
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
                            <h5 style="margin:0; font-size:0.92rem; font-weight:600; color:var(--text-secondary); display:flex; align-items:center; gap:6px;">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent-light)" stroke-width="2"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
                                Purchase Orders
                            </h5>
                            <button class="btn btn-sm btn-secondary" onclick="openAddPO(${c.id})">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                                Add PO
                            </button>
                        </div>
                        <div id="poList_${c.id}">
                            <div style="color:var(--text-muted); font-size:0.85rem; padding:8px 0;">Loading POs...</div>
                        </div>
                    </div>
                </div>
            </div>
            `;
            // Load POs async after render
            setTimeout(() => renderPOsForContract(c.id), 0);
        });
        html += `</div>`;
    }
    
    html += `</div>`;
    panel.innerHTML = html;
}

function exerciseOption(contractId, fileId, currentEndDateStr) {
    if (!confirm('Are you sure you want to exercise an option period? This will extend the contract by 1 year and decrement the remaining options.')) return;
    
    const currentDate = new Date(currentEndDateStr);
    currentDate.setFullYear(currentDate.getFullYear() + 1);
    
    const newYear = currentDate.getFullYear();
    const newMonth = String(currentDate.getMonth() + 1).padStart(2, '0');
    const newDay = String(currentDate.getDate()).padStart(2, '0');
    const newDateStr = `${newYear}-${newMonth}-${newDay}`;
    
    api(`/api/files/contracts/${contractId}/amend`, {
        method: 'PUT',
        body: JSON.stringify({ amended_end_date: newDateStr, exercise_option: true })
    }).then(() => {
        showToast('Option exercised successfully');
        selectContractFile(fileId); // Refresh
    }).catch(err => {
        showToast(err.message, 'error');
    });
}

async function submitNewContract(fileId) {
    const contractNumber = $('#newContractNumber').value.trim();
    const start = $('#newContractStart').value;
    const end = $('#newContractEnd').value;
    const hasOptions = $('#newContractHasOptions').value === 'yes';
    const optionsCount = hasOptions ? (parseInt($('#newContractOptionsCount').value) || 0) : 0;
    const contractorName = $('#newContractContractor').value.trim();
    
    if (!contractNumber) { showToast('Contract number is required', 'error'); return; }
    if (!start || !end) { showToast('Start and end dates are required', 'error'); return; }
    
    try {
        await api(`/api/files/${fileId}/contracts`, {
            method: 'POST',
            body: JSON.stringify({ 
                contract_number: contractNumber, 
                start_date: start, 
                end_date: end, 
                has_options: hasOptions,
                number_of_options: optionsCount,
                contractor_name: contractorName
            })
        });
        showToast('Contract added successfully');
        selectContractFile(fileId); // Refresh 
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function submitAmendContract(contractId, fileId) {
    const newEnd = $(`#amendDate_${contractId}`).value;
    if (!newEnd) { showToast('New end date is required', 'error'); return; }
    
    try {
        await api(`/api/files/contracts/${contractId}/amend`, {
            method: 'PUT',
            body: JSON.stringify({ amended_end_date: newEnd })
        });
        showToast('Contract amended successfully');
        selectContractFile(fileId); // Refresh
    } catch (err) {
        showToast(err.message, 'error');
    }
}


async function loadOfficers() {
    try {
        const url = '/api/officers' + (currentUser.role === 'team_leader' && teamLeaderViewScope === 'me' ? '?team_id=me' : '');
        const officers = await api(url);
        if (!officers) return;
        const grid = $('#officersGrid');
        const empty = $('#officersEmpty');

        if (officers.length === 0) {
            grid.innerHTML = '';
            empty.style.display = 'flex';
            return;
        }
        empty.style.display = 'none';

        grid.innerHTML = officers.map(o => {
            const initials = o.name.split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase();
            return `<div class="officer-card">
                <div class="officer-card-header">
                    <div class="officer-avatar">${escapeHtml(initials)}</div>
                    <div class="officer-info">
                        <h3>${escapeHtml(o.name)}</h3>
                        <span class="officer-email">${escapeHtml(o.email)}</span>
                        ${o.team_name ? `<span class="officer-team">${escapeHtml(o.team_name)}</span>` : ''}
                    </div>
                </div>
                <div class="officer-stats">
                    <div class="officer-stat">
                        <span class="officer-stat-value">${o.file_count || 0}</span>
                        <span class="officer-stat-label">Total</span>
                    </div>
                    <div class="officer-stat">
                        <span class="officer-stat-value">${o.active_count || 0}</span>
                        <span class="officer-stat-label">Active</span>
                    </div>
                    <div class="officer-stat">
                        <span class="officer-stat-value">${o.completed_count || 0}</span>
                        <span class="officer-stat-label">Done</span>
                    </div>
                </div>
                <div class="officer-card-actions">
                    <button class="btn btn-sm btn-secondary" onclick="openTransfer(${o.id}, ${escapeHtml(JSON.stringify(o.name))})">Transfer</button>
                    ${parseInt(o.file_count) === 0 && currentUser.role === 'team_leader' ? `<button class="btn btn-sm btn-danger" onclick="deleteOfficer(${o.id})">Remove</button>` : ''}
                </div>
            </div>`;
        }).join('');
    } catch (err) {
        console.error('Officers load error:', err);
    }
}

// New Officer
$('#btnNewOfficer').addEventListener('click', () => openModal('modalNewOfficer'));
$('#formNewOfficer').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await api('/api/officers', {
            method: 'POST',
            body: JSON.stringify({
                name: $('#inputOfficerName').value,
                email: $('#inputOfficerEmail').value
            })
        });
        closeModal();
        e.target.reset();
        showToast('Officer added');
        loadOfficers();
    } catch (err) { showToast(err.message, 'error'); }
});

async function deleteOfficer(id) {
    if (!confirm('Remove this officer?')) return;
    try {
        await api(`/api/officers/${id}`, { method: 'DELETE' });
        showToast('Officer removed');
        loadOfficers();
    } catch (err) { showToast(err.message, 'error'); }
}

// Transfer
async function openTransfer(officerId, officerName) {
    try {
        const response = await api(`/api/officers/${officerId}/transfer-candidates`);
        const files = normalizeFilesResponse(response);
        if (files.length === 0) {
            showToast('No active files to transfer', 'info');
            return;
        }
        const officers = await api('/api/officers');
        const otherOfficers = officers.filter(o => o.id !== officerId);

        if (otherOfficers.length === 0) {
            showToast('No other officers available to transfer to', 'info');
            return;
        }

        const total = files.length;

        // Header info
        $('#transferInfo').innerHTML = `
            <p>Select the files you want to transfer from <strong>${escHtml(officerName)}</strong> and choose the target officer for each.</p>
            <div class="transfer-select-all-bar">
                <label class="transfer-select-all-label">
                    <input type="checkbox" id="chkSelectAll" checked> Select / Deselect All
                </label>
                <span class="transfer-count-hint" id="transferCountHint"><span id="transferSelectedCount">${total}</span> of ${total} files selected</span>
            </div>`;

        const officerOptions = otherOfficers.map(o => `<option value="${o.id}">${escHtml(o.name)}${o.team_name ? ' (' + escHtml(o.team_name) + ')' : ''}</option>`).join('');

        $('#transferFileList').innerHTML = files.map(f => `
            <div class="transfer-file-item" data-file-id="${f.id}">
                <label class="transfer-file-check-label">
                    <input type="checkbox" class="transfer-file-chk" checked>
                    <div class="transfer-file-info">
                        <strong>${escHtml(f.pr_number)}</strong> — ${escHtml(f.title)}
                        <span class="transfer-process-tag">${escapeHtml(f.process_name.replace(/_/g, ' '))}</span>
                    </div>
                </label>
                <select class="select-input transfer-target">
                    ${officerOptions}
                </select>
            </div>
        `).join('');

        // Update button label to reflect selected count
        function updateConfirmBtn() {
            const checked = [...$$('.transfer-file-chk')].filter(c => c.checked).length;
            $('#transferSelectedCount').textContent = checked;
            const btn = $('#btnConfirmTransfer');
            btn.disabled = checked === 0;
            btn.textContent = checked === 0 ? 'Select at Least One File' : `Transfer ${checked} File${checked !== 1 ? 's' : ''}`;
        }

        // Select / Deselect All
        document.getElementById('chkSelectAll').addEventListener('change', function () {
            $$('.transfer-file-chk').forEach(c => c.checked = this.checked);
            updateConfirmBtn();
        });

        // Individual checkbox change
        $('#transferFileList').addEventListener('change', (e) => {
            if (e.target.classList.contains('transfer-file-chk')) {
                const allChecked = [...$$('.transfer-file-chk')].every(c => c.checked);
                const noneChecked = [...$$('.transfer-file-chk')].every(c => !c.checked);
                const selectAllChk = document.getElementById('chkSelectAll');
                selectAllChk.indeterminate = !allChecked && !noneChecked;
                selectAllChk.checked = allChecked;
                updateConfirmBtn();
            }
        });

        updateConfirmBtn();
        $('#transferOverlay').classList.add('active');

        // Confirm transfer
        $('#btnConfirmTransfer').onclick = async () => {
            const transfers = [...$$('.transfer-file-item')]
                .filter(item => item.querySelector('.transfer-file-chk').checked)
                .map(item => ({
                    file_id: parseInt(item.dataset.fileId),
                    to_officer_id: parseInt(item.querySelector('.transfer-target').value)
                }));

            if (transfers.length === 0) {
                showToast('Please select at least one file to transfer', 'info');
                return;
            }

            try {
                const result = await api(`/api/officers/${officerId}/transfer`, {
                    method: 'PUT', body: JSON.stringify({ transfers })
                });
                $('#transferOverlay').classList.remove('active');
                showToast(`${result.transferred_count} file${result.transferred_count !== 1 ? 's' : ''} transferred successfully`);
                loadOfficers();
            } catch (err) { showToast(err.message, 'error'); }
        };
    } catch (err) { showToast(err.message, 'error'); }
}

$('#btnCloseTransfer').addEventListener('click', () => $('#transferOverlay').classList.remove('active'));
$('#btnCancelTransfer').addEventListener('click', () => $('#transferOverlay').classList.remove('active'));

// ===== Notifications =====
async function loadNotifications() {
    try {
        const notifs = await api('/api/notifications');
        if (!notifs) return;
        const list = $('#notificationsList');
        const empty = $('#notifsEmpty');
        const summary = $('#notifSummaryText');

        if (notifs.length === 0) {
            list.innerHTML = '';
            empty.style.display = 'flex';
            if (summary) summary.textContent = 'All clear! No active alerts.';
            return;
        }
        empty.style.display = 'none';

        const unreadCount = notifs.filter(n => !n.is_read).length;
        if (summary) {
            summary.textContent = unreadCount > 0
                ? `You have ${unreadCount} unread alert${unreadCount === 1 ? '' : 's'}.`
                : 'All alerts caught up.';
        }

        list.innerHTML = notifs.map(n => {
            const isUnread = !n.is_read;
            const isOverdue = n.message.toLowerCase().includes('overdue');
            const statusClass = isOverdue ? 'notif-status-warning' : 'notif-status-info';
            const icon = isOverdue
                ? `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`
                : `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`;

            return `
            <div class="notif-card ${isUnread ? 'unread' : ''} ${statusClass}" onclick="markRead(${n.id}, this)">
                <div class="notif-icon-wrap">
                    ${icon}
                </div>
                <div class="notif-details">
                    <div class="notif-message">${escHtml(n.message)}</div>
                    <div class="notif-meta">
                        <div class="notif-time">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                            ${timeAgo(n.created_at)}
                        </div>
                        ${isUnread ? '<div class="unread-dot"></div>' : ''}
                    </div>
                </div>
            </div>
        `;
        }).join('');

        updateNotifBadge();
    } catch (err) {
        console.error('Notifications load error:', err);
    }
}

async function markRead(id, el) {
    try {
        await api(`/api/notifications/${id}/read`, { method: 'PUT' });
        el.classList.remove('unread');
        updateNotifBadge();
    } catch { }
}

$('#btnReadAll').addEventListener('click', async () => {
    try {
        await api('/api/notifications/read-all', { method: 'PUT' });
        showToast('All marked as read');
        loadNotifications();
    } catch (err) { showToast(err.message, 'error'); }
});

// ===== Admin Panel =====
let adminUsers = [];
let adminTeams = [];

async function loadAdmin() {
    await loadAdminUsers();
    await loadAdminTeams();
    await loadAdminProcesses();

    // Populate team filter
    const sel = $('#adminFilterTeam');
    sel.innerHTML = '<option value="">All Teams</option>' +
        adminTeams.map(t => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
}

async function loadAdminUsers() {
    try {
        adminUsers = await api('/api/admin/users') || [];
        renderAdminUsers();
    } catch (err) { console.error('Admin users error:', err); }
}

function renderAdminUsers() {
    const roleFilter = $('#adminFilterRole').value;
    const teamFilter = $('#adminFilterTeam').value;
    let filtered = adminUsers;
    if (roleFilter) filtered = filtered.filter(u => u.role === roleFilter);
    if (teamFilter) filtered = filtered.filter(u => String(u.team_id) === teamFilter);

    const tbody = $('#usersBody');
    tbody.innerHTML = filtered.map(u => {
        const roleLbl = { admin: 'Admin', team_leader: 'Team Leader', officer: 'Officer' }[u.role] || u.role;
        const statusCls = u.is_active ? 'badge-active' : 'badge-inactive';
        const statusLbl = u.is_active ? 'Active' : 'Inactive';
        return `<tr>
            <td><strong>${escapeHtml(u.display_name)}</strong></td>
            <td>${escapeHtml(u.email)}</td>
            <td><span class="badge badge-role-${escapeHtml(u.role)}">${escapeHtml(roleLbl)}</span></td>
            <td>${escapeHtml(u.team_name || '—')}</td>
            <td>${u.file_count || 0} (${u.active_count || 0} active)</td>
            <td><span class="badge ${statusCls}">${statusLbl}</span></td>
            <td>
                ${u.role !== 'admin' ? `<button class="btn-icon" title="Edit" onclick="editUser(${u.id})">✏️</button>` : ''}
                ${u.role !== 'admin' ? `<button class="btn-icon" title="Reset password" onclick="resetUserPassword(${u.id})">🔑</button>` : ''}
                ${u.role !== 'admin' && u.is_active ? `<button class="btn-icon" title="Deactivate" onclick="deactivateUser(${u.id})">🚫</button>` : ''}
                ${u.role !== 'admin' && !u.is_active ? `<button class="btn-icon" title="Activate" onclick="activateUser(${u.id})">✅</button>` : ''}
            </td>
        </tr>`;
    }).join('');
}

$('#adminFilterRole').addEventListener('change', renderAdminUsers);
$('#adminFilterTeam').addEventListener('change', renderAdminUsers);

// Admin tabs
$$('.admin-tab').forEach(tab => {
    tab.addEventListener('click', () => {
        $$('.admin-tab').forEach(t => t.classList.remove('active'));
        $$('.admin-tab-content').forEach(c => c.classList.remove('active'));
        tab.classList.add('active');
        $(`#adminTab${tab.dataset.adminTab.charAt(0).toUpperCase() + tab.dataset.adminTab.slice(1)}`).classList.add('active');
        // Auto-load settings or logs when the tab is activated
        if (tab.dataset.adminTab === 'email') loadEmailSettings();
        if (tab.dataset.adminTab === 'audit') loadAuditLogs();
    });
});

// ========================================
// Audit Logs Functions
// ========================================

let auditPage = 1;
const auditPageLimit = 50;

async function loadAuditLogs(page = 1) {
    auditPage = page;
    try {
        const data = await api(`/api/admin/audit-logs?page=${auditPage}&limit=${auditPageLimit}`);
        if (!data) return;
        
        const tbody = $('#auditTableBody');
        const empty = $('#auditEmpty');
        
        if (data.data.length === 0) {
            tbody.innerHTML = '';
            empty.style.display = 'block';
        } else {
            empty.style.display = 'none';
            tbody.innerHTML = data.data.map(log => {
                const dateStr = new Date(log.created_at).toLocaleString();
                const userName = log.user_name ? `${escHtml(log.user_name)} (${escHtml(log.user_email)})` : 'System / Unknown';
                const actionBadge = `<span class="badge" style="background:var(--bg-secondary); color:var(--text);">${escHtml(log.action)}</span>`;
                
                let detailsHtml = '';
                if (log.old_value || log.new_value) {
                    const params = `${escapeHtml(JSON.stringify(log.old_value || null))}, ${escapeHtml(JSON.stringify(log.new_value || null))}`;
                    detailsHtml = `<button class="btn btn-sm" onclick='viewAuditDetails(${params})'>View Details</button>`;
                }

                return `<tr>
                    <td style="white-space: nowrap; font-size: 0.85rem; color:var(--text-muted);">${dateStr}</td>
                    <td>${userName}</td>
                    <td>${actionBadge}</td>
                    <td><strong>${escHtml(log.entity_type)}</strong></td>
                    <td>${log.entity_id || '-'}</td>
                    <td>${detailsHtml}</td>
                </tr>`;
            }).join('');
        }

        const totalPages = Math.ceil(data.total / data.limit) || 1;
        $('#auditPageInfo').textContent = `Page ${data.page} of ${totalPages} (Total logs: ${data.total})`;
        
        $('#btnAuditPrev').disabled = (data.page <= 1);
        $('#btnAuditNext').disabled = (data.page >= totalPages);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

if ($('#btnRefreshAudit')) $('#btnRefreshAudit').addEventListener('click', () => loadAuditLogs(1));
if ($('#btnAuditPrev')) $('#btnAuditPrev').addEventListener('click', () => loadAuditLogs(auditPage - 1));
if ($('#btnAuditNext')) $('#btnAuditNext').addEventListener('click', () => loadAuditLogs(auditPage + 1));

window.viewAuditDetails = function(oldVal, newVal) {
    let msg = '';
    if (oldVal) msg += '--- OLD VALUE ---\n' + JSON.stringify(oldVal, null, 2) + '\n\n';
    if (newVal) msg += '--- NEW VALUE ---\n' + JSON.stringify(newVal, null, 2);
    if (!msg) msg = 'No details available for this log entry.';
    alert('Audit Details:\n\n' + msg);
};

// ========================================
// Email Settings Functions
// ========================================

async function loadEmailSettings() {
    try {
        const settings = await api('/api/admin/email-settings');
        if (!settings) return;
        const el = (id) => $(id);
        el('#inputSmtpName').value = settings.smtp_server_name || '';
        el('#inputSmtpHost').value = settings.smtp_host || '';
        el('#inputSmtpPort').value = settings.smtp_port || '';
        el('#inputSmtpUsername').value = settings.smtp_username || '';
        el('#inputSmtpPassword').value = settings.smtp_password || '';
        el('#inputSmtpTls').checked = settings.smtp_ignore_tls === 'true';
        el('#inputSmtpSender').value = settings.smtp_sender || '';
    } catch (err) {
        console.error('Failed to load email settings:', err);
    }
}

$('#formEmailSettings').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#btnSaveEmail');
    const origText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-sm"></span> Saving...';

    try {
        const payload = {
            smtp_server_name: $('#inputSmtpName').value.trim(),
            smtp_host: $('#inputSmtpHost').value.trim(),
            smtp_port: $('#inputSmtpPort').value.trim(),
            smtp_username: $('#inputSmtpUsername').value.trim(),
            smtp_password: $('#inputSmtpPassword').value,
            smtp_ignore_tls: String($('#inputSmtpTls').checked),
            smtp_sender: $('#inputSmtpSender').value.trim()
        };

        const res = await api('/api/admin/email-settings', { method: 'PUT', body: JSON.stringify(payload) });
        if (res && res.success) {
            showToast('Email settings saved successfully!', 'success');
            loadEmailSettings(); // Reload to get masked password
        }
    } catch (err) {
        showToast('Failed to save email settings: ' + err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = origText;
    }
});

$('#btnTestEmail').addEventListener('click', async () => {
    const btn = $('#btnTestEmail');
    const origText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-sm"></span> Sending...';

    try {
        const res = await api('/api/admin/email-settings/test', { method: 'POST', body: JSON.stringify({}) });
        if (res && res.success) {
            showToast(res.message || 'Test email sent!', 'success');
        }
    } catch (err) {
        showToast('Test email failed: ' + (err.message || 'Check your SMTP settings'), 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = origText;
    }
});

// Create User
$('#btnNewUser').addEventListener('click', async () => {
    $('#modalUserTitle').textContent = 'Create User';
    $('#btnUserSubmit').textContent = 'Create User';
    $('#editUserId').value = '';
    $('#formUser').reset();
    $('#userPasswordGroup').style.display = '';

    // Populate teams
    const teams = await api('/api/admin/teams') || [];
    $('#inputUserTeam').innerHTML = '<option value="">No team</option>' +
        teams.map(t => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');

    openModal('modalUser');
});

async function editUser(id) {
    const user = adminUsers.find(u => u.id === id);
    if (!user) return;

    $('#modalUserTitle').textContent = 'Edit User';
    $('#btnUserSubmit').textContent = 'Save Changes';
    $('#editUserId').value = id;
    $('#inputUserName').value = user.display_name;
    $('#inputUserEmail').value = user.email;
    $('#inputUserRole').value = user.role;
    $('#userPasswordGroup').style.display = 'none';

    const teams = await api('/api/admin/teams') || [];
    $('#inputUserTeam').innerHTML = '<option value="">No team</option>' +
        teams.map(t => `<option value="${t.id}" ${t.id === user.team_id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('');

    openModal('modalUser');
}

$('#formUser').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = $('#editUserId').value;
    const data = {
        email: $('#inputUserEmail').value,
        display_name: $('#inputUserName').value,
        role: $('#inputUserRole').value,
        team_id: $('#inputUserTeam').value ? parseInt($('#inputUserTeam').value) : null
    };
    if (!editId) {
        const pwd = $('#inputUserPassword').value;
        if (pwd) data.password = pwd;
    }

    try {
        if (editId) {
            await api(`/api/admin/users/${editId}`, { method: 'PUT', body: JSON.stringify(data) });
            showToast('User updated');
        } else {
            await api('/api/admin/users', { method: 'POST', body: JSON.stringify(data) });
            showToast('User created');
        }
        closeModal();
        loadAdminUsers();
    } catch (err) { showToast(err.message, 'error'); }
});

function resetUserPassword(id, name) {
    if (name === undefined) name = adminUsers.find(user => user.id === id)?.display_name || '';
    $('#resetUserId').value = id;
    $('#resetUserName').textContent = name;
    $('#formResetPassword').reset();
    openModal('modalResetPassword');
}

$('#formResetPassword').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('#resetUserId').value;
    try {
        await api(`/api/admin/users/${id}/reset-password`, {
            method: 'PUT',
            body: JSON.stringify({ password: $('#inputResetPassword').value })
        });
        closeModal();
        showToast('Password reset');
    } catch (err) { showToast(err.message, 'error'); }
});

async function deactivateUser(id) {
    if (!confirm('Deactivate this user?')) return;
    try {
        await api(`/api/admin/users/${id}`, { method: 'DELETE' });
        showToast('User deactivated');
        loadAdminUsers();
    } catch (err) { showToast(err.message, 'error'); }
}

async function activateUser(id) {
    try {
        await api(`/api/admin/users/${id}/activate`, { method: 'PUT', body: JSON.stringify({}) });
        showToast('User activated');
        loadAdminUsers();
    } catch (err) { showToast(err.message, 'error'); }
}

// ===== Teams =====
async function loadAdminTeams() {
    try {
        adminTeams = await api('/api/admin/teams') || [];
        const grid = $('#teamsGrid');
        const empty = $('#teamsEmpty');

        if (adminTeams.length === 0) {
            grid.innerHTML = '';
            empty.style.display = 'flex';
            return;
        }
        empty.style.display = 'none';

        grid.innerHTML = adminTeams.map(t => `
            <div class="officer-card team-card">
                <div class="officer-card-header">
                    <div class="officer-avatar team-avatar">🏢</div>
                    <div class="officer-info">
                        <h3>${escapeHtml(t.name)}</h3>
                        <span class="officer-email">Created ${new Date(t.created_at).toLocaleDateString()}</span>
                    </div>
                </div>
                <div class="officer-stats">
                    <div class="officer-stat">
                        <span class="officer-stat-value">${t.member_count || 0}</span>
                        <span class="officer-stat-label">Members</span>
                    </div>
                    <div class="officer-stat">
                        <span class="officer-stat-value">${t.leader_count || 0}</span>
                        <span class="officer-stat-label">Leaders</span>
                    </div>
                    <div class="officer-stat">
                        <span class="officer-stat-value">${t.officer_count || 0}</span>
                        <span class="officer-stat-label">Officers</span>
                    </div>
                </div>
                <div class="officer-card-actions">
                    <button class="btn btn-sm btn-secondary" onclick="editTeam(${t.id}, ${escapeHtml(JSON.stringify(t.name))})">Edit</button>
                    ${parseInt(t.member_count) === 0 ? `<button class="btn btn-sm btn-danger" onclick="deleteTeam(${t.id})">Delete</button>` : ''}
                </div>
            </div>
        `).join('');
    } catch (err) { console.error('Teams load error:', err); }
}

$('#btnNewTeam').addEventListener('click', () => {
    $('#modalTeamTitle').textContent = 'Create Team';
    $('#btnTeamSubmit').textContent = 'Create Team';
    $('#editTeamId').value = '';
    $('#formTeam').reset();
    openModal('modalTeam');
});

function editTeam(id, name) {
    $('#modalTeamTitle').textContent = 'Edit Team';
    $('#btnTeamSubmit').textContent = 'Save Changes';
    $('#editTeamId').value = id;
    $('#inputTeamName').value = name;
    openModal('modalTeam');
}

$('#formTeam').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = $('#editTeamId').value;
    const body = { name: $('#inputTeamName').value };
    try {
        if (editId) {
            await api(`/api/admin/teams/${editId}`, { method: 'PUT', body: JSON.stringify(body) });
            showToast('Team updated');
        } else {
            await api('/api/admin/teams', { method: 'POST', body: JSON.stringify(body) });
            showToast('Team created');
        }
        closeModal();
        loadAdminTeams();
    } catch (err) { showToast(err.message, 'error'); }
});

async function deleteTeam(id) {
    if (!confirm('Delete this team?')) return;
    try {
        await api(`/api/admin/teams/${id}`, { method: 'DELETE' });
        showToast('Team deleted');
        loadAdminTeams();
    } catch (err) { showToast(err.message, 'error'); }
}

// ===== Admin Processes =====
let adminProcesses = [];
let editProcessStepsData = [];

async function loadAdminProcesses() {
    try {
        adminProcesses = await api('/api/admin/processes') || [];
        const tbody = $('#processesBody');
        tbody.innerHTML = adminProcesses.map(p => `
            <tr>
                <td><strong>${escapeHtml(p.name)}</strong></td>
                <td>${p.step_count}</td>
                <td>${p.total_sla_days} days</td>
                <td>
                    <button class="btn btn-sm btn-secondary" onclick="openProcessStepsModal(${escapeHtml(JSON.stringify(p.name))})">Edit Steps</button>
                    <button class="btn btn-sm btn-danger" onclick="deleteProcess(${escapeHtml(JSON.stringify(p.name))})">Delete</button>
                </td>
            </tr>
        `).join('') || `<tr><td colspan="4" class="text-center text-muted" style="padding: 1rem;">No processes found.</td></tr>`;
    } catch (err) { console.error('Processes load error:', err); }
}

$('#btnNewProcess').addEventListener('click', async () => {
    const name = prompt('Enter new process name:');
    if (!name || !name.trim()) return;
    try {
        await api('/api/admin/processes', { method: 'POST', body: JSON.stringify({ name }) });
        showToast('Process created');
        loadAdminProcesses();
    } catch (err) { showToast(err.message, 'error'); }
});

window.deleteProcess = async function (name) {
    if (!confirm(`Are you sure you want to delete the process "${name}"? This will fail if files are using it.`)) return;
    try {
        await api(`/api/admin/processes/${name}`, { method: 'DELETE' });
        showToast('Process deleted');
        loadAdminProcesses();
    } catch (err) { showToast(err.message, 'error'); }
};

// Modal Steps Logic
window.openProcessStepsModal = async function (name) {
    $('#modalProcessTitle').textContent = `Edit Steps: ${name}`;
    $('#editProcessName').value = name;
    try {
        const steps = await api(`/api/admin/processes/${name}/steps`) || [];
        editProcessStepsData = steps.map(s => ({
            id: s.id,
            step_name: s.step_name,
            sla_days: s.sla_days,
            step_order: s.step_order
        }));
        renderProcessStepsList();
        openModal('modalProcessSteps');
    } catch (err) { showToast(err.message, 'error'); }
};

function renderProcessStepsList() {
    const container = $('#processStepsList');
    container.innerHTML = editProcessStepsData.map((step, index) => `
        <div class="step-edit-row" data-index="${index}">
            <div class="step-edit-drag" title="Drag handles (up/down array visually)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="8" x2="20" y2="8"></line><line x1="4" y1="16" x2="20" y2="16"></line></svg>
            </div>
            <div class="step-edit-order">${index + 1}.</div>
            <input type="text" class="text-input step-edit-input" value="${escapeHtml(step.step_name)}" placeholder="Step Name" onchange="updateStepData(${index}, 'step_name', this.value)">
            <input type="number" class="text-input step-edit-sla" value="${step.sla_days}" min="0" title="SLA Days" onchange="updateStepData(${index}, 'sla_days', this.value)">
            <span class="text-muted" style="font-size:0.8rem;">days</span>
            
            <div style="margin-left:auto; display:flex; gap:4px;">
                <button class="btn-step-action" onclick="moveStep(${index}, -1)" ${index === 0 ? 'disabled style="opacity:0.3"' : ''} title="Move Up">▲</button>
                <button class="btn-step-action" onclick="moveStep(${index}, 1)" ${index === editProcessStepsData.length - 1 ? 'disabled style="opacity:0.3"' : ''} title="Move Down">▼</button>
                <button class="btn-step-action danger" onclick="removeStep(${index})" title="Remove Step">✖</button>
            </div>
        </div>
    `).join('') || `<div class="text-center text-muted" style="padding: 20px;">No steps defined yet. Minimum 1 required.</div>`;
}

window.updateStepData = function (index, field, value) {
    if (field === 'sla_days') value = parseInt(value) || 0;
    editProcessStepsData[index][field] = value;
};

window.moveStep = function (index, dir) {
    const newIdx = index + dir;
    if (newIdx < 0 || newIdx >= editProcessStepsData.length) return;
    const temp = editProcessStepsData[index];
    editProcessStepsData[index] = editProcessStepsData[newIdx];
    editProcessStepsData[newIdx] = temp;
    renderProcessStepsList();
};

window.removeStep = function (index) {
    editProcessStepsData.splice(index, 1);
    renderProcessStepsList();
};

$('#btnAddProcessStep').addEventListener('click', () => {
    editProcessStepsData.push({
        id: null,
        step_name: '',
        sla_days: 0,
        step_order: editProcessStepsData.length + 1
    });
    renderProcessStepsList();
});

$('#btnSaveProcessSteps').addEventListener('click', async () => {
    const processName = $('#editProcessName').value;

    const invalid = editProcessStepsData.find(s => !s.step_name.trim());
    if (invalid) return showToast('All steps must have a name', 'error');
    if (editProcessStepsData.length === 0) return showToast('Must have at least one step', 'error');

    try {
        await api(`/api/admin/processes/${processName}/steps`, {
            method: 'PUT',
            body: JSON.stringify({ steps: editProcessStepsData })
        });
        showToast('Process steps updated!');
        closeModal();
        loadAdminProcesses();
    } catch (err) { showToast(err.message, 'error'); }
});

// ===== Triage =====
function triageStatusBadge(status) {
    const cls = {
        'Triaged': 'badge-triaged',
        'Missing Document(s)': 'badge-missing-docs',
        'Assigned': 'badge-assigned',
        'Awarded': 'badge-awarded',
        'Cancelled': 'badge-cancelled'
    }[status] || 'badge-active';
    return `<span class="badge ${cls}">${status}</span>`;
}

function formatCurrency(val) {
    if (!val && val !== 0) return '—';
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'CAD' }).format(val);
}

function renderTriageProgress(triageFile) {
    if (!triageFile.file_id) return '<span class="text-muted">Not assigned</span>';

    const total = Number(triageFile.total_steps || 0);
    const current = Number(triageFile.current_step_order || 0);
    const completed = triageFile.file_status === 'Completed';
    const percentage = completed ? 100 : (total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0);
    const label = completed ? 'Completed' : (triageFile.current_step_name || 'Awaiting progression');

    return `<div class="step-cell">
        <div class="step-name">${escHtml(label)}</div>
        <div class="step-progress-wrapper"><div class="step-progress-bar" style="width:${percentage}%"></div></div>
        <div class="step-count">${completed ? total : current} of ${total} steps</div>
    </div>`;
}

function renderTriageFileProgress(progress) {
    const logs = new Map((progress.step_log || []).map(log => [log.step_id, log]));
    const currentStep = (progress.steps || []).find(step => step.step_order === progress.current_step_order);
    let html = `<h3 class="timeline-title" style="margin-top:24px;">File Progression</h3>
        <div class="modal-meta-grid">
            <div class="meta-box"><span class="meta-label">PROCESS</span><span class="meta-value">${escHtml((progress.process_name || '').replace(/_/g, ' '))}</span></div>
            <div class="meta-box"><span class="meta-label">CURRENT STEP</span><span class="meta-value">${escHtml(progress.current_step_name || progress.file_status || '—')}</span></div>
            <div class="meta-box"><span class="meta-label">OFFICER</span><span class="meta-value">${escHtml(progress.assigned_officer_name || '—')}</span></div>
            <div class="meta-box"><span class="meta-label">FILE STATUS</span><span class="meta-value">${triageStatusBadge(progress.file_status)}</span></div>
        </div>
        <div class="timeline-vertical">`;

    for (const step of progress.steps || []) {
        const log = logs.get(step.id);
        let stateClass = 'timeline-pending';
        let dateInfo = 'Upcoming';
        if (log?.completed_at) {
            stateClass = 'timeline-completed';
            dateInfo = `Completed ${new Date(log.completed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
        } else if (step.id === currentStep?.id) {
            stateClass = 'timeline-active';
            dateInfo = log?.started_at
                ? `Started ${new Date(log.started_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`
                : 'Current step';
        }
        html += `<div class="timeline-item ${stateClass}">
            <div class="timeline-marker"><div class="timeline-dot"></div></div>
            <div class="timeline-content"><div class="timeline-step-name">${escHtml(step.step_name)}</div><div class="timeline-date">${dateInfo}</div></div>
        </div>`;
    }

    html += `</div><button class="btn btn-secondary btn-full" style="margin-top:14px;" onclick="closeModal(); viewFileDetail(${progress.file_id});">Open Full File</button>`;
    return html;
}

async function loadTriage() {
    try {
        // Load stats
        const stats = await api('/api/triage/stats');
        if (stats) {
            $('#triageStatTriaged').textContent = stats.triaged || 0;
            $('#triageStatMissing').textContent = stats.missing_docs || 0;
            $('#triageStatAssigned').textContent = stats.assigned || 0;
            $('#triageStatAwarded').textContent = stats.awarded || 0;
            $('#triageStatCancelled').textContent = stats.cancelled || 0;
        }
        await refreshTriageTable();
    } catch (err) {
        console.error('Triage load error:', err);
    }
}

async function refreshTriageTable() {
    const params = new URLSearchParams();
    const status = $('#filterTriageStatus').value;
    if (status) params.set('status', status);

    const res = await api(`/api/triage?${params}`);
    if (!res) return;
    const items = res.data || [];

    const tbody = $('#triageBody');
    const empty = $('#triageEmpty');
    if (items.length === 0) {
        tbody.innerHTML = '';
        empty.style.display = 'flex';
        return;
    }
    empty.style.display = 'none';

    tbody.innerHTML = items.map(t => {
        const dateStr = new Date(t.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const canAssign = t.status === 'Triaged';
        const canManage = t.status === 'Triaged' || t.status === 'Missing Document(s)';

        return `<tr>
            <td><span class="pr-number">${escHtml(t.pr_number)}</span></td>
            <td><div class="file-title-cell">${escHtml(t.title)}</div></td>
            <td>${escHtml(t.business_owner)}</td>
            <td>${formatCurrency(t.estimated_value)}</td>
            <td>${escHtml(t.team_name || '—')}</td>
            <td>${triageStatusBadge(t.status)}</td>
            <td>${renderTriageProgress(t)}</td>
            <td>
                <div class="date-cell">
                    <div class="date-main">${dateStr}</div>
                    <div class="date-sub">${timeAgo(t.created_at)}</div>
                </div>
            </td>
            <td>
                <div class="btn-action-group">
                    <button class="btn-action btn-view" onclick="viewTriageDetail(${t.id})">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                        View
                    </button>
                    ${canAssign ? `<button class="btn-action btn-advance" onclick="openAssignTriage(${t.id})">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><line x1="19" y1="8" x2="19" y2="14"></line><line x1="22" y1="11" x2="16" y2="11"></line></svg>
                        Assign
                    </button>` : ''}
                    ${canManage ? `<button class="btn-action btn-view" onclick="openMissingDocs(${t.id})" style="color: var(--warning)">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><line x1="9" y1="15" x2="15" y2="15"></line></svg>
                        Docs
                    </button>` : ''}
                </div>
            </td>
        </tr>`;
    }).join('');
}

$('#filterTriageStatus').addEventListener('change', refreshTriageTable);

// Live search on triage
$('#searchTriage').addEventListener('input', () => {
    const searchTerm = $('#searchTriage').value;
    const params = new URLSearchParams();
    const status = $('#filterTriageStatus').value;
    if (status) params.set('status', status);
    if (searchTerm) params.set('search', searchTerm);
    // Reload with search param
    api(`/api/triage?${params}`).then(res => {
        if (!res) return;
        const items = res.data || [];
        const tbody = $('#triageBody');
        const empty = $('#triageEmpty');
        if (items.length === 0) {
            tbody.innerHTML = '';
            empty.style.display = 'flex';
            return;
        }
        empty.style.display = 'none';
        tbody.innerHTML = items.map(t => {
            const dateStr = new Date(t.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
            const canAssign = t.status === 'Triaged';
            const canManage = t.status === 'Triaged' || t.status === 'Missing Document(s)';
            return `<tr>
                <td><span class="pr-number">${escHtml(t.pr_number)}</span></td>
                <td><div class="file-title-cell">${escHtml(t.title)}</div></td>
                <td>${escHtml(t.business_owner)}</td>
                <td>${formatCurrency(t.estimated_value)}</td>
                <td>${escHtml(t.team_name || '—')}</td>
                <td>${triageStatusBadge(t.status)}</td>
                <td>${renderTriageProgress(t)}</td>
                <td>
                    <div class="date-cell">
                        <div class="date-main">${dateStr}</div>
                        <div class="date-sub">${timeAgo(t.created_at)}</div>
                    </div>
                </td>
                <td>
                    <div class="btn-action-group">
                        <button class="btn-action btn-view" onclick="viewTriageDetail(${t.id})">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                            View
                        </button>
                        ${canAssign ? `<button class="btn-action btn-advance" onclick="openAssignTriage(${t.id})">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><line x1="19" y1="8" x2="19" y2="14"></line><line x1="22" y1="11" x2="16" y2="11"></line></svg>
                            Assign
                        </button>` : ''}
                        ${canManage ? `<button class="btn-action btn-view" onclick="openMissingDocs(${t.id})" style="color: var(--warning)">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><line x1="9" y1="15" x2="15" y2="15"></line></svg>
                            Docs
                        </button>` : ''}
                    </div>
                </td>
            </tr>`;
        }).join('');
    }).catch(err => console.error('Triage search error:', err));
});

// Export triage (JWT-authenticated download)
$('#btnExportTriage').addEventListener('click', async () => {
    const params = new URLSearchParams();
    const status = $('#filterTriageStatus').value;
    const search = $('#searchTriage').value;
    if (status) params.set('status', status);
    if (search) params.set('search', search);
    try {
        const res = await fetch(`/api/triage/export?${params}`, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) { showToast('Export failed', 'error'); return; }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `triage_files_${new Date().toISOString().split('T')[0]}.xlsx`;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        URL.revokeObjectURL(url);
    } catch (err) { showToast(err.message, 'error'); }
});

// New triage
$('#btnNewTriage').addEventListener('click', () => openModal('modalNewTriage'));
$('#formNewTriage').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await api('/api/triage', {
            method: 'POST',
            body: JSON.stringify({
                pr_number: $('#inputTriagePR').value,
                title: $('#inputTriageTitle').value,
                estimated_value: $('#inputTriageValue').value || undefined,
                business_owner: $('#inputTriageOwner').value
            })
        });
        closeModal();
        e.target.reset();
        showToast('Triage file created');
        loadTriage();
    } catch (err) { showToast(err.message, 'error'); }
});

// Triage detail
async function viewTriageDetail(id) {
    try {
        const t = await api(`/api/triage/${id}`);
        if (!t) return;

        $('#triageDetailTitle').innerHTML = `<span class="pr-accent">${escHtml(t.pr_number)}</span> &mdash; ${escHtml(t.title)}`;

        const dateStr = new Date(t.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

        let html = `
        <div class="modal-meta-grid">
            <div class="meta-box">
                <span class="meta-label">PR NUMBER</span>
                <span class="meta-value">${escHtml(t.pr_number)}</span>
            </div>
            <div class="meta-box">
                <span class="meta-label">TITLE</span>
                <span class="meta-value">${escHtml(t.title)}</span>
            </div>
            <div class="meta-box">
                <span class="meta-label">BUSINESS OWNER</span>
                <span class="meta-value">${escHtml(t.business_owner)}</span>
            </div>
            <div class="meta-box">
                <span class="meta-label">TEAM</span>
                <span class="meta-value">${escHtml(t.team_name || '—')}</span>
            </div>
            <div class="meta-box">
                <span class="meta-label">ESTIMATED VALUE</span>
                <span class="meta-value">${formatCurrency(t.estimated_value)}</span>
            </div>
            <div class="meta-box">
                <span class="meta-label">STATUS</span>
                <span class="meta-value">${triageStatusBadge(t.status)}</span>
            </div>
            <div class="meta-box">
                <span class="meta-label">CREATED</span>
                <span class="meta-value">${dateStr}</span>
            </div>
            <div class="meta-box">
                <span class="meta-label">TRIAGED BY</span>
                <span class="meta-value">${escHtml(t.created_by_name || '—')}</span>
            </div>
        </div>`;

        if (t.file_progress) {
            html += renderTriageFileProgress(t.file_progress);
        }

        // Missing documents section
        if (t.missing_docs && t.missing_docs.length > 0) {
            const deadlineStr = t.doc_deadline
                ? new Date(t.doc_deadline).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                : '—';
            const isOverdue = t.doc_deadline && new Date() > new Date(t.doc_deadline);

            html += `
            <h3 class="timeline-title" style="margin-top:24px;">Missing Documents</h3>
            <div class="missing-docs-deadline">
                <span>Deadline: <strong style="color:${isOverdue ? 'var(--danger)' : 'var(--text)'}">${deadlineStr}</strong></span>
                ${isOverdue ? '<span class="badge badge-cancelled">OVERDUE</span>' : ''}
            </div>
            <div class="missing-docs-list">`;

            for (const doc of t.missing_docs) {
                html += `
                <div class="missing-doc-item ${doc.provided ? 'doc-provided' : 'doc-pending'}">
                    <label class="doc-check-label">
                        <input type="checkbox" ${doc.provided ? 'checked' : ''} onchange="toggleDocProvided(${t.id}, ${doc.id}, this.checked)">
                        <span class="doc-name">${escHtml(doc.document_name)}</span>
                    </label>
                    <button class="btn-icon" onclick="removeDoc(${t.id}, ${doc.id})" title="Remove">✖</button>
                </div>`;
            }
            html += `</div>`;
        }

        // Action buttons
        if (t.status === 'Triaged') {
            const subject = encodeURIComponent(`PR #${t.pr_number} Triaged - ${t.title}`);
            const bodyStr = `Hello ${t.business_owner},\n\nThis is to inform you that your PR #${t.pr_number} for ${t.title} has been received, triaged by Procurement services, and will be assigned to the next available Contracting Officer.\n\nThank you for your patience.`;
            const body = encodeURIComponent(bodyStr);

            html += `
            <div class="modal-advance-area" style="margin-top:24px;">
                <a href="mailto:?subject=${subject}&body=${body}" class="btn btn-secondary btn-full" style="text-align:center; display:block; text-decoration:none; margin-bottom:10px;">Email Business Owner (Triaged)</a>
                <button class="btn btn-primary btn-full" onclick="closeModal(); openAssignTriage(${t.id});">Assign to Officer</button>
            </div>
            <div class="modal-advance-area" style="margin-top:10px;">
                <button class="btn btn-secondary btn-full" onclick="closeModal(); openMissingDocs(${t.id});">Mark Missing Document(s)</button>
            </div>`;
        }
        if (t.status === 'Missing Document(s)') {
            const pendingDocs = t.missing_docs.filter(d => !d.provided).map(d => d.document_name);
            if (pendingDocs.length > 0) {
                const deadlineStr = t.doc_deadline
                    ? new Date(t.doc_deadline).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                    : 'N/A';

                const subject = encodeURIComponent(`Missing Documents for PR #${t.pr_number} - ${t.title}`);
                const bodyStr = `Hello ${t.business_owner},\n\nThe Procurement Services has received your PR# ${t.pr_number} for ${t.title} in our queue.  Before we are able to triage and assign your file to an available contracting officer, missing forms need to be added to your PR in SAP.\n\nPlease find the link to the Procurement Services landing page, which can help you in identifying requirements for your procurement initiatives:  Contracting process forms <https://intranet.ent.dfo-mpo.ca/cfo-dpf/en/node/2430> .\n\nThe following form(s) are missing from your request and must be attached to the PR in SAP:\n\n${pendingDocs.map(d => '- ' + d).join('\n')}\n\nPlease note that missing document(s) will not be accepted by e-mail and must be attached the PR in SAP.\n\nPlease attach the missing form(s) to the PR no later than ${deadlineStr} . Please advise as soon as the document(s) have been uploaded to SAP so that we may continue to triage your file. (Please note that SAP does not notify procurement when new documents have been uploaded to an existing PR so if you don't advise us, we will be unaware and your file will not be processed.)\n\nShould DFO Procurement Services not receive the missing document(s) within the given timeframe, your PR will have to be cancelled and will be removed from the queue. In exceptional circumstances, additional time may be provided when requested prior to the above deadline.\n\nPlease reach out if you need clarification.\n\nRegards,`;
                const body = encodeURIComponent(bodyStr);

                html += `
                <div class="modal-advance-area" style="margin-top:24px;">
                    <a href="mailto:?subject=${subject}&body=${body}" class="btn btn-primary btn-full" style="text-align:center; display:block; text-decoration:none;">Email Business Owner (Missing Docs)</a>
                </div>`;
            }
        }

        if (t.status === 'Triaged' || t.status === 'Missing Document(s)') {
            html += `
            <div class="modal-advance-area" style="margin-top:10px;">
                <button class="btn btn-danger btn-full" onclick="cancelTriageFile(${t.id})">Cancel File</button>
            </div>`;
        }
        if (t.status === 'Assigned') {
            const officerName = t.assigned_officer_name || '[Officer]';
            const subject = encodeURIComponent(`PR #${t.pr_number} Assigned - ${t.title}`);
            const bodyStr = `Hello ${t.business_owner},\n\nThis is to inform you that your PR #${t.pr_number} for ${t.title} has been assigned to ${officerName} and will be contacting within 48 hours to introduce themselves.\n\nThank you,`;
            const body = encodeURIComponent(bodyStr);

            html += `
            <div class="modal-advance-area" style="margin-top:24px;">
                <a href="mailto:?subject=${subject}&body=${body}" class="btn btn-secondary btn-full" style="text-align:center; display:block; text-decoration:none; margin-bottom:10px;">Email Business Owner (Assigned)</a>
                <button class="btn btn-primary btn-full" onclick="awardTriageFile(${t.id})">Mark as Awarded</button>
            </div>
            <div class="modal-advance-area" style="margin-top:10px;">
                <button class="btn btn-danger btn-full" onclick="cancelTriageFile(${t.id})">Cancel File</button>
            </div>`;
        }

        // Cancellation reason
        if (t.status === 'Cancelled' && t.cancellation_reason) {
            html += `
            <div style="margin-top: 16px; background: rgba(239,68,68,0.08); border: 1px solid rgba(239,68,68,0.2); border-radius: var(--radius); padding: 14px 18px;">
                <div style="font-size:0.75rem; text-transform:uppercase; color: var(--danger); font-weight:600; margin-bottom:6px;">Cancellation Reason</div>
                <div style="color: var(--text-secondary);">${escHtml(t.cancellation_reason)}</div>
            </div>`;
        }

        // Notes section
        html += `
        <div style="margin-top: 24px;">
            <h3 class="timeline-title">Notes</h3>
            <div style="display:flex; flex-direction:column; gap:10px;">
                <textarea id="triageNotesInput" class="comment-input" style="min-height:90px;" placeholder="Add any notes or comments...">${escHtml(t.notes || '')}</textarea>
                <button class="btn-save-comment" onclick="saveTriageNotes(${t.id})">Save Notes</button>
            </div>
        </div>`;

        // Status history timeline
        if (t.status_history && t.status_history.length > 0) {
            html += `<h3 class="timeline-title" style="margin-top:24px;">Status History</h3>
            <div class="triage-timeline">`;
            for (const h of t.status_history) {
                const when = new Date(h.created_at);
                const dateStr = when.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                const timeStr = when.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
                html += `
                <div class="triage-timeline-item">
                    <div class="triage-timeline-dot"></div>
                    <div class="triage-timeline-content">
                        <div class="triage-timeline-header">
                            ${h.from_status ? `${triageStatusBadge(h.from_status)} <span class="triage-timeline-arrow">\u2192</span>` : ''}
                            ${triageStatusBadge(h.to_status)}
                        </div>
                        <div class="triage-timeline-meta">
                            <span>${dateStr} at ${timeStr}</span>
                            ${h.changed_by_name ? `<span>\u00b7 by ${escHtml(h.changed_by_name)}</span>` : ''}
                        </div>
                        ${h.note ? `<div class="triage-timeline-note">${escHtml(h.note)}</div>` : ''}
                    </div>
                </div>`;
            }
            html += `</div>`;
        }

        $('#triageDetailBody').innerHTML = html;
        openModal('modalTriageDetail');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function toggleDocProvided(triageId, docId, provided) {
    try {
        const result = await api(`/api/triage/${triageId}/missing-docs/${docId}`, {
            method: 'PUT', body: JSON.stringify({ provided })
        });
        if (result && result.all_provided) {
            showToast('All documents provided — status changed to Triaged');
        }
        viewTriageDetail(triageId);
        loadTriage();
    } catch (err) { showToast(err.message, 'error'); }
}

async function removeDoc(triageId, docId) {
    try {
        await api(`/api/triage/${triageId}/missing-docs/${docId}`, { method: 'DELETE' });
        showToast('Document removed');
        viewTriageDetail(triageId);
    } catch (err) { showToast(err.message, 'error'); }
}

async function saveTriageNotes(triageId) {
    const notes = $('#triageNotesInput').value;
    try {
        await api(`/api/triage/${triageId}`, { method: 'PUT', body: JSON.stringify({ notes }) });
        showToast('Notes saved');
    } catch (err) { showToast(err.message, 'error'); }
}

async function cancelTriageFile(id) {
    const reason = prompt('Enter cancellation reason (optional):');
    try {
        await api(`/api/triage/${id}/status`, {
            method: 'PUT',
            body: JSON.stringify({ status: 'Cancelled', cancellation_reason: reason && reason.trim() ? reason.trim() : undefined })
        });
        showToast('File cancelled');
        closeModal();
        loadTriage();
    } catch (err) { showToast(err.message, 'error'); }
}

async function awardTriageFile(id) {
    if (!confirm('Mark this file as Awarded?')) return;
    try {
        await api(`/api/triage/${id}/status`, {
            method: 'PUT', body: JSON.stringify({ status: 'Awarded' })
        });
        showToast('File marked as Awarded');
        closeModal();
        loadTriage();
    } catch (err) { showToast(err.message, 'error'); }
}

// Missing docs modal
function openMissingDocs(triageId) {
    $('#missingDocsTriageId').value = triageId;
    $('#missingDocsInputList').innerHTML = `
        <div class="missing-doc-input-row">
            <input type="text" class="text-input missing-doc-name" placeholder="Document name" required>
            <button type="button" class="btn-icon" onclick="this.parentElement.remove()" title="Remove">✖</button>
        </div>`;
    openModal('modalMissingDocs');
}

$('#btnAddDocInput').addEventListener('click', () => {
    const row = document.createElement('div');
    row.className = 'missing-doc-input-row';
    row.innerHTML = `
        <input type="text" class="text-input missing-doc-name" placeholder="Document name" required>
        <button type="button" class="btn-icon" onclick="this.parentElement.remove()" title="Remove">✖</button>`;
    $('#missingDocsInputList').appendChild(row);
});

$('#btnSubmitMissingDocs').addEventListener('click', async () => {
    const triageId = $('#missingDocsTriageId').value;
    const inputs = $$('#missingDocsInputList .missing-doc-name');
    const documents = [...inputs].map(i => i.value.trim()).filter(v => v);
    if (documents.length === 0) { showToast('Enter at least one document name', 'error'); return; }

    try {
        await api(`/api/triage/${triageId}/missing-docs`, {
            method: 'POST', body: JSON.stringify({ documents })
        });
        closeModal();
        showToast('Missing documents added — deadline set to 7 days');
        loadTriage();
    } catch (err) { showToast(err.message, 'error'); }
});

// Assign triage
async function openAssignTriage(triageId) {
    try {
        const t = await api(`/api/triage/${triageId}`);
        if (!t) return;
        if (t.status !== 'Triaged') { showToast('Only Triaged files can be assigned', 'error'); return; }

        $('#assignTriageId').value = triageId;
        $('#assignValueClassification').value = t.value_classification || 'Low';
        $('#assignComplexity').value = t.complexity || 'Low';
        $('#assignTriageInfo').innerHTML = `
            <div class="triage-assign-summary">
                <strong>${escHtml(t.pr_number)}</strong> — ${escHtml(t.title)}<br>
                <span style="color:var(--text-secondary)">Business Owner: ${escHtml(t.business_owner)} · Est. Value: ${formatCurrency(t.estimated_value)}</span>
            </div>`;

        // Populate process select
        const procs = await api('/api/processes');
        $('#assignTriageProcess').innerHTML = procs.map(p =>
            `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name.replace(/_/g, ' '))}</option>`
        ).join('');

        // Populate officer select
        const officers = await api('/api/officers');
        $('#assignTriageOfficer').innerHTML = officers.map(o =>
            `<option value="${o.id}" data-classification="${escapeHtml(o.officer_classification || '')}">${escapeHtml(o.name)} — ${escapeHtml(o.officer_classification || 'Unclassified')}${escapeHtml(o.team_name ? ' (' + o.team_name + ')' : '')}</option>`
        ).join('');
        updateAssignmentRecommendation();

        openModal('modalAssignTriage');
    } catch (err) { showToast(err.message, 'error'); }
}

$('#formAssignTriage').addEventListener('submit', async (e) => {
    e.preventDefault();
    const triageId = $('#assignTriageId').value;
    try {
        await api(`/api/team-leadership/triage/${triageId}/classification`, {
            method: 'PUT',
            body: JSON.stringify({
                value_classification: $('#assignValueClassification').value,
                complexity: $('#assignComplexity').value
            })
        });
        await api(`/api/triage/${triageId}/assign`, {
            method: 'POST',
            body: JSON.stringify({
                officer_id: parseInt($('#assignTriageOfficer').value),
                process_name: $('#assignTriageProcess').value,
                assigned_date: $('#assignTriageDate').value || undefined,
                override_rationale: $('#assignOverrideRationale').value
            })
        });
        closeModal();
        e.target.reset();
        showToast('File assigned to officer!');
        loadTriage();
    } catch (err) { showToast(err.message, 'error'); }
});

function updateAssignmentRecommendation() {
    const value = $('#assignValueClassification').value;
    const complexity = $('#assignComplexity').value;
    const recommendation = value === 'High' && complexity === 'High'
        ? 'PG-4' : value === 'Low' && complexity === 'Low' ? 'PG-2' : 'PG-3';
    const selected = $('#assignTriageOfficer').selectedOptions[0]?.dataset.classification || 'Unclassified';
    $('#assignRecommendation').textContent = `Recommended: ${recommendation}. Selected officer: ${selected}.`;
}

['assignValueClassification', 'assignComplexity', 'assignTriageOfficer'].forEach(id =>
    $(`#${id}`).addEventListener('change', updateAssignmentRecommendation));

// ===== SLA Check =====
$('#btnCheckSLA').addEventListener('click', async () => {
    try {
        await api('/api/sla-check', { method: 'POST' });
        showToast('SLA check completed');
        updateNotifBadge();
    } catch (err) { showToast(err.message, 'error'); }
});

// ===== Header & Sidebar =====
$('#btnHamburger').addEventListener('click', () => {
    $('#sidebar').classList.toggle('open');
});

// Close sidebar on nav click (mobile)
$$('.nav-item').forEach(item => {
    item.addEventListener('click', () => {
        if (window.innerWidth <= 768) $('#sidebar').classList.remove('open');
    });
});

// Header notification bell
$('#btnHeaderNotif').addEventListener('click', () => navigateTo('notifications'));

// User dropdown
function setupUserMenu() {
    const trigger = $('#btnUserMenu');
    const dropdown = $('#userDropdown');

    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        dropdown.classList.toggle('active');
    });
    document.addEventListener('click', () => dropdown.classList.remove('active'));

    // Change password
    $('#btnChangePassword').addEventListener('click', () => {
        dropdown.classList.remove('active');
        openModal('modalChangePassword');
    });

    // Logout
    $('#btnLogout').addEventListener('click', () => {
        dropdown.classList.remove('active');
        logout();
        showToast('Signed out successfully', 'info');
    });
}

// ===== Change Password =====
$('#formChangePassword').addEventListener('submit', async (e) => {
    e.preventDefault();
    const newPwd = $('#inputNewPassword').value;
    const confirm = $('#inputConfirmPassword').value;
    if (newPwd !== confirm) { showToast('Passwords do not match', 'error'); return; }

    try {
        await api('/api/auth/password', {
            method: 'PUT',
            body: JSON.stringify({
                currentPassword: $('#inputCurrentPassword').value,
                newPassword: newPwd
            })
        });

        // Remove forced password change lock
        $('#modalOverlay').classList.remove('locked');
        const modal = $('#modalChangePassword');
        const hClose = modal.querySelector('.btn-close');
        if (hClose) hClose.style.display = '';
        const cancel = modal.querySelector('.modal-footer .btn-secondary');
        if (cancel) cancel.style.display = '';
        const msg = modal.querySelector('.force-msg');
        if (msg) msg.remove();

        closeModal();
        e.target.reset();
        currentUser.passwordChanged = true;
        showToast('Password updated');
    } catch (err) { showToast(err.message, 'error'); }
});

// ===== Force Password Change =====
function forcePasswordChange() {
    const modalId = 'modalChangePassword';
    const modal = $('#' + modalId);

    if (!modal) {
        console.error('CRITICAL: modalChangePassword not found in DOM');
        alert('Error: Password change modal missing');
        return;
    }

    try {
        openModal(modalId);

        const headerClose = modal.querySelector('.btn-close');
        if (headerClose) headerClose.style.display = 'none';

        const cancelBtn = modal.querySelector('.modal-footer .btn-secondary');
        if (cancelBtn) cancelBtn.style.display = 'none';

        let msg = modal.querySelector('.force-msg');
        if (!msg) {
            msg = document.createElement('div');
            msg.className = 'force-msg';
            msg.style.cssText = 'background: var(--warning-bg, #fff3cd); color: var(--warning-text, #856404); padding: 12px 16px; border-radius: 8px; margin-bottom: 16px; font-size: 0.9rem;';
            msg.innerHTML = '⚠️ <strong>Password change required.</strong> Please set a new password to continue.';
            const form = modal.querySelector('.modal-body');
            if (form) form.insertBefore(msg, form.firstChild);
        }

        $('#modalOverlay').classList.add('locked');
    } catch (e) {
        console.error('forcePasswordChange crashed:', e);
        alert('Error in forcePasswordChange: ' + e.message);
    }
}

// ===== Admin styles badge CSS classes =====
// Injected dynamically
const adminStyle = document.createElement('style');
adminStyle.textContent = `
            .admin - tabs { display: flex; gap: 0; border - bottom: 2px solid var(--border); margin - bottom: 24px; }
    .admin - tab { padding: 12px 24px; background: none; border: none; font - size: 0.95rem; font - weight: 500; color: var(--text - secondary); cursor: pointer; border - bottom: 2px solid transparent; margin - bottom: -2px; transition: all 0.2s; }
    .admin - tab.active { color: var(--primary); border - bottom - color: var(--primary); }
    .admin - tab:hover { color: var(--text); }
    .admin - tab - content { display: none; }
    .admin - tab - content.active { display: block; }
    .badge - role - admin { background: linear - gradient(135deg, #667eea, #764ba2); color: #fff; }
    .badge - role - team_leader { background: linear - gradient(135deg, #11998e, #38ef7d); color: #fff; }
    .badge - role - officer { background: linear - gradient(135deg, #4facfe, #00f2fe); color: #fff; }
    .badge - inactive { background: var(--bg - secondary); color: var(--text - secondary); }
    .team - avatar { font - size: 1.4rem; display: flex; align - items: center; justify - content: center; }
    .officer - team { display: block; font - size: 0.8rem; color: var(--text - secondary); margin - top: 2px; }
    .btn - danger { background: linear - gradient(135deg, #e53e3e, #c53030); color: #fff; border: none; }
    .btn - danger:hover { opacity: 0.9; }
    .btn - sm { padding: 6px 12px; font - size: 0.8rem; }
    .btn - icon { background: none; border: none; cursor: pointer; padding: 4px; font - size: 1rem; }
    .btn - icon:hover { opacity: 0.7; }
        `;
document.head.appendChild(adminStyle);

// ===== Excel Import (Triage) =====
let _importParsedRows = [];  // Rows parsed client-side, used for preview
let _importFile = null;      // The raw File object to send to the backend

function openImportTriageModal() {
    _importParsedRows = [];
    _importFile = null;
    $('#importFileInput').value = '';
    $('#importDropZone').style.display = '';
    $('#importFileChosen').style.display = 'none';
    $('#importPreviewWrap').style.display = 'none';
    $('#importResultPanel').style.display = 'none';
    $('#btnConfirmImport').disabled = true;

    // Build template download URL using SheetJS
    try {
        const ws = XLSX.utils.aoa_to_sheet([
            ['PR Number', 'Title', 'Business Owner', 'Estimated Value'],
            ['PR-2026-001', 'Sample Procurement Item', 'Department of Finance', '50000'],
        ]);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Triage Import');
        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
        const link = $('#importTemplateLink');
        link.href = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${wbout}`;
        link.download = 'triage_import_template.xlsx';
        link.onclick = (e) => e.stopPropagation();
    } catch (e) {
        console.warn('XLSX not available for template yet');
    }

    openModal('modalImportTriage');
}

function _resetImportFile() {
    _importParsedRows = [];
    _importFile = null;
    $('#importFileInput').value = '';
    $('#importFileChosen').style.display = 'none';
    $('#importDropZone').style.display = '';
    $('#importPreviewWrap').style.display = 'none';
    $('#importResultPanel').style.display = 'none';
    $('#btnConfirmImport').disabled = true;
}

function handleImportFileSelect(file) {
    if (!file) return;
    const allowed = [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel'
    ];
    if (!allowed.includes(file.type) && !file.name.match(/\.(xlsx|xls)$/i)) {
        showToast('Please select an .xlsx or .xls file', 'error');
        return;
    }

    _importFile = file;
    $('#importFileName').textContent = file.name;
    $('#importDropZone').style.display = 'none';
    $('#importFileChosen').style.display = 'flex';
    $('#importPreviewWrap').style.display = 'none';
    $('#importResultPanel').style.display = 'none';
    $('#btnConfirmImport').disabled = true;

    // Client-side parse for preview
    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const data = new Uint8Array(e.target.result);
            const wb = XLSX.read(data, { type: 'array', cellDates: true });
            const ws = wb.Sheets[wb.SheetNames[0]];
            const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });

            if (!rows || rows.length === 0) {
                showToast('The Excel sheet appears to be empty.', 'error');
                _resetImportFile();
                return;
            }

            // Normalise keys
            const norm = str => String(str || '').trim().toLowerCase().replace(/\s+/g, '_');
            _importParsedRows = rows.map((raw, i) => {
                const n = {};
                for (const [k, v] of Object.entries(raw)) n[norm(k)] = String(v || '').trim();
                return {
                    rowNum: i + 2,
                    pr_number:      n['pr_number'] || n['pr_no'] || n['pr'] || n['purchase_requisition_number'] || n['pr_#'] || '',
                    title:          n['title'] || n['file_title'] || n['description'] || '',
                    business_owner: n['business_owner'] || n['owner'] || n['business_unit'] || '',
                    estimated_value: n['estimated_value'] || n['value'] || n['amount'] || '',
                };
            });

            renderImportPreview();
            $('#btnConfirmImport').disabled = false;
        } catch (err) {
            showToast('Could not read file: ' + err.message, 'error');
            _resetImportFile();
        }
    };
    reader.readAsArrayBuffer(file);
}

function renderImportPreview() {
    const rows = _importParsedRows;
    const tbody = $('#importPreviewBody');
    const wrap = $('#importPreviewWrap');

    tbody.innerHTML = rows.map(r => {
        const missing = [];
        if (!r.pr_number) missing.push('PR Number');
        if (!r.title) missing.push('Title');
        if (!r.business_owner) missing.push('Business Owner');
        const valid = missing.length === 0;
        const statusHtml = valid
            ? '<span class="import-row-ok">✓ Valid</span>'
            : `<span class="import-row-err">⚠ Missing: ${escHtml(missing.join(', '))}</span>`;
        return `<tr class="${valid ? '' : 'import-row-invalid'}">
            <td>${r.rowNum}</td>
            <td>${escHtml(r.pr_number) || '<span class="import-empty">—</span>'}</td>
            <td>${escHtml(r.title) || '<span class="import-empty">—</span>'}</td>
            <td>${escHtml(r.business_owner) || '<span class="import-empty">—</span>'}</td>
            <td>${escHtml(r.estimated_value) || '—'}</td>
            <td>${statusHtml}</td>
        </tr>`;
    }).join('');

    const validCount = rows.filter(r => r.pr_number && r.title && r.business_owner).length;
    const invalidCount = rows.length - validCount;
    $('#importPreviewCount').textContent =
        `${rows.length} row${rows.length !== 1 ? 's' : ''} detected · ${validCount} valid · ${invalidCount > 0 ? invalidCount + ' will be skipped' : 'all ready to import'}`;

    wrap.style.display = '';
}

async function submitTriageImport() {
    if (!_importFile) return;
    const btn = $('#btnConfirmImport');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Importing…';

    const formData = new FormData();
    formData.append('file', _importFile);

    try {
        const res = await fetch('/api/triage/import', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` },
            body: formData
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Import failed');

        // Show result panel
        const panel = $('#importResultPanel');
        const skippedHtml = data.details.skipped.length > 0
            ? `<div class="import-result-skipped"><strong>Skipped rows:</strong><ul>${
                data.details.skipped.map(s => `<li>Row ${s.row}${s.pr_number ? ' (' + escHtml(s.pr_number) + ')' : ''}: ${escHtml(s.reason)}</li>`).join('')
              }</ul></div>` : '';

        panel.innerHTML = `
            <div class="import-result-summary ${data.imported > 0 ? 'import-result-success' : 'import-result-warn'}">
                <div class="import-result-stats">
                    <span class="import-result-stat"><strong>${data.imported}</strong> imported</span>
                    <span class="import-result-stat"><strong>${data.skipped}</strong> skipped</span>
                    <span class="import-result-stat"><strong>${data.total}</strong> total rows</span>
                </div>
                ${skippedHtml}
            </div>`;
        panel.style.display = '';
        $('#importPreviewWrap').style.display = 'none';
        $('#importFileChosen').style.display = 'none';

        if (data.imported > 0) {
            showToast(`${data.imported} triage file${data.imported !== 1 ? 's' : ''} imported successfully`, 'success');
            // Refresh triage list if on triage page
            const activePage = document.querySelector('.page.active');
            if (activePage && activePage.id === 'pageTriage') {
                setTimeout(() => { if (typeof refreshTriageTable === 'function') refreshTriageTable(); }, 400);
            }
        } else {
            showToast('No files were imported. Check the skipped rows.', 'info');
        }

        btn.textContent = 'Done';
        btn.onclick = closeModal;
        btn.disabled = false;
    } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = origText;
    }
}

// Drag-and-drop wiring
(function () {
    const dropZone = $('#importDropZone');

    $('#btnImportTriage').addEventListener('click', openImportTriageModal);

    $('#importFileInput').addEventListener('change', (e) => {
        if (e.target.files[0]) handleImportFileSelect(e.target.files[0]);
    });

    $('#btnImportClear').addEventListener('click', () => {
        _resetImportFile();
        $('#importDropZone').style.display = '';
    });

    $('#btnConfirmImport').addEventListener('click', submitTriageImport);

    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('import-drop-active');
    });
    dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('import-drop-active');
    });
    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('import-drop-active');
        const file = e.dataTransfer.files[0];
        if (file) handleImportFileSelect(file);
    });
})();

// ===== Excel Import (Files) =====
let _filesImportParsedRows = [];
let _filesImportFile = null;
let _filesImportOfficers = [];   // { id, display_name }
let _filesImportProcesses = [];  // string[]

async function openImportFilesModal() {
    _filesImportParsedRows = [];
    _filesImportFile = null;
    $('#filesImportFileInput').value = '';
    $('#filesImportDropZone').style.display = '';
    $('#filesImportFileChosen').style.display = 'none';
    $('#filesImportPreviewWrap').style.display = 'none';
    $('#filesImportResultPanel').style.display = 'none';
    $('#btnConfirmFilesImport').disabled = true;
    $('#btnConfirmFilesImport').textContent = 'Import';
    $('#btnConfirmFilesImport').onclick = submitFilesImport;

    // Load officers and processes for template + validation
    try {
        const [officersRes, processesRes] = await Promise.all([
            api('/api/officers').catch(() => []),
            api('/api/processes').catch(() => [])
        ]);
        _filesImportOfficers = (officersRes || []).filter(o => o.role === 'officer' || !o.role);
        _filesImportProcesses = (processesRes || []).map(p => p.name || p.process_name).filter(Boolean);
    } catch (_) {}

    // Fallback: collect processes from filterProcess dropdown
    if (_filesImportProcesses.length === 0) {
        _filesImportProcesses = [...$('#filterProcess').options]
            .map(o => o.value).filter(v => v !== '');
    }

    // Show available info
    const infoEl = $('#filesImportAvailableInfo');
    if (_filesImportOfficers.length > 0 || _filesImportProcesses.length > 0) {
        infoEl.innerHTML =
            `<small style="color:var(--text-muted)">` +
            (_filesImportOfficers.length ? `Officers: ${_filesImportOfficers.map(o => `<strong>${escHtml(o.name)}</strong>`).join(', ')}. ` : '') +
            (_filesImportProcesses.length ? `Processes: ${_filesImportProcesses.map(p => `<strong>${escHtml(p)}</strong>`).join(', ')}.` : '') +
            `</small>`;
    }

    // Build template with real officer+process data
    try {
        const officerName = _filesImportOfficers[0]?.name || 'John Smith';
        const processName = _filesImportProcesses[0] || 'Open Tender';
        const ws = XLSX.utils.aoa_to_sheet([
            ['PR Number', 'Title', 'Process', 'Officer', 'Assigned Date', 'Current Step'],
            ['PR-2026-001', 'Sample Procurement File', processName, officerName, new Date().toISOString().slice(0,10), '1'],
        ]);
        // Set column widths
        ws['!cols'] = [16,30,20,24,14,12].map(w => ({ wch: w }));
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Files Import');
        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
        const link = $('#filesImportTemplateLink');
        link.href = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${wbout}`;
        link.download = 'files_import_template.xlsx';
        link.onclick = (e) => e.stopPropagation();
    } catch (e) { /* xlsx not ready */ }

    openModal('modalImportFiles');
}

function _resetFilesImportFile() {
    _filesImportParsedRows = [];
    _filesImportFile = null;
    $('#filesImportFileInput').value = '';
    $('#filesImportFileChosen').style.display = 'none';
    $('#filesImportDropZone').style.display = '';
    $('#filesImportPreviewWrap').style.display = 'none';
    $('#filesImportResultPanel').style.display = 'none';
    $('#btnConfirmFilesImport').disabled = true;
}

function handleFilesImportFileSelect(file) {
    if (!file) return;
    const allowed = [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel'
    ];
    if (!allowed.includes(file.type) && !file.name.match(/\.(xlsx|xls)$/i)) {
        showToast('Please select an .xlsx or .xls file', 'error');
        return;
    }

    _filesImportFile = file;
    $('#filesImportFileName').textContent = file.name;
    $('#filesImportDropZone').style.display = 'none';
    $('#filesImportFileChosen').style.display = 'flex';
    $('#filesImportPreviewWrap').style.display = 'none';
    $('#filesImportResultPanel').style.display = 'none';
    $('#btnConfirmFilesImport').disabled = true;

    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const data = new Uint8Array(e.target.result);
            const wb = XLSX.read(data, { type: 'array', cellDates: true });
            const ws = wb.Sheets[wb.SheetNames[0]];
            const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });

            if (!rows || rows.length === 0) {
                showToast('The Excel sheet appears to be empty.', 'error');
                _resetFilesImportFile();
                return;
            }

            const norm = str => String(str || '').trim().toLowerCase().replace(/\s+/g, '_');
            // Build known officer/process sets for client-side validation hints
            const officerNames = new Set(_filesImportOfficers.map(o => o.name.toLowerCase()));
            const processNamesSet = new Set(_filesImportProcesses.map(p => p.toLowerCase()));

            _filesImportParsedRows = rows.map((raw, i) => {
                const n = {};
                for (const [k, v] of Object.entries(raw)) n[norm(k)] = String(v || '').trim();
                const r = {
                    rowNum: i + 2,
                    pr_number:     n['pr_number'] || n['pr_no'] || n['pr'] || '',
                    title:         n['title'] || n['file_title'] || n['description'] || '',
                    process:       n['process'] || n['process_name'] || n['procurement_process'] || '',
                    officer:       n['officer'] || n['officer_name'] || n['assigned_officer'] || '',
                    assigned_date: n['assigned_date'] || n['date_assigned'] || n['assignment_date'] || '',
                    step_order:    n['current_step'] || n['step_order'] || n['starting_step'] || '',
                };
                // Client-side validation hints
                const missing = [];
                if (!r.pr_number) missing.push('PR Number');
                if (!r.title) missing.push('Title');
                if (!r.process) missing.push('Process');
                if (!r.officer) missing.push('Officer');
                r._missing = missing;
                r._officerUnknown = r.officer && officerNames.size > 0 && !officerNames.has(r.officer.toLowerCase());
                r._processUnknown = r.process && processNamesSet.size > 0 && !processNamesSet.has(r.process.toLowerCase());
                r._valid = missing.length === 0 && !r._officerUnknown && !r._processUnknown;
                return r;
            });

            renderFilesImportPreview();
            const hasValid = _filesImportParsedRows.some(r => r._valid);
            $('#btnConfirmFilesImport').disabled = !hasValid;
        } catch (err) {
            showToast('Could not read file: ' + err.message, 'error');
            _resetFilesImportFile();
        }
    };
    reader.readAsArrayBuffer(file);
}

function renderFilesImportPreview() {
    const rows = _filesImportParsedRows;
    const tbody = $('#filesImportPreviewBody');

    tbody.innerHTML = rows.map(r => {
        let statusHtml;
        if (r._missing.length > 0) {
            statusHtml = `<span class="import-row-err">⚠ Missing: ${escHtml(r._missing.join(', '))}</span>`;
        } else if (r._officerUnknown) {
            statusHtml = `<span class="import-row-err">⚠ Unknown officer</span>`;
        } else if (r._processUnknown) {
            statusHtml = `<span class="import-row-err">⚠ Unknown process</span>`;
        } else {
            statusHtml = '<span class="import-row-ok">✓ Valid</span>';
        }
        return `<tr class="${r._valid ? '' : 'import-row-invalid'}">
            <td>${r.rowNum}</td>
            <td>${escHtml(r.pr_number) || '<span class="import-empty">—</span>'}</td>
            <td>${escHtml(r.title) || '<span class="import-empty">—</span>'}</td>
            <td>${escHtml(r.process) || '<span class="import-empty">—</span>'}</td>
            <td>${escHtml(r.officer) || '<span class="import-empty">—</span>'}</td>
            <td>${escHtml(r.assigned_date) || '—'}</td>
            <td>${statusHtml}</td>
        </tr>`;
    }).join('');

    const validCount = rows.filter(r => r._valid).length;
    const invalidCount = rows.length - validCount;
    $('#filesImportPreviewCount').textContent =
        `${rows.length} row${rows.length !== 1 ? 's' : ''} detected · ${validCount} valid · ${invalidCount > 0 ? invalidCount + ' will be skipped' : 'all ready to import'}`;
    $('#filesImportPreviewWrap').style.display = '';
}

async function submitFilesImport() {
    if (!_filesImportFile) return;
    const btn = $('#btnConfirmFilesImport');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Importing…';

    const formData = new FormData();
    formData.append('file', _filesImportFile);

    try {
        const res = await fetch('/api/files/import', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` },
            body: formData
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Import failed');

        const panel = $('#filesImportResultPanel');
        const skippedHtml = data.details.skipped.length > 0
            ? `<div class="import-result-skipped"><strong>Skipped rows:</strong><ul>${
                data.details.skipped.map(s => `<li>Row ${s.row}${s.pr_number ? ' (' + escHtml(s.pr_number) + ')' : ''}: ${escHtml(s.reason)}</li>`).join('')
              }</ul></div>` : '';

        panel.innerHTML = `
            <div class="import-result-summary ${data.imported > 0 ? 'import-result-success' : 'import-result-warn'}">
                <div class="import-result-stats">
                    <span class="import-result-stat"><strong>${data.imported}</strong> imported</span>
                    <span class="import-result-stat"><strong>${data.skipped}</strong> skipped</span>
                    <span class="import-result-stat"><strong>${data.total}</strong> total rows</span>
                </div>
                ${skippedHtml}
            </div>`;
        panel.style.display = '';
        $('#filesImportPreviewWrap').style.display = 'none';
        $('#filesImportFileChosen').style.display = 'none';

        if (data.imported > 0) {
            showToast(`${data.imported} file${data.imported !== 1 ? 's' : ''} imported successfully`, 'success');
            // Refresh files table if on files page
            const activePage = document.querySelector('.page.active');
            if (activePage && activePage.id === 'pageFiles') {
                setTimeout(() => { if (typeof loadFiles === 'function') loadFiles(); }, 400);
            }
        } else {
            showToast('No files were imported. Check the skipped rows.', 'info');
        }

        btn.textContent = 'Done';
        btn.onclick = closeModal;
        btn.disabled = false;
    } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = origText;
    }
}

// Drag-and-drop wiring for Files import
(function () {
    const dropZone = $('#filesImportDropZone');

    $('#btnImportFiles').addEventListener('click', openImportFilesModal);

    $('#filesImportFileInput').addEventListener('change', (e) => {
        if (e.target.files[0]) handleFilesImportFileSelect(e.target.files[0]);
    });

    $('#btnFilesImportClear').addEventListener('click', () => {
        _resetFilesImportFile();
        $('#filesImportDropZone').style.display = '';
    });

    $('#btnConfirmFilesImport').addEventListener('click', submitFilesImport);

    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('import-drop-active');
    });
    dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('import-drop-active');
    });
    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('import-drop-active');
        const file = e.dataTransfer.files[0];
        if (file) handleFilesImportFileSelect(file);
    });
})();

// ===== Boot =====
setupUserMenu();
init();

// ========================================
// PRIORITY 2: VENDORS
// ========================================

async function loadVendors() {
    try {
        const statusStr = $('#filterVendorStatus').value;
        const url = statusStr ? `/api/vendors?status=${statusStr}` : '/api/vendors';
        const [vendors, perfRows] = await Promise.all([
            api(url),
            api('/api/contract-admin/vendors/performance-summary').catch(() => [])
        ]);
        vendorsCache = vendors || [];
        vendorPerfMap = new Map((perfRows || []).map(r => [r.vendor_id, r]));
        renderVendorsList();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

let vendorsCache = [];
let vendorPerfMap = new Map();

function renderVendorsList() {
    const term = $('#searchVendors').value.toLowerCase();
    const tbody = $('#vendorsBody');
    const empty = $('#vendorsEmpty');
    
    const filtered = vendorsCache.filter(v => {
        return v.name.toLowerCase().includes(term) ||
               (v.category && v.category.toLowerCase().includes(term)) ||
               (v.registration_number && v.registration_number.toLowerCase().includes(term));
    });
    
    if (filtered.length === 0) {
        tbody.innerHTML = '';
        empty.style.display = 'block';
    } else {
        empty.style.display = 'none';
        const isLeader = currentUser.role === 'team_leader';
        tbody.innerHTML = filtered.map(v => {
            const perf = vendorPerfMap.get(v.id);
            const perfBadge = perf
                ? `<span class="badge" style="margin-left:6px; background:${perf.risk_band === 'high' ? 'rgba(239,68,68,0.16)' : (perf.risk_band === 'moderate' ? 'rgba(245,158,11,0.16)' : 'rgba(16,185,129,0.16)')}; color:${perf.risk_band === 'high' ? '#ef4444' : (perf.risk_band === 'moderate' ? '#f59e0b' : '#10b981')};">${escapeHtml(perf.avg_score)}/5 (${escapeHtml(perf.risk_band)})</span>`
                : '';
            return `
            <tr>
                <td style="font-weight:500; color:var(--text-primary)">
                    ${escapeHtml(v.name)}
                    ${v.notes ? `<span title="${escapeHtml(v.notes)}" style="cursor:help;opacity:0.6;margin-left:6px;">ℹ️</span>` : ''}
                </td>
                <td>${escapeHtml(v.category || '-')}</td>
                <td><span style="font-family:'SF Mono',monospace;font-size:0.85em;color:var(--text-muted)">${escapeHtml(v.registration_number || '-')}</span></td>
                <td>${v.contact_email ? `<a href="mailto:${escapeHtml(v.contact_email)}" style="color:var(--accent-light)">${escapeHtml(v.contact_email)}</a>` : '-'}</td>
                <td>${escapeHtml(v.contact_phone || '-')}</td>
                <td>
                    <span class="badge" style="
                        background: ${v.status === 'Active' ? 'rgba(16,185,129,0.1)' : v.status === 'Inactive' ? 'rgba(156,163,175,0.1)' : 'rgba(239,68,68,0.1)'};
                        color: ${v.status === 'Active' ? '#10b981' : v.status === 'Inactive' ? '#9ca3af' : '#ef4444'};
                        border: 1px solid ${v.status === 'Active' ? 'rgba(16,185,129,0.2)' : v.status === 'Inactive' ? 'rgba(156,163,175,0.2)' : 'rgba(239,68,68,0.2)'};
                    ">${escapeHtml(v.status)}</span>
                    ${perfBadge}
                </td>
                <td>
                    <button class="btn btn-secondary btn-sm" onclick="openVendorPerformanceModal(${v.id})" title="Supplier Performance">Perf</button>
                    ${isLeader ? `
                        <button class="btn-action btn-view" onclick='editVendor(${escapeHtml(JSON.stringify(v))})' title="Edit">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                        </button>
                    ` : ''}
                </td>
            </tr>
        `;
        }).join('');
    }
}

// Vendor events
if ($('#searchVendors')) $('#searchVendors').addEventListener('input', renderVendorsList);
if ($('#filterVendorStatus')) $('#filterVendorStatus').addEventListener('change', loadVendors);
if ($('#btnNewVendor')) {
    $('#btnNewVendor').addEventListener('click', () => {
        $('#formVendor').reset();
        $('#editVendorId').value = '';
        $('#modalVendorTitle').textContent = 'Add Vendor';
        $('#vendorStatusGroup').style.display = 'none'; // New vendors are always active initially
        openModal('modalVendor');
    });
}
if ($('#formVendor')) {
    $('#formVendor').addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = $('#editVendorId').value;
        const payload = {
            name: $('#inputVendorName').value,
            category: $('#inputVendorCategory').value,
            registration_number: $('#inputVendorReg').value,
            contact_email: $('#inputVendorEmail').value,
            contact_phone: $('#inputVendorPhone').value,
            address: $('#inputVendorAddress').value,
            notes: $('#inputVendorNotes').value,
        };
        if (id) payload.status = $('#inputVendorStatus').value;

        try {
            if (id) {
                await api(`/api/vendors/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
                showToast('Vendor updated');
            } else {
                await api('/api/vendors', { method: 'POST', body: JSON.stringify(payload) });
                showToast('Vendor created');
            }
            closeModal('modalVendor');
            loadVendors();
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
}

window.editVendor = function(v) {
    $('#formVendor').reset();
    $('#editVendorId').value = v.id;
    $('#modalVendorTitle').textContent = 'Edit Vendor';
    
    $('#inputVendorName').value = v.name;
    $('#inputVendorCategory').value = v.category || '';
    $('#inputVendorReg').value = v.registration_number || '';
    $('#inputVendorEmail').value = v.contact_email || '';
    $('#inputVendorPhone').value = v.contact_phone || '';
    $('#inputVendorAddress').value = v.address || '';
    $('#inputVendorNotes').value = v.notes || '';
    
    $('#vendorStatusGroup').style.display = 'block';
    $('#inputVendorStatus').value = v.status;
    
    openModal('modalVendor');
};

// ========================================
// PRIORITY 2: BIDS
// ========================================

async function renderBidsForFile(fileId, canManage) {
    const container = $(`#fileBidsList_${fileId}`);
    if (!container) return;
    try {
        const bids = await api(`/api/bids?file_id=${fileId}`);
        if (!bids || bids.length === 0) {
            container.innerHTML = `<div style="color:var(--text-muted); font-size:0.9rem; font-style:italic; padding:8px 0;">No bids recorded for this file yet.</div>`;
            return;
        }
        
        const isLeader = currentUser.role === 'team_leader';
        container.innerHTML = bids.map(b => {
            const vendorDisp = b.vendor_name ? escapeHtml(b.vendor_name) : (escapeHtml(b.vendor_name_free) || 'Unknown');
            const amtStr = b.bid_amount ? '$' + parseFloat(b.bid_amount).toLocaleString() : '-';
            const techStr = b.technical_score ? parseFloat(b.technical_score) : '-';
            const finStr = b.financial_score ? parseFloat(b.financial_score) : '-';
            
            let statusBadge = '';
            if (b.is_winner) statusBadge = `<span class="badge" style="background:rgba(16,185,129,0.1); color:#10b981; border:1px solid rgba(16,185,129,0.2); margin-left:8px;">★ WINNER</span>`;
            else if (b.disqualified) statusBadge = `<span class="badge" style="background:rgba(239,68,68,0.1); color:#ef4444; border:1px solid rgba(239,68,68,0.2); margin-left:8px;">Disqualified</span>`;
            
            return `
            <div class="card" style="padding:14px 18px; border-left:3px solid ${b.is_winner ? '#10b981' : b.disqualified ? '#ef4444' : 'var(--border-color)'}">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">
                    <div>
                        <strong style="color:var(--text-primary); font-size:1.05rem;">${vendorDisp}</strong>
                        ${statusBadge}
                        <div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">Submitted: ${b.submission_date ? b.submission_date.split('T')[0] : '-'} | By: ${escapeHtml(b.created_by_name)}</div>
                    </div>
                    ${canManage ? `
                        <div style="display:flex; gap:6px;">
                            ${isLeader && !b.is_winner && !b.disqualified ? `<button class="btn btn-sm" style="border:1px solid #10b981; color:#10b981; background:transparent;" onclick="markBidWinner(${b.id}, ${fileId})">Mark Winner</button>` : ''}
                            <button class="btn-action" onclick='editBid(${escapeHtml(JSON.stringify(b))})' title="Edit Bid"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg></button>
                            ${isLeader ? `<button class="btn-action" style="color:var(--danger)" onclick="deleteBid(${b.id}, ${fileId})" title="Delete Bid"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>` : ''}
                        </div>
                    ` : ''}
                </div>
                <div style="display:flex; gap:24px; font-size:0.9rem; color:var(--text-secondary);">
                    <div><span style="color:var(--text-muted); font-size:0.8rem; text-transform:uppercase;">Amount:</span> <strong>${amtStr}</strong></div>
                    <div><span style="color:var(--text-muted); font-size:0.8rem; text-transform:uppercase;">Tech Score:</span> <strong>${techStr}</strong></div>
                    <div><span style="color:var(--text-muted); font-size:0.8rem; text-transform:uppercase;">Fin Score:</span> <strong>${finStr}</strong></div>
                </div>
                ${b.disqualified && b.disqualification_reason ? `<div style="margin-top:8px; font-size:0.85rem; color:#ef4444;"><strong style="text-transform:uppercase; font-size:0.75rem;">Reason:</strong> ${escapeHtml(b.disqualification_reason)}</div>` : ''}
                ${b.notes ? `<div style="margin-top:8px; font-size:0.85rem; color:var(--text-muted);"><strong style="text-transform:uppercase; font-size:0.75rem;">Notes:</strong> ${escapeHtml(b.notes)}</div>` : ''}
            </div>
            `;
        }).join('');
    } catch (err) {
        container.innerHTML = `<div style="color:var(--danger);">Error loading bids: ${escapeHtml(err.message)}</div>`;
    }
}

// Ensure the bid form toggles the disqualification reason field appropriately
if ($('#inputBidDisqualified')) {
    $('#inputBidDisqualified').addEventListener('change', (e) => {
        $('#disqualReasonGroup').style.display = e.target.checked ? 'block' : 'none';
        if (!e.target.checked) $('#inputBidDisqualReason').value = '';
    });
}

function applyBidModalBasisOfSelection(file) {
    const techGroup = $('#bidTechScoreGroup');
    const finGroup = $('#bidFinScoreGroup');
    const techInput = $('#inputBidTechScore');
    const techHint = $('#hintBidTechScore');
    const bos = file.basis_of_selection;

    let showTech = false;
    let reqTech = false;
    let maxTech = 100;

    if (bos === 'highest_combined_rating' || bos === 'lowest_price_per_point') {
        showTech = true;
        reqTech = true;
        maxTech = file.maximum_technical_points || 100;
    } else if (bos === 'lowest_price') {
        if (file.minimum_points_threshold != null && parseFloat(file.minimum_points_threshold) > 0) {
            showTech = true;
            reqTech = true;
            maxTech = file.maximum_technical_points || 100;
        }
    } else {
        // Fallback for unconfigured files
        showTech = true;
    }

    if (techGroup) techGroup.style.display = showTech ? 'block' : 'none';
    if (techInput) {
        techInput.required = reqTech;
        techInput.max = maxTech;
    }
    if (techHint) techHint.textContent = `(0–${maxTech})`;

    // Financial score is derived automatically in our new endpoints when BoS is set
    if (finGroup) finGroup.style.display = bos ? 'none' : 'block';
}

window.openAddBid = async function(fileId) {
    $('#formBid').reset();
    $('#editBidId').value = '';
    $('#bidFileId').value = fileId;
    $('#modalBidTitle').textContent = 'Add Bid';
    $('#disqualReasonGroup').style.display = 'none';
    
    // Apply Basis of Selection logic
    try {
        const file = await api(`/api/files/${fileId}`);
        applyBidModalBasisOfSelection(file);
    } catch (err) {
        console.error('Failed to load file for bid modal', err);
    }
    
    // Populate vendor dropdown
    try {
        const vendors = await api('/api/vendors?status=Active');
        const sel = $('#inputBidVendor');
        sel.innerHTML = '<option value="">— Select from registry —</option>' + 
            vendors.map(v => `<option value="${v.id}">${escapeHtml(v.name)}</option>`).join('');
    } catch (err) {
        console.error('Failed to load active vendors', err);
    }
    
    openModal('modalBid');
};

window.editBid = async function(b) {
    $('#formBid').reset();
    $('#editBidId').value = b.id;
    $('#bidFileId').value = b.file_id;
    $('#modalBidTitle').textContent = 'Edit Bid';
    
    // Apply Basis of Selection logic
    try {
        const file = await api(`/api/files/${b.file_id}`);
        applyBidModalBasisOfSelection(file);
    } catch (err) {
        console.error('Failed to load file for bid modal', err);
    }
    
    try {
        const vendors = await api('/api/vendors');
        const sel = $('#inputBidVendor');
        sel.innerHTML = '<option value="">— Select from registry —</option>' + 
            vendors.map(v => `<option value="${v.id}">${escapeHtml(v.name)} ${v.status !== 'Active' ? '(Inactive)' : ''}</option>`).join('');
    } catch (err) {}
    
    $('#inputBidVendor').value = b.vendor_id || '';
    $('#inputBidVendorFree').value = b.vendor_name_free || '';
    $('#inputBidDate').value = b.submission_date ? b.submission_date.split('T')[0] : '';
    $('#inputBidAmount').value = b.bid_amount || '';
    $('#inputBidTechScore').value = b.technical_score || '';
    $('#inputBidFinScore').value = b.financial_score || '';
    $('#inputBidDisqualified').checked = b.disqualified;
    $('#disqualReasonGroup').style.display = b.disqualified ? 'block' : 'none';
    $('#inputBidDisqualReason').value = b.disqualification_reason || '';
    $('#inputBidNotes').value = b.notes || '';
    
    openModal('modalBid');
};

if ($('#formBid')) {
    $('#formBid').addEventListener('submit', async (e) => {
        e.preventDefault();
        const vendorId = $('#inputBidVendor').value;
        const vendorFree = $('#inputBidVendorFree').value;
        if (!vendorId && !vendorFree.trim()) {
            showToast('Please select a registry vendor or type a free-text name', 'error');
            return;
        }
        
        const payload = {
            file_id: $('#bidFileId').value,
            vendor_id: vendorId || null,
            vendor_name_free: vendorFree || null,
            submission_date: $('#inputBidDate').value || null,
            bid_amount: $('#inputBidAmount').value || null,
            technical_score: $('#inputBidTechScore').value || null,
            financial_score: $('#inputBidFinScore').value || null,
            disqualified: $('#inputBidDisqualified').checked,
            disqualification_reason: $('#inputBidDisqualReason').value || null,
            notes: $('#inputBidNotes').value || null
        };
        
        const bidId = $('#editBidId').value;
        try {
            if (bidId) {
                await api(`/api/bids/${bidId}`, { method: 'PUT', body: JSON.stringify(payload) });
                showToast('Bid updated');
            } else {
                await api('/api/bids', { method: 'POST', body: JSON.stringify(payload) });
                showToast('Bid added');
            }
            closeModal('modalBid');
            renderBidsForFile(payload.file_id, true);
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
}

window.markBidWinner = async function(bidId, fileId) {
    if (!confirm('Marking this bid as the winner will automatically set the contractor on the most recent contract segment for this file. Proceed?')) return;
    try {
        const res = await api(`/api/bids/${bidId}/winner`, { method: 'PUT', body: '{}' });
        showToast('Winner set. Contract updated with contractor: ' + res.contractor_name);
        renderBidsForFile(fileId, true);
    } catch (err) {
        showToast(err.message, 'error');
    }
};

window.deleteBid = async function(bidId, fileId) {
    if (!confirm('Are you sure you want to delete this bid?')) return;
    try {
        await api(`/api/bids/${bidId}`, { method: 'DELETE' });
        showToast('Bid deleted');
        renderBidsForFile(fileId, true);
    } catch (err) {
        showToast(err.message, 'error');
    }
};

// ========================================
// BASIS OF SELECTION & EVALUATION
// ========================================

window.openBasisOfSelection = async function(fileId) {
    try {
        const file = await api(`/api/files/${fileId}`);
        $('#bosFileId').value = fileId;
        
        const methodSel = $('#inputBosMethod');
        methodSel.value = file.basis_of_selection || '';
        
        $('#inputBosMinimumPoints').value = file.minimum_points_threshold || '';
        $('#inputBosMaxPoints').value = file.maximum_technical_points || '';
        $('#inputBosTechWeight').value = file.technical_weight_percent || '';
        $('#inputBosPriceWeight').value = file.price_weight_percent || '';
        
        // trigger change event to show/hide fields
        methodSel.dispatchEvent(new Event('change'));
        
        openModal('modalBasisOfSelection');
    } catch (err) {
        showToast('Failed to load file details: ' + err.message, 'error');
    }
};

if ($('#inputBosMethod')) {
    $('#inputBosMethod').addEventListener('change', (e) => {
        const val = e.target.value;
        const weightsGroup = $('#bosWeightsGroup');
        const maxPointsGroup = $('#bosMaxPointsGroup');
        
        if (val === 'highest_combined_rating') {
            weightsGroup.style.display = 'grid';
            maxPointsGroup.style.display = 'block';
            $('#inputBosMaxPoints').required = true;
            $('#inputBosTechWeight').required = true;
            $('#inputBosPriceWeight').required = true;
        } else if (val === 'lowest_price_per_point') {
            weightsGroup.style.display = 'none';
            maxPointsGroup.style.display = 'none';
            $('#inputBosMaxPoints').required = false;
            $('#inputBosTechWeight').required = false;
            $('#inputBosPriceWeight').required = false;
        } else {
            // lowest_price or empty
            weightsGroup.style.display = 'none';
            maxPointsGroup.style.display = 'none';
            $('#inputBosMaxPoints').required = false;
            $('#inputBosTechWeight').required = false;
            $('#inputBosPriceWeight').required = false;
        }
    });
}

if ($('#formBasisOfSelection')) {
    $('#formBasisOfSelection').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fileId = $('#bosFileId').value;
        
        const payload = {
            basis_of_selection: $('#inputBosMethod').value || null,
            minimum_points_threshold: $('#inputBosMinimumPoints').value || null,
            maximum_technical_points: $('#inputBosMaxPoints').value || null,
            technical_weight_percent: $('#inputBosTechWeight').value || null,
            price_weight_percent: $('#inputBosPriceWeight').value || null
        };
        
        try {
            await api(`/api/files/${fileId}/basis-of-selection`, {
                method: 'PUT',
                body: JSON.stringify(payload)
            });
            showToast('Basis of Selection saved successfully');
            closeModal();
            viewFileDetail(fileId); // Reload UI
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
}

window.evaluateBids = async function(fileId) {
    const container = $(`#evaluationResults_${fileId}`);
    if (!container) return;
    
    container.style.display = 'block';
    container.innerHTML = '<div style="color:var(--text-muted);">Evaluating bids...</div>';
    
    try {
        const res = await api(`/api/bids/evaluate/${fileId}`);
        
        if (!res.recommended_winner) {
            container.innerHTML = `
                <div style="color:var(--warning);">
                    <strong style="display:block; margin-bottom:4px;">Evaluation Incomplete</strong>
                    ${res.all_bids && res.all_bids.length > 0 ? "No responsive bids could be evaluated based on the current criteria." : "There are no responsive bids to evaluate."}
                </div>`;
            return;
        }
        
        const win = res.recommended_winner;
        const vendorDisp = win.vendor_name ? escapeHtml(win.vendor_name) : (escapeHtml(win.vendor_name_free) || 'Unknown');
        
        let specificsHtml = '';
        if (res.method === 'highest_combined_rating') {
            specificsHtml = `
                <div><span style="font-size:0.8rem; color:var(--text-muted); text-transform:uppercase;">Combined Score</span><br><strong style="color:var(--text-primary);">${win.combined_rating ? win.combined_rating.toFixed(2) : '0.00'} / 100</strong></div>
                <div><span style="font-size:0.8rem; color:var(--text-muted); text-transform:uppercase;">Tech Score</span><br><span style="color:var(--text-primary);">${win.technical_score} / ${res.config.maximum_technical_points}</span> <span style="font-size:0.85rem;">(${win.tech_merit_score ? win.tech_merit_score.toFixed(2) : '0.00'}%)</span></div>
                <div><span style="font-size:0.8rem; color:var(--text-muted); text-transform:uppercase;">Price Score</span><br><span style="color:var(--text-primary);">$${parseFloat(win.bid_amount).toLocaleString()}</span> <span style="font-size:0.85rem;">(${win.pricing_score ? win.pricing_score.toFixed(2) : '0.00'}%)</span></div>
            `;
        } else if (res.method === 'lowest_price_per_point') {
            specificsHtml = `
                <div><span style="font-size:0.8rem; color:var(--text-muted); text-transform:uppercase;">Price per Point</span><br><strong style="color:var(--text-primary);">$${win.metric ? win.metric.toLocaleString() : '0.00'}/pt</strong></div>
                <div><span style="font-size:0.8rem; color:var(--text-muted); text-transform:uppercase;">Tech Score</span><br><span style="color:var(--text-primary);">${win.technical_score}</span></div>
                <div><span style="font-size:0.8rem; color:var(--text-muted); text-transform:uppercase;">Amount</span><br><span style="color:var(--text-primary);">$${parseFloat(win.bid_amount).toLocaleString()}</span></div>
            `;
        } else {
            // lowest_price
            specificsHtml = `
                <div><span style="font-size:0.8rem; color:var(--text-muted); text-transform:uppercase;">Evaluated Amount</span><br><strong style="color:var(--text-primary);">$${parseFloat(win.bid_amount).toLocaleString()}</strong></div>
            `;
        }
        
        let autoWinHtml = '';
        if (!win.is_winner && !res.tied && currentUser.role === 'team_leader') {
            try {
                await api(`/api/bids/${win.id}/winner`, { method: 'PUT', body: '{}' });
                win.is_winner = true;
                autoWinHtml = `<div style="color:#10b981; font-size:0.85rem; margin-top:8px; font-weight:600;">★ Automatically marked as winner</div>`;
                renderBidsForFile(fileId, true);
            } catch (err) {
                console.error("Auto mark winner failed:", err);
            }
        }

        container.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                <div>
                    <strong style="color:var(--text-primary); font-size:1.1rem;">Recommended Winner: <span style="color:var(--accent);">${vendorDisp}</span></strong>
                    <div style="font-size:0.85rem; color:var(--text-muted); margin-top:4px;">Based on <span style="text-transform:capitalize;">${escapeHtml((res.method || '').replace(/_/g, ' '))}</span></div>
                    ${autoWinHtml}
                </div>
                ${!win.is_winner && currentUser.role === 'team_leader' ? `<button class="btn btn-sm btn-primary" onclick="markBidWinner(${win.id}, ${fileId})">Set as Winner</button>` : ''}
            </div>
            <div style="display:flex; gap:24px; margin-top:16px;">
                ${specificsHtml}
            </div>
            ${res.tied ? `<div style="margin-top:12px; color:var(--warning); font-size:0.85rem;"><strong>Note:</strong> Multiple bids had the same evaluation result. Manual selection may be required.</div>` : ''}
        `;
        
    } catch (err) {
        container.innerHTML = `<div style="color:var(--danger);">Error evaluating bids: ${escapeHtml(err.message)}</div>`;
    }
};

// ========================================
// PRIORITY 2: POs & RECEIPTS & INVOICES
// ========================================

async function renderPOsForContract(contractId) {
    const listDiv = $(`#poList_${contractId}`);
    if (!listDiv) return;
    try {
        const pos = await api(`/api/purchase-orders?contract_id=${contractId}`);
        if (!pos || pos.length === 0) {
            listDiv.innerHTML = `<div style="font-size:0.85rem; color:var(--text-muted); padding:8px 0; font-style:italic;">No POs issued yet.</div>`;
            return;
        }
        
        const isLeader = currentUser.role === 'team_leader';
        
        let html = '<div style="display:flex; flex-direction:column; gap:16px;">';
        for (const po of pos) {
            const hasReceipts = parseInt(po.receipt_count) > 0;
            const hasInvoices = parseInt(po.invoice_count) > 0;
            
            // Status coloring
            let poStatusClr = 'var(--text-muted)';
            if (po.status === 'Open') poStatusClr = 'var(--accent-light)';
            if (po.status === 'Received') poStatusClr = '#f59e0b';
            if (po.status === 'Closed') poStatusClr = '#10b981';
            
            html += `
            <div class="card" style="border: 1px solid var(--border-color); box-shadow:none; padding:16px;">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px; padding-bottom:12px; border-bottom:1px dashed var(--border-color);">
                    <div>
                        <div style="font-weight:600; font-size:1.05rem; color:var(--text-primary); display:flex; align-items:center; gap:8px;">
                            ${escapeHtml(po.po_number)}
                            <span class="badge" style="background:transparent; border:1px solid ${poStatusClr}; color:${poStatusClr}; font-weight:600;">${escapeHtml(po.status)}</span>
                        </div>
                        <div style="font-size:0.85rem; color:var(--text-secondary); margin-top:4px;">
                            Date: ${po.po_date.split('T')[0]} &nbsp;|&nbsp; Amount: $${parseFloat(po.amount).toLocaleString()} &nbsp;|&nbsp; By: ${escapeHtml(po.created_by_name)}
                        </div>
                        ${po.description ? `<div style="font-size:0.85rem; color:var(--text-muted); margin-top:6px;">${escapeHtml(po.description)}</div>` : ''}
                    </div>
                    <div style="display:flex; gap:6px;">
                        <button class="btn btn-sm" style="background:var(--bg-secondary); color:var(--text-primary); border:1px solid var(--border-color);" onclick='editPO(${escapeHtml(JSON.stringify(po))})'>Edit PO</button>
                    </div>
                </div>
                
                <div style="display:grid; grid-template-columns: 1fr 1fr; gap:16px;">
                    <!-- Receipts Column -->
                    <div>
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                            <span style="font-size:0.8rem; font-weight:600; text-transform:uppercase; color:var(--text-secondary);">Goods Receipts (${po.receipt_count})</span>
                            <button class="btn-action" title="Add Receipt" onclick="openAddReceipt(${po.id}, ${contractId})"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg></button>
                        </div>
                        <div id="receiptList_${po.id}" style="font-size:0.85rem; color:var(--text-muted);">
                            ${hasReceipts ? `<button class="btn-action" style="font-size:0.85rem; text-decoration:underline;" onclick="loadReceipts(${po.id})">View ${po.receipt_count} receipt(s)</button>` : 'No receipts yet.'}
                        </div>
                    </div>
                    
                    <!-- Invoices Column -->
                    <div>
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                            <span style="font-size:0.8rem; font-weight:600; text-transform:uppercase; color:var(--text-secondary);">Invoices (${po.invoice_count})</span>
                            <button class="btn-action" title="Add Invoice" onclick="openAddInvoice(${po.id}, ${contractId})"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg></button>
                        </div>
                        <div id="invoiceList_${po.id}" style="font-size:0.85rem; color:var(--text-muted);">
                            ${hasInvoices ? `<button class="btn-action" style="font-size:0.85rem; text-decoration:underline;" onclick="loadInvoices(${po.id}, ${contractId}, ${isLeader})">View ${po.invoice_count} invoice(s)</button>` : 'No invoices yet.'}
                        </div>
                    </div>
                </div>
            </div>
            `;
        }
        html += '</div>';
        listDiv.innerHTML = html;
        
    } catch (err) {
        listDiv.innerHTML = `<div style="color:var(--danger); font-size:0.85rem;">Error loading POs: ${escapeHtml(err.message)}</div>`;
    }
}

// PO actions
window.openAddPO = function(contractId) {
    $('#formPO').reset();
    $('#editPOId').value = '';
    $('#poContractId').value = contractId;
    $('#modalPOTitle').textContent = 'Add Purchase Order';
    openModal('modalPO');
};

window.editPO = function(po) {
    $('#formPO').reset();
    $('#editPOId').value = po.id;
    $('#poContractId').value = po.contract_id;
    $('#inputPONumber').value = po.po_number;
    $('#inputPODate').value = po.po_date.split('T')[0];
    $('#inputPOAmount').value = po.amount;
    $('#inputPODescription').value = po.description || '';
    $('#modalPOTitle').textContent = 'Edit Purchase Order';
    openModal('modalPO');
};

if ($('#formPO')) {
    $('#formPO').addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
            contract_id: $('#poContractId').value,
            po_number: $('#inputPONumber').value,
            po_date: $('#inputPODate').value,
            amount: $('#inputPOAmount').value,
            description: $('#inputPODescription').value || null
        };
        const poId = $('#editPOId').value;
        try {
            if (poId) await api(`/api/purchase-orders/${poId}`, { method: 'PUT', body: JSON.stringify(payload) });
            else await api('/api/purchase-orders', { method: 'POST', body: JSON.stringify(payload) });
            closeModal('modalPO');
            showToast(poId ? 'PO updated' : 'PO created');
            renderPOsForContract(payload.contract_id);
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
}

// Receipts
window.openAddReceipt = function(poId, contractId) {
    $('#formReceipt').reset();
    $('#receiptPOId').value = poId;
    // stash contractId for refreshing
    $('#formReceipt').dataset.contractId = contractId;
    $('#inputReceiptDate').value = new Date().toISOString().split('T')[0];
    openModal('modalReceipt');
};

if ($('#formReceipt')) {
    $('#formReceipt').addEventListener('submit', async (e) => {
        e.preventDefault();
        const poId = $('#receiptPOId').value;
        const payload = {
            receipt_date: $('#inputReceiptDate').value,
            received_quantity: $('#inputReceiptQty').value || null,
            received_by_name: $('#inputReceiptBy').value || null,
            notes: $('#inputReceiptNotes').value || null
        };
        try {
            await api(`/api/purchase-orders/${poId}/receipts`, { method: 'POST', body: JSON.stringify(payload) });
            closeModal('modalReceipt');
            showToast('Receipt logged');
            // Refresh the POs view to reflect new count and possibly new status "Received"
            const contractId = $('#formReceipt').dataset.contractId;
            if (contractId) renderPOsForContract(contractId);
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
}

window.loadReceipts = async function(poId) {
    const rDiv = $(`#receiptList_${poId}`);
    rDiv.innerHTML = 'Loading...';
    try {
        const lists = await api(`/api/purchase-orders/${poId}/receipts`);
        if (lists.length === 0) { rDiv.innerHTML = 'No receipts.'; return; }
        rDiv.innerHTML = lists.map(r => `
            <div style="background:rgba(255,255,255,0.03); border-radius:4px; padding:6px; margin-bottom:4px; border:1px solid var(--border-color);">
                <strong>${r.receipt_date.split('T')[0]}</strong> &mdash; 
                Qty: ${r.received_quantity || '-'} &mdash; By: ${escapeHtml(r.received_by_name || r.created_by_name)}
                ${r.notes ? `<div style="font-size:0.75rem; color:var(--text-muted);">${escapeHtml(r.notes)}</div>` : ''}
            </div>
        `).join('');
    } catch (err) {
        showToast(err.message, 'error');
    }
};

// Invoices
window.openAddInvoice = function(poId, contractId) {
    $('#formInvoice').reset();
    $('#invoicePOId').value = poId;
    $('#formInvoice').dataset.contractId = contractId; // stash for refresh
    openModal('modalInvoice');
};

if ($('#formInvoice')) {
    $('#formInvoice').addEventListener('submit', async (e) => {
        e.preventDefault();
        const poId = $('#invoicePOId').value;
        const payload = {
            invoice_number: $('#inputInvoiceNumber').value,
            invoice_date: $('#inputInvoiceDate').value,
            amount: $('#inputInvoiceAmount').value,
            due_date: $('#inputInvoiceDue').value || null,
            notes: $('#inputInvoiceNotes').value || null
        };
        try {
            await api(`/api/purchase-orders/${poId}/invoices`, { method: 'POST', body: JSON.stringify(payload) });
            closeModal('modalInvoice');
            showToast('Invoice logged');
            const contractId = $('#formInvoice').dataset.contractId;
            if (contractId) renderPOsForContract(contractId);
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
}

window.loadInvoices = async function(poId, contractId, isLeader) {
    const rDiv = $(`#invoiceList_${poId}`);
    rDiv.innerHTML = 'Loading...';
    try {
        const invoices = await api(`/api/purchase-orders/${poId}/invoices`);
        if (invoices.length === 0) { rDiv.innerHTML = 'No invoices.'; return; }
        rDiv.innerHTML = invoices.map(i => {
            let clr = 'var(--text-muted)';
            if (i.status === 'Approved') clr = '#f59e0b';
            if (i.status === 'Paid') clr = '#10b981';
            if (i.status === 'Rejected') clr = '#ef4444';
            
            const dropdownId = `invoiceStatus_${i.id}`;
            const selectHtml = isLeader ? `
                <select id="${dropdownId}" onchange="changeInvoiceStatus(${i.id}, this.value, ${poId}, ${contractId})" style="margin-left:auto; font-size:0.75rem; padding:2px 4px; background:var(--bg-primary); border:1px solid var(--border-color); color:var(--text-primary); border-radius:3px;">
                    <option value="Pending" ${i.status === 'Pending' ? 'selected' : ''}>Pending</option>
                    <option value="Approved" ${i.status === 'Approved' ? 'selected' : ''}>Approved</option>
                    <option value="Paid" ${i.status === 'Paid' ? 'selected' : ''}>Paid</option>
                    <option value="Rejected" ${i.status === 'Rejected' ? 'selected' : ''}>Rejected</option>
                </select>
            ` : `<span style="margin-left:auto; font-size:0.75rem; font-weight:bold; color:${clr};">${escapeHtml(i.status)}</span>`;

            return `
            <div style="background:rgba(255,255,255,0.03); border-radius:4px; padding:6px; margin-bottom:4px; border:1px solid var(--border-color); display:flex; flex-direction:column; gap:4px;">
                <div style="display:flex; align-items:center;">
                    <strong>${escapeHtml(i.invoice_number)}</strong> &nbsp;|&nbsp; $${parseFloat(i.amount).toLocaleString()}
                    ${selectHtml}
                </div>
                <div style="color:var(--text-secondary); font-size:0.75rem;">
                    Date: ${i.invoice_date.split('T')[0]} ${i.due_date ? `&nbsp;|&nbsp; Due: ${i.due_date.split('T')[0]}` : ''}
                </div>
            </div>
            `;
        }).join('');
    } catch (err) {
        showToast(err.message, 'error');
    }
};

window.changeInvoiceStatus = async function(invoiceId, status, poId, contractId) {
    try {
        await api(`/api/purchase-orders/invoices/${invoiceId}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
        showToast('Invoice status updated');
        // Refresh invoice list
        const isLeader = currentUser.role === 'team_leader';
        loadInvoices(poId, contractId, isLeader);
    } catch (err) {
        showToast(err.message, 'error');
        // Re-load to reset select if failed
        const isLeader = currentUser.role === 'team_leader';
        loadInvoices(poId, contractId, isLeader);
    }
};

// Ensure loading the vendors view triggers fetch
// Ensure loading the vendors view triggers fetch
const origLoadPage = window.loadPage;
window.loadPage = function(page) {
    if (page === 'vendors') loadVendors();
    if (origLoadPage) origLoadPage(page);
};

// ===== Executive Reports Priority 3 =====
async function loadReports() {
    const reportError = $('#reportError');
    reportError.hidden = true;
    try {
        const data = await api('/api/reports/dashboard');
        if (!data) return;
        // A missing route can return the SPA HTML fallback, parsed as an empty object.
        // Do not present unavailable reporting data as genuine zero-valued metrics.
        if (!Object.prototype.hasOwnProperty.call(data, 'totalSpend')) {
            throw new Error('Reports are currently unavailable. Please contact your administrator.');
        }

        // Populate Top Stats
        $('#repTotalSpend').textContent = '$' + (data.totalSpend || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        $('#repSlaCompliance').textContent = (data.slaCompliance || 0) + '%';
        $('#repExpiringContracts').textContent = (data.expiringContracts ? data.expiringContracts.length : 0);

        // Process Area Chart
        const procChart = $('#repProcessChart');
        procChart.innerHTML = '';
        if (data.byProcess && data.byProcess.length > 0) {
            const max = Math.max(...data.byProcess.map(p => parseInt(p.count)));
            data.byProcess.forEach(p => {
                const w = Math.max((parseInt(p.count) / max) * 100, 2);
                procChart.insertAdjacentHTML('beforeend', `
                    <div class="bar-row">
                        <div class="bar-label">${escHtml(p.process_name.replace(/_/g, ' '))}</div>
                        <div class="bar-track">
                            <div class="bar-fill bg-success" style="width: ${w}%;"></div>
                        </div>
                        <div class="bar-value">${p.count}</div>
                    </div>
                `);
            });
        } else {
            procChart.innerHTML = '<div class="empty-state">No files tracked yet</div>';
        }

        // Intake Trend Chart (Months)
        const inChart = $('#repIntakeChart');
        inChart.innerHTML = '';
        if (data.intakeTrend && data.intakeTrend.length > 0) {
            const maxReq = Math.max(...data.intakeTrend.map(i => parseInt(i.count)));
            data.intakeTrend.forEach(i => {
                const w = Math.max((parseInt(i.count) / maxReq) * 100, 2);
                inChart.insertAdjacentHTML('beforeend', `
                    <div class="bar-row">
                        <div class="bar-label" style="width:80px;">${escHtml(i.month)}</div>
                        <div class="bar-track">
                            <div class="bar-fill" style="width: ${w}%; background-color: var(--primary);"></div>
                        </div>
                        <div class="bar-value">${i.count}</div>
                    </div>
                `);
            });
        } else {
            inChart.innerHTML = '<div class="empty-state">No triage data available</div>';
        }

        // Vendors
        const tbodyVendors = $('#repVendorsTable tbody');
        tbodyVendors.innerHTML = '';
        if (data.topVendors && data.topVendors.length > 0) {
            data.topVendors.forEach(v => {
                const val = parseFloat(v.total_value) || 0;
                tbodyVendors.insertAdjacentHTML('beforeend', `
                    <tr>
                        <td>${escHtml(v.vendor_name)}</td>
                        <td>${v.contract_count}</td>
                        <td style="font-weight: 600;">$${val.toLocaleString(undefined, {minimumFractionDigits: 2})}</td>
                    </tr>
                `);
            });
        } else {
            tbodyVendors.innerHTML = '<tr><td colspan="3" class="text-center" style="color:var(--text-muted); padding:20px;">No contract awards yet</td></tr>';
        }

        // Expirations
        const tbodyExp = $('#repExpiringTable tbody');
        tbodyExp.innerHTML = '';
        if (data.expiringContracts && data.expiringContracts.length > 0) {
            data.expiringContracts.forEach(c => {
                const dList = new Date(c.final_end_date).toLocaleDateString();
                tbodyExp.insertAdjacentHTML('beforeend', `
                    <tr>
                        <td>
                            <div>${escHtml(c.contract_number || 'N/A')}</div>
                            <div style="font-size:0.8rem; color:var(--text-muted);">PR: ${escHtml(c.pr_number)}</div>
                        </td>
                        <td>${escHtml(c.contractor_name || 'N/A')}</td>
                        <td style="color: var(--warning); font-weight: 600;">${dList}</td>
                    </tr>
                `);
            });
        } else {
            tbodyExp.innerHTML = '<tr><td colspan="3" class="text-center" style="color:var(--text-muted); padding:20px;">No contracts expiring in the next 90 days</td></tr>';
        }

    } catch (err) {
        reportError.textContent = err.message;
        reportError.hidden = false;
        ['repTotalSpend', 'repSlaCompliance', 'repExpiringContracts'].forEach(id => { $(`#${id}`).textContent = '—'; });
        $('#repProcessChart').textContent = 'Report data unavailable';
        $('#repIntakeChart').textContent = 'Report data unavailable';
        $('#repVendorsTable tbody').innerHTML = '<tr><td colspan="3">Report data unavailable</td></tr>';
        $('#repExpiringTable tbody').innerHTML = '<tr><td colspan="3">Report data unavailable</td></tr>';
    }
}

// Export SLA Performance Report
$('#btnExportSLA')?.addEventListener('click', async () => {
    try {
        const btn = $('#btnExportSLA');
        btn.disabled = true;
        btn.innerHTML = '<div class="spinner"></div> Exporting...';
        
        const rawData = await api('/api/reports/sla');
        if (!rawData || rawData.length === 0) {
            showToast('No SLA data available to export', 'error');
            btn.disabled = false;
            btn.innerHTML = 'Export SLA Report';
            return;
        }

        // Convert data logic to Excel
        const wsData = [];
        wsData.push(['Officer Name', 'Process Type', 'Step Name', 'PR Number', 'Started At', 'Completed At', 'SLA Target (Days)', 'SLA Met']);
        
        rawData.forEach(row => {
            wsData.push([
                row.officer_name,
                row.process_name,
                row.step_name,
                row.pr_number,
                row.started_at ? new Date(row.started_at).toLocaleString() : '',
                row.completed_at ? new Date(row.completed_at).toLocaleString() : '',
                row.sla_days,
                row.sla_met ? 'Yes' : 'No'
            ]);
        });

        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.aoa_to_sheet(wsData);
        
        XLSX.utils.book_append_sheet(wb, ws, "SLA Performance");
        XLSX.writeFile(wb, `SLA_Performance_Report_${new Date().toISOString().split('T')[0]}.xlsx`);

        showToast('SLA Report downloaded successfully');

        btn.disabled = false;
        btn.innerHTML = 'Export SLA Report';
    } catch (err) {
        showToast(err.message, 'error');
        $('#btnExportSLA').disabled = false;
        $('#btnExportSLA').innerHTML = 'Export SLA Report';
    }
});

// ===== PG-5 Team Leadership =====
let teamLeadershipOfficers = [];
let cachedPg5Reviews = [];
let cachedPg5Actions = [];
let pendingPg5NoteAction = null;

function formatPg5ReviewNotes(review) {
    const parts = [];
    if (review.submission_note) parts.push(`<div><strong>Submission:</strong> ${escapeHtml(review.submission_note)}</div>`);
    if (review.decision_note) parts.push(`<div><strong>Decision:</strong> ${escapeHtml(review.decision_note)}</div>`);
    return parts.length ? parts.join('') : '<span style="color:var(--text-muted);">—</span>';
}

function getLeaderReviewChoices(status) {
    const map = {
        submitted: ['reviewing', 'returned', 'conditionally cleared', 'cleared', 'escalated'],
        reviewing: ['returned', 'conditionally cleared', 'cleared', 'escalated'],
        resubmitted: ['reviewing', 'returned', 'conditionally cleared', 'cleared', 'escalated'],
        'conditionally cleared': ['cleared', 'returned', 'escalated'],
        escalated: ['reviewing', 'returned', 'conditionally cleared', 'cleared']
    };
    return map[status] || [];
}

function renderPg5ReviewsTable() {
    const filter = $('#tlReviewFilterStatus')?.value || '';
    const activeStatuses = ['submitted', 'reviewing', 'returned', 'resubmitted', 'escalated'];
    const rows = cachedPg5Reviews.filter(r => {
        if (!filter) return true;
        if (filter === 'active') return activeStatuses.includes(r.status);
        return r.status === filter;
    });
    if (!rows.length) {
        $('#tlReviewsBody').innerHTML = '<tr><td colspan="6">No PG-5 reviews match this filter.</td></tr>';
        return;
    }
    if (currentUser?.role === 'officer') {
        $('#tlReviewsBody').innerHTML = rows.map(review => {
            const control = review.status === 'returned'
                ? `<button class="btn btn-primary btn-sm" onclick="resubmitPg5Review(${review.id})">Resubmit</button>`
                : `<span class="badge">${escapeHtml(review.status)}</span>`;
            return `<tr><td>${escapeHtml(review.pr_number)} — ${escapeHtml(review.title)}</td><td>${escapeHtml(review.officer_name)}</td><td>${escapeHtml(review.gate)}</td><td>${control}</td><td>${formatPg5ReviewNotes(review)}</td><td>${new Date(review.updated_at).toLocaleDateString()}</td></tr>`;
        }).join('');
        return;
    }
    $('#tlReviewsBody').innerHTML = rows.map(r => {
        const choices = getLeaderReviewChoices(r.status);
        const controls = choices.length
            ? `<select class="select-input" onchange="updatePg5Review(${r.id}, this.value, this)"><option value="">${escapeHtml(r.status)}</option>${choices.map(s => `<option value="${s}">${escapeHtml(s)}</option>`).join('')}</select>`
            : `<span class="badge">${escapeHtml(r.status)}</span>`;
        return `<tr><td>${escapeHtml(r.pr_number)} — ${escapeHtml(r.title)}</td><td>${escapeHtml(r.officer_name)}</td><td>${escapeHtml(r.gate)}</td><td>${controls}</td><td>${formatPg5ReviewNotes(r)}</td><td>${new Date(r.updated_at).toLocaleDateString()}</td></tr>`;
    }).join('');
}

function renderPg5OwnerActionsList() {
    const filter = $('#tlActionFilterStatus')?.value || 'open';
    const rows = cachedPg5Actions.filter(a => {
        const completed = Boolean(a.completed_at);
        if (filter === 'open') return !completed;
        if (filter === 'completed') return completed;
        return true;
    });
    $('#tlOwnerActionsList').innerHTML = rows.length ? rows.map(a => {
        const completed = Boolean(a.completed_at);
        const fileTag = a.pr_number ? ` · File ${escapeHtml(a.pr_number)}` : '';
        return `<div class="notification-item"><strong>${escapeHtml(a.business_owner)} · ${new Date(a.action_month).toLocaleDateString()}${fileTag}</strong><p>${escapeHtml(a.action)}</p><small>Due: ${a.due_date ? new Date(a.due_date).toLocaleDateString() : 'Not scheduled'} · ${completed ? 'Completed' : 'Open'}</small><div style="margin-top:8px;"><button class="btn btn-secondary btn-sm" onclick="completeBusinessOwnerAction(${a.id}, ${!completed})">${completed ? 'Reopen' : 'Complete'}</button></div></div>`;
    }).join('') : '<p class="form-hint">No business-owner actions match this filter.</p>';
}

function teamLeadershipOptions(rows) {
    return rows.map(o => `<option value="${o.id}">${escapeHtml(o.name)} — ${escapeHtml(o.officer_classification || 'Unclassified')}</option>`).join('');
}

async function loadPg5ActiveFiles() {
    const files = [];
    let page = 1;
    let total;
    do {
        const payload = await api(`/api/files?status=Active&limit=100&page=${page}`);
        files.push(...normalizeFilesResponse(payload));
        total = payload.total;
        page++;
    } while (files.length < total);
    return files.filter(file => file.status === 'Active');
}

function renderPg5ReviewChoices(files, metadata, fileId, gateId) {
    $(`#${fileId}`).innerHTML = '<option value="">Select an active file</option>' + files.map(file =>
        `<option value="${file.id}">${escapeHtml(file.pr_number)} — ${escapeHtml(file.title)}</option>`
    ).join('');
    $(`#${gateId}`).innerHTML = metadata.review_gates.map(gate =>
        `<option value="${escapeHtml(gate)}">${escapeHtml(gate)}</option>`
    ).join('');
}

async function loadTeamLeadership() {
    if (!currentUser || !['admin', 'team_leader', 'officer'].includes(currentUser.role)) return;
    const error = $('#teamLeadershipError');
    error.style.display = 'none';
    try {
        if (currentUser.role === 'officer') {
            if (typeof window.switchTlTab === 'function') window.switchTlTab('reviews');
            const [reviews, files, metadata] = await Promise.all([
                api('/api/team-leadership/reviews'),
                loadPg5ActiveFiles(),
                api('/api/team-leadership/metadata')
            ]);
            renderPg5ReviewChoices(files, metadata, 'tlReviewFile', 'tlReviewGate');
            cachedPg5Reviews = reviews || [];
            renderPg5ReviewsTable();
            return;
        }

        const [summary, reviews, checkins, actions, checkpoints, officers, files, metadata] = await Promise.all([
            api('/api/team-leadership/management-summary'),
            api('/api/team-leadership/reviews'),
            api('/api/team-leadership/weekly-checkins'),
            api('/api/team-leadership/business-owner-actions'),
            api('/api/team-leadership/performance-checkpoints'),
            api('/api/officers'),
            loadPg5ActiveFiles(),
            api('/api/team-leadership/metadata')
        ]);
        renderPg5ReviewChoices(files, metadata, 'tlCompletedReviewFile', 'tlCompletedReviewGate');
        if ($('#tlActionFile')) {
            $('#tlActionFile').innerHTML = '<option value="">No linked file (optional)</option>' + files.map(file =>
                `<option value="${file.id}">${escapeHtml(file.pr_number)} — ${escapeHtml(file.title)}</option>`
            ).join('');
        }
        teamLeadershipOfficers = officers || [];
        $('#tlActiveFiles').textContent = summary.portfolio.active;
        $('#tlPendingReviews').textContent = summary.reviews.pending;
        $('#tlOpenActions').textContent = summary.actions.open;

        const officerOptions = teamLeadershipOptions(teamLeadershipOfficers);
        ['tlClassificationOfficer', 'tlCheckinOfficer', 'tlCheckpointOfficer', 'tlBriefOfficer'].forEach(id => {
            if ($(`#${id}`)) $(`#${id}`).innerHTML = officerOptions;
        });
        if (typeof window.loadBriefingsAndChasing === 'function') {
            window.loadBriefingsAndChasing();
        }
        const teams = [...new Map(teamLeadershipOfficers.filter(o => o.team_id).map(o => [o.team_id, o.team_name || `Team ${o.team_id}`])).entries()];
        $('#tlActionTeam').innerHTML = teams.map(([id, name]) => `<option value="${id}">${escapeHtml(name)}</option>`).join('');

        cachedPg5Reviews = reviews || [];
        renderPg5ReviewsTable();

        $('#tlCheckinsList').innerHTML = checkins.length ? checkins.map(c =>
            `<div class="notification-item"><strong>${escapeHtml(c.officer_name)} · ${new Date(c.week_start).toLocaleDateString()}</strong><p>${escapeHtml(c.operational_summary)}</p><small>Blockers: ${escapeHtml(c.blockers || 'None')} · Decisions: ${escapeHtml(c.decisions || 'None')} · Actions: ${escapeHtml(c.actions || 'None')}</small></div>`
        ).join('') : '<p class="form-hint">No weekly check-ins.</p>';

        cachedPg5Actions = actions || [];
        renderPg5OwnerActionsList();

        $('#tlCheckpointsList').innerHTML = checkpoints.length ? checkpoints.map(p =>
            `<div class="notification-item"><strong>${escapeHtml(p.officer_name)} · ${escapeHtml(p.checkpoint_type)} ${p.year}</strong><p>Due ${new Date(p.due_date).toLocaleDateString()}</p><small>Completed: ${p.completion_date || '—'} · HR record: ${p.hr_record_date || '—'} · Follow-up: ${p.followup_date || '—'}</small></div>`
        ).join('') : '<p class="form-hint">No performance checkpoints scheduled.</p>';
        $('#tlCheckpointYear').value ||= new Date().getFullYear();
    } catch (err) {
        error.textContent = err.message;
        error.style.display = 'block';
    }
}

function openPg5NoteModal({ title, prompt, required = false, onSubmit, onCancel }) {
    pendingPg5NoteAction = { required, onSubmit, onCancel };
    $('#pg5NoteModalTitle').textContent = title;
    $('#pg5NoteModalPrompt').textContent = prompt;
    $('#pg5NoteInput').value = '';
    $('#pg5NoteInput').required = required;
    $('#modalPg5Note').classList.add('open');
    $('#pg5NoteInput').focus();
}

function closePg5NoteModal(cancelled = true) {
    $('#modalPg5Note').classList.remove('open');
    const action = pendingPg5NoteAction;
    pendingPg5NoteAction = null;
    if (cancelled && action?.onCancel) action.onCancel();
}

$('#btnClosePg5Note')?.addEventListener('click', () => closePg5NoteModal(true));
$('#btnCancelPg5Note')?.addEventListener('click', () => closePg5NoteModal(true));
$('#formPg5NoteModal')?.addEventListener('submit', async e => {
    e.preventDefault();
    const action = pendingPg5NoteAction;
    if (!action) return;
    const note = $('#pg5NoteInput').value.trim();
    if (action.required && !note) return;
    closePg5NoteModal(false);
    await action.onSubmit(note);
});

$('#tlReviewFilterStatus')?.addEventListener('change', () => renderPg5ReviewsTable());
$('#tlActionFilterStatus')?.addEventListener('change', () => renderPg5OwnerActionsList());

async function updatePg5Review(reviewId, status, selectEl) {
    if (!status) return;
    openPg5NoteModal({
        title: `Mark Review: ${status}`,
        prompt: `Record a decision note for moving this review to "${status}" (optional):`,
        required: false,
        onCancel: () => { if (selectEl) selectEl.value = ''; },
        onSubmit: async note => {
            try {
                await api(`/api/team-leadership/reviews/${reviewId}/status`, {
                    method: 'PUT', body: JSON.stringify({ status, decision_note: note })
                });
                showToast('Review updated');
                loadTeamLeadership();
            } catch (err) {
                if (selectEl) selectEl.value = '';
                showToast(err.message, 'error');
            }
        }
    });
}
window.updatePg5Review = updatePg5Review;

async function resubmitPg5Review(reviewId) {
    openPg5NoteModal({
        title: 'Resubmit PG-5 Review',
        prompt: 'Describe what changed before resubmitting:',
        required: true,
        onSubmit: async note => {
            try {
                await api(`/api/team-leadership/reviews/${reviewId}/status`, {
                    method: 'PUT', body: JSON.stringify({ status: 'resubmitted', submission_note: note })
                });
                showToast('Review resubmitted');
                loadTeamLeadership();
            } catch (err) { showToast(err.message, 'error'); }
        }
    });
}
window.resubmitPg5Review = resubmitPg5Review;

async function completeBusinessOwnerAction(actionId, completed) {
    try {
        await api(`/api/team-leadership/business-owner-actions/${actionId}/status`, {
            method: 'PUT', body: JSON.stringify({ completed })
        });
        showToast(completed ? 'Action completed' : 'Action reopened');
        loadTeamLeadership();
    } catch (err) { showToast(err.message, 'error'); }
}
window.completeBusinessOwnerAction = completeBusinessOwnerAction;

$('#formPg5CompletedReview')?.addEventListener('submit', async e => {
    e.preventDefault();
    const button = e.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
        await api('/api/team-leadership/reviews', { method: 'POST', body: JSON.stringify({
            file_id: Number($('#tlCompletedReviewFile').value), gate: $('#tlCompletedReviewGate').value,
            status: $('#tlCompletedReviewOutcome').value, decision_note: $('#tlCompletedReviewNote').value
        }) });
        $('#tlCompletedReviewNote').value = '';
        showToast('Completed review recorded');
        await loadTeamLeadership();
    } catch (err) { showToast(err.message, 'error'); }
    finally { button.disabled = false; }
});

$('#formPg5ReviewSubmission')?.addEventListener('submit', async e => {
    e.preventDefault();
    try {
        await api('/api/team-leadership/reviews', { method: 'POST', body: JSON.stringify({
            file_id: Number($('#tlReviewFile').value), gate: $('#tlReviewGate').value,
            submission_note: $('#tlReviewSubmissionNote').value
        }) });
        $('#tlReviewSubmissionNote').value = '';
        showToast('Review submitted');
        loadTeamLeadership();
    } catch (err) { showToast(err.message, 'error'); }
});

$('#formOfficerClassification')?.addEventListener('submit', async e => {
    e.preventDefault();
    try {
        await api(`/api/team-leadership/officers/${$('#tlClassificationOfficer').value}/classification`, {
            method: 'PUT', body: JSON.stringify({ classification: $('#tlOfficerClassification').value })
        });
        showToast('Officer classification saved');
        loadTeamLeadership();
    } catch (err) { showToast(err.message, 'error'); }
});

$('#formWeeklyCheckin')?.addEventListener('submit', async e => {
    e.preventDefault();
    try {
        await api('/api/team-leadership/weekly-checkins', { method: 'POST', body: JSON.stringify({
            officer_id: Number($('#tlCheckinOfficer').value), week_start: $('#tlCheckinWeek').value,
            operational_summary: $('#tlOperationalSummary').value, blockers: $('#tlBlockers').value,
            decisions: $('#tlDecisions').value, actions: $('#tlActions').value
        }) });
        showToast('Weekly check-in saved');
        loadTeamLeadership();
    } catch (err) { showToast(err.message, 'error'); }
});

$('#formOwnerAction')?.addEventListener('submit', async e => {
    e.preventDefault();
    try {
        const linkedFileId = $('#tlActionFile')?.value ? Number($('#tlActionFile').value) : null;
        await api('/api/team-leadership/business-owner-actions', { method: 'POST', body: JSON.stringify({
            team_id: Number($('#tlActionTeam').value), file_id: linkedFileId,
            business_owner: $('#tlBusinessOwner').value,
            action_month: `${$('#tlActionMonth').value}-01`, action: $('#tlOwnerAction').value,
            due_date: $('#tlOwnerActionDue').value || null
        }) });
        $('#tlOwnerAction').value = '';
        showToast('Business-owner action added');
        loadTeamLeadership();
    } catch (err) { showToast(err.message, 'error'); }
});

// Load public environment label (e.g. DEV badge)
fetch(API + '/api/config')
    .then(r => (r.ok ? r.json() : null))
    .then(cfg => {
        if (cfg?.envLabel && $('#envBadge')) {
            $('#envBadge').textContent = cfg.envLabel;
            $('#envBadge').style.display = 'inline-block';
        }
    })
    .catch(() => {});

$('#formPerformanceCheckpoint')?.addEventListener('submit', async e => {
    e.preventDefault();
    try {
        await api('/api/team-leadership/performance-checkpoints', { method: 'POST', body: JSON.stringify({
            officer_id: Number($('#tlCheckpointOfficer').value), year: Number($('#tlCheckpointYear').value),
            checkpoint_type: $('#tlCheckpointType').value, due_date: $('#tlCheckpointDue').value,
            completion_date: $('#tlCheckpointCompletion').value || null,
            hr_record_date: $('#tlCheckpointHr').value || null,
            followup_date: $('#tlCheckpointFollowup').value || null
        }) });
        showToast('Performance checkpoint schedule saved');
        loadTeamLeadership();
    } catch (err) { showToast(err.message, 'error'); }
});
