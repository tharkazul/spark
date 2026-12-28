async function fetchUsage() {
    try {
        const token = localStorage.getItem('nana_token');
        if (!token) {
            showLoginModal();
            return;
        }

        const response = await fetch('/api/admin/usage', {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            if (response.status === 403) {
                localStorage.removeItem('nana_token');
                showLoginModal('This account does not have admin access. Please sign in with an admin account.');
                return;
            }
            if (response.status === 401) {
                localStorage.removeItem('nana_token');
                showLoginModal();
                return;
            }
            throw new Error(`Failed to fetch: ${response.status}`);
        }

        const users = await response.json();
        allUsers = Array.isArray(users) ? users : [];
        refreshUserViews();
    } catch (err) {
        showError("Could not load user data. Are you an admin?");
        console.error(err);
    }
}

// --- User table: sorting and per-column filters ---------------------------------
// Every column is described once here; the header buttons, the filter row and the
// comparison logic are all generated from this list. Default view: ID ascending.

const CONNECTIONS = [
    ['strava_connected', 'Strava'],
    ['garmin_connected', 'Garmin'],
    ['suunto_connected', 'Suunto'],
    ['trainerday_connected', 'TrainerDay'],
    ['wahoo_connected', 'Wahoo'],
    ['apple_health_connected', 'Apple Health'],
    ['apple_watch_connected', 'Apple Watch'],
];
const DEVICES = [
    ['ios_device', 'iOS'],
    ['android_device', 'Android'],
];
const TAG_STYLE = {
    Strava: 'bg-orange-100 text-orange-800', Garmin: 'bg-blue-100 text-blue-800', Suunto: 'bg-red-100 text-red-800',
    TrainerDay: 'bg-indigo-100 text-indigo-800', Wahoo: 'bg-sky-100 text-sky-800',
    'Apple Health': 'bg-pink-100 text-pink-800', 'Apple Watch': 'bg-purple-100 text-purple-800',
    iOS: 'bg-gray-800 text-white', Android: 'bg-green-100 text-green-800',
};
const tagChips = (names) => names.map(n => `<span class="${TAG_STYLE[n] || 'bg-gray-100 text-gray-800'} text-xs px-2 py-1 rounded font-medium whitespace-nowrap">${esc(n)}</span>`).join('')
    || '<span class="text-gray-400 text-xs italic">None</span>';
const TIERS = [['free', 'Free'], ['rooka_plus', 'Rooka+'], ['premium', 'Premium'], ['admin', 'Admin']];
// Same list the app accepts in POST /api/user/settings/language.
const LANGUAGES = [['en', 'English'], ['nl', 'Dutch'], ['de', 'German'], ['es', 'Spanish'], ['fr', 'French'], ['pt', 'Portuguese']];
const languageName = (code) => (LANGUAGES.find(([c]) => c === code) || [code, code])[1];
const TIER_ORDER = { free: 0, rooka_plus: 1, premium: 2, admin: 3 };

const USER_COLUMNS = [
    { key: 'id', label: 'ID', type: 'number', value: u => Number(u.id) || 0 },
    { key: 'username', label: 'Username', type: 'text', value: u => u.username || '' },
    { key: 'test', label: 'Test', type: 'choice', options: [['1', 'Test'], ['0', 'Real']],
      value: u => (u.is_test_account ? '1' : '0') },
    { key: 'logins', label: 'Logins', type: 'number', value: u => u.login_count || 0 },
    { key: 'chats', label: 'Chats', type: 'number', value: u => u.chat_count || 0 },
    { key: 'tier', label: 'Tier', type: 'choice', options: TIERS,
      value: u => u.subscription_tier || 'free', sortValue: u => TIER_ORDER[u.subscription_tier || 'free'] ?? 0 },
    { key: 'language', label: 'Language', type: 'choice', options: LANGUAGES,
      value: u => u.language || 'en', sortValue: u => languageName(u.language || 'en') },
    { key: 'plusClicks', label: 'Rooka+ Clicks', type: 'number', value: u => u.rooka_plus_clicks || 0 },
    { key: 'dataReq', label: 'Data Req.', type: 'number', value: u => u.data_request_clicks || 0 },
    { key: 'personal', label: 'Personal Tokens', type: 'number', value: u => u.daily_token_usage || 0 },
    { key: 'common', label: 'Common Tokens', type: 'number', value: u => u.common_token_usage || 0 },
    { key: 'devices', label: 'Devices', type: 'tags', options: DEVICES,
      value: u => DEVICES.filter(([k]) => u[k]).map(([, name]) => name),
      sortValue: u => DEVICES.reduce((s, [k], i) => s + (u[k] ? i + 1 : 0), 0) },
    { key: 'build', label: 'Build', type: 'text', defaultSortDir: 'desc',
      value: u => u.app_version || '' },
    { key: 'connections', label: 'Connections', type: 'tags', options: CONNECTIONS,
      value: u => CONNECTIONS.filter(([k]) => u[k]).map(([, name]) => name),
      sortValue: u => CONNECTIONS.filter(([k]) => u[k]).length },
];

let allUsers = [];
let lastUserViewRows = null; // the table's rows as filtered and sorted, for the CSV export
const userView = { sortKey: 'id', sortDir: 'asc', filters: {} };

// Test accounts (ticked in the Test column) are hidden from the table, the stat cards and
// the Users charts while this is on. Remembered per browser; on by default.
let hideTestUsers = true;
try { hideTestUsers = localStorage.getItem('admin_hide_test_users') !== '0'; } catch (e) { }
const visibleUsers = () => (hideTestUsers ? allUsers.filter(u => !u.is_test_account) : allUsers);

function refreshUserViews() {
    document.querySelectorAll('.hide-test-toggle').forEach(el => { el.checked = hideTestUsers; });
    const tests = allUsers.filter(u => u.is_test_account).length;
    document.querySelectorAll('.hide-test-count').forEach(el => { el.textContent = tests ? `(${tests})` : ''; });
    applyUserView();
    updateStats(visibleUsers());
    if (typeof renderUserInsights === 'function') renderUserInsights();
    if (typeof renderSurveyResults === 'function') renderSurveyResults();
    // admin-tools.js: the funnel always, the Costs and Support tabs once they have data.
    if (typeof renderUpgradeFunnel === 'function') renderUpgradeFunnel();
    if (typeof renderNeedsAttention === 'function') renderNeedsAttention();
    if (typeof renderFeedbackInbox === 'function') renderFeedbackInbox();
    if (typeof campaignsLoaded !== 'undefined' && campaignsLoaded && typeof renderWaitlistTable === 'function') renderWaitlistTable();
    if (typeof costData !== 'undefined' && costData) renderCosts();
    if (typeof supportLoaded !== 'undefined' && supportLoaded) renderSupport();
}

function setHideTestUsers(on) {
    hideTestUsers = !!on;
    try { localStorage.setItem('admin_hide_test_users', hideTestUsers ? '1' : '0'); } catch (e) { }
    refreshUserViews();
}

async function setTestAccount(user, isTest) {
    try {
        const response = await fetch('/api/admin/set-test-account', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${localStorage.getItem('nana_token')}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: user.id, isTest }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        user.is_test_account = isTest ? 1 : 0;
    } catch (err) {
        console.error(err);
        showError(`Could not update ${user.username}: ${err.message}`);
    }
    refreshUserViews();
}

// Number filters accept 5, >5, >=5, <5, <=5, =5 or a range like 5-10.
function matchesNumber(value, raw) {
    const q = raw.replace(/\s+/g, '');
    if (!q) return true;
    const range = q.match(/^(-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)$/);
    if (range) return value >= Number(range[1]) && value <= Number(range[2]);
    const cmp = q.match(/^(>=|<=|>|<|=)?(-?\d+(?:\.\d+)?)$/);
    if (!cmp) return true; // half-typed input: don't hide everything while typing
    const n = Number(cmp[2]);
    switch (cmp[1]) {
        case '>': return value > n;
        case '>=': return value >= n;
        case '<': return value < n;
        case '<=': return value <= n;
        default: return value === n;
    }
}

function matchesFilter(col, u, raw) {
    if (raw === undefined || raw === '') return true;
    const v = col.value(u);
    if (col.type === 'number') return matchesNumber(v, raw);
    if (col.type === 'text') return String(v).toLowerCase().includes(raw.trim().toLowerCase());
    if (col.type === 'choice') return v === raw;
    if (col.type === 'tags') return raw === '__none' ? v.length === 0 : v.includes(raw);
    return true;
}

function applyUserView() {
    const cols = USER_COLUMNS;
    const filtered = visibleUsers().filter(u => cols.every(c => matchesFilter(c, u, userView.filters[c.key])));
    const col = cols.find(c => c.key === userView.sortKey) || cols[0];
    const key = col.sortValue || col.value;
    const dir = userView.sortDir === 'desc' ? -1 : 1;
    filtered.sort((a, b) => {
        const va = key(a), vb = key(b);
        const r = typeof va === 'string' ? va.localeCompare(vb, undefined, { sensitivity: 'base', numeric: true }) : va - vb;
        // Ties fall back to ID so the order never jumps around between refreshes.
        return r !== 0 ? r * dir : (Number(a.id) - Number(b.id));
    });
    lastUserViewRows = filtered;
    renderTable(filtered);
    updateUserHeader(filtered.length);
}

function setUserSort(key) {
    if (userView.sortKey === key) {
        userView.sortDir = userView.sortDir === 'asc' ? 'desc' : 'asc';
    } else {
        userView.sortKey = key;
        // Text reads naturally A→Z; counts and build versions are usually wanted newest/biggest first.
        const col = USER_COLUMNS.find(c => c.key === key);
        userView.sortDir = (col && col.defaultSortDir) || (col && (col.type === 'text' || key === 'id') ? 'asc' : 'desc');
    }
    applyUserView();
}

function clearUserFilters() {
    userView.filters = {};
    document.querySelectorAll('#userFilterRow [data-filter]').forEach(el => { el.value = ''; });
    applyUserView();
}

function updateUserHeader(shown) {
    document.querySelectorAll('#userHeaderRow [data-sort]').forEach(btn => {
        const active = btn.dataset.sort === userView.sortKey;
        const th = btn.closest('th');
        th.setAttribute('aria-sort', active ? (userView.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
        btn.querySelector('.sort-arrow').textContent = active ? (userView.sortDir === 'asc' ? '▲' : '▼') : '↕';
        btn.querySelector('.sort-arrow').classList.toggle('text-gray-300', !active);
        btn.querySelector('.sort-arrow').classList.toggle('text-purple-600', active);
    });
    const count = document.getElementById('userCount');
    if (count) {
        const active = Object.values(userView.filters).some(v => v !== undefined && v !== '');
        const base = visibleUsers().length;
        const hidden = allUsers.length - base;
        count.textContent = (active ? `Showing ${shown} of ${base}` : `${base} users`) + (hidden ? ` · ${hidden} test hidden` : '');
        document.getElementById('clearUserFilters').classList.toggle('hidden', !active);
    }
}

function buildUserTableHeader() {
    const headerRow = document.getElementById('userHeaderRow');
    const filterRow = document.getElementById('userFilterRow');
    if (!headerRow || !filterRow) return;
    const inputClass = 'w-full min-w-[4.5rem] text-xs font-normal normal-case tracking-normal text-gray-700 bg-white border border-gray-200 rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-purple-300';

    headerRow.innerHTML = '';
    filterRow.innerHTML = '';
    USER_COLUMNS.forEach(col => {
        const th = document.createElement('th');
        th.className = 'text-left px-4 pt-4 pb-2 font-bold text-gray-500 uppercase tracking-wider align-bottom';
        th.innerHTML = `<button type="button" data-sort="${col.key}" class="inline-flex items-center gap-1 uppercase font-bold tracking-wider hover:text-gray-900" title="Sort by ${esc(col.label)}">${esc(col.label)} <span class="sort-arrow text-xs text-gray-300" aria-hidden="true">↕</span></button>`;
        th.querySelector('button').addEventListener('click', () => setUserSort(col.key));
        headerRow.appendChild(th);

        const fth = document.createElement('th');
        fth.className = 'px-4 pb-3';
        let control;
        if (col.type === 'choice' || col.type === 'tags') {
            control = document.createElement('select');
            const opts = col.type === 'choice'
                ? [['', 'All'], ...col.options]
                : [['', 'Any'], ['__none', 'None'], ...col.options.map(([, name]) => [name, name])];
            control.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
            control.addEventListener('change', () => { userView.filters[col.key] = control.value; applyUserView(); });
        } else {
            control = document.createElement('input');
            control.type = 'search';
            control.placeholder = col.type === 'number' ? 'e.g. >5' : 'Search';
            control.title = col.type === 'number' ? 'Number: 5, >5, >=5, <5, <=5 or a range like 5-10' : 'Contains';
            control.addEventListener('input', () => { userView.filters[col.key] = control.value; applyUserView(); });
        }
        control.className = inputClass;
        control.dataset.filter = col.key;
        control.setAttribute('aria-label', `Filter ${col.label}`);
        fth.appendChild(control);
        filterRow.appendChild(fth);
    });

    const actions = document.createElement('th');
    actions.className = 'text-right px-4 pt-4 pb-2 font-bold text-gray-500 uppercase tracking-wider align-bottom';
    actions.textContent = 'Actions';
    headerRow.appendChild(actions);
    const clearCell = document.createElement('th');
    clearCell.className = 'px-4 pb-3 text-right';
    clearCell.innerHTML = '<button type="button" id="clearUserFilters" class="hidden text-xs text-purple-700 hover:underline whitespace-nowrap">Clear filters</button>';
    clearCell.querySelector('button').addEventListener('click', clearUserFilters);
    filterRow.appendChild(clearCell);
    updateUserHeader(0);
}

buildUserTableHeader();

function renderTable(users) {
    const tbody = document.getElementById('userTableBody');
    tbody.innerHTML = '';

    if (!users || users.length === 0) {
        const msg = visibleUsers().length ? 'No users match these filters.' : 'No users found.';
        tbody.innerHTML = `<tr><td colspan="${USER_COLUMNS.length + 1}" class="p-8 text-center text-gray-500">${msg}</td></tr>`;
        return;
    }

    users.forEach(u => {
        const tr = document.createElement('tr');
        tr.dataset.userRow = String(u.id);
        tr.className = u.is_test_account ? "bg-amber-50/60 hover:bg-amber-50 transition" : "hover:bg-gray-50 transition";
        
        const col = (key) => USER_COLUMNS.find(c => c.key === key);
        
        const personalTokens = u.daily_token_usage || 0;
        const commonTokens = u.common_token_usage || 0;
        
        const currentLimit = u.effective_limit || 10000;
        let personalTokenClass = "text-gray-900";
        if (personalTokens >= currentLimit) personalTokenClass = "text-red-600 font-bold";
        else if (personalTokens > currentLimit * 0.8) personalTokenClass = "text-orange-500 font-semibold";

        const tier = u.subscription_tier || 'free';
        const tierSelect = `
            <select data-action="set-tier" class="text-xs bg-gray-50 border border-gray-200 rounded p-1">
                <option value="free" ${tier === 'free' ? 'selected' : ''}>Free</option>
                <option value="rooka_plus" ${tier === 'rooka_plus' ? 'selected' : ''}>Rooka+</option>
                <option value="premium" ${tier === 'premium' ? 'selected' : ''}>Premium</option>
                <option value="admin" ${tier === 'admin' ? 'selected' : ''}>Admin</option>
            </select>
        `;

        const clicks = u.rooka_plus_clicks || 0;
        const clicksDisplay = clicks > 0 ? `<span class="text-green-600 font-bold">${clicks} <svg class="w-4 h-4 inline" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg></span>` : '<span class="text-gray-400">0</span>';

        const dataReq = u.data_request_clicks || 0;
        // When they last asked (GDPR: answer within a month); requests from before 1 Dec 2026 have no date.
        const dataReqDate = u.data_requested_at ? new Date(u.data_requested_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
        const dataReqDisplay = dataReq > 0 ? `<span class="text-blue-600 font-bold flex items-center gap-1" title="${esc(u.data_requested_at || 'date unknown')}">${dataReq}${dataReqDate ? ` <span class="font-normal text-xs text-gray-500">${esc(dataReqDate)}</span>` : ''} <svg class="w-4 h-4 inline" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg></span>` : '<span class="text-gray-400">0</span>';

        tr.innerHTML = `
            <td class="p-4 text-gray-500 tabular-nums">${esc(u.id)}</td>
            <td class="p-4"><button type="button" data-open-user="${esc(u.id)}" class="font-medium text-gray-900 hover:text-purple-700 hover:underline text-left" title="Open the athlete panel">${esc(u.username)}</button></td>
            <td class="p-4"><input type="checkbox" data-action="set-test" class="h-4 w-4 accent-amber-600 cursor-pointer" ${u.is_test_account ? 'checked' : ''} title="Test account: left out of the charts and statistics" aria-label="Mark ${esc(u.username)} as a test account"></td>
            <td class="p-4 text-gray-600">${esc(u.login_count || 0)}</td>
            <td class="p-4 text-gray-600">${esc(u.chat_count || 0)}</td>
            <td class="p-4">${tierSelect}</td>
            <td class="p-4 text-gray-600 whitespace-nowrap">${esc(languageName(u.language || 'en'))}</td>
            <td class="p-4">${clicksDisplay}</td>
            <td class="p-4">${dataReqDisplay}</td>
            <td class="p-4 ${personalTokenClass} whitespace-nowrap">${personalTokens.toLocaleString()} / ${(currentLimit/1000)}k${u.active_bonus ? `<div class="text-xs font-normal text-green-700" title="Extra tokens an admin granted">+${Math.round(u.active_bonus / 1000)}k until ${esc(new Date(`${u.token_bonus_until}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}</div>` : ''}</td>
            <td class="p-4 text-gray-600">${commonTokens.toLocaleString()}</td>
            <td class="p-4">
                <div class="flex flex-wrap gap-1">${tagChips(col('devices').value(u))}</div>
            </td>
            <td class="p-4 whitespace-nowrap">${u.app_version
                ? `<span class="font-mono text-xs bg-gray-100 text-gray-800 px-2 py-1 rounded" title="Active app version, build number, and OTA update (if any)">${esc(u.app_version)}</span>`
                : '<span class="text-gray-400 text-xs italic">—</span>'}</td>
            <td class="p-4">
                <div class="flex flex-wrap gap-1">${tagChips(col('connections').value(u))}</div>
            </td>
            <td class="p-4 text-right flex justify-end items-center gap-4">
                <button type="button" data-action="add-tokens" class="text-xs bg-green-50 text-green-600 hover:bg-green-100 border border-green-200 px-3 py-1 rounded transition whitespace-nowrap">Extra tokens…</button>
                <button type="button" data-action="delete-account" class="text-xs bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 px-3 py-1 rounded transition">Delete Account</button>
            </td>
        `;
        // Usernames are user-chosen, so they are bound here rather than spliced into inline handlers.
        tr.querySelector('[data-action="set-test"]').addEventListener('change', (e) => setTestAccount(u, e.target.checked));
        tr.querySelector('[data-action="set-tier"]').addEventListener('change', (e) => setTier(u.username, e.target.value));
        tr.querySelector('[data-action="add-tokens"]').addEventListener('click', () => openGrantModal(u, fetchUsage));
        tr.querySelector('[data-action="delete-account"]').addEventListener('click', () => deleteAccount(u.username));
        tbody.appendChild(tr);
    });
}

function updateStats(users) {
    document.getElementById('statTotalUsers').innerText = users.length;
    
    const totalPersonal = users.reduce((sum, u) => sum + (u.daily_token_usage || 0), 0);
    const totalCommon = users.reduce((sum, u) => sum + (u.common_token_usage || 0), 0);
    
    document.getElementById('statPersonalTokens').innerText = totalPersonal.toLocaleString();
    document.getElementById('statCommonTokens').innerText = totalCommon.toLocaleString();
}

async function setTier(username, tier) {
    if (!confirm(`Change tier for ${username} to ${tier}?`)) {
        fetchUsage(); // Reset dropdown
        return;
    }

    try {
        const response = await fetch('/api/admin/set-tier', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${localStorage.getItem('nana_token')}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ targetUsername: username, tier: tier })
        });

        const data = await response.json();
        if (response.ok) {
            fetchUsage();
        } else {
            showError(data.error || "Failed to set tier.");
        }
    } catch (err) {
        showError("Network error occurred.");
    }
}

async function deleteAccount(username) {
    const confirmation = prompt(`CRITICAL WARNING: Are you absolutely sure you want to delete the account for ${username}? Type 'DELETE' to confirm.`);
    if (confirmation !== 'DELETE') {
        alert('Deletion cancelled.');
        return;
    }

    try {
        const response = await fetch(`/api/admin/delete-user/${encodeURIComponent(username)}`, {
            method: 'DELETE',
            headers: {
                'Authorization': `Bearer ${localStorage.getItem('nana_token')}`
            }
        });

        const data = await response.json();
        if (response.ok) {
            fetchUsage(); // Refresh the table
        } else {
            showError(data.error || "Failed to delete account.");
        }
    } catch (err) {
        showError("Network error occurred.");
    }
}

function showError(msg) {
    const toast = document.getElementById('errorToast');
    document.getElementById('errorMsg').innerText = msg;
    toast.classList.remove('opacity-0');
    toast.classList.remove('pointer-events-none');
    
    setTimeout(() => {
        toast.classList.add('opacity-0');
        toast.classList.add('pointer-events-none');
    }, 4000);
}

function showLoginModal(errorMsg) {
    const err = document.getElementById('loginError');
    if (err) {
        if (errorMsg) {
            err.innerText = errorMsg;
            err.classList.remove('hidden');
        } else {
            err.classList.add('hidden');
        }
    }
    document.getElementById('loginModal').classList.remove('hidden');
}

function adminLogout() {
    localStorage.removeItem('nana_token');
    allUsers = [];
    if (typeof clearFeedbackPreviewCache === 'function') clearFeedbackPreviewCache();
    showLoginModal();
}

document.getElementById('loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('loginBtn');
    const err = document.getElementById('loginError');
    const user = document.getElementById('username').value;
    const pass = document.getElementById('password').value;
    
    err.classList.add('hidden');
    btn.disabled = true;
    btn.innerText = 'Logging in...';

    try {
        const response = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: user, password: pass })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            localStorage.setItem('nana_token', data.token);
            document.getElementById('loginModal').classList.add('hidden');
            fetchUsage();
            fetchTokenStats();
            fetchDiscounts();
            fetchLiveSessions();
            if (typeof fetchNeedsAttention === 'function') fetchNeedsAttention();
            if (typeof fetchFeedback === 'function') fetchFeedback({ quiet: true });
        } else {
            err.innerText = data.error || 'Login failed';
            err.classList.remove('hidden');
        }
    } catch (error) {
        err.innerText = 'Network error';
        err.classList.remove('hidden');
    } finally {
        btn.disabled = false;
        btn.innerText = 'Sign In';
    }
});

/* ===========================================================================
 * Discount codes
 *
 * A code is three independent choices: what it gives (a free rooka+ period,
 * or a store offer — a RevenueCat offering whose App Store / Google Play
 * products carry the discount), how many athletes may redeem it (one time /
 * limited / unlimited), and when it can be redeemed.
 *
 * The page never shows a discounted price: Apple and Google set what the
 * athlete pays, per country. The "Subscribed" column counts redeemers who
 * then started a paid subscription, which is what tells you which club or
 * creator actually brought in members.
 * ======================================================================== */

let discountBasePricing = { currency: '€', monthly: 6.99, yearly: 69.99 };

function authHeaders(json) {
    const h = { 'Authorization': `Bearer ${localStorage.getItem('nana_token')}` };
    if (json) h['Content-Type'] = 'application/json';
    return h;
}

function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

function money(amount) {
    return `${discountBasePricing.currency}${Number(amount).toFixed(2)}`;
}

function formatDate(iso) {
    if (!iso) return null;
    const d = new Date(iso);
    return isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function plural(n, one, many) {
    return `${n} ${n === 1 ? one : many}`;
}

/** What the code gives, in words. */
function discountEffect(c) {
    if (c.retired) {
        return '<span class="bg-gray-100 text-gray-500 text-xs px-2 py-1 rounded font-semibold whitespace-nowrap" title="Priced the paywall on the server, which the stores never charged. Does nothing now; edit to convert it.">Retired type</span>';
    }
    if (c.discountType === 'free_access') {
        const length = c.durationMonths
            ? plural(c.durationMonths, 'month', 'months')
            : plural(c.durationDays || 0, 'day', 'days');
        return `<span class="bg-green-50 text-green-700 text-xs px-2 py-1 rounded font-semibold whitespace-nowrap">${esc(length)} free</span>`;
    }
    if (c.discountType === 'store_offer') {
        return `<span class="bg-blue-50 text-blue-700 text-xs px-2 py-1 rounded font-semibold whitespace-nowrap">Store offer</span>
                <div class="text-xs text-gray-500 mt-1 font-mono">${esc(c.offeringId)}</div>`;
    }
    return '&mdash;';
}

function usageLabel(c) {
    if (c.redemptionType === 'unlimited') return `Unlimited &middot; ${esc(c.redemptionCount)} used`;
    if (c.redemptionType === 'one_time') return c.redemptionCount > 0 ? 'One time &middot; used' : 'One time &middot; available';
    return `Limited &middot; ${esc(c.redemptionCount)} of ${esc(c.maxRedemptions ?? 0)} used`;
}

function subscribedLabel(c) {
    if (!c.redemptionCount) return '<span class="text-gray-400">&mdash;</span>';
    const pct = Math.round((c.subscribedCount / c.redemptionCount) * 100);
    return `<strong class="text-gray-900">${esc(c.subscribedCount)}</strong> <span class="text-xs text-gray-400">of ${esc(c.redemptionCount)} &middot; ${pct}%</span>`;
}

/**
 * Puts the discount table into a terminal state.
 *
 * The table must never be left showing its "Loading…" placeholder. The error
 * toast fades after four seconds, so a failed load that only toasted was
 * indistinguishable from a request that never came back — it just read as
 * "forever loading".
 */
function showDiscountMessage(message, options) {
    const { summary, isError = false, retry = false } = options || {};
    document.getElementById('discountSummary').innerText = summary || (isError ? 'Could not load codes' : '');
    document.getElementById('discountTableBody').innerHTML = `
        <tr><td colspan="7" class="p-8 text-center ${isError ? 'text-red-600' : 'text-gray-400'}">
            <div>${esc(message)}</div>
            ${retry ? '<button onclick="fetchDiscounts()" class="mt-3 text-sm bg-white border border-gray-300 px-3 py-1 rounded hover:bg-gray-50 shadow-sm transition">&#8635; Try again</button>' : ''}
        </td></tr>`;
}

/** Says what actually went wrong, so a stuck table is self-diagnosing. */
function discountFailureDetail(status, serverMessage) {
    if (!status) return 'Could not reach the server.';
    if (status === 404) {
        return 'This server has no /api/admin/discounts endpoint — it is probably running a build from before discount codes were added, and needs a restart or redeploy.';
    }
    if (serverMessage) return `${serverMessage} (HTTP ${status})`;
    return `The server returned HTTP ${status}.`;
}

async function fetchDiscounts() {
    const token = localStorage.getItem('nana_token');
    if (!token) {
        showLoginModal();
        showDiscountMessage('Sign in as an admin to manage discount codes.', { summary: 'Not signed in' });
        return;
    }

    let response;
    try {
        response = await fetch('/api/admin/discounts', { headers: authHeaders() });
    } catch (err) {
        console.error('Discount fetch failed:', err);
        const detail = discountFailureDetail(0);
        showError(`Could not load discount codes. ${detail}`);
        showDiscountMessage(detail, { isError: true, retry: true });
        return;
    }

    if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
            showLoginModal();
            showDiscountMessage('Sign in as an admin to manage discount codes.', { summary: 'Not signed in' });
            return;
        }
        let serverMessage = '';
        try { serverMessage = (await response.json()).error || ''; } catch (_) { /* not JSON */ }
        const detail = discountFailureDetail(response.status, serverMessage);
        console.error('Discount fetch failed:', response.status, serverMessage);
        showError(`Could not load discount codes. ${detail}`);
        showDiscountMessage(detail, { isError: true, retry: true });
        return;
    }

    try {
        const data = await response.json();
        if (data.basePricing) discountBasePricing = data.basePricing;
        renderDiscountTable(data.codes || []);
    } catch (err) {
        console.error('Discount response was not valid JSON:', err);
        showError('Could not load discount codes.');
        showDiscountMessage('The server sent a response this page could not read.', { isError: true, retry: true });
    }
}

function renderDiscountTable(codes) {
    window.__discountCodes = codes;
    const tbody = document.getElementById('discountTableBody');
    const summary = document.getElementById('discountSummary');
    const activeCount = codes.filter((c) => c.active && !c.retired).length;
    const listPrice = `list price ${money(discountBasePricing.monthly)}/mo, ${money(discountBasePricing.yearly)}/yr in the euro stores`;
    summary.innerText = codes.length
        ? `${codes.length} code${codes.length === 1 ? '' : 's'} · ${activeCount} active · ${listPrice}`
        : `No codes yet · ${listPrice}`;

    tbody.innerHTML = '';
    if (!codes.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="p-8 text-center text-gray-400">No discount codes yet. Create one per club or creator: a free rooka+ period, or a store offer with a paid discount.</td></tr>';
        return;
    }

    codes.forEach((c) => {
        const from = formatDate(c.validFrom);
        const until = formatDate(c.validUntil);
        let window_ = '<span class="text-gray-400 text-xs">Always</span>';
        if (from || until) {
            window_ = `<span class="text-xs text-gray-600">${from ? esc(from) : 'now'} &rarr; ${until ? esc(until) : '&infin;'}</span>`;
        }

        const remaining = c.remainingUses === null
            ? ''
            : `<div class="text-xs mt-0.5 ${c.remainingUses === 0 ? 'text-red-600 font-bold' : 'text-gray-500'}">${esc(c.remainingUses)} left</div>`;

        const tr = document.createElement('tr');
        tr.className = 'hover:bg-gray-50 transition' + (c.active && !c.retired ? '' : ' opacity-60');
        tr.innerHTML = `
            <td class="p-4">
                <div class="font-bold text-gray-900 tracking-wider">${esc(c.code)}</div>
                ${c.description ? `<div class="text-xs text-gray-500 mt-0.5">${esc(c.description)}</div>` : ''}
                ${c.createdBy ? `<div class="text-xs text-gray-400 mt-0.5">by ${esc(c.createdBy)}</div>` : ''}
            </td>
            <td class="p-4">${discountEffect(c)}</td>
            <td class="p-4 text-gray-600">
                <div class="whitespace-nowrap">${usageLabel(c)}</div>
                ${remaining}
                <div class="text-xs text-gray-400 mt-0.5">${esc(c.activeHolders)} holding it now</div>
            </td>
            <td class="p-4 whitespace-nowrap">${subscribedLabel(c)}</td>
            <td class="p-4">${window_}</td>
            <td class="p-4">
                <label class="inline-flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" ${c.active ? 'checked' : ''} onchange="toggleDiscountActive(${Number(c.id)})" class="w-4 h-4">
                    <span class="text-xs font-semibold ${c.active ? 'text-green-600' : 'text-gray-400'}">${c.active ? 'Active' : 'Off'}</span>
                </label>
            </td>
            <td class="p-4 text-right whitespace-nowrap">
                <button onclick="openDiscountModal(${Number(c.id)})" class="text-xs bg-blue-50 text-blue-600 hover:bg-blue-100 border border-blue-200 px-3 py-1 rounded transition">Edit</button>
                <button onclick="deleteDiscount(${Number(c.id)})" class="text-xs bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 px-3 py-1 rounded transition ml-2">${c.redemptionCount > 0 ? 'Disable' : 'Delete'}</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

/* --- form ---------------------------------------------------------------- */

function setRadio(name, value) {
    const el = document.querySelector(`input[name="${name}"][value="${value}"]`);
    if (el) el.checked = true;
}

function getRadio(name) {
    const el = document.querySelector(`input[name="${name}"]:checked`);
    return el ? el.value : null;
}

/** Only the inputs the chosen type and usage actually need stay visible. */
function syncDiscountForm() {
    const type = getRadio('dcType');
    document.getElementById('dcFreeWrap').classList.toggle('hidden', type !== 'free_access');
    document.getElementById('dcOfferWrap').classList.toggle('hidden', type !== 'store_offer');

    const use = getRadio('dcUse');
    document.getElementById('dcMaxWrap').classList.toggle('hidden', use !== 'limited');
    const note = document.getElementById('dcUseNote');
    note.classList.toggle('hidden', use === 'limited');
    note.innerText = use === 'one_time'
        ? 'Exactly one athlete can ever redeem this code.'
        : 'Any number of athletes can redeem this code.';
}

function openDiscountModal(id) {
    const code = id != null ? (window.__discountCodes || []).find((c) => c.id === id) : null;
    const current = code && !code.retired ? code : null;

    document.getElementById('dcError').classList.add('hidden');
    document.getElementById('dcId').value = code ? code.id : '';
    document.getElementById('dcCode').value = code ? code.code : '';
    document.getElementById('dcDescription').value = code && code.description ? code.description : '';
    document.getElementById('dcLength').value = current
        ? (current.durationMonths ?? current.durationDays ?? '')
        : '';
    document.getElementById('dcOfferingId').value = current && current.offeringId ? current.offeringId : '';
    document.getElementById('dcMaxRedemptions').value = code && code.maxRedemptions != null ? code.maxRedemptions : '';
    document.getElementById('dcValidFrom').value = code && code.validFrom ? code.validFrom.slice(0, 10) : '';
    document.getElementById('dcValidUntil').value = code && code.validUntil ? code.validUntil.slice(0, 10) : '';
    document.getElementById('dcActive').checked = code ? !!code.active : true;

    // A retired code opens as a new free-access code to convert it to.
    setRadio('dcType', current ? current.discountType : 'free_access');
    setRadio('dcUnit', current && current.durationDays ? 'days' : 'months');
    setRadio('dcUse', code ? code.redemptionType : 'unlimited');
    syncDiscountForm();

    document.getElementById('discountModalTitle').innerText = code
        ? (code.retired ? `Convert ${code.code}` : `Edit ${code.code}`)
        : 'New Discount Code';
    document.getElementById('dcSaveBtn').innerText = code ? 'Save Changes' : 'Create Code';
    document.getElementById('discountModal').classList.remove('hidden');
}

function closeDiscountModal() {
    document.getElementById('discountModal').classList.add('hidden');
}

/** Blank must travel as null so the server can say what is missing. */
function numOrNull(id) {
    const v = document.getElementById(id).value.trim();
    if (!v) return null;
    const n = Number(v.replace(',', '.'));
    return isNaN(n) ? null : n;
}

async function saveDiscount(e) {
    e.preventDefault();
    const id = document.getElementById('dcId').value;
    const err = document.getElementById('dcError');
    const btn = document.getElementById('dcSaveBtn');
    const original = btn.innerText;

    const type = getRadio('dcType');
    const unit = getRadio('dcUnit');
    const length = type === 'free_access' ? numOrNull('dcLength') : null;
    const payload = {
        code: document.getElementById('dcCode').value.trim().toUpperCase().replace(/\s+/g, ''),
        description: document.getElementById('dcDescription').value.trim() || null,
        discountType: type,
        durationMonths: unit === 'months' ? length : null,
        durationDays: unit === 'days' ? length : null,
        offeringId: type === 'store_offer' ? document.getElementById('dcOfferingId').value.trim() : null,
        redemptionType: getRadio('dcUse'),
        maxRedemptions: getRadio('dcUse') === 'limited' ? numOrNull('dcMaxRedemptions') : null,
        validFrom: document.getElementById('dcValidFrom').value || null,
        validUntil: document.getElementById('dcValidUntil').value || null,
        active: document.getElementById('dcActive').checked,
    };

    err.classList.add('hidden');
    btn.disabled = true;
    btn.innerText = 'Saving…';

    try {
        const response = await fetch(id ? `/api/admin/discounts/${id}` : '/api/admin/discounts', {
            method: id ? 'PUT' : 'POST',
            headers: authHeaders(true),
            body: JSON.stringify(payload),
        });
        const data = await response.json();
        if (response.ok) {
            closeDiscountModal();
            fetchDiscounts();
        } else {
            // The server is the authority on what a valid code is, so show its
            // message rather than re-implementing the rules here.
            err.innerText = data.error || 'Could not save this code.';
            err.classList.remove('hidden');
        }
    } catch (_) {
        err.innerText = 'Network error occurred.';
        err.classList.remove('hidden');
    } finally {
        btn.disabled = false;
        btn.innerText = original;
    }
}

async function toggleDiscountActive(id) {
    const code = (window.__discountCodes || []).find((c) => c.id === id);
    if (!code) return;

    try {
        const response = await fetch(`/api/admin/discounts/${id}/active`, {
            method: 'PATCH',
            headers: authHeaders(true),
            body: JSON.stringify({ active: !code.active }),
        });
        const data = await response.json();
        if (!response.ok) showError(data.error || 'Failed to update the code.');
        fetchDiscounts();
    } catch (_) {
        showError('Network error occurred.');
        fetchDiscounts();
    }
}

async function deleteDiscount(id) {
    const code = (window.__discountCodes || []).find((c) => c.id === id);
    if (!code) return;

    // A redeemed code cannot be deleted without losing its counts, so the
    // server deactivates it instead. Say which will happen up front.
    const redeemed = code.redemptionCount > 0;
    const effect = code.discountType === 'free_access'
        ? 'Free periods that already started keep running to their end.'
        : `The ${code.activeHolders} athlete(s) holding it stop seeing the offer and get the normal paywall.`;
    const message = redeemed
        ? `${code.code} has ${code.redemptionCount} redemption(s), so it cannot be deleted. It will be switched off instead. ${effect}\n\nContinue?`
        : `${code.code} has never been redeemed and will be permanently removed.\n\nContinue?`;
    if (!confirm(message)) return;

    try {
        const response = await fetch(`/api/admin/discounts/${id}`, { method: 'DELETE', headers: authHeaders() });
        const data = await response.json();
        if (response.ok) {
            if (!data.deleted) showError(data.message);
            fetchDiscounts();
        } else {
            showError(data.error || 'Failed to remove the code.');
        }
    } catch (_) {
        showError('Network error occurred.');
    }
}

document.getElementById('discountForm')?.addEventListener('submit', saveDiscount);
document.getElementById('discountModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'discountModal') closeDiscountModal();
});
['dcType', 'dcUse'].forEach((name) => {
    document.querySelectorAll(`input[name="${name}"]`).forEach((el) => {
        el.addEventListener('change', syncDiscountForm);
    });
});

async function triggerWeeklyPlanning() {
    if (!confirm('Run the Sunday weekly workout planning job for all accounts now? This will generate Monday-Sunday schedules on the Common token budget.')) {
        return;
    }
    const token = localStorage.getItem('nana_token');
    if (!token) return showLoginModal();

    try {
        const res = await fetch('/api/admin/trigger-weekly-planning', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });
        const data = await res.json();
        if (res.ok) {
            alert(`Weekly planning job triggered successfully!\nProcessed: ${data.summary?.total || 0} accounts\nTarget week: ${data.summary?.targetDates?.[0]} to ${data.summary?.targetDates?.[6]}`);
            fetchUsage();
        } else {
            alert(`Failed: ${data.error || 'Unknown error'}`);
        }
    } catch (e) {
        alert(`Error triggering weekly planning: ${e.message}`);
    }
}

/* ===========================================================================
 * Live coaching: sessions the server is following through Garmin LiveTrack.
 * ======================================================================== */

let liveRefreshTimer = null;

function showLiveMessage(text, isError) {
    const el = document.getElementById('liveMessage');
    el.textContent = text;
    el.classList.remove('hidden', 'text-gray-500', 'text-red-600');
    el.classList.add(isError ? 'text-red-600' : 'text-gray-500');
}

function livePace(speed) {
    if (!speed || speed <= 0) return null;
    const s = Math.round(1000 / speed);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}/km`;
}

function liveLatest(m) {
    if (!m) return '<span class="text-gray-400">—</span>';
    const parts = [];
    if (m.durationSecs) parts.push(`${Math.round(m.durationSecs / 60)} min`);
    if (m.distanceMeters) parts.push(`${(m.distanceMeters / 1000).toFixed(2)} km`);
    const pace = livePace(m.speed);
    if (pace) parts.push(pace);
    if (m.hr) parts.push(`♥ ${m.hr}`);
    if (m.power) parts.push(`${m.power} W`);
    return `${esc(parts.join(' · '))}<div class="text-xs text-gray-400">${esc(new Date(m.at).toLocaleTimeString())}</div>`;
}

function liveStatusBadge(s) {
    const color = {
        active: 'bg-green-50 text-green-600 border-green-200',
        waiting: 'bg-blue-50 text-blue-600 border-blue-200',
        error: 'bg-red-50 text-red-600 border-red-200',
    }[s.status] || 'bg-gray-50 text-gray-600 border-gray-200';
    const label = s.status === 'waiting' ? 'waiting for GPS' : s.status;
    return `<span class="text-xs border px-2 py-0.5 rounded ${color}">${esc(label)}</span>${s.error ? `<div class="text-xs text-red-600 mt-1">${esc(s.error)}</div>` : ''}`;
}

function renderLiveTable(sessions) {
    const tbody = document.getElementById('liveTableBody');
    const running = sessions.filter((s) => s.status === 'active' || s.status === 'waiting');
    document.getElementById('liveSummary').textContent =
        `${running.length} running · ${sessions.length} recent`;
    const details = document.getElementById('liveCoachingDetails');
    if (details && running.length > 0) details.open = true;
    if (!sessions.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="p-8 text-center text-gray-400">No live sessions yet. Paste a LiveTrack link above to start one.</td></tr>';
        return;
    }
    tbody.innerHTML = sessions.map((s) => {
        const cues = s.cues || [];
        const cueList = cues.length
            ? `<details><summary class="cursor-pointer">${cues.length} cue${cues.length === 1 ? '' : 's'}</summary><ul class="mt-1 space-y-1">${cues.map((c) =>
                `<li><span class="text-gray-400">${esc(new Date(c.sentAt || c.at).toLocaleTimeString())}</span> ${esc(c.body)}</li>`).join('')}</ul></details>`
            : '<span class="text-gray-400">none</span>';
        const workout = s.workout_name
            ? esc(s.workout_name)
            : `<span class="text-gray-400">${s.sport ? `${esc(s.sport)}, no plan today` : '—'}</span>`;
        const canStop = s.status === 'active' || s.status === 'waiting';
        return `<tr class="hover:bg-gray-50 transition align-top">
            <td class="p-4 text-gray-500 tabular-nums">${esc(s.id)}</td>
            <td class="p-4 font-medium text-gray-900">${esc(s.username || `#${s.user_id}`)}<div class="text-xs text-gray-400">${esc(s.source || '')}</div></td>
            <td class="p-4">${liveStatusBadge(s)}</td>
            <td class="p-4 text-gray-600">${workout}</td>
            <td class="p-4 text-gray-600">${liveLatest(s.last_metrics)}</td>
            <td class="p-4 text-gray-600">${cueList}</td>
            <td class="p-4 text-right">${canStop
                ? `<button onclick="stopLiveSession(${Number(s.id)})" class="text-xs bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 px-3 py-1 rounded transition">Stop</button>`
                : ''}</td>
        </tr>`;
    }).join('');
}

async function fetchLiveSessions() {
    clearTimeout(liveRefreshTimer);
    try {
        const response = await fetch('/api/admin/live-sessions', { headers: authHeaders() });
        if (!response.ok) throw new Error(`Failed to fetch: ${response.status}`);
        const sessions = await response.json();
        renderLiveTable(sessions);
        // Follow running sessions without a manual refresh.
        if (sessions.some((s) => s.status === 'active' || s.status === 'waiting')) {
            liveRefreshTimer = setTimeout(fetchLiveSessions, 15000);
        }
    } catch (e) {
        document.getElementById('liveSummary').textContent = 'Could not load live sessions.';
        console.error(e);
    }
}

async function startLiveSession(e) {
    e.preventDefault();
    const userId = Number(document.getElementById('liveUserId').value);
    const url = document.getElementById('liveUrl').value.trim();
    if (!url) return showLiveMessage('Paste a LiveTrack link first.', true);
    showLiveMessage('Starting…');
    try {
        const response = await fetch('/api/admin/live-sessions', {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify({ userId, url }),
        });
        const data = await response.json();
        if (!response.ok) return showLiveMessage(data.error || `Failed (${response.status})`, true);
        showLiveMessage(`Session ${data.id} is ${data.status === 'waiting' ? 'waiting for the first GPS point' : data.status}.`);
        document.getElementById('liveUrl').value = '';
        fetchLiveSessions();
    } catch (err) {
        showLiveMessage(err.message, true);
    }
}

async function stopLiveSession(id) {
    if (!confirm(`Stop live coaching for session ${id}?`)) return;
    const response = await fetch(`/api/admin/live-sessions/${id}/stop`, { method: 'POST', headers: authHeaders() });
    if (!response.ok) alert(`Failed to stop session ${id}`);
    fetchLiveSessions();
}

async function showLiveAddress() {
    const userId = Number(document.getElementById('liveUserId').value);
    if (!userId) return showLiveMessage('Enter a user ID first.', true);
    const response = await fetch(`/api/admin/live-coach/address/${userId}`, { headers: authHeaders() });
    const data = await response.json();
    if (!response.ok) return showLiveMessage(data.error || `Failed (${response.status})`, true);
    showLiveMessage(`LiveTrack address for user ${userId}: ${data.address}`);
}

/* ===========================================================================
 * Token Usage: Paid vs. Free (Cached) Graph
 * ======================================================================== */

let currentTokenRangeDays = 30;
let lastTokenStatsDays = [];

function compactTokens(n) {
    const val = Number(n) || 0;
    if (val >= 1000000) return `${(val / 1000000).toFixed(2).replace(/\.00$/, '')}M`;
    if (val >= 10000) return `${Math.round(val / 1000)}k`;
    if (val >= 1000) return `${(val / 1000).toFixed(1).replace(/\.0$/, '')}k`;
    return val.toLocaleString();
}

function setTokenStatsRange(days) {
    currentTokenRangeDays = days;
    document.querySelectorAll('#tokenRangeBtns .range-btn').forEach((btn) => {
        btn.classList.toggle('active', Number(btn.getAttribute('data-days')) === days);
    });
    document.querySelectorAll('.token-range-label').forEach((el) => {
        el.textContent = `${days}d`;
    });
    fetchTokenStats();
}

async function fetchTokenStats() {
    const token = localStorage.getItem('nana_token');
    if (!token) return;

    try {
        const response = await fetch(`/api/admin/token-stats?days=${currentTokenRangeDays}`, {
            headers: authHeaders()
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        renderTokenStats(data);
    } catch (e) {
        console.error('Could not load token stats:', e);
        const container = document.getElementById('tokenChartContainer');
        if (container) {
            container.innerHTML = '<div class="p-8 text-center text-red-600 text-sm">Could not load token usage chart.</div>';
        }
    }
}

function renderTokenStats(data) {
    const today = data?.today || { total_tokens: 0, paid_tokens: 0, free_tokens: 0, request_count: 0, cache_hit_count: 0, savings_pct: 0 };
    const totals = data?.totals || { total_tokens: 0, paid_tokens: 0, free_tokens: 0, request_count: 0, cache_hit_count: 0, savings_pct: 0 };
    const days = Array.isArray(data?.days) ? data.days : [];
    lastTokenStatsDays = days;

    // 1. Today's Live Breakdown Bar
    const todayTotal = today.total_tokens || 0;
    const paidPct = todayTotal > 0 ? Math.max(0, Math.min(100, (today.paid_tokens / todayTotal) * 100)) : 0;
    const freePct = todayTotal > 0 ? Math.max(0, Math.min(100 - paidPct, (today.free_tokens / todayTotal) * 100)) : 0;

    const barPaid = document.getElementById('tokenTodayBarPaid');
    const barFree = document.getElementById('tokenTodayBarFree');
    if (barPaid) barPaid.style.width = `${paidPct.toFixed(1)}%`;
    if (barFree) barFree.style.width = `${freePct.toFixed(1)}%`;

    const elTodayPaid = document.getElementById('tokenTodayPaid');
    const elTodayFree = document.getElementById('tokenTodayFree');
    const elTodaySummary = document.getElementById('tokenTodaySummary');
    const elTodayMeta = document.getElementById('tokenTodayMeta');

    if (elTodayPaid) elTodayPaid.textContent = (today.paid_tokens || 0).toLocaleString();
    if (elTodayFree) elTodayFree.textContent = (today.free_tokens || 0).toLocaleString();
    if (elTodaySummary) {
        elTodaySummary.innerHTML = todayTotal > 0
            ? `<span class="text-gray-900">${todayTotal.toLocaleString()} total</span> &middot; <span class="text-blue-600">${paidPct.toFixed(1)}% paid</span> / <span class="text-green-600">${freePct.toFixed(1)}% free</span>`
            : `<span class="text-gray-400">No tokens recorded yet today</span>`;
    }
    if (elTodayMeta) {
        const hitRate = today.request_count > 0 ? Math.round((today.cache_hit_count / today.request_count) * 100) : 0;
        elTodayMeta.innerHTML = `${(today.request_count || 0).toLocaleString()} AI calls (${hitRate}% cache hit) &middot; <strong>${today.savings_pct || 0}%</strong> saved today`;
    }

    // 2. Period Summary Cards
    const elPeriodPaid = document.getElementById('tokenPeriodPaid');
    const elPeriodFree = document.getElementById('tokenPeriodFree');
    const elPeriodSavings = document.getElementById('tokenPeriodSavings');
    const elPeriodPaidSub = document.getElementById('tokenPeriodPaidSub');
    const elPeriodFreeSub = document.getElementById('tokenPeriodFreeSub');
    const elPeriodReqSub = document.getElementById('tokenPeriodRequestsSub');

    if (elPeriodPaid) elPeriodPaid.textContent = (totals.paid_tokens || 0).toLocaleString();
    if (elPeriodFree) elPeriodFree.textContent = (totals.free_tokens || 0).toLocaleString();
    if (elPeriodSavings) elPeriodSavings.textContent = `${totals.savings_pct || 0}%`;
    if (elPeriodPaidSub) elPeriodPaidSub.textContent = `Out of ${(totals.total_tokens || 0).toLocaleString()} total tokens processed`;
    if (elPeriodFreeSub) elPeriodFreeSub.textContent = `${(totals.cached_tokens || 0).toLocaleString()} cached input tokens (90% off)`;
    if (elPeriodReqSub) {
        const periodHitRate = totals.request_count > 0 ? Math.round((totals.cache_hit_count / totals.request_count) * 100) : 0;
        elPeriodReqSub.textContent = `${(totals.request_count || 0).toLocaleString()} AI calls (${periodHitRate}% hit cache)`;
    }

    // 3. Daily Stacked Bar Chart (SVG)
    const container = document.getElementById('tokenChartContainer');
    if (!container) return;

    const maxTotal = Math.max(1000, ...days.map((d) => d.total_tokens || 0));
    const svgWidth = 920;
    const svgHeight = 250;
    const padLeft = 56;
    const padRight = 16;
    const padTop = 16;
    const padBottom = 36;
    const plotWidth = svgWidth - padLeft - padRight;
    const plotHeight = svgHeight - padTop - padBottom;

    const n = Math.max(1, days.length);
    const slotWidth = plotWidth / n;
    const barWidth = Math.max(3, Math.min(28, Math.floor(slotWidth * 0.72)));

    // Horizontal grid lines (0%, 25%, 50%, 75%, 100%)
    const gridSteps = [0, 0.25, 0.5, 0.75, 1];
    const gridSvg = gridSteps.map((step) => {
        const y = padTop + plotHeight * (1 - step);
        const val = Math.round(maxTotal * step);
        return `
            <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${svgWidth - padRight}" y2="${y.toFixed(1)}" stroke="#e5e7eb" stroke-dasharray="${step === 0 ? 'none' : '3,3'}" stroke-width="1" />
            <text x="${padLeft - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#6b7280" font-size="11">${compactTokens(val)}</text>
        `;
    }).join('');

    const labelStep = n <= 10 ? 1 : n <= 35 ? 3 : 10;

    const barsSvg = days.map((d, i) => {
        const xCenter = padLeft + i * slotWidth + slotWidth / 2;
        const x = xCenter - barWidth / 2;
        const paid = d.paid_tokens || 0;
        const free = d.free_tokens || 0;
        const total = paid + free;

        const paidH = total > 0 ? (paid / maxTotal) * plotHeight : 0;
        const freeH = total > 0 ? (free / maxTotal) * plotHeight : 0;

        const yPaid = padTop + plotHeight - paidH;
        const yFree = yPaid - freeH;

        const shortDate = d.date ? d.date.slice(5) : ''; // MM-DD
        const showLabel = i === n - 1 || i === 0 || (n - 1 - i) % labelStep === 0;
        const savingsPct = total > 0 ? ((free / total) * 100).toFixed(1) : '0.0';
        const tooltip = `${d.date}: Total ${total.toLocaleString()} | Paid ${paid.toLocaleString()} | Free (Cached) ${free.toLocaleString()} (${savingsPct}% saved)`;

        return `
            <g class="token-bar-group cursor-pointer" onmouseenter="showTokenDayHover(${i})" onclick="showTokenDayHover(${i})">
                <title>${esc(tooltip)}</title>
                <rect x="${(xCenter - slotWidth / 2).toFixed(1)}" y="${padTop}" width="${slotWidth.toFixed(1)}" height="${plotHeight}" fill="transparent" />
                ${total === 0
                    ? `<rect x="${x.toFixed(1)}" y="${(padTop + plotHeight - 2).toFixed(1)}" width="${barWidth}" height="2" fill="#d1d5db" rx="1" />`
                    : `
                        ${paidH > 0 ? `<rect x="${x.toFixed(1)}" y="${yPaid.toFixed(1)}" width="${barWidth}" height="${Math.max(1.5, paidH).toFixed(1)}" fill="#2563eb" rx="1.5" />` : ''}
                        ${freeH > 0 ? `<rect x="${x.toFixed(1)}" y="${yFree.toFixed(1)}" width="${barWidth}" height="${Math.max(1.5, freeH).toFixed(1)}" fill="#16a34a" rx="1.5" />` : ''}
                    `
                }
                ${showLabel ? `<text x="${xCenter.toFixed(1)}" y="${svgHeight - 12}" text-anchor="middle" fill="#6b7280" font-size="10">${esc(shortDate)}</text>` : ''}
            </g>
        `;
    }).join('');

    container.innerHTML = `
        <svg viewBox="0 0 ${svgWidth} ${svgHeight}" class="w-full" style="min-width: 580px; height: auto; display: block;">
            ${gridSvg}
            ${barsSvg}
        </svg>
    `;
}

function showTokenDayHover(index) {
    const d = lastTokenStatsDays[index];
    const info = document.getElementById('tokenChartHoverInfo');
    if (!d || !info) return;
    const total = (d.paid_tokens || 0) + (d.free_tokens || 0);
    const savingsPct = total > 0 ? ((d.free_tokens / total) * 100).toFixed(1) : '0.0';
    info.innerHTML = `<strong>${esc(d.date)}</strong> &mdash; Total: <strong class="text-gray-900">${total.toLocaleString()}</strong> &middot; <span class="text-blue-600 font-semibold">Paid: ${(d.paid_tokens || 0).toLocaleString()}</span> &middot; <span class="text-green-600 font-semibold">Free (Cached): ${(d.free_tokens || 0).toLocaleString()}</span> (${savingsPct}% saved across ${(d.request_count || 0).toLocaleString()} calls)`;
}

// Init
document.addEventListener('DOMContentLoaded', () => {
    fetchUsage();
    fetchTokenStats();
    fetchDiscounts();
    fetchLiveSessions();
});
