/* ===========================================================================
 * Admin tools: the per-athlete panel, token grants, CSV export, the Costs tab
 * (AI cost per athlete), the Support tab (data requests, connection health, admin
 * log) and the upgrade funnel on the Users tab.
 *
 * Uses esc(), authHeaders(), showError(), fetchUsage(), allUsers, visibleUsers(),
 * hideTestUsers, languageName() and tagChips() from admin.js, and SERIES, NEUTRAL,
 * hBarChart(), bindTips(), parseServerTime() and pctOf() from admin-users.js.
 * ======================================================================== */

// --- Small helpers ------------------------------------------------------------------

async function apiJson(url, options = {}) {
    const response = await fetch(url, { ...options, headers: authHeaders(!!options.body) });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 || response.status === 403) { showLoginModal(); throw new Error('Not signed in'); }
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
}

const fmtInt = (n) => Number(n || 0).toLocaleString('en-GB');
const fmtTokens = (n) => {
    const v = Number(n || 0);
    if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
    if (v >= 1e3) return `${Math.round(v / 1e3)}k`;
    return String(v);
};
const fmtDate = (value) => {
    const t = parseServerTime(value);
    return t === null ? '–' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
const fmtDateTime = (value) => {
    const t = parseServerTime(value);
    return t === null ? '–' : new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
/** An Amsterdam calendar date ('2026-12-10') shown as '10 Dec'. */
const fmtDay = (day) => (day ? new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '–');
const daysAgo = (value) => {
    const t = parseServerTime(value);
    return t === null ? null : Math.floor((Date.now() - t) / DAY_MS);
};
const agoText = (value) => {
    const d = daysAgo(value);
    if (d === null) return 'never';
    if (d <= 0) return 'today';
    if (d === 1) return 'yesterday';
    return `${d} days ago`;
};
const TIER_LABEL = { free: 'Free', rooka_plus: 'rooka+', premium: 'Premium', admin: 'Admin' };
const TIER_BADGE = {
    free: 'bg-gray-100 text-gray-700', rooka_plus: 'bg-purple-100 text-purple-800',
    premium: 'bg-amber-100 text-amber-800', admin: 'bg-gray-900 text-white',
};
const tierBadge = (tier) => `<span class="${TIER_BADGE[tier || 'free'] || TIER_BADGE.free} text-xs px-2 py-0.5 rounded font-semibold">${esc(TIER_LABEL[tier || 'free'] || tier)}</span>`;

/** A username that opens the athlete panel. */
const userLink = (id, name) => `<button type="button" class="font-medium text-gray-900 hover:text-purple-700 hover:underline text-left" data-open-user="${esc(id)}">${esc(name || `user ${id}`)}</button>`;

// Any [data-open-user] anywhere on the page opens the panel; [data-jump-user] scrolls to the table row.
document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-open-user]');
    if (el) { e.preventDefault(); openUserPanel(Number(el.dataset.openUser)); return; }
    const jump = e.target.closest('[data-jump-user]');
    if (jump) { e.preventDefault(); jumpToUserRow(Number(jump.dataset.jumpUser)); }
});

function jumpToUserRow(userId) {
    if (!userId) return;
    if (typeof showAdminView === 'function') showAdminView('dashboard');
    let row = document.querySelector(`#userTableBody tr[data-user-row="${userId}"]`);
    if (!row && typeof clearUserFilters === 'function') {
        clearUserFilters();
        row = document.querySelector(`#userTableBody tr[data-user-row="${userId}"]`);
    }
    if (!row) {
        openUserPanel(userId);
        return;
    }
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.add('ring-2', 'ring-purple-500', 'bg-purple-50');
    setTimeout(() => {
        row.classList.remove('ring-2', 'ring-purple-500', 'bg-purple-50');
    }, 2200);
}

// --- Needs Attention Athlete Triage Strip (ROO-3) ------------------------------------------

let triageData = null;
let triageLoading = false;

const TRIAGE_CHEVRON = '<svg class="mwg-chevron" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clip-rule="evenodd"/></svg>';

const STUCK_REASON_BADGE = {
    no_watch_no_workouts: ['No watch · 0 workouts', 'bg-red-50 text-red-700 border-red-200'],
    no_watch: ['No watch connected', 'bg-amber-50 text-amber-800 border-amber-200'],
    no_workouts: ['0 workouts logged', 'bg-amber-50 text-amber-800 border-amber-200'],
};

function fmtSignupAge(hours, days) {
    if (hours == null) return '–';
    if (hours < 72) return `${hours}h old`;
    return `${days ?? Math.floor(hours / 24)}d old`;
}

async function fetchNeedsAttention() {
    if (triageLoading) return;
    const token = localStorage.getItem('nana_token');
    if (!token) return;
    triageLoading = true;
    try {
        triageData = await apiJson('/api/admin/needs-attention?includeTest=1');
        renderNeedsAttention();
    } catch (err) {
        const body = document.getElementById('needsAttentionBody');
        const badge = document.getElementById('triageTotalBadge');
        if (badge) {
            badge.textContent = 'Unavailable';
            badge.className = 'text-xs font-semibold px-2.5 py-0.5 rounded-full bg-red-100 text-red-700';
        }
        if (body) {
            body.innerHTML = `<div class="p-6 text-sm text-red-600 text-center">Could not load triage strip: ${esc(err.message)}</div>`;
        }
    } finally {
        triageLoading = false;
    }
}

