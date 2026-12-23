/**
 * Keeps the coach's weekly message and the calendar the same (ROO-42).
 *
 * The planner AI writes its message before code finishes the week: recurring sessions (club
 * tennis, hockey) it left out were put back, and workouts on rest days were moved, without the
 * message knowing. In a race week the coach told an athlete to skip tennis and the calendar
 * showed it anyway.
 *
 * - In race week the coach may skip a recurring session. The day then says so ("Tennis skipped:
 *   race week") and nothing puts the session back. A skip is stored as sport 'Rest' with source
 *   'recurring', which is how the app recognises it.
 * - Outside race week a recurring session that is missing is put back, in the athlete's language.
 * - Whatever code adds, skips or moves becomes a line under the coach's message.
 */
const i18n = require("./i18n");
const { namesSkippedSession } = require("./clubSport");

const RACE_WEEK_DAYS_BEFORE = 6;

const isRest = (item) => String((item && item.sport) || "").toLowerCase() === "rest";
const norm = (s) => String(s || "").toLowerCase().trim();
const daysBetween = (from, to) => Math.round((new Date(`${to}T12:00:00Z`) - new Date(`${from}T12:00:00Z`)) / 86400000);

/**
 * The dates on which a recurring session may be skipped for a race: the six days before it,
 * the race day, and the rest of that planned week.
 */
function raceWeekDates(dates, raceDates) {
  const races = (raceDates || []).map((d) => String(d || "").slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  return new Set(
    dates.filter((d) =>
      races.some((race) => {
        const toRace = daysBetween(d, race);
        return toRace >= 0 ? toRace <= RACE_WEEK_DAYS_BEFORE : dates.includes(race);
      })
    )
  );
}

/** Whether a plan entry is this recurring session (not a rest day that mentions it). */
function isSession(item, rt) {
  if (isRest(item) || namesSkippedSession(item.description)) return false;
  const desc = norm(item.description);
  const title = norm(rt.title);
  return Boolean(desc && title) && (desc.includes(title) || title.includes(desc));
}

/**
 * Settles every recurring session of the week: planned, skipped for the race, or put back.
 *
 * @param {Array} plan the sanitized plan
 * @param {object} opts
 *   recurringByDate  { date: [recurring_trainings row] }
 *   skipDates        Set from raceWeekDates; empty when the coach made no choice (backup week)
 *   lockedDates      days code doesn't touch
 *   buildSession     (rt, date) => plan entry for a session that is put back
 * @returns {{ plan: Array, changes: Array<{ kind: 'skipped'|'added', date, title }> }}
 */
function settleRecurringSessions(plan, { recurringByDate = {}, skipDates = new Set(), lockedDates = new Set(), lang = "en", buildSession }) {
  let result = [...plan];
  const changes = [];

  Object.entries(recurringByDate).forEach(([date, sessions]) => {
    if (lockedDates.has(date)) return;
    const onDay = () => result.filter((p) => p.date === date);
    const missing = sessions.filter(
      (rt) => !onDay().some((p) => isSession(p, rt) || (!isRest(p) && norm(p.sport) === norm(rt.sport)))
    );
    if (missing.length === 0) return;

    if (skipDates.has(date)) {
      const title = missing.map((rt) => rt.title).join(" + ");
      const label = i18n.t(lang, "weekPlan.skippedTitle", { title });
      const active = onDay().find((p) => !isRest(p));
      if (active) {
        // The coach planned something lighter instead: that session's text says what it replaces.
        result = result.map((p) => (p === active ? { ...p, details: `${label}. ${p.details || ""}`.trim() } : p));
      } else {
        const rest = onDay()[0];
        const entry = {
          date,
          sport: "Rest",
          description: label,
          target_rooka: 0,
          details: (rest && rest.details) || i18n.t(lang, "weekPlan.skippedDetails", { title }),
          steps_json: "[]",
          source: "recurring",
          method: null,
        };
        result = rest ? result.filter((p) => p === rest || p.date !== date).map((p) => (p === rest ? entry : p)) : [...result, entry];
      }
      missing.forEach((rt) => changes.push({ kind: "skipped", date, title: rt.title }));
      return;
    }

    missing.forEach((rt) => {
      result.push(buildSession(rt, date));
      changes.push({ kind: "added", date, title: rt.title });
    });
    // The day has a session again, so it isn't a rest day as well.
    result = result.filter((p) => p.date !== date || !isRest(p));
  });

  return { plan: result, changes };
}

/** What the rest-day repair did: workouts that changed day, or found no other day. */
function describeMoves(before, after) {
  const key = (p) => `${norm(p.sport)}|${norm(p.description)}`;
  const same = (a, b) => a.date === b.date && key(a) === key(b);
  const gone = before.filter((p) => !isRest(p) && !after.some((q) => same(p, q)));
  const arrived = after.filter((q) => !isRest(q) && !before.some((p) => same(p, q)));
  return gone.map((p) => {
    const i = arrived.findIndex((q) => key(q) === key(p));
    const to = i === -1 ? null : arrived.splice(i, 1)[0].date;
    return to ? { kind: "moved", date: p.date, to, title: p.description } : { kind: "dropped", date: p.date, title: p.description };
  });
}

const LOCALES = { en: "en-GB", nl: "nl-NL", de: "de-DE", es: "es-ES", fr: "fr-FR", pt: "pt-PT" };

/** The lines under the coach's message, in the athlete's language; '' when nothing changed. */
function changesForChat(changes, lang) {
  const l = i18n.normalizeLang(lang);
  const day = (d) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString(LOCALES[l], { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return [...(changes || [])]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((c) => i18n.t(l, `weekPlan.${c.kind}Note`, { title: c.title, day: day(c.date), to: c.to ? day(c.to) : "" }))
    .join("\n");
}

module.exports = { raceWeekDates, settleRecurringSessions, describeMoves, changesForChat };
