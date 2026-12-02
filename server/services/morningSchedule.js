const db = require("./db");

/**
 * When each athlete gets the morning message.
 *
 * Every athlete has a latest time (users.morning_message_time, 08:30 unless they chose
 * another in Profile > Coach). It goes out earlier, from 07:00, as soon as their watch says
 * the night is over: Garmin sends the sleep with its end time when the watch syncs
 * (biometrics.sleep_end_at, garminIngest.js). Opening the app in the morning also sends it
 * straight away (POST /api/chat/checkin). Apple Health only syncs when the app is open, so
 * for those athletes it's the app opening or the latest time.
 *
 * All times are Amsterdam time, like the rest of the server's schedule.
 */

const DEFAULT_TIME = "08:30";
const EARLIEST_TIME = "06:30";
const LATEST_TIME = "11:00";
/** Before this, a watch wake-up doesn't send it (an athlete up at 05:00 still gets it at 07:00). */
const WAKE_UP_FROM = "07:00";
/** A sleep that ended longer ago than this isn't last night's (a day with only an old night). */
const WAKE_UP_MAX_AGE_SEC = 18 * 3600;

const toMinutes = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

/** "08:30" for a valid choice (quarter hours between 06:30 and 11:00), null otherwise. */
function normalizeMorningTime(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? "").trim());
  if (!m) return null;
  const hm = `${m[1].padStart(2, "0")}:${m[2]}`;
  const mins = toMinutes(hm);
  if (Number(m[2]) % 15 !== 0 || mins < toMinutes(EARLIEST_TIME) || mins > toMinutes(LATEST_TIME)) return null;
  return hm;
}

/** The athlete's latest time, falling back to 08:30. */
const latestTimeFor = (stored) => normalizeMorningTime(stored) || DEFAULT_TIME;

/** From this time on the morning message may go out: 07:00, or earlier if the athlete chose earlier. */
const earliestTimeFor = (stored) => {
  const latest = latestTimeFor(stored);
  return toMinutes(latest) < toMinutes(WAKE_UP_FROM) ? latest : WAKE_UP_FROM;
};

/**
 * Whether the scheduled job should send now, and why.
 * nowHM is Amsterdam "HH:MM", nowSec Unix seconds, sleepEndAt Unix seconds or null.
 */
function morningMessageDue({ nowHM, nowSec, storedTime, sleepEndAt }) {
  const now = toMinutes(nowHM);
  if (now < toMinutes(earliestTimeFor(storedTime))) return { due: false, reason: "too_early" };
  if (now >= toMinutes(latestTimeFor(storedTime))) return { due: true, reason: "latest_time" };
  const end = Number(sleepEndAt);
  if (Number.isFinite(end) && end > 0 && end <= nowSec && nowSec - end <= WAKE_UP_MAX_AGE_SEC) {
    return { due: true, reason: "woke_up" };
  }
  return { due: false, reason: "asleep_or_unknown" };
}

// ---------------------------------------------------------------------------
// Which days get a morning message at all.
//
// It went out every day, but athletes answered 3% of them and tapped 4% of the pushes, against
// 17% and 9% for workout reviews (coach-usage-report.js, 2 Dec 2026): a daily AI call that was
// mostly not read. Now only on days where the coach has something to say. New athletes still
// get it every day of their first week, while the habit forms.

const FIRST_WEEK_DAYS = 7;
const RACE_SOON_DAYS = 3;
const LONG_SESSION_MIN = 90;
const KEY_ZONE = 3; // a block in zone 3 or higher: tempo, threshold, intervals
const SHORT_SLEEP_MIN = 6 * 60;
const RESTING_HR_UP_BPM = 5; // above the median of the athlete's previous week
// For sessions without steps: the words a hard session's title uses, in rooka's languages.
const KEY_WORDS =
  /interval|tempo|threshold|drempel|fartlek|vo2|race pace|wedstrijdtempo|series|umbral|schwelle|seuil|fractionn|limiar|ritmo de prova|ritmo de carrera/i;