function renderNeedsAttention() {
    const body = document.getElementById('needsAttentionBody');
    const badge = document.getElementById('triageTotalBadge');
    const testNote = document.getElementById('triageTestNote');
    if (!body || !badge) return;
    if (!triageData) { fetchNeedsAttention(); return; }

    const filterVisible = (list) => (list || []).filter((r) => !(hideTestUsers && r.is_test_account));
    const stuck = filterVisible(triageData.stuckSignups);
    const silent = filterVisible(triageData.silentAthletes);
    const oom = filterVisible(triageData.outOfMessages);

    const hiddenStuck = (triageData.stuckSignups || []).length - stuck.length;
    const hiddenSilent = (triageData.silentAthletes || []).length - silent.length;
    const hiddenOom = (triageData.outOfMessages || []).length - oom.length;
    const hiddenTotal = hiddenStuck + hiddenSilent + hiddenOom;
    if (testNote) {
        testNote.textContent = hideTestUsers && hiddenTotal ? `${hiddenTotal} test hidden` : '';
    }

    const sharing = (triageData.sharedEmails || []).flatMap((x) => x.accounts.map((a) => a.id));
    const uniqueIds = new Set([...stuck.map((x) => x.id), ...silent.map((x) => x.id), ...oom.map((x) => x.id), ...sharing]);
    const totalUnique = uniqueIds.size;

    if (totalUnique === 0) {
        badge.textContent = 'All clear';
        badge.className = 'text-xs font-semibold px-2.5 py-0.5 rounded-full bg-green-100 text-green-800';
    } else {
        badge.textContent = `${totalUnique} athlete${totalUnique === 1 ? '' : 's'} need${totalUnique === 1 ? 's' : ''} attention`;
        badge.className = 'text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900';
    }

    // Remember which buckets the admin explicitly opened or closed across re-renders
    const prevOpen = {};
    body.querySelectorAll('details[data-triage-bucket]').forEach((d) => {
        prevOpen[d.dataset.triageBucket] = d.open;
    });

    const rowActions = (u, withGrant = false) => `
        <div class="flex items-center justify-end gap-2 whitespace-nowrap">
            ${withGrant ? `<button type="button" data-triage-grant="${esc(u.id)}" class="text-xs bg-green-50 text-green-700 hover:bg-green-100 border border-green-200 px-2.5 py-1 rounded transition">+Tokens…</button>` : ''}
            <button type="button" data-jump-user="${esc(u.id)}" class="text-xs bg-white text-gray-700 hover:bg-gray-50 border border-gray-300 px-2.5 py-1 rounded transition">Row ↓</button>
            <button type="button" data-open-user="${esc(u.id)}" class="text-xs bg-purple-50 text-purple-700 hover:bg-purple-100 border border-purple-200 px-2.5 py-1 rounded transition font-medium">Details →</button>
        </div>`;

    const bucketDisclosure = (key, title, subtitle, count, badgeColor, tableHtml) => {
        const shouldOpen = key in prevOpen ? prevOpen[key] : count > 0;
        const countClass = count > 0 ? badgeColor : 'bg-gray-100 text-gray-500';
        return `
            <details data-triage-bucket="${esc(key)}" class="mwg-disclosure" ${shouldOpen ? 'open' : ''}>
                <summary class="px-6 py-3.5 hover:bg-gray-50 transition flex flex-wrap items-center gap-3">
                    ${TRIAGE_CHEVRON}
                    <span class="font-semibold text-sm text-gray-900">${esc(title)}</span>
                    <span class="text-xs font-bold px-2 py-0.5 rounded-full tabular-nums ${countClass}">${count}</span>
                    <span class="text-xs text-gray-500">${esc(subtitle)}</span>
                </summary>
                <div class="px-6 pb-4 pt-1 bg-gray-50/40 border-t border-gray-100">
                    ${tableHtml}
                </div>
            </details>`;
    };

    const stuckTable = stuck.length ? `
        <div class="overflow-x-auto" role="region" aria-label="Stuck new signups" tabindex="0">
            <table class="w-full text-sm text-left">
                <thead class="text-xs text-gray-500 uppercase tracking-wider border-b border-gray-200">
                    <tr>
                        <th class="py-2 pr-4">Athlete</th>
                        <th class="py-2 px-3">Signup age</th>
                        <th class="py-2 px-3">Status</th>
                        <th class="py-2 px-3">Tier</th>
                        <th class="py-2 px-3">Language</th>
                        <th class="py-2 px-3">Connections</th>
                        <th class="py-2 pl-3 text-right">Actions</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-gray-100">
                    ${stuck.map((u) => {
                        const [reasonText, reasonCls] = STUCK_REASON_BADGE[u.reason] || ['Needs setup', 'bg-gray-100 text-gray-700 border-gray-200'];
                        return `<tr class="${u.is_test_account ? 'bg-amber-50/60' : 'hover:bg-white'}">
                            <td class="py-2.5 pr-4">${userLink(u.id, u.username)}${u.is_test_account ? ' <span class="text-xs text-amber-700">(test)</span>' : ''}</td>
                            <td class="py-2.5 px-3 whitespace-nowrap tabular-nums text-gray-700">${esc(fmtSignupAge(u.signup_age_hours, u.signup_age_days))}</td>
                            <td class="py-2.5 px-3"><span class="text-xs border px-2 py-0.5 rounded font-medium whitespace-nowrap ${reasonCls}">${esc(reasonText)}</span></td>
                            <td class="py-2.5 px-3">${tierBadge(u.subscription_tier)}</td>
                            <td class="py-2.5 px-3 whitespace-nowrap text-gray-600">${esc(languageName(u.language || 'en'))}</td>
                            <td class="py-2.5 px-3"><div class="flex flex-wrap gap-1">${tagChips(u.connections || [])}</div></td>
                            <td class="py-2.5 pl-3 text-right">${rowActions(u)}</td>
                        </tr>`;
                    }).join('')}
                </tbody>
            </table>
        </div>` : '<p class="text-xs text-gray-400 py-2">Every signup older than 48h has connected a watch and logged at least one workout.</p>';

    const silentTable = silent.length ? `
        <div class="overflow-x-auto" role="region" aria-label="Silent active athletes" tabindex="0">
            <table class="w-full text-sm text-left">
                <thead class="text-xs text-gray-500 uppercase tracking-wider border-b border-gray-200">
                    <tr>
                        <th class="py-2 pr-4">Athlete</th>
                        <th class="py-2 px-3">Silent for</th>
                        <th class="py-2 px-3">Prior activity</th>
                        <th class="py-2 px-3">Tier</th>
                        <th class="py-2 px-3">Language</th>
                        <th class="py-2 px-3">Connections</th>
                        <th class="py-2 pl-3 text-right">Actions</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-gray-100">
                    ${silent.map((u) => `
                        <tr class="${u.is_test_account ? 'bg-amber-50/60' : 'hover:bg-white'}">
                            <td class="py-2.5 pr-4">${userLink(u.id, u.username)}${u.is_test_account ? ' <span class="text-xs text-amber-700">(test)</span>' : ''}</td>
                            <td class="py-2.5 px-3 whitespace-nowrap tabular-nums text-amber-800 font-semibold">${esc(u.silent_days)}d <span class="text-xs font-normal text-gray-500">(seen ${esc(agoText(u.last_active_at))})</span></td>
                            <td class="py-2.5 px-3 whitespace-nowrap text-xs text-gray-600 tabular-nums">${fmtInt(u.activities_count)} workouts · ${fmtInt(u.chat_count)} chats</td>
                            <td class="py-2.5 px-3">${tierBadge(u.subscription_tier)}</td>
                            <td class="py-2.5 px-3 whitespace-nowrap text-gray-600">${esc(languageName(u.language || 'en'))}</td>
                            <td class="py-2.5 px-3"><div class="flex flex-wrap gap-1">${tagChips(u.connections || [])}</div></td>
                            <td class="py-2.5 pl-3 text-right">${rowActions(u)}</td>
                        </tr>`).join('')}
                </tbody>
            </table>
        </div>` : '<p class="text-xs text-gray-400 py-2">No previously active athletes have been silent for more than 7 days.</p>';

    const oomTable = oom.length ? `
        <div class="overflow-x-auto" role="region" aria-label="Free users hitting message cap" tabindex="0">
            <table class="w-full text-sm text-left">
                <thead class="text-xs text-gray-500 uppercase tracking-wider border-b border-gray-200">
                    <tr>
                        <th class="py-2 pr-4">Athlete</th>
                        <th class="py-2 px-3">Cap hits (14d)</th>
                        <th class="py-2 px-3">Last hit</th>
                        <th class="py-2 px-3">Paywall views</th>
                        <th class="py-2 px-3">Language</th>
                        <th class="py-2 px-3">Connections</th>
                        <th class="py-2 pl-3 text-right">Actions</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-gray-100">
                    ${oom.map((u) => `
                        <tr class="${u.is_test_account ? 'bg-amber-50/60' : 'hover:bg-white'}">
                            <td class="py-2.5 pr-4">${userLink(u.id, u.username)}${u.is_test_account ? ' <span class="text-xs text-amber-700">(test)</span>' : ''}</td>
                            <td class="py-2.5 px-3 whitespace-nowrap tabular-nums font-semibold text-purple-800">${esc(u.hits)}×${u.day_number ? ` <span class="text-xs font-normal text-gray-500">(Day ${esc(u.day_number)})</span>` : ''}</td>
                            <td class="py-2.5 px-3 whitespace-nowrap text-gray-700">${esc(agoText(u.last_hit_at))}</td>
                            <td class="py-2.5 px-3 whitespace-nowrap tabular-nums text-gray-700">${esc(u.rooka_plus_clicks || 0)}</td>
                            <td class="py-2.5 px-3 whitespace-nowrap text-gray-600">${esc(languageName(u.language || 'en'))}</td>
                            <td class="py-2.5 px-3"><div class="flex flex-wrap gap-1">${tagChips(u.connections || [])}</div></td>
                            <td class="py-2.5 pl-3 text-right">${rowActions(u, true)}</td>
                        </tr>`).join('')}
                </tbody>
            </table>
        </div>` : '<p class="text-xs text-gray-400 py-2">No free athletes hit the Day-2+ message limit in the last 14 days.</p>';

    // Only shown while there are any: new sign-ups can't share an address any more.
    const shared = triageData.sharedEmails || [];
    const sharedTable = `
        <p class="text-xs text-gray-500 py-2">Decide with the athlete which account stays, then change the email of the other one or delete it. The next server start after that locks this for good.</p>
        <ul class="divide-y divide-gray-100 text-sm">
            ${shared.map((s) => `
                <li class="py-2.5">
                    <div class="font-medium text-gray-900 break-all">${esc(s.email)}</div>
                    ${s.accounts.map((a) => `<div class="text-gray-600">${userLink(a.id, a.username)} · id ${esc(a.id)} · ${esc(a.activities_count)} workouts · last active ${esc(agoText(a.last_active_at))}</div>`).join('')}
                </li>`).join('')}
        </ul>`;

    body.innerHTML = [
        shared.length ? bucketDisclosure('shared', 'Accounts sharing an email address', 'Password reset sends a code for each of them', shared.length, 'bg-red-100 text-red-800', sharedTable) : '',
        bucketDisclosure('stuck', 'Stuck signups (>48h)', 'No watch connected or 0 workouts logged', stuck.length, 'bg-red-100 text-red-800', stuckTable),
        bucketDisclosure('silent', 'Silent active athletes (>7d)', 'Previously trained or chatted, unseen for over a week', silent.length, 'bg-amber-100 text-amber-900', silentTable),
        bucketDisclosure('oom', 'Free users hitting message limit (Day 2+)', 'Saw out_of_messages_shown in the last 14 days', oom.length, 'bg-purple-100 text-purple-800', oomTable),
    ].join('');

    body.querySelectorAll('[data-triage-grant]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const uid = Number(btn.dataset.triageGrant);
            const target = allUsers.find((x) => Number(x.id) === uid) || oom.find((x) => x.id === uid);
            if (target) openGrantModal(target, () => { fetchUsage(); fetchNeedsAttention(); });
        });
    });
}

// Kick off Needs Attention fetch once the page loads if signed in
if (localStorage.getItem('nana_token')) {
    fetchNeedsAttention();
}

// --- Token grants ---------------------------------------------------------------------

const GRANT_AMOUNTS = [25000, 50000, 100000, 200000];
const GRANT_DAYS = [[1, 'Today only'], [3, '3 days'], [7, '7 days'], [14, '14 days'], [30, '30 days']];

