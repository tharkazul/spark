/**
 * The coach's message after a nap.
 *
 * A nap matters for the rest of that day, not for the next morning. So when Garmin sends one
 * (garminIngest.js, with the night's sleep) and the athlete still has a session to do today, the
 * coach says how to go from the nap into that session. Without a session left there is nothing to
 * say, and no AI call is made.
 *
 * At most one per day, right after the nap: a watch that syncs hours later, or at night, gets none.
 */
const db = require("./db");
const i18n = require("./i18n");
const { hasAiConsent } = require("./aiConsent");
const { pickPlanForActivity } = require("./clubSport");
const { resolveCoachName, PLAIN_LANGUAGE_RULE } = require("./coachPersona");
const { userTimezone, zonedParts } = require("./timezone");

const MIN_NAP_SEC = 10 * 60;
const MAX_AGE_SEC = 3 * 3600;
const FROM = "08:00";
const UNTIL = "21:00";
const NOT_TRAINING = /^(rest|recovery|mobility)$/i;

const LANGUAGES = {
  nl: "Dutch (Nederlands)",
  de: "German (Deutsch)",
  es: "Spanish (Español)",
  fr: "French (Français)",
  pt: "European Portuguese (Português de Portugal)",
  en: "English",
};

const all = (sql, params = []) =>
  new Promise((resolve, reject) => db.all(sql, params, (e, rows) => (e ? reject(e) : resolve(rows || []))));
const get = (sql, params = []) =>
  new Promise((resolve, reject) => db.get(sql, params, (e, row) => (e ? reject(e) : resolve(row))));
const run = (sql, params = []) =>
  new Promise((resolve, reject) => db.run(sql, params, function (e) { return e ? reject(e) : resolve(this); }));

/** The nap that ended last, as { endSec, minutes }, or null. `naps` is Garmin's list. */
function latestNap(naps) {
  return (Array.isArray(naps) ? naps : [])
    .map((n) => ({ start: Number(n && n.napStartTimeInSeconds), sec: Number(n && n.napDurationInSeconds) }))
    .filter((n) => n.start > 0 && n.sec >= MIN_NAP_SEC)
    .map((n) => ({ endSec: n.start + n.sec, minutes: Math.round(n.sec / 60) }))
    .sort((a, b) => b.endSec - a.endSec)[0] || null;
}

/** The day's training sessions without a workout yet; each workout accounts for one session. */
function sessionsLeft(plans, activities) {
  const left = plans.filter((p) => p.sport && !NOT_TRAINING.test(String(p.sport).trim()));
  for (const a of activities) {
    const { plan } = pickPlanForActivity(left, { rookaSport: a.rookaSport, rawSport: a.sport_type, name: a.name });
    if (plan) left.splice(left.indexOf(plan), 1);
  }
  return left;
}

/** SQLite's "2027-01-01 08:28:00" is UTC; without the Z, Node would read it as local time. */
function parseUtc(value) {
  const raw = String(value || "").trim();
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw.replace(" ", "T")}Z`);
}

async function activitiesOn(userId, day, zone, now) {
  const { mapStravaSportToRooka } = require("./utils");
  const since = new Date(now - 36 * 3600 * 1000).toISOString().slice(0, 10);
  const rows = await all(
    `SELECT name, sport_type, start_date FROM activities WHERE user_id = ? AND start_date >= ? AND COALESCE(is_hidden, 0) = 0`,
    [userId, since],
  );
  return rows
    .filter((a) => {
      const start = parseUtc(a.start_date);
      return !isNaN(start) && zonedParts(start, zone).day === day;
    })
    .map((a) => ({ ...a, rookaSport: mapStravaSportToRooka(a.sport_type) }));
}

function buildPrompt({ nap, napEndHM, nowHM, sessions, doneToday, constraints, language }) {
  const { summarizeStepsForStrava } = require("./utils");
  const planned = sessions.map((w) => {
    const structure = summarizeStepsForStrava(w.steps_json);
    return { sport: w.sport, title: w.description, ...(structure ? { structure } : {}), details: w.details };
  });
  return (
    `The athlete's watch just recorded a nap of ${nap.minutes} minutes that ended at ${napEndHM}. It is now ${nowHM}. You are their coach: send a short message about going from this nap into what is still planned today.\n` +
    `STILL TO DO TODAY: ${JSON.stringify(planned)}\n` +
    (doneToday.length ? `ALREADY DONE TODAY: ${doneToday.map((a) => a.name || a.sport_type).join(", ")}\n` : "") +
    (constraints ? `CONSTRAINTS THAT APPLY TODAY (agreed with the athlete, these are facts):\n${constraints}\nYour message must fit these constraints.\n` : "") +
    `Rules:\n` +
    `- Give one practical tip that fits this nap and this session: time to wake up properly before a hard or technical session (people can feel groggy for about half an hour, longer after a long nap), a longer easy warm-up, or a drink and a snack.\n` +
    `- Open with the nap in a few words, then the session. Name the session the way you would in a text ("your easy swim", "the intervals"): they can see its blocks in the app, so don't list them, and no zone codes.\n` +
    `- Do not change, move or cancel the session, or make it sound easier or harder than planned. Only for a hard or long session may you add that they can tell you if they still feel heavy after the warm-up.\n` +
    `- Napping is a good choice: never tease them for it or call it lazy. Don't claim it improved their fitness, recovery score or performance.\n` +
    `- The plan has no start time: don't invent one.\n` +
    `- Only mention what is listed above.\n` +
    `CRITICAL LANGUAGE MANDATE: write the entire message fluently, naturally and exclusively in ${LANGUAGES[language]}.\n` +
    `Keep it to 2 or 3 short sentences. DO NOT wrap it in JSON.`
  );
}