const REST_SPORT = /^(rest|recovery|mobility)$/i;

const daysBetweenDays = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

function parseSteps(stepsJson) {
  try {
    const steps = typeof stepsJson === "string" ? JSON.parse(stepsJson) : stepsJson;
    return Array.isArray(steps) ? steps : [];
  } catch (_) {
    return [];
  }
}

/** Planned minutes of a session from its steps; distance steps at a rough pace per sport. */
function plannedMinutes(steps, sport) {
  const minPerKm = /bike|ride|cycl/i.test(sport || "") ? 2 : /swim/i.test(sport || "") ? 20 : 6;
  const minutes = (step) => {
    const v = Number(step.condition_value) || 0;
    if (step.condition_type === "time") return v;
    if (step.condition_type === "time_sec") return v / 60;
    if (step.condition_type === "distance_km") return v * minPerKm;
    if (step.condition_type === "distance") return (v / 1000) * minPerKm;
    return 0;
  };
  return steps.reduce(
    (sum, s) => sum + (s.type === "repeat" ? (Number(s.iterations) || 1) * (s.steps || []).reduce((a, x) => a + minutes(x), 0) : minutes(s)),
    0,
  );
}

/** A session worth a word in the morning: intervals or a hard block, or a long one. */
function isKeySession(w) {
  if (REST_SPORT.test(String(w.sport || "").trim())) return false;
  const steps = parseSteps(w.steps_json);
  const flat = steps.flatMap((s) => (s.type === "repeat" ? s.steps || [] : [s]));
  if (flat.some((s) => Number(s.zone) >= KEY_ZONE)) return true;
  if (steps.some((s) => s.type === "repeat" && Number(s.iterations) >= 2 && (s.steps || []).some((x) => x.target_type === "pace.exact" || x.target_type === "power.exact"))) return true;
  if (plannedMinutes(steps, w.sport) >= LONG_SESSION_MIN) return true;
  return !steps.length && KEY_WORDS.test(`${w.description || ""} ${w.details || ""}`);
}

/**
 * Why today deserves a morning message, or null to skip it.
 *   today            Amsterdam "YYYY-MM-DD"
 *   signupDay        Amsterdam day the athlete joined, or null
 *   workouts         today's micro_plan rows ({ sport, description, details, steps_json })
 *   raceToday, raceYesterday   booleans
 *   daysUntilRace    days to the next race, or null
 *   biometrics       recent rows, newest first ({ date, sleep_minutes, resting_hr })
 *   constraintsToday number of injuries or restrictions that apply today
 */
function morningMessageReason({ today, signupDay, workouts = [], raceToday, raceYesterday, daysUntilRace, biometrics = [], constraintsToday = 0 }) {
  if (raceToday) return "race_today";
  if (raceYesterday) return "race_yesterday";
  if (daysUntilRace != null && daysUntilRace >= 0 && daysUntilRace <= RACE_SOON_DAYS) return "race_soon";
  if (signupDay && daysBetweenDays(signupDay, today) < FIRST_WEEK_DAYS) return "first_week";
  if (constraintsToday > 0) return "constraint";

  const training = workouts.filter((w) => !REST_SPORT.test(String(w.sport || "").trim()));
  if (!training.length) return null; // rest day
  if (training.some(isKeySession)) return "key_session";

  // Recovery warning: only from this morning's own reading, never an older one.
  const todayBio = biometrics.find((b) => b.date === today);
  if (todayBio) {
    if (todayBio.sleep_minutes > 0 && todayBio.sleep_minutes < SHORT_SLEEP_MIN) return "short_sleep";
    const earlier = biometrics
      .filter((b) => b.date < today && b.resting_hr > 0)
      .slice(0, 7)
      .map((b) => b.resting_hr)
      .sort((a, b) => a - b);
    if (todayBio.resting_hr > 0 && earlier.length >= 3) {
      const baseline = earlier[Math.floor(earlier.length / 2)];
      if (todayBio.resting_hr >= baseline + RESTING_HR_UP_BPM) return "resting_hr_up";
    }
  }
  return null;
}