function openGrantModal(user, onDone) {
    closeGrantModal();
    const active = Number(user.active_bonus) > 0;
    const wrap = document.createElement('div');
    wrap.id = 'grantModal';
    wrap.className = 'fixed inset-0 z-[60] bg-gray-900/50 flex items-center justify-center p-4';
    wrap.innerHTML = `
        <div class="bg-white rounded-lg shadow-xl w-full max-w-md p-6" role="dialog" aria-modal="true" aria-labelledby="grantTitle">
            <h2 id="grantTitle" class="text-lg font-semibold">Extra coach tokens for ${esc(user.username)}</h2>
            <p class="text-sm text-gray-500 mt-1">Added on top of their plan's daily limit, every day until the grant ends. A new grant replaces the current one.</p>
            ${active ? `<p class="mt-3 text-sm bg-green-50 border border-green-200 text-green-800 rounded px-3 py-2">Now: +${fmtInt(user.token_bonus)} a day through ${esc(fmtDay(user.token_bonus_until))}.</p>` : ''}
            <fieldset class="mt-4">
                <legend class="text-sm font-semibold text-gray-700 mb-2">Extra tokens per day</legend>
                <div class="flex flex-wrap gap-2">
                    ${GRANT_AMOUNTS.map((a) => `<label class="dc-chip"><input type="radio" name="grantAmount" value="${a}" class="sr-only" ${a === 50000 ? 'checked' : ''}><span>+${fmtTokens(a)}</span></label>`).join('')}
                </div>
            </fieldset>
            <fieldset class="mt-4">
                <legend class="text-sm font-semibold text-gray-700 mb-2">For how long</legend>
                <div class="flex flex-wrap gap-2">
                    ${GRANT_DAYS.map(([d, l]) => `<label class="dc-chip"><input type="radio" name="grantDays" value="${d}" class="sr-only" ${d === 7 ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}
                </div>
            </fieldset>
            <p id="grantSummary" class="text-sm text-gray-600 mt-4"></p>
            <div class="mt-6 flex items-center justify-between gap-3">
                ${active ? '<button type="button" data-grant="remove" class="text-sm text-red-600 hover:underline">Remove grant</button>' : '<span></span>'}
                <div class="flex gap-2">
                    <button type="button" data-grant="cancel" class="text-sm bg-white border border-gray-300 px-4 py-2 rounded hover:bg-gray-50">Cancel</button>
                    <button type="button" data-grant="save" class="text-sm bg-green-600 text-white px-4 py-2 rounded hover:bg-green-700 font-medium">Grant</button>
                </div>
            </div>
        </div>`;
    document.body.appendChild(wrap);

    const read = () => ({
        amount: Number(wrap.querySelector('input[name="grantAmount"]:checked').value),
        days: Number(wrap.querySelector('input[name="grantDays"]:checked').value),
    });
    const summary = () => {
        const { amount, days } = read();
        const end = new Date(Date.now() + (days - 1) * DAY_MS).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
        wrap.querySelector('#grantSummary').textContent = days === 1
            ? `+${fmtInt(amount)} tokens for the rest of today.`
            : `+${fmtInt(amount)} tokens a day, today through ${end}.`;
    };
    wrap.addEventListener('change', summary);
    summary();

    const send = async (amount, days) => {
        try {
            await apiJson('/api/admin/grant-tokens', { method: 'POST', body: JSON.stringify({ userId: user.id, amount, days }) });
            closeGrantModal();
            if (onDone) onDone();
        } catch (err) {
            showError(`Could not update the grant: ${err.message}`);
        }
    };
    wrap.addEventListener('click', (e) => {
        if (e.target === wrap) return closeGrantModal();
        const action = e.target.closest('[data-grant]')?.dataset.grant;
        if (action === 'cancel') closeGrantModal();
        if (action === 'remove') send(0, 0);
        if (action === 'save') { const { amount, days } = read(); send(amount, days); }
    });
    wrap.querySelector('[data-grant="save"]').focus();
}

function closeGrantModal() {
    document.getElementById('grantModal')?.remove();
}

// --- CSV export of the user table ------------------------------------------------------

function exportUsersCsv() {
    const rows = (typeof lastUserViewRows !== 'undefined' && lastUserViewRows) || visibleUsers();
    const yes = (v) => (v ? 'yes' : '');
    const cols = [
        ['id', (u) => u.id],
        ['username', (u) => u.username],
        ['test_account', (u) => yes(u.is_test_account)],
        ['tier', (u) => u.subscription_tier || 'free'],
        ['language', (u) => u.language || 'en'],
        ['created_at', (u) => u.created_at || ''],
        ['last_active_at', (u) => u.last_active_at || ''],
        ['logins', (u) => u.login_count || 0],
        ['chats', (u) => u.chat_count || 0],
        ['activities', (u) => u.activities_count || 0],
        ['rooka_plus_clicks', (u) => u.rooka_plus_clicks || 0],
        ['data_requests', (u) => u.data_request_clicks || 0],
        ['tokens_today', (u) => u.daily_token_usage || 0],
        ['token_limit_today', (u) => u.effective_limit || 0],
        ['token_grant', (u) => (u.active_bonus ? `${u.token_bonus} a day through ${u.token_bonus_until}` : '')],
        ['ios', (u) => yes(u.ios_device)],
        ['android', (u) => yes(u.android_device)],
        ['build', (u) => u.app_version || ''],
        ['strava', (u) => yes(u.strava_connected)],
        ['garmin', (u) => yes(u.garmin_connected)],
        ['suunto', (u) => yes(u.suunto_connected)],
        ['trainerday', (u) => yes(u.trainerday_connected)],
        ['wahoo', (u) => yes(u.wahoo_connected)],
        ['apple_health', (u) => yes(u.apple_health_connected)],
        ['apple_watch', (u) => yes(u.apple_watch_connected)],
    ];
    const cell = (v) => {
        const s = String(v ?? '');
        // Quote everything; a leading = + - @ is neutralised so a spreadsheet never runs it as a formula.
        return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    };
    const csv = [cols.map(([h]) => h).join(','), ...rows.map((u) => cols.map(([, f]) => cell(f(u))).join(','))].join('\r\n');
    const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `rooka-users-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// --- Athlete panel ------------------------------------------------------------------------

let panelUserId = null;

function ensurePanel() {
    let panel = document.getElementById('userPanel');
    if (panel) return panel;
    panel = document.createElement('div');
    panel.id = 'userPanel';
    panel.className = 'fixed inset-0 z-50 hidden';
    panel.innerHTML = `
        <div class="absolute inset-0 bg-gray-900/40" data-panel-close></div>
        <aside class="absolute right-0 top-0 h-full w-full max-w-3xl bg-gray-50 shadow-2xl overflow-y-auto" role="dialog" aria-modal="true" aria-label="Athlete details">
            <div id="userPanelBody" class="p-6"></div>
        </aside>`;
    panel.addEventListener('click', (e) => { if (e.target.closest('[data-panel-close]')) closeUserPanel(); });
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (document.getElementById('grantModal')) closeGrantModal();
        else if (!panel.classList.contains('hidden')) closeUserPanel();
    });
    document.body.appendChild(panel);
    bindTips(panel);
    return panel;
}

function closeUserPanel() {
    const panel = document.getElementById('userPanel');
    if (panel) panel.classList.add('hidden');
    document.body.classList.remove('overflow-hidden');
    panelUserId = null;
}

async function openUserPanel(userId) {
    if (!userId) return;
    const panel = ensurePanel();
    panelUserId = userId;
    panel.classList.remove('hidden');
    document.body.classList.add('overflow-hidden');
    const body = document.getElementById('userPanelBody');
    body.innerHTML = '<p class="text-sm text-gray-500">Loading…</p>';
    try {
        const data = await apiJson(`/api/admin/user/${userId}/detail`);
        if (panelUserId !== userId) return; // another athlete was opened meanwhile
        body.innerHTML = renderUserPanel(data);
        wireUserPanel(data);
    } catch (err) {
        body.innerHTML = `<p class="text-sm text-red-600">Could not load this athlete: ${esc(err.message)}</p>`;
    }
}

const panelCard = (title, inner, note = '') => `
    <section class="bg-white rounded-lg border border-gray-200 p-5 mb-4">
        <h3 class="text-sm font-semibold text-gray-900">${esc(title)}</h3>
        ${note ? `<p class="text-xs text-gray-500 mt-0.5">${note}</p>` : ''}
        <div class="mt-3">${inner}</div>
    </section>`;

/** 90 small bars, one per day, for one measure. */
function dailyStrip(days, key, { color, unit, format = fmtInt }) {
    const max = Math.max(1, ...days.map((d) => d[key] || 0));
    const total = days.reduce((s, d) => s + (d[key] || 0), 0);
    const active = days.filter((d) => d[key] > 0).length;
    const W = 3, GAP = 1, H = 36, width = days.length * (W + GAP);
    const bars = days.map((d, i) => {
        const v = d[key] || 0;
        const h = v ? Math.max(2, (v / max) * H) : 0;
        const tip = `${fmtDay(d.day)}: ${format(v)} ${unit}`;
        return `<g data-tip="${esc(tip)}"><rect x="${i * (W + GAP)}" y="0" width="${W + GAP}" height="${H}" fill="transparent"></rect>${h ? `<rect x="${i * (W + GAP)}" y="${H - h}" width="${W}" height="${h}" rx="1" fill="${color}"></rect>` : ''}</g>`;
    }).join('');
    return `
        <div class="flex items-end gap-4">
            <svg viewBox="0 0 ${width} ${H}" width="100%" height="${H}" preserveAspectRatio="none" class="flex-1 min-w-0 bg-gray-50 rounded" role="img" aria-label="${esc(unit)} per day, last 90 days">${bars}</svg>
            <div class="text-right shrink-0 w-28">
                <div class="text-lg font-semibold tabular-nums leading-tight">${esc(format(total))}</div>
                <div class="text-xs text-gray-500">${esc(unit)} · ${active} day${active === 1 ? '' : 's'}</div>
            </div>
        </div>`;
}

const EVENT_LABELS = {
    INITIAL_PURCHASE: 'Bought', RENEWAL: 'Renewed', CANCELLATION: 'Turned off auto-renew', UNCANCELLATION: 'Turned auto-renew back on',
    EXPIRATION: 'Expired', BILLING_ISSUE: 'Billing problem', PRODUCT_CHANGE: 'Changed plan', NON_RENEWING_PURCHASE: 'One-off purchase',
    TRANSFER: 'Transferred', SUBSCRIPTION_PAUSED: 'Paused', TEMPORARY_ENTITLEMENT_GRANT: 'Temporary access',
};