const inFlight = new Set();

/**
 * Called after every Garmin sleep with naps. Returns { sent: true, message } or { skipped: reason }.
 * `now`, `generate` and `push` are for tests.
 */
async function sendNapMessage(userId, naps, options = {}) {
  const nap = latestNap(naps);
  if (!nap) return { skipped: "no nap" };
  const now = options.now || Date.now();
  const age = now / 1000 - nap.endSec;
  if (age < 0 || age > MAX_AGE_SEC) return { skipped: "nap is too long ago" };
  if (inFlight.has(userId)) return { skipped: "already being written" };
  inFlight.add(userId);
  try {
    if (!(await hasAiConsent(userId))) return { skipped: "no AI consent" };
    const user = await get(
      `SELECT id, coach_tone, coach_name, coach_context, language, timezone FROM users WHERE id = ? AND deleted_at IS NULL AND onboarding_completed = 1`,
      [userId],
    );
    if (!user) return { skipped: "not onboarded" };

    const zone = userTimezone(user);
    const { day, hm } = zonedParts(new Date(now), zone);
    const napEnd = zonedParts(new Date(nap.endSec * 1000), zone);
    if (napEnd.day !== day || hm < FROM || hm >= UNTIL) return { skipped: "outside the day" };

    const marker = JSON.stringify({ type: "nap_message", date: day });
    const had = await get(`SELECT 1 FROM chat_history WHERE user_id = ? AND role = 'coach' AND payload_json = ?`, [userId, marker]);
    if (had) return { skipped: "already sent today" };

    const plans = await all(`SELECT sport, description, details, steps_json FROM micro_plan WHERE user_id = ? AND date = ?`, [userId, day]);
    const doneToday = await activitiesOn(userId, day, zone, now);
    const sessions = sessionsLeft(plans, doneToday);
    if (!sessions.length) return { skipped: "nothing left today" };

    const athleteConstraints = require("./athleteConstraints");
    const constraints = await athleteConstraints.getConstraintsForRange(userId, day, day).catch(() => []);

    const language = i18n.normalizeLang(user.language);
    const coachName = resolveCoachName(user);
    const custom = user.coach_tone === "custom" || user.coach_tone === "Configure own coach";
    const tone = custom ? (user.coach_context ? `Custom tone: ${user.coach_context}` : "Custom coach persona") : user.coach_tone || "Friendly";
    const systemPrompt =
      `You are ${coachName}, an elite endurance coach. Your tone is: ${tone}. ${user.coach_context ? `Coach Custom Context: ${user.coach_context}` : ""} ` +
      `Act like a real human in a continuous text message thread. Language: ${LANGUAGES[language]}. ${PLAIN_LANGUAGE_RULE}`;
    const prompt = buildPrompt({
      nap,
      napEndHM: napEnd.hm,
      nowHM: hm,
      sessions,
      doneToday,
      constraints: constraints.length ? athleteConstraints.formatConstraintsForPrompt(constraints, day) : "",
      language,
    });

    const generate = options.generate || require("./ai").generateWithFallback;
    const message = await generate(prompt, systemPrompt, null, null, null, "personal", false, { language });
    if (!message || !String(message).trim()) return { skipped: "empty reply" };

    const saved = await run(
      `INSERT INTO chat_history (user_id, role, content, mood, payload_json)
       SELECT ?, 'coach', ?, 'support', ?
        WHERE NOT EXISTS (SELECT 1 FROM chat_history WHERE user_id = ? AND role = 'coach' AND payload_json = ?)`,
      [userId, message, marker, userId, marker],
    );
    if (!saved.changes) return { skipped: "already sent today" };
    require("./sse").sendSSEEvent(userId, "unread_message", { message, mood: "support" });
    const push = options.push || require("./pushNotificationService").sendPushToUser;
    await Promise.resolve(
      push(userId, {
        title: i18n.t(language, "push.nap.title", { coach: coachName }),
        body: message,
        data: { url: "/(tabs)/coach", type: "coach" },
        badge: 1,
      }),
    ).catch((e) => console.error(`[Nap] push to user ${userId} failed:`, e.message));
    console.log(`😴 Nap message sent to user ${userId}`);
    return { sent: true, message };
  } finally {
    inFlight.delete(userId);
  }
}

module.exports = { latestNap, sessionsLeft, sendNapMessage };