const amsterdamParts = (date) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Amsterdam",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hm: `${parts.hour}:${parts.minute}` };
};

const dbAll = (sql, params) => new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));

/**
 * 04:00 Amsterdam time on `day`, as the UTC "YYYY-MM-DD HH:MM:SS" that chat_history.timestamp
 * is stored in (CURRENT_TIMESTAMP). The server runs in UTC, so SQLite's 'localtime' isn't Amsterdam.
 */
function morningStartUtc(day) {
  const midnightUtc = new Date(`${day}T00:00:00Z`);
  const offsetHours = Number(amsterdamParts(midnightUtc).hm.slice(0, 2)); // 1 in winter, 2 in summer
  return new Date(midnightUtc.getTime() + (4 - offsetHours) * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");
}

/**
 * The day has started with the coach when, since 04:00, the athlete wrote to the coach or got
 * the morning message itself. Other coach messages (a friend's Spark, an invite, a note about an
 * activity or the plan) don't count: a Spark at 07:26 used to cancel the 08:30 message (24 Nov 2026).
 * Use with params [userId, morningStartUtc(day)].
 */
const ALREADY_STARTED_SQL = `
  SELECT 1 FROM chat_history c
   WHERE c.user_id = ? AND c.timestamp >= ?
     AND (c.role = 'user' OR (c.role = 'coach' AND c.payload_json LIKE '%"type":"morning_message"%'))`;

/** Athletes who may still get today's morning message: onboarded, AI allowed, day not started with the coach. */
function candidates(day) {
  return dbAll(
    `SELECT u.id, u.morning_message_time, b.sleep_end_at
       FROM users u
       LEFT JOIN biometrics b ON b.user_id = u.id AND b.date = ?
      WHERE u.deleted_at IS NULL AND u.onboarding_completed = 1 AND u.ai_consent = 1
        AND NOT EXISTS (${ALREADY_STARTED_SQL.replace("c.user_id = ?", "c.user_id = u.id")})`,
    [day, morningStartUtc(day)],
  );
}

let running = false;

/**
 * The every-5-minutes job (server.js). Sends to everyone who is due; one at a time, because
 * each is an AI call. A run that's still busy makes the next one skip.
 */
async function sendDueMorningMessages({ now = new Date(), send } = {}) {
  if (running) return { skipped: true, reason: "previous run still busy" };
  running = true;
  const sendFor = send || require("./utils").sendMorningMessageForUser;
  const { day, hm } = amsterdamParts(now);
  const nowSec = Math.floor(now.getTime() / 1000);
  const sent = [];
  try {
    for (const row of await candidates(day)) {
      const { due, reason } = morningMessageDue({ nowHM: hm, nowSec, storedTime: row.morning_message_time, sleepEndAt: row.sleep_end_at });
      if (!due) continue;
      try {
        const result = await sendFor(row.id);
        if (result && result.success) {
          sent.push({ userId: row.id, reason });
          console.log(`🌞 Morning message sent to user ${row.id} (${reason === "woke_up" ? "watch says awake" : `latest time ${latestTimeFor(row.morning_message_time)}`})`);
        }
      } catch (e) {
        console.error(`Failed to send morning message to user ${row.id}:`, e);
      }
    }
  } finally {
    running = false;
  }
  return { sent };
}

module.exports = {
  DEFAULT_TIME,
  EARLIEST_TIME,
  LATEST_TIME,
  normalizeMorningTime,
  latestTimeFor,
  earliestTimeFor,
  morningMessageDue,
  morningMessageReason,
  isKeySession,
  plannedMinutes,
  sendDueMorningMessages,
  amsterdamParts,
  morningStartUtc,
  ALREADY_STARTED_SQL,
};