function renderUserPanel(data) {
    const { user: u, connections, days, devices, recentEvents, failures, subscription, audit, notes } = data;
    const used = u.daily_token_usage || 0;
    const limit = u.effective_limit || 0;
    const usedPct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    const barColor = used >= limit ? '#e34948' : used > limit * 0.8 ? '#eda100' : '#1baf7a';
    const flags = [
        tierBadge(u.subscription_tier),
        u.is_test_account ? '<span class="bg-amber-100 text-amber-800 text-xs px-2 py-0.5 rounded font-semibold">Test account</span>' : '',
        u.deleted_at ? '<span class="bg-red-100 text-red-800 text-xs px-2 py-0.5 rounded font-semibold">Deleted</span>' : '',
        u.ai_consent ? '' : '<span class="bg-gray-100 text-gray-600 text-xs px-2 py-0.5 rounded font-semibold" title="Has not allowed the AI coach">No AI consent</span>',
    ].join(' ');

    const fact = (label, value) => `<div><dt class="text-xs text-gray-500">${esc(label)}</dt><dd class="text-sm text-gray-900 mt-0.5">${value}</dd></div>`;

    const connList = connections.length ? `<ul class="divide-y divide-gray-100">${connections.map((c) => {
        const ago = daysAgo(c.last_data);
        const stale = ago === null || ago > 14;
        const fail = failures.find((f) => f.service === c.key);
        return `<li class="py-2 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span class="flex items-center gap-2">${tagChips([c.label])}${c.since ? `<span class="text-xs text-gray-400">since ${esc(fmtDate(c.since))}</span>` : ''}</span>
            <span class="text-xs ${stale ? 'text-amber-700' : 'text-gray-500'}">Last data ${esc(agoText(c.last_data))}${fail ? ` · <span class="text-red-600">${fail.failures} failed connect${fail.failures === 1 ? '' : 's'}</span>` : ''}</span>
        </li>`;
    }).join('')}</ul>` : '<p class="text-sm text-gray-400">Nothing connected.</p>';
    const unconnectedFails = failures.filter((f) => !connections.some((c) => c.key === f.service));
    const failNote = unconnectedFails.length
        ? `<p class="text-xs text-red-600 mt-2">Tried and failed to connect: ${unconnectedFails.map((f) => `${esc(f.service || 'unknown')} (${f.failures}×, last ${esc(agoText(f.last_failure))})`).join(', ')}</p>` : '';

    const deviceList = devices.length
        ? devices.map((d) => `<span class="inline-flex items-center gap-2 mr-4">${tagChips([d.platform === 'ios' ? 'iOS' : d.platform === 'android' ? 'Android' : d.platform])}<span class="text-xs text-gray-500">app ${esc(d.app_version || '?')} · seen ${esc(agoText(d.last_seen))}</span></span>`).join('')
        : '<span class="text-sm text-gray-400">No usage statistics from this athlete.</span>';

    const subList = subscription.length ? `<ul class="text-sm divide-y divide-gray-100">${subscription.map((s) => `
        <li class="py-1.5 flex justify-between gap-3">
            <span>${esc(EVENT_LABELS[s.type] || s.type)}${s.product_id ? ` <span class="text-xs text-gray-400">${esc(s.product_id)}</span>` : ''}${s.store === 'PROMOTIONAL' ? ' <span class="text-xs text-gray-500">(free-access code)</span>' : ''}${s.environment === 'SANDBOX' ? ' <span class="text-xs text-amber-700">sandbox</span>' : ''}</span>
            <span class="text-xs text-gray-500 whitespace-nowrap">${esc(fmtDateTime(s.received_at))}</span>
        </li>`).join('')}</ul>` : '<p class="text-sm text-gray-400">No store events.</p>';

    const noteList = notes.length ? `<ul class="mt-3 space-y-2">${notes.map((n) => `
        <li class="bg-amber-50 border border-amber-100 rounded px-3 py-2 text-sm">
            <div class="whitespace-pre-wrap text-gray-900">${esc(n.note)}</div>
            <div class="mt-1 flex justify-between text-xs text-gray-500"><span>${esc(n.admin_username || '')} · ${esc(fmtDateTime(n.created_at))}</span><button type="button" class="text-red-600 hover:underline" data-delete-note="${n.id}">Delete</button></div>
        </li>`).join('')}</ul>` : '';

    const eventRows = recentEvents.length ? `<ul class="text-sm divide-y divide-gray-100">${recentEvents.map((e) => {
        let props = '';
        try { const p = JSON.parse(e.props_json || '{}'); props = Object.entries(p).map(([k, v]) => `${k}: ${v}`).join(', '); } catch (_) { }
        return `<li class="py-1.5 flex justify-between gap-3"><span class="min-w-0"><span class="font-mono text-xs text-gray-800">${esc(e.name)}</span>${props ? ` <span class="text-xs text-gray-500 break-words">${esc(props)}</span>` : ''}</span><span class="text-xs text-gray-500 whitespace-nowrap">${esc(fmtDateTime(e.created_at))}</span></li>`;
    }).join('')}</ul>` : '<p class="text-sm text-gray-400">No events (usage statistics off, or nothing in the last 90 days).</p>';

    const auditRows = audit.length ? `<ul class="text-sm divide-y divide-gray-100">${audit.map((a) => `
        <li class="py-1.5 flex justify-between gap-3"><span>${esc(AUDIT_LABELS[a.action] || a.action)}${a.details ? ` <span class="text-xs text-gray-500">${esc(a.details)}</span>` : ''}</span><span class="text-xs text-gray-500 whitespace-nowrap">${esc(a.admin_username || '')} · ${esc(fmtDateTime(a.timestamp))}</span></li>`).join('')}</ul>`
        : '<p class="text-sm text-gray-400">No admin actions yet.</p>';

    return `
        <div class="flex items-start justify-between gap-4 mb-4">
            <div>
                <p class="text-xs text-gray-500">Athlete #${esc(u.id)}</p>
                <h2 class="text-2xl font-bold text-gray-900">${esc(u.username)}</h2>
                <div class="mt-2 flex flex-wrap gap-1.5">${flags}</div>
            </div>
            <button type="button" data-panel-close class="text-gray-500 hover:text-gray-900 text-2xl leading-none px-2" aria-label="Close">×</button>
        </div>

        <section class="bg-white rounded-lg border border-gray-200 p-5 mb-4">
            <dl class="grid grid-cols-2 sm:grid-cols-4 gap-4">
                ${fact('Signed up', esc(fmtDate(u.created_at)))}
                ${fact('Last seen', esc(agoText(u.last_active_at)))}
                ${fact('Language', esc(languageName(u.language || 'en')))}
                ${fact('Email', u.email ? `<span class="break-all">${esc(u.email)}</span>` : '<span class="text-gray-400">–</span>')}
                ${fact('Logins', esc(fmtInt(u.login_count)))}
                ${fact('Coach chats', esc(fmtInt(u.chat_count)))}
                ${fact('Activities', `${esc(fmtInt(u.activities_count))}${u.last_activity_at ? ` <span class="text-xs text-gray-500">· last ${esc(agoText(u.last_activity_at))}</span>` : ''}`)}
                ${fact('rooka+ taps', esc(fmtInt(u.rooka_plus_clicks)))}
            </dl>
            <div class="mt-4 flex flex-wrap gap-2">
                <button type="button" data-panel-action="grant" class="text-xs bg-green-50 text-green-700 hover:bg-green-100 border border-green-200 px-3 py-1.5 rounded">Extra tokens…</button>
                <button type="button" data-panel-action="test" class="text-xs bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200 px-3 py-1.5 rounded">${u.is_test_account ? 'Count as a real athlete' : 'Mark as test account'}</button>
            </div>
        </section>

        ${panelCard('Coach tokens today', `
            <div class="flex items-baseline justify-between text-sm"><span class="tabular-nums"><strong>${esc(fmtInt(used))}</strong> of ${esc(fmtInt(limit))} used</span><span class="text-gray-500">${usedPct}%</span></div>
            <div class="h-2 bg-gray-100 rounded mt-2 overflow-hidden"><div class="h-full rounded" style="width:${usedPct}%;background:${barColor}"></div></div>
            <p class="text-xs text-gray-500 mt-2">Plan limit ${esc(fmtInt(u.base_limit))}${u.active_bonus ? ` + grant ${esc(fmtInt(u.active_bonus))} a day through ${esc(fmtDay(u.token_bonus_until))}` : ''}.</p>
        `)}

        ${panelCard('Last 90 days', `
            <div class="space-y-4">
                <div><p class="text-xs font-medium text-gray-600 mb-1">App sessions</p>${dailyStrip(days, 'sessions', { color: SERIES[0], unit: 'sessions' })}</div>
                <div><p class="text-xs font-medium text-gray-600 mb-1">Messages to the coach</p>${dailyStrip(days, 'messages', { color: SERIES[6], unit: 'messages' })}</div>
                <div><p class="text-xs font-medium text-gray-600 mb-1">AI tokens (charged)</p>${dailyStrip(days, 'charged_tokens', { color: SERIES[1], unit: 'tokens', format: fmtTokens })}</div>
            </div>`, 'Hover a bar for the day. Sessions need usage statistics on; AI tokens are counted per athlete from this release on.')}

        ${panelCard('Connections', connList + failNote, '“Last data” is the newest workout or health data from that service. No data for a while can also just mean no training.')}
        ${panelCard('Phone', deviceList)}
        ${panelCard('Subscription', subList, 'Events RevenueCat sent about this athlete, newest first.')}

        ${panelCard('Notes', `
            <form id="noteForm" class="flex flex-col gap-2">
                <textarea id="noteText" rows="2" maxlength="4000" class="w-full text-sm border border-gray-300 rounded p-2 focus:outline-none focus:ring-2 focus:ring-purple-300" placeholder="e.g. Asked for Garmin help, replied 3 Dec"></textarea>
                <div><button type="submit" class="text-xs bg-purple-600 text-white px-3 py-1.5 rounded hover:bg-purple-700">Add note</button></div>
            </form>
            ${noteList}`, 'Only admins see these.')}

        ${panelCard('Recent app events', eventRows, 'The last 40, newest first.')}
        ${panelCard('Admin actions', auditRows)}
    `;
}

