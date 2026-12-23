/**
 * The in-app athlete survey: how people found rooka, and what they think after a week.
 *
 * Two surveys, each answered (or closed) once per account:
 *   - source_v1: "How did you first hear about rooka?" Shown on Home from the day after
 *     sign-up: soon enough to remember, and the first day stays about training.
 *   - feedback_v1: four short questions plus "may we contact you", once the account is a
 *     week old, so the athlete has an opinion.
 *
 * Answering is optional (privacy policy sections 1 and 2). Answers live in survey_responses,
 * are part of the data export and are deleted with the account.
 *
 * The English labels here are for the admin page only; the app has its own translations,
 * keyed by the same option ids. Keep the ids stable: old answers keep pointing at them.
 */

const SOURCE_AFTER_DAYS = 1;
const FEEDBACK_AFTER_DAYS = 7;
const OTHER_TEXT_MAX = 120;
const FREE_TEXT_MAX = 1000;

const SURVEYS = {
  source_v1: {
    title: "How people found rooka",
    afterDays: SOURCE_AFTER_DAYS,
    askWithoutDate: true,
    questions: [
      {
        id: "heard_from",
        type: "single",
        label: "How did you first hear about rooka?",
        other: true,
        options: [
          ["friend", "Friend or training partner"],
          ["club", "Club or coach"],
          ["strava", "Strava"],
          ["instagram", "Instagram"],
          ["facebook", "Facebook"],
          ["linkedin", "LinkedIn"],
          ["tiktok", "TikTok"],
          ["reddit", "Reddit or a forum"],
          ["store_search", "App Store or Google Play search"],
          ["google", "Google search"],
          ["article", "An article or app list"],
          ["ai_assistant", "ChatGPT or another AI assistant"],
          ["other", "Other"],
        ],
      },
    ],
  },
  feedback_v1: {
    title: "First week feedback",
    afterDays: FEEDBACK_AFTER_DAYS,
    questions: [
      {
        id: "tried_for",
        type: "multi",
        label: "What made you try it?",
        other: true,
        options: [
          ["ai_coach", "The AI coach"],
          ["race_plan", "A plan towards my race"],
          ["adapts", "It adapts when I'm ill or busy"],
          ["watch_sync", "It syncs with my watch"],
          ["multisport", "Running, cycling and triathlon in one app"],
          ["other", "Other"],
        ],
      },
      {
        id: "used_before",
        type: "multi",
        label: "What did you use before?",
        other: true,
        options: [
          ["runna", "Runna"],
          ["trainingpeaks", "TrainingPeaks"],
          ["garmin_coach", "Garmin Coach"],
          ["human_coach", "A human coach"],
          ["internet_plan", "A plan from the internet"],
          ["nothing", "Nothing"],
          ["other", "Other"],
        ],
      },
      {
        id: "disappointed",
        type: "single",
        label: "How would you feel if you could no longer use rooka?",
        options: [
          ["very", "Very disappointed"],
          ["somewhat", "Somewhat disappointed"],
          ["not", "Not disappointed"],
        ],
      },
      { id: "improve", type: "text", label: "The one thing that would make rooka better" },
      { id: "may_contact", type: "boolean", label: "May we contact you about your answers?" },
    ],
  },
};

const SURVEY_IDS = Object.keys(SURVEYS);

const cleanText = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * Keeps only known questions and options. Returns { answers, answered } where answered
 * counts the questions that got a real answer (a "no" to may_contact doesn't count).
 */
function sanitizeAnswers(surveyId, raw) {
  const survey = SURVEYS[surveyId];
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const answers = {};
  let answered = 0;

  for (const q of survey.questions) {
    const value = input[q.id];
    const allowed = new Set((q.options || []).map(([id]) => id));

    if (q.type === "single" && allowed.has(value)) {
      answers[q.id] = value;
      answered++;
    } else if (q.type === "multi" && Array.isArray(value)) {
      const picked = [...new Set(value.filter((v) => allowed.has(v)))];
      if (picked.length) {
        answers[q.id] = picked;
        answered++;
      }
    } else if (q.type === "text") {
      const text = cleanText(value, FREE_TEXT_MAX);
      if (text) {
        answers[q.id] = text;
        answered++;
      }
    } else if (q.type === "boolean" && typeof value === "boolean") {
      answers[q.id] = value;
    }

    const pickedOther = answers[q.id] === "other" || (Array.isArray(answers[q.id]) && answers[q.id].includes("other"));
    if (q.other && pickedOther) {
      const text = cleanText(input[`${q.id}_other`], OTHER_TEXT_MAX);
      if (text) answers[`${q.id}_other`] = text;
    }
  }
  return { answers, answered };
}

/** Server timestamps are UTC, written either as ISO or as 'YYYY-MM-DD HH:MM:SS'. */
function parseServerTime(value) {
  if (!value) return null;
  const s = String(value);
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(" ", "T")}Z`;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/** The surveys this athlete should still see, in the order the app shows them. */
function dueSurveys({ createdAt, done, now = Date.now() }) {
  const doneSet = new Set(done);
  const created = parseServerTime(createdAt);
  return SURVEY_IDS.filter((id) => {
    if (doneSet.has(id)) return false;
    // Without a sign-up date, never ask for an opinion: it could be a brand-new athlete.
    if (created === null) return Boolean(SURVEYS[id].askWithoutDate);
    return now - created >= SURVEYS[id].afterDays * 86400000;
  });
}

module.exports = { SURVEYS, SURVEY_IDS, FEEDBACK_AFTER_DAYS, sanitizeAnswers, dueSurveys, parseServerTime };
