// Survey tab: answers to the in-app survey (GET /api/admin/survey, routes/survey.js).
// Uses the chart helpers from admin-users.js and esc/authHeaders/hideTestUsers from
// admin.js. Test accounts are left out while "Hide test accounts" is on.

let surveyData = null;
let surveyLoaded = false;

async function fetchSurvey() {
    const meta = document.getElementById('surveyMeta');
    try {
        const response = await fetch('/api/admin/survey', { headers: authHeaders() });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        surveyData = await response.json();
        surveyLoaded = true;
        renderSurveyResults();
    } catch (err) {
        if (meta) meta.textContent = `Could not load the survey: ${err.message}`;
    }
}

const surveyDate = (value) => {
    const t = parseServerTime(value);
    return t === null ? '' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

/** One bar per option, counted over the athletes who answered that question. */
function optionBars(responses, question) {
    const answered = responses.filter((r) => {
        const v = r.answers[question.id];
        return Array.isArray(v) ? v.length > 0 : v !== undefined;
    });
    const rows = question.options.map(([id, label], i) => ({
        label,
        value: answered.filter((r) => {
            const v = r.answers[question.id];
            return Array.isArray(v) ? v.includes(id) : v === id;
        }).length,
        color: id === 'other' ? NEUTRAL : undefined,
    }));
    // Single choice in answer order; "Other" stays last.
    const other = rows.filter((r) => r.color === NEUTRAL);
    const sorted = rows.filter((r) => r.color !== NEUTRAL).sort((a, b) => b.value - a.value).concat(other);
    if (!answered.length) return '<p class="text-sm text-gray-400">No answers yet.</p>';
    const note = question.type === 'multi'
        ? `<p class="text-xs text-gray-400 mb-3">${answered.length} answered · several choices allowed, so shares add up to more than 100%</p>`
        : `<p class="text-xs text-gray-400 mb-3">${answered.length} answered</p>`;
    return note + hBarChart(sorted, { total: answered.length, labelWidth: '15rem' });
}

function quoteList(items) {
    if (!items.length) return '<p class="text-sm text-gray-400">Nothing yet.</p>';
    return `<ul class="divide-y divide-gray-100">${items.map((it) => `
        <li class="py-3">
            <p class="text-sm text-gray-900 whitespace-pre-wrap">${esc(it.text)}</p>
            <p class="text-xs text-gray-400 mt-1">${esc(it.who)} · ${esc(it.when)}${it.extra ? ` · ${it.extra}` : ''}</p>
        </li>`).join('')}</ul>`;
}

function renderSurveyResults() {
    const root = document.getElementById('viewSurvey');
    if (!root || !surveyData) return;
    const { surveys, eligible } = surveyData;
    const all = surveyData.responses;
    const responses = hideTestUsers ? all.filter((r) => !r.is_test_account) : all;
    const hiddenTests = all.length - responses.length;
    const pick = (id) => responses.filter((r) => r.survey === id);
    const answeredOf = (rows) => rows.filter((r) => !r.dismissed);
    const offered = (id) => (hideTestUsers ? eligible[id].real : eligible[id].all);

    const source = pick('source_v1');
    const feedback = pick('feedback_v1');
    const sourceAnswered = answeredOf(source);
    const feedbackAnswered = answeredOf(feedback);

    document.getElementById('surveyMeta').textContent =
        `${responses.length} responses${hideTestUsers && hiddenTests ? ` · ${hiddenTests} from test accounts left out` : ''}`;

    // KPIs
    document.getElementById('surveyKpiSource').textContent = sourceAnswered.length;
    document.getElementById('surveyKpiSourceSub').textContent =
        `of ${offered('source_v1')} athletes · ${source.length - sourceAnswered.length} closed it`;
    document.getElementById('surveyKpiFeedback').textContent = feedbackAnswered.length;
    document.getElementById('surveyKpiFeedbackSub').textContent =
        `of ${offered('feedback_v1')} athletes a week in · ${feedback.length - feedbackAnswered.length} closed it`;
    const feeling = feedbackAnswered.filter((r) => r.answers.disappointed);
    const very = feeling.filter((r) => r.answers.disappointed === 'very').length;
    document.getElementById('surveyKpiVery').textContent = feeling.length ? `${pctOf(very, feeling.length)}%` : '–';
    document.getElementById('surveyKpiVerySub').textContent = feeling.length
        ? `${very} of ${feeling.length} · 40% is the usual sign of product-market fit`
        : 'No answers yet';
    const contactable = feedbackAnswered.filter((r) => r.answers.may_contact === true);
    document.getElementById('surveyKpiContact').textContent = contactable.length;

    // Questions
    const q = (surveyId, questionId) => surveys[surveyId].questions.find((x) => x.id === questionId);
    document.getElementById('surveyHeardFrom').innerHTML = optionBars(sourceAnswered, q('source_v1', 'heard_from'));
    document.getElementById('surveyTriedFor').innerHTML = optionBars(feedbackAnswered, q('feedback_v1', 'tried_for'));
    document.getElementById('surveyUsedBefore').innerHTML = optionBars(feedbackAnswered, q('feedback_v1', 'used_before'));
    document.getElementById('surveyDisappointed').innerHTML = optionBars(feedbackAnswered, q('feedback_v1', 'disappointed'));

    // Free text
    const who = (r) => r.username || `athlete ${r.user_id}`;
    document.getElementById('surveyImprove').innerHTML = quoteList(
        feedbackAnswered.filter((r) => r.answers.improve).map((r) => ({
            text: r.answers.improve,
            who: who(r),
            when: surveyDate(r.created_at),
            extra: r.answers.may_contact ? `<a class="text-blue-600 hover:underline" href="mailto:${esc(r.email || '')}">may contact</a>` : '',
        })),
    );
    const otherLabel = { heard_from: 'Heard from', tried_for: 'Tried it for', used_before: 'Used before' };
    const others = [];
    [...sourceAnswered, ...feedbackAnswered].forEach((r) => {
        Object.keys(otherLabel).forEach((k) => {
            if (r.answers[`${k}_other`]) {
                others.push({ text: r.answers[`${k}_other`], who: who(r), when: surveyDate(r.created_at), extra: esc(otherLabel[k]) });
            }
        });
    });
    document.getElementById('surveyOther').innerHTML = quoteList(others);

    document.getElementById('surveyContactList').innerHTML = contactable.length
        ? `<ul class="divide-y divide-gray-100 text-sm">${contactable.map((r) => `
            <li class="py-2 flex items-center justify-between gap-3">
                <span class="text-gray-900">${esc(who(r))}</span>
                <a class="text-blue-600 hover:underline truncate" href="mailto:${esc(r.email || '')}">${esc(r.email || '')}</a>
            </li>`).join('')}</ul>`
        : '<p class="text-sm text-gray-400">Nobody yet.</p>';

    bindTips(root);
}