function wireUserPanel(data) {
    const u = data.user;
    const body = document.getElementById('userPanelBody');
    const reload = () => { openUserPanel(u.id); fetchUsage(); };
    body.querySelector('[data-panel-action="grant"]').addEventListener('click', () => openGrantModal(u, reload));
    body.querySelector('[data-panel-action="test"]').addEventListener('click', async () => {
        const row = allUsers.find((x) => x.id === u.id) || { id: u.id, username: u.username };
        await setTestAccount(row, !u.is_test_account);
        openUserPanel(u.id);
    });
    body.querySelector('#noteForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const note = body.querySelector('#noteText').value.trim();
        if (!note) return;
        try {
            await apiJson(`/api/admin/user/${u.id}/notes`, { method: 'POST', body: JSON.stringify({ note }) });
            openUserPanel(u.id);
        } catch (err) { showError(`Could not save the note: ${err.message}`); }
    });
    body.querySelectorAll('[data-delete-note]').forEach((btn) => btn.addEventListener('click', async () => {
        if (!confirm('Delete this note?')) return;
        try {
            await apiJson(`/api/admin/notes/${btn.dataset.deleteNote}`, { method: 'DELETE' });
            openUserPanel(u.id);
        } catch (err) { showError(`Could not delete the note: ${err.message}`); }
    }));
}

// --- Upgrade funnel (Users tab) -------------------------------------------------------------

let funnelData = null;
let funnelLoading = false;

async function loadUpgradeFunnel() {
    if (funnelLoading) return;
    funnelLoading = true;
    try {
        funnelData = await apiJson('/api/admin/upgrade-funnel');
        renderUpgradeFunnel();
    } catch (err) {
        const el = document.getElementById('upgradeFunnel');
        if (el) el.innerHTML = `<p class="text-sm text-red-600">Could not load: ${esc(err.message)}</p>`;
    } finally {
        funnelLoading = false;
    }
}

function renderUpgradeFunnel() {
    const el = document.getElementById('upgradeFunnel');
    if (!el) return;
    if (!funnelData) { loadUpgradeFunnel(); return; }
    const users = visibleUsers();
    const shown = new Set(funnelData.paywall.map((p) => Number(p.user_id)));
    const bought = new Set(funnelData.purchases.map((p) => Number(p.app_user_id)));
    const paid = (u) => bought.has(u.id);
    // A buyer saw it too, even when that happened before usage statistics were recorded.
    const saw = (u) => shown.has(u.id) || (u.rooka_plus_clicks || 0) > 0 || paid(u);
    const now = (u) => ['rooka_plus', 'premium'].includes(u.subscription_tier);

    const total = users.length;
    const steps = [
        { label: 'Athletes', value: total, color: NEUTRAL },
        { label: 'Saw the paywall', value: users.filter(saw).length, color: SERIES[0] },
        { label: 'Bought rooka+', value: users.filter(paid).length, color: SERIES[2] },
        { label: 'rooka+ now', value: users.filter(now).length, color: SERIES[6] },
    ];

    const split = (groups) => {
        const rows = groups.map(([label, fn]) => {
            const g = users.filter(fn);
            const s = g.filter(saw).length, b = g.filter(paid).length;
            return { label, athletes: g.length, saw: s, bought: b };
        }).filter((r) => r.athletes > 0);
        return `<table class="w-full text-sm"><thead><tr class="text-xs text-gray-500 text-left">
                <th class="py-1 font-medium"></th><th class="py-1 font-medium text-right">Athletes</th><th class="py-1 font-medium text-right">Saw paywall</th><th class="py-1 font-medium text-right">Bought</th><th class="py-1 font-medium text-right" title="Bought ÷ saw the paywall">Conversion</th>
            </tr></thead><tbody class="divide-y divide-gray-100">${rows.map((r) => `
            <tr><td class="py-1.5 text-gray-700">${esc(r.label)}</td>
                <td class="py-1.5 text-right tabular-nums">${r.athletes}</td>
                <td class="py-1.5 text-right tabular-nums whitespace-nowrap">${r.saw} <span class="text-gray-400">· ${pctOf(r.saw, r.athletes)}%</span></td>
                <td class="py-1.5 text-right tabular-nums">${r.bought}</td>
                <td class="py-1.5 text-right tabular-nums font-medium">${r.saw ? `${pctOf(r.bought, r.saw)}%` : '–'}</td></tr>`).join('')}</tbody></table>`;
    };

    el.innerHTML = `
        <div class="max-w-3xl mb-6">${hBarChart(steps, { total, labelWidth: '10rem' })}</div>
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div><p class="text-xs font-semibold text-gray-600 uppercase tracking-wider mb-2">By language</p>${split(LANGUAGES.map(([code, name]) => [name, (u) => (u.language || 'en') === code]))}</div>
            <div><p class="text-xs font-semibold text-gray-600 uppercase tracking-wider mb-2">By phone</p>${split([
                ['iPhone', (u) => u.ios_device && !u.android_device],
                ['Android', (u) => u.android_device && !u.ios_device],
                ['Both', (u) => u.ios_device && u.android_device],
                ['Unknown', (u) => !u.ios_device && !u.android_device],
            ])}</div>
        </div>`;
    bindTips(el);
}

// --- Costs tab ------------------------------------------------------------------------------

// Prices are the admin's to set (Google's price list changes, and the bill is in dollars).
// Defaults are placeholders, stored per browser once edited.
const COST_DEFAULTS = { input: 0.30, cached: 0.03, output: 2.50, revenue: 4.90 };
let costPrices = { ...COST_DEFAULTS };
try { costPrices = { ...COST_DEFAULTS, ...JSON.parse(localStorage.getItem('admin_ai_prices') || '{}') }; } catch (e) { }
let costDays = 30;
let costData = null;
let costLoaded = false;

const euro = (n) => `€${Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const euroSmall = (n) => (n > 0 && n < 0.01 ? '<€0.01' : euro(n));
const tokenCost = (r) => ((r.uncached_input_tokens || 0) * costPrices.input + (r.cached_tokens || 0) * costPrices.cached + (r.output_tokens || 0) * costPrices.output) / 1e6;

async function fetchCosts() {
    costLoaded = true;
    const el = document.getElementById('costMeta');
    if (el) el.textContent = 'Loading…';
    try {
        costData = await apiJson(`/api/admin/ai-cost?days=${costDays}`);
        renderCosts();
    } catch (err) {
        if (el) el.textContent = `Could not load: ${err.message}`;
    }
}

function setCostRange(days) {
    costDays = days;
    document.querySelectorAll('#costRangeBtns .range-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.days) === days));
    fetchCosts();
}

function saveCostPrices() {
    ['input', 'cached', 'output', 'revenue'].forEach((k) => {
        const v = parseFloat(document.getElementById(`costPrice_${k}`).value);
        if (Number.isFinite(v) && v >= 0) costPrices[k] = v;
    });
    try { localStorage.setItem('admin_ai_prices', JSON.stringify(costPrices)); } catch (e) { }
    renderCosts();
}

function renderCosts() {
    ['input', 'cached', 'output', 'revenue'].forEach((k) => {
        const input = document.getElementById(`costPrice_${k}`);
        if (input && document.activeElement !== input) input.value = costPrices[k];
    });
    if (!costData) return;
    const d = costData;
    const PAYING = ['rooka_plus', 'premium'];
    const tracked = d.trackingSince;
    const fromDay = d.trackedFrom || d.from;
    const spanDays = Math.max(1, Math.round((Date.parse(`${d.to}T12:00:00Z`) - Date.parse(`${fromDay}T12:00:00Z`)) / DAY_MS) + 1);
    const perMonth = (v) => (v * 30) / spanDays;

    const rows = d.users.map((r) => ({ ...r, cost: tokenCost(r) }));
    const real = rows.filter((r) => !r.is_test_account);
    const shown = hideTestUsers ? real : rows;
    const sum = (list) => list.reduce((s, r) => s + r.cost, 0);
    const athleteCost = sum(rows);
    const allCost = tokenCost(d.totals);
    const unattributed = Math.max(0, allCost - athleteCost);
    const count = (tiers) => d.tierCounts.filter((t) => tiers.includes(t.tier)).reduce((s, t) => s + t.users, 0);
    const payingCount = typeof d.paidSubscriberCount === 'number' ? d.paidSubscriberCount : count(PAYING);
    const freeCount = count(['free']);
    const payingCost = sum(real.filter((r) => PAYING.includes(r.subscription_tier)));
    const freeCost = sum(real.filter((r) => r.subscription_tier === 'free'));
    const revenue = payingCount * costPrices.revenue;
    const margin = revenue - perMonth(allCost);

    document.getElementById('costMeta').textContent = tracked
        ? `${fmtDay(fromDay)} – ${fmtDay(d.to)} (${spanDays} day${spanDays === 1 ? '' : 's'}). Counted per athlete since ${fmtDay(tracked)}.`
        : 'Nothing counted per athlete yet: tracking starts once this server version is live and athletes use the coach.';
    const kpi = (id, value, sub) => {
        document.getElementById(id).textContent = value;
        if (sub !== undefined) document.getElementById(`${id}Sub`).textContent = sub;
    };
    kpi('costKpiTotal', euro(allCost), `${euro(perMonth(allCost))} a month at this pace`);
    kpi('costKpiPaying', payingCount ? euroSmall(perMonth(payingCost) / payingCount) : '–', `a month, average over ${payingCount} paying athlete${payingCount === 1 ? '' : 's'}`);
    kpi('costKpiFree', freeCount ? euroSmall(perMonth(freeCost) / freeCount) : '–', `a month, average over ${freeCount} free athlete${freeCount === 1 ? '' : 's'}`);
    kpi('costKpiMargin', euro(margin), `${payingCount} × ${euro(costPrices.revenue)} income − AI, a month`);
    document.getElementById('costKpiMargin').className = `text-3xl font-bold mt-2 tabular-nums ${margin < 0 ? 'text-red-600' : 'text-gray-900'}`;

    // Who the money goes to
    const split = [
        { label: 'Paying athletes', value: payingCost, color: SERIES[6] },
        { label: 'Free athletes', value: freeCost, color: SERIES[0] },
        { label: 'Admins and test accounts', value: athleteCost - payingCost - freeCost, color: SERIES[3] },
        { label: 'Not tied to an athlete', value: unattributed, color: NEUTRAL },
    ];
    const splitTotal = split.reduce((s, x) => s + x.value, 0);
    document.getElementById('costSplit').innerHTML = splitTotal
        ? `<ul class="space-y-2 text-sm">${split.map((x) => `<li class="grid items-center gap-3" style="grid-template-columns: minmax(90px, 12rem) 1fr 7rem" data-tip="${esc(`${x.label}: ${euro(x.value)} · ${pctOf(x.value, splitTotal)}%`)}">
                <span class="text-gray-700 truncate">${esc(x.label)}</span>
                <span class="h-4 bg-gray-100 rounded-sm overflow-hidden"><span class="block h-full rounded-r" style="width:${((x.value / splitTotal) * 100).toFixed(1)}%;background:${x.color};min-width:${x.value ? 3 : 0}px"></span></span>
                <span class="tabular-nums text-right font-medium">${euro(x.value)} <span class="text-gray-400 font-normal">· ${pctOf(x.value, splitTotal)}%</span></span></li>`).join('')}</ul>
           <p class="text-xs text-gray-500 mt-3">“Not tied to an athlete”: images, voice notes and background jobs that run without an athlete attached.</p>`
        : '<p class="text-sm text-gray-400">No AI usage in this period yet.</p>';

    // Daily cost, paying vs free (test accounts left out)
    const byDay = new Map();
    d.daily.forEach((r) => {
        const e = byDay.get(r.day) || { paying: 0, free: 0, other: 0 };
        const c = tokenCost(r);
        if (PAYING.includes(r.tier)) e.paying += c; else if (r.tier === 'free') e.free += c; else e.other += c;
        byDay.set(r.day, e);
    });
    const dayList = [];
    for (let t = Date.parse(`${d.from}T12:00:00Z`); t <= Date.parse(`${d.to}T12:00:00Z`); t += DAY_MS) dayList.push(new Date(t).toISOString().slice(0, 10));
    const max = Math.max(0.0001, ...dayList.map((day) => { const e = byDay.get(day); return e ? e.paying + e.free + e.other : 0; }));
    const H = 140, BW = 100 / dayList.length;
    const bars = dayList.map((day, i) => {
        const e = byDay.get(day) || { paying: 0, free: 0, other: 0 };
        let y = H;
        const seg = (v, color) => { if (!v) return ''; const h = (v / max) * H; y -= h; return `<rect x="${i * BW + BW * 0.12}" y="${y}" width="${BW * 0.76}" height="${h}" fill="${color}"></rect>`; };
        const tip = `${fmtDay(day)}: paying ${euro(e.paying)}, free ${euro(e.free)}${e.other ? `, admin ${euro(e.other)}` : ''}`;
        return `<g data-tip="${esc(tip)}"><rect x="${i * BW}" y="0" width="${BW}" height="${H}" fill="transparent"></rect>${seg(e.paying, SERIES[6])}${seg(e.free, SERIES[0])}${seg(e.other, SERIES[3])}</g>`;
    }).join('');
    document.getElementById('costDaily').innerHTML = `
        <svg viewBox="0 0 100 ${H}" preserveAspectRatio="none" width="100%" height="${H}" role="img" aria-label="AI cost per day">${bars}</svg>
        <div class="flex justify-between text-xs text-gray-400 mt-1"><span>${esc(fmtDay(d.from))}</span><span>max ${esc(euro(max))} a day</span><span>${esc(fmtDay(d.to))}</span></div>
        <div class="flex flex-wrap gap-4 text-xs text-gray-600 mt-2">
            <span class="flex items-center gap-1.5">${swatch(SERIES[6])} Paying</span><span class="flex items-center gap-1.5">${swatch(SERIES[0])} Free</span><span class="flex items-center gap-1.5">${swatch(SERIES[3])} Admin</span>
        </div>`;

    // Per athlete
    shown.sort((a, b) => b.cost - a.cost);
    document.getElementById('costTableBody').innerHTML = shown.length ? shown.map((r) => `
        <tr class="${r.is_test_account ? 'bg-amber-50/60' : 'hover:bg-gray-50'}">
            <td class="px-4 py-2">${userLink(r.user_id, r.username)}${r.deleted ? ' <span class="text-xs text-red-600">deleted</span>' : ''}</td>
            <td class="px-4 py-2">${tierBadge(r.subscription_tier)}</td>
            <td class="px-4 py-2 text-right tabular-nums">${r.active_days}</td>
            <td class="px-4 py-2 text-right tabular-nums">${fmtInt(r.requests)}</td>
            <td class="px-4 py-2 text-right tabular-nums" title="${esc(`input ${fmtInt(r.uncached_input_tokens)} · cached ${fmtInt(r.cached_tokens)} · output ${fmtInt(r.output_tokens)}`)}">${fmtTokens((r.uncached_input_tokens || 0) + (r.cached_tokens || 0) + (r.output_tokens || 0))}</td>
            <td class="px-4 py-2 text-right tabular-nums font-medium">${euroSmall(r.cost)}</td>
            <td class="px-4 py-2 text-right tabular-nums ${PAYING.includes(r.subscription_tier) && perMonth(r.cost) > costPrices.revenue ? 'text-red-600 font-semibold' : 'text-gray-600'}">${euroSmall(perMonth(r.cost))}</td>
        </tr>`).join('') : '<tr><td colspan="7" class="p-6 text-center text-gray-400">No AI usage counted per athlete in this period.</td></tr>';

    bindTips(document.getElementById('viewCosts'));
}

// --- Support tab -------------------------------------------------------------------------------

let supportLoaded = false;
let healthOnlyProblems = true;
let supportData = { requests: [], health: null, audit: [] };

const AUDIT_LABELS = {
    grant_tokens: 'Granted extra tokens', remove_token_grant: 'Removed token grant', add_tokens: 'Added 50k tokens (old button)',
    set_tier: 'Changed tier', delete_user: 'Deleted account', mark_test_account: 'Marked as test account', unmark_test_account: 'Counted as real athlete again',
    data_request_handled: 'Data request answered', data_request_reopened: 'Data request reopened',
    feedback_resolved: 'Resolved athlete feedback', feedback_archived: 'Archived athlete feedback', feedback_reopened: 'Reopened athlete feedback',
    discount_create: 'Created discount code', discount_update: 'Updated discount code', create_snapshot: 'Created snapshot', restore_snapshot: 'Restored snapshot',
};

async function fetchSupport() {
    supportLoaded = true;
    document.getElementById('supportMeta').textContent = 'Loading…';
    const [requests, health, audit] = await Promise.allSettled([
        apiJson('/api/admin/data-requests'),
        apiJson('/api/admin/connection-health'),
        apiJson('/api/admin/audit-log?limit=500'),
    ]);
    supportData = {
        requests: requests.status === 'fulfilled' ? requests.value : [],
        health: health.status === 'fulfilled' ? health.value : null,
        audit: audit.status === 'fulfilled' ? audit.value : [],
    };
    const failed = [requests, health, audit].filter((r) => r.status === 'rejected');
    document.getElementById('supportMeta').textContent = failed.length
        ? `Some parts could not load: ${failed.map((f) => f.reason.message).join('; ')}`
        : `Updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
    renderSupport();
}

function renderSupport() {
    renderDataRequests();
    renderConnectionHealth();
    renderAuditLog();
    bindTips(document.getElementById('viewSupport'));
}

const isRequestOpen = (r) => {
    if (r.deleted) return false;
    const req = parseServerTime(r.data_requested_at);
    const done = parseServerTime(r.data_request_handled_at);
    return done === null || (req !== null && done < req);
};

function renderDataRequests() {
    const list = supportData.requests.filter((r) => !(hideTestUsers && r.is_test_account));
    const open = list.filter(isRequestOpen);
    const badge = document.getElementById('supportRequestsBadge');
    badge.textContent = open.length ? `${open.length} open` : 'none open';
    badge.className = `text-xs font-semibold px-2 py-0.5 rounded ${open.length ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`;
    const tab = document.querySelector('.view-tab[data-view="support"] .tab-count');
    if (tab) tab.textContent = open.length ? ` (${open.length})` : '';

    document.getElementById('dataRequestsBody').innerHTML = list.length ? list.map((r) => {
        const isOpen = isRequestOpen(r);
        const req = parseServerTime(r.data_requested_at);
        let due = '<span class="text-gray-400">date unknown</span>';
        if (req !== null) {
            const left = Math.ceil((req + 30 * DAY_MS - Date.now()) / DAY_MS);
            due = !isOpen ? `<span class="text-gray-500">${esc(fmtDate(new Date(req + 30 * DAY_MS).toISOString()))}</span>`
                : left < 0 ? `<span class="text-red-700 font-semibold">${-left} day${left === -1 ? '' : 's'} overdue</span>`
                : `<span class="${left <= 7 ? 'text-red-700 font-semibold' : 'text-gray-700'}">${left} day${left === 1 ? '' : 's'} left</span>`;
        }
        const status = r.deleted ? '<span class="text-xs text-gray-500">Account deleted</span>'
            : isOpen ? '<span class="text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded font-semibold">Open</span>'
            : `<span class="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded font-semibold">Answered ${esc(fmtDate(r.data_request_handled_at))}</span>`;
        return `<tr class="${isOpen ? '' : 'text-gray-500'}">
            <td class="px-4 py-2">${userLink(r.id, r.username)}</td>
            <td class="px-4 py-2 text-xs break-all">${esc(r.email || '–')}</td>
            <td class="px-4 py-2 whitespace-nowrap">${esc(r.data_requested_at ? fmtDateTime(r.data_requested_at) : '–')}${r.data_request_clicks > 1 ? ` <span class="text-xs text-gray-400">(${r.data_request_clicks} taps)</span>` : ''}</td>
            <td class="px-4 py-2 whitespace-nowrap">${due}</td>
            <td class="px-4 py-2">${status}</td>
            <td class="px-4 py-2 text-right">${r.deleted ? '' : `<button type="button" data-request-toggle="${r.id}" data-handled="${isOpen ? '1' : '0'}" class="text-xs ${isOpen ? 'bg-green-600 text-white hover:bg-green-700' : 'bg-white border border-gray-300 hover:bg-gray-50'} px-3 py-1 rounded">${isOpen ? 'Mark answered' : 'Reopen'}</button>`}</td>
        </tr>`;
    }).join('') : '<tr><td colspan="6" class="p-6 text-center text-gray-400">No data requests.</td></tr>';
}

function renderConnectionHealth() {
    const el = document.getElementById('healthBody');
    const h = supportData.health;
    if (!h) { el.innerHTML = '<tr><td colspan="6" class="p-6 text-center text-gray-400">Could not load.</td></tr>'; return; }
    const STALE_DAYS = 14;
    const rows = h.connections.filter((c) => !(hideTestUsers && c.is_test_account)).map((c) => {
        const ago = daysAgo(c.last_data);
        return { ...c, ago, problem: ago === null || ago > STALE_DAYS || c.failures > 0 };
    });
    const shown = healthOnlyProblems ? rows.filter((r) => r.problem) : rows;
    // Never-synced first, then the longest silence.
    shown.sort((a, b) => (b.ago === null ? 1e9 : b.ago) - (a.ago === null ? 1e9 : a.ago) || b.failures - a.failures);
    const problems = rows.filter((r) => r.problem).length;
    document.getElementById('healthSummary').textContent = `${rows.length} connection${rows.length === 1 ? '' : 's'} · ${problems} with no data in ${STALE_DAYS} days or failed connects`;

    el.innerHTML = shown.length ? shown.map((c) => `
        <tr>
            <td class="px-4 py-2">${userLink(c.user_id, c.username)}</td>
            <td class="px-4 py-2">${tagChips([c.label])}</td>
            <td class="px-4 py-2 whitespace-nowrap ${c.ago === null || c.ago > STALE_DAYS ? 'text-amber-700 font-medium' : 'text-gray-700'}">${esc(c.ago === null ? 'never' : agoText(c.last_data))}</td>
            <td class="px-4 py-2 whitespace-nowrap text-gray-600">${esc(agoText(c.last_active_at))}</td>
            <td class="px-4 py-2 text-right tabular-nums ${c.failures ? 'text-red-600 font-semibold' : 'text-gray-400'}">${c.failures || 0}</td>
            <td class="px-4 py-2 text-xs text-gray-500">${c.since ? `connected ${esc(fmtDate(c.since))}` : ''}</td>
        </tr>`).join('') : `<tr><td colspan="6" class="p-6 text-center text-gray-400">${healthOnlyProblems ? 'No problems found.' : 'No connections.'}</td></tr>`;

    const fails = h.unconnectedFailures.filter((f) => !(hideTestUsers && f.is_test_account));
    document.getElementById('healthFailed').innerHTML = fails.length
        ? `<p class="text-sm font-semibold text-gray-800 mb-2">Tried to connect, but it failed and they are still not connected</p>
           <ul class="text-sm divide-y divide-gray-100">${fails.map((f) => `<li class="py-1.5 flex justify-between gap-3"><span>${userLink(f.user_id, f.username)} · ${esc(f.service || 'unknown')}</span><span class="text-xs text-gray-500">${f.failures}× · last ${esc(agoText(f.last_failure))}</span></li>`).join('')}</ul>`
        : '';
}

function renderAuditLog() {
    const q = (document.getElementById('auditSearch')?.value || '').trim().toLowerCase();
    const rows = supportData.audit.filter((a) => !q || [a.admin_username, a.action, AUDIT_LABELS[a.action], a.target_username, a.details].some((v) => String(v || '').toLowerCase().includes(q)));
    const byName = new Map(allUsers.map((u) => [u.username, u.id]));
    document.getElementById('auditBody').innerHTML = rows.length ? rows.map((a) => {
        const id = byName.get(a.target_username);
        return `<tr>
            <td class="px-4 py-2 whitespace-nowrap text-gray-600">${esc(fmtDateTime(a.timestamp))}</td>
            <td class="px-4 py-2 text-gray-700">${esc(a.admin_username || '–')}</td>
            <td class="px-4 py-2">${esc(AUDIT_LABELS[a.action] || a.action)}</td>
            <td class="px-4 py-2">${a.target_username ? (id ? userLink(id, a.target_username) : esc(a.target_username)) : '<span class="text-gray-400">–</span>'}</td>
            <td class="px-4 py-2 text-xs text-gray-600 break-words">${esc(a.details || '')}</td>
        </tr>`;
    }).join('') : '<tr><td colspan="5" class="p-6 text-center text-gray-400">Nothing logged.</td></tr>';
}

document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-request-toggle]');
    if (!btn) return;
    btn.disabled = true;
    try {
        await apiJson('/api/admin/data-request-handled', {
            method: 'POST',
            body: JSON.stringify({ userId: Number(btn.dataset.requestToggle), handled: btn.dataset.handled === '1' }),
        });
        supportData.requests = await apiJson('/api/admin/data-requests');
        renderDataRequests();
    } catch (err) {
        showError(`Could not update the request: ${err.message}`);
        btn.disabled = false;
    }
});

function setHealthOnlyProblems(on) {
    healthOnlyProblems = !!on;
    renderConnectionHealth();
}

// The Support tab's open-request count shows without opening the tab.
apiJson('/api/admin/data-requests').then((rows) => {
    if (supportLoaded) return;
    supportData.requests = rows;
    const open = rows.filter((r) => !(hideTestUsers && r.is_test_account)).filter(isRequestOpen).length;
    const tab = document.querySelector('.view-tab[data-view="support"] .tab-count');
    if (tab) tab.textContent = open ? ` (${open})` : '';
}).catch(() => { });

// --- Athlete Feedback Inbox (ROO-4) -----------------------------------------------------------

let feedbackLoaded = false;
let feedbackFilter = 'open';
let feedbackItems = [];
const feedbackBlobCache = new Map();

function clearFeedbackPreviewCache() {
    for (const url of feedbackBlobCache.values()) {
        try { URL.revokeObjectURL(url); } catch (_) {}
    }
    feedbackBlobCache.clear();
}

async function fetchFeedbackBlobUrl(filename) {
    if (feedbackBlobCache.has(filename)) return feedbackBlobCache.get(filename);
    const res = await fetch(`/api/admin/feedback/images/${encodeURIComponent(filename)}`, {
        headers: authHeaders(),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    feedbackBlobCache.set(filename, url);
    return url;
}

function updateFeedbackTabBadge() {
    const visible = feedbackItems.filter((it) => !(hideTestUsers && it.is_test_account));
    const openCount = visible.filter((it) => it.status === 'open').length;
    const tab = document.querySelector('.view-tab[data-view="feedback"] .tab-count');
    if (tab) tab.textContent = openCount ? ` (${openCount})` : '';
}

async function fetchFeedback(opts = {}) {
    const token = localStorage.getItem('nana_token');
    if (!token) return;
    const meta = document.getElementById('feedbackMeta');
    if (!opts.quiet && meta) meta.textContent = 'Loading…';
    try {
        const data = await apiJson('/api/admin/feedback');
        feedbackItems = Array.isArray(data.items) ? data.items : [];
        feedbackLoaded = true;
        renderFeedbackInbox();
    } catch (err) {
        if (!opts.quiet) {
            if (meta) meta.textContent = `Could not load feedback: ${err.message}`;
            const listEl = document.getElementById('feedbackInboxList');
            if (listEl) listEl.innerHTML = `<div class="bg-white rounded-lg border border-red-200 p-6 text-sm text-red-600 text-center">Could not load feedback inbox: ${esc(err.message)}</div>`;
        }
    }
}

function setFeedbackFilter(filter) {
    feedbackFilter = filter;
    document.querySelectorAll('#feedbackFilterBtns .range-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.fbFilter === filter);
    });
    renderFeedbackInbox();
}

const FEEDBACK_STATUS_BADGE = {
    open: ['Open', 'bg-red-100 text-red-800'],
    resolved: ['Resolved', 'bg-green-100 text-green-800'],
    archived: ['Archived', 'bg-gray-200 text-gray-700'],
};

function formatFeedbackDevice(it) {
    const parts = [];
    if (it.app_platform) {
        const p = it.app_platform.toLowerCase() === 'ios' ? 'iOS' : it.app_platform.toLowerCase() === 'android' ? 'Android' : it.app_platform;
        parts.push(it.os_version ? `${p} ${it.os_version}` : p);
    }
    if (it.app_version) parts.push(`app ${it.app_version}`);
    return parts.join(' · ') || 'Device unknown';
}

function renderFeedbackInbox() {
    updateFeedbackTabBadge();
    const listEl = document.getElementById('feedbackInboxList');
    const meta = document.getElementById('feedbackMeta');
    if (!listEl || !feedbackLoaded) return;

    const visible = feedbackItems.filter((it) => !(hideTestUsers && it.is_test_account));
    const hiddenTests = feedbackItems.length - visible.length;
    const openCount = visible.filter((it) => it.status === 'open').length;
    const resolvedCount = visible.filter((it) => it.status === 'resolved').length;
    const archivedCount = visible.filter((it) => it.status === 'archived').length;
    const withImagesCount = visible.filter((it) => (it.images || []).length > 0).length;

    const setEl = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    setEl('feedbackKpiOpen', openCount);
    setEl('feedbackKpiResolved', resolvedCount);
    setEl('feedbackKpiImages', withImagesCount);
    setEl('feedbackKpiTotal', visible.length);

    document.querySelectorAll('#feedbackFilterBtns [data-fb-filter]').forEach((btn) => {
        const f = btn.dataset.fbFilter;
        const n = f === 'open' ? openCount : f === 'resolved' ? resolvedCount : f === 'archived' ? archivedCount : visible.length;
        const label = f.charAt(0).toUpperCase() + f.slice(1);
        btn.textContent = `${label} (${n})`;
        btn.classList.toggle('active', f === feedbackFilter);
    });

    if (meta) {
        meta.textContent = `${visible.length} submission${visible.length === 1 ? '' : 's'} · ${openCount} open` + (hideTestUsers && hiddenTests ? ` · ${hiddenTests} test hidden` : '');
    }

    const shown = feedbackFilter === 'all' ? visible : visible.filter((it) => it.status === feedbackFilter);
    if (!shown.length) {
        const emptyMsg = !visible.length
            ? 'No in-app athlete feedback has been submitted yet.'
            : `No ${feedbackFilter} feedback submissions.`;
        listEl.innerHTML = `<div class="bg-white rounded-lg shadow-sm border border-gray-200 p-8 text-center text-sm text-gray-400">${esc(emptyMsg)}</div>`;
        return;
    }

    listEl.innerHTML = shown.map((it) => {
        const [statusLabel, statusCls] = FEEDBACK_STATUS_BADGE[it.status] || FEEDBACK_STATUS_BADGE.open;
        const emailBadge = it.emailed
            ? '<span class="text-xs text-gray-400" title="Forwarded to rutger@rooka.io">Emailed ✓</span>'
            : '<span class="text-xs bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded" title="Email failed or SMTP not configured — saved safely in SQLite">DB-only (email failed)</span>';
        const resolvedNote = it.status !== 'open' && it.resolved_at
            ? `<span class="text-xs text-gray-400">· ${esc(statusLabel.toLowerCase())} ${esc(fmtDateTime(it.resolved_at))}${it.resolved_by ? ` by ${esc(it.resolved_by)}` : ''}</span>`
            : '';

        const thumbsHtml = (it.images || []).length ? `
            <div class="mt-3 flex flex-wrap gap-3">
                ${it.images.map((fn, idx) => `
                    <button type="button" data-fb-preview="${esc(fn)}" data-fb-label="${esc(`${it.username} — screenshot ${idx + 1}`)}"
                        class="group relative block w-28 h-28 rounded-lg border border-gray-200 bg-gray-50 overflow-hidden hover:ring-2 hover:ring-purple-400 transition focus:outline-none focus:ring-2 focus:ring-purple-500"
                        aria-label="Preview screenshot ${idx + 1} from ${esc(it.username)}">
                        <img data-fb-thumb="${esc(fn)}" alt="Screenshot ${idx + 1} from ${esc(it.username)}" width="112" height="112" loading="lazy"
                            class="w-full h-full object-cover opacity-0 transition-opacity duration-150">
                        <span data-fb-thumb-placeholder class="absolute inset-0 flex items-center justify-center text-xs text-gray-400">Loading…</span>
                    </button>`).join('')}
            </div>` : '';

        const actions = [];
        if (it.status !== 'resolved') {
            actions.push(`<button type="button" data-fb-id="${it.id}" data-fb-next="resolved" class="text-xs bg-green-600 text-white hover:bg-green-700 px-3 py-1.5 rounded font-medium transition">Mark resolved</button>`);
        }
        if (it.status !== 'open') {
            actions.push(`<button type="button" data-fb-id="${it.id}" data-fb-next="open" class="text-xs bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 px-3 py-1.5 rounded transition">Reopen</button>`);
        }
        if (it.status !== 'archived') {
            actions.push(`<button type="button" data-fb-id="${it.id}" data-fb-next="archived" class="text-xs bg-white border border-gray-300 text-gray-600 hover:bg-gray-50 px-3 py-1.5 rounded transition">Archive</button>`);
        }

        return `
            <article class="bg-white rounded-lg shadow-sm border ${it.status === 'open' ? 'border-gray-300' : 'border-gray-200 opacity-90'} p-5 ${it.is_test_account ? 'bg-amber-50/40' : ''}">
                <div class="flex flex-wrap items-start justify-between gap-3">
                    <div class="flex flex-wrap items-center gap-2 text-sm">
                        <span class="text-xs font-semibold px-2 py-0.5 rounded ${statusCls}">${esc(statusLabel)}</span>
                        <span class="text-xs text-gray-400 font-mono">#${esc(it.id)}</span>
                        ${userLink(it.user_id, it.username)}
                        ${it.is_test_account ? '<span class="text-xs bg-amber-100 text-amber-800 px-2 py-0.5 rounded font-semibold">Test</span>' : ''}
                        ${tierBadge(it.subscription_tier)}
                        <span class="text-xs text-gray-500">${esc(languageName(it.language || 'en'))}</span>
                        <span class="text-xs text-gray-500 font-mono bg-gray-100 px-2 py-0.5 rounded">${esc(formatFeedbackDevice(it))}</span>
                        ${emailBadge}
                    </div>
                    <div class="text-xs text-gray-500 whitespace-nowrap">
                        ${esc(fmtDateTime(it.created_at))} <span class="text-gray-400">(${esc(agoText(it.created_at))})</span>
                        ${resolvedNote}
                    </div>
                </div>
                <p class="mt-3 text-sm text-gray-900 whitespace-pre-wrap leading-relaxed">${it.message ? esc(it.message) : '<span class="italic text-gray-400">(Screenshot only — no message text)</span>'}</p>
                ${thumbsHtml}
                <div class="mt-4 pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2">
                    <div class="text-xs text-gray-400">${it.email ? esc(it.email) : 'No email on account'}</div>
                    <div class="flex items-center gap-2">${actions.join('')}</div>
                </div>
            </article>`;
    }).join('');

    // Hydrate authenticated screenshot thumbnails via Bearer token -> Blob URL
    listEl.querySelectorAll('img[data-fb-thumb]').forEach(async (img) => {
        const fn = img.dataset.fbThumb;
        const placeholder = img.parentElement?.querySelector('[data-fb-thumb-placeholder]');
        try {
            const url = await fetchFeedbackBlobUrl(fn);
            img.src = url;
            img.classList.remove('opacity-0');
            if (placeholder) placeholder.remove();
        } catch (_) {
            if (placeholder) {
                placeholder.textContent = 'Unavailable';
                placeholder.classList.add('text-red-500');
            }
        }
    });
}

async function openFeedbackImageModal(filename, label) {
    const dialog = document.getElementById('feedbackImageDialog');
    const title = document.getElementById('feedbackImageTitle');
    const fullImg = document.getElementById('feedbackImageFull');
    if (!dialog || !fullImg) return;
    if (title) title.textContent = label || filename;
    fullImg.removeAttribute('src');
    dialog.showModal();
    try {
        const url = await fetchFeedbackBlobUrl(filename);
        fullImg.src = url;
    } catch (err) {
        dialog.close();
        showError(`Could not load screenshot: ${err.message}`);
    }
}

// Mandatory Safari fallback for <dialog closedby="any"> light-dismiss (Modern Web Guidance)
(function initFeedbackDialogFallback() {
    const dialog = document.getElementById('feedbackImageDialog');
    if (!dialog) return;
    dialog.addEventListener('close', () => { dialog.returnValue = ''; });
    if (!('closedBy' in HTMLDialogElement.prototype)) {
        dialog.addEventListener('click', (event) => {
            if (event.target !== dialog) return;
            const rect = dialog.getBoundingClientRect();
            const inside =
                rect.top <= event.clientY &&
                event.clientY <= rect.top + rect.height &&
                rect.left <= event.clientX &&
                event.clientX <= rect.left + rect.width;
            if (!inside) dialog.close();
        });
    }
})();

document.addEventListener('click', async (e) => {
    const previewBtn = e.target.closest('[data-fb-preview]');
    if (previewBtn) {
        e.preventDefault();
        openFeedbackImageModal(previewBtn.dataset.fbPreview, previewBtn.dataset.fbLabel);
        return;
    }
    const statusBtn = e.target.closest('[data-fb-id][data-fb-next]');
    if (!statusBtn) return;
    statusBtn.disabled = true;
    const id = Number(statusBtn.dataset.fbId);
    const nextStatus = statusBtn.dataset.fbNext;
    try {
        const updated = await apiJson(`/api/admin/feedback/${id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: nextStatus }),
        });
        const item = feedbackItems.find((x) => x.id === id);
        if (item) {
            item.status = updated.status;
            item.resolved_at = updated.resolved_at;
            item.resolved_by = updated.resolved_by;
        }
        renderFeedbackInbox();
    } catch (err) {
        showError(`Could not update feedback #${id}: ${err.message}`);
        statusBtn.disabled = false;
    }
});

// Populate the Feedback tab's unread open count immediately when signed in
if (localStorage.getItem('nana_token')) {
    fetchFeedback({ quiet: true });
}
