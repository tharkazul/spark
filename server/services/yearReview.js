/**
 * "Your year with rooka": on 31 December 2026 the coach sends every athlete an image with their
 * numbers, to look back on and to share. No AI is involved.
 *
 *   19:00  the image is made (yearReviewImage.js) and kept with the other chat images
 *   20:00  it goes into the coach chat, with a push
 *
 * Both on the athlete's own clock (users.timezone). The new year message follows at midnight
 * (seasonalMessages.js). Nothing happens without YEAR_REVIEW_LIVE=1 in server/.env, so the images
 * can be checked first: scripts/year-review.js makes all of them without sending any.
 *
 * What counts: everything since the athlete joined, from 1 January at the earliest. Workouts only
 * Strava knows are left out: Strava doesn't allow its data here (stravaRemoval.js deletes them).
 * Athletes without a workout get a version about their messages; without either there is nothing to
 * show and they get no message.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const db = require("./db");
const i18n = require("./i18n");
const COPY = require("./yearReviewCopy");
const seasonal = require("./seasonalMessages");
const { garminAttribution } = require("./garminIngest");
const { wahooAttribution } = require("./wahooIngest");
const { detectClubSport } = require("./clubSport");
const { resolveCoachName } = require("./coachPersona");
const { userTimezone, zonedParts, localDateString } = require("./timezone");
const { renderCard } = require("./yearReviewImage");

const YEAR = 2026;
const DAY = `${YEAR}-12-31`;
const PREPARE_HOUR = 19;
const SEND_HOUR = 20;
// 31 December 19:00 in the first time zone, and midnight in the last one: outside this nobody is due.
const JOB_FROM = Date.parse("2026-12-31T04:00:00Z");
const JOB_TO = Date.parse("2027-01-01T13:00:00Z");
const MARKER = JSON.stringify({ type: `year_review_${YEAR}` });
const IMAGE_DIR = path.join(__dirname, "../secure_uploads/chat_images");
const MAX_LANES = 5;

const all = (sql, params = []) =>
  new Promise((resolve, reject) => db.all(sql, params, (e, rows) => (e ? reject(e) : resolve(rows || []))));
const get = async (sql, params) => (await all(sql, params))[0] || null;
const run = (sql, params = []) =>
  new Promise((resolve, reject) => db.run(sql, params, function (e) { return e ? reject(e) : resolve(this); }));

const isLive = () => process.env.YEAR_REVIEW_LIVE === "1";

// --- Numbers ---------------------------------------------------------------

const CLUB_SPORTS = { padel: "racquet", tennis: "racquet", football: "soccer" };
const SPORT_PATTERNS = [
  ["bike", /ride|bike|biking|cycl|gravel|mtb|spinning|velomobile/],
  ["swim", /swim|pool/],
  ["strength", /strength|weight|gym|lift|barbell|dumbbell/],
  ["mobility", /pilates|yoga|mobility|stretch|flexib|core/],
  ["hike", /hik|mountaineer/],
  ["walk", /walk/],
  ["run", /run|jog|treadmill|track/],
  ["rowing", /rowing|kayak|canoe|surf|paddl|sail|^row$/],
  ["winter", /ski|snow|skat/],
  ["combat", /box|martial|mma|fight|judo|karate/],
  ["fitness", /hiit|crossfit|cardio|circuit|fitness|elliptical|stair|interval/],
];

/** The sport an activity or plan entry counts under. Club sports are often recorded as a run. */
function sportOf(type, title) {
  const s = String(type || "").toLowerCase();
  const own = (SPORT_PATTERNS.find(([, re]) => re.test(s)) || [])[0];
  const club = detectClubSport(s) || (!own || own === "run" ? detectClubSport(title) : null);
  if (/racquet|racket|table ?tennis/.test(s)) return "racquet";
  if (club) return CLUB_SPORTS[club] || club;
  return own || "other";
}

/** SQLite's "2026-08-19 08:28:00" is UTC too; without the Z, Node would read it as local time. */
function parseUtc(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw.replace(" ", "T")}${raw.length > 10 ? "" : "T00:00:00"}Z`;
  const date = new Date(iso);
  return isNaN(date.getTime()) ? null : date;
}

/** Planned sessions with a workout of that sport on the same day; a workout counts for one session. */
function countFinishedPlans(plans, activities) {
  const byDay = new Map();
  for (const a of activities) byDay.set(a.day, [...(byDay.get(a.day) || []), a.sport]);
  let finished = 0;
  for (const plan of plans) {
    const sport = String(plan.sport || "");
    if (!sport || /^rest$/i.test(sport)) continue;
    const done = byDay.get(String(plan.date).slice(0, 10));
    if (!done) continue;
    // Hockey is planned as "Run" with hockey in the title, and may be recorded as either.
    const wanted = [sportOf(sport, plan.description), sportOf(sport)];
    const i = done.findIndex((s) => wanted.includes(s));
    if (i === -1) continue;
    done.splice(i, 1);
    finished += 1;
  }
  return finished;
}

/**
 * Garmin wants its name visible on every shared image with its data: "Garmin <device>" when it all
 * comes from one device, otherwise "Garmin" as one of the sources. Wahoo is named next to it.
 * Null without data from either.
 */
function sourceCredit(rows) {
  const labels = new Set(rows.map((r) => garminAttribution(r) || null));
  const garmin = labels.size === 1 ? [...labels][0] : [...labels].some(Boolean) ? "Garmin" : null;
  const wahoo = rows.some((r) => wahooAttribution(r)) ? "Wahoo" : null;
  return [garmin, wahoo].filter(Boolean).join(" · ") || null;
}

/** Everything on the image as plain numbers. */
async function collectStats(user) {
  const zone = userTimezone(user);
  const joined = parseUtc(user.created_at) || parseUtc(user.rooka_start_date);
  const joinedDay = joined ? localDateString(joined, zone) : null;
  const from = joinedDay && joinedDay > `${YEAR}-01-01` ? joinedDay : `${YEAR}-01-01`;

  const rows = await all(
    `SELECT name, sport_type, distance_km, moving_time_min, start_date, coach_analyzed, garmin_activity_id, garmin_device, wahoo_workout_id
       FROM activities
      WHERE user_id = ? AND COALESCE(is_hidden, 0) = 0
        AND substr(start_date, 1, 10) BETWEEN ? AND ?
        AND (strava_activity_id IS NULL OR garmin_activity_id IS NOT NULL OR suunto_workout_id IS NOT NULL
             OR healthkit_workout_id IS NOT NULL OR wahoo_workout_id IS NOT NULL OR id < 0 OR id >= 1000000000000)`,
    [user.id, from, DAY],
  );
  const activities = rows.map((r) => ({
    day: String(r.start_date).slice(0, 10),
    sport: sportOf(r.sport_type, r.name),
    minutes: Math.max(0, Number(r.moving_time_min) || 0),
    km: Math.max(0, Number(r.distance_km) || 0),
  }));
  const plans = await all(`SELECT date, sport, description FROM micro_plan WHERE user_id = ? AND date BETWEEN ? AND ?`, [user.id, from, DAY]);
  const chat = await get(
    `SELECT COUNT(*) AS n FROM chat_history WHERE user_id = ? AND role = 'user' AND substr(timestamp, 1, 10) >= ?`,
    [user.id, `${YEAR}-01-01`],
  );

  const sports = new Map();
  for (const a of activities) {
    const s = sports.get(a.sport) || { sport: a.sport, minutes: 0, km: 0 };
    s.minutes += a.minutes;
    s.km += a.km;
    sports.set(a.sport, s);
  }
  return {
    joinedDay,
    daysTogether: joinedDay ? Math.round((Date.parse(DAY) - Date.parse(joinedDay)) / 86400000) + 1 : null,
    activities: activities.length,
    minutes: activities.reduce((sum, a) => sum + a.minutes, 0),
    km: activities.reduce((sum, a) => sum + a.km, 0),
    sports: [...sports.values()].sort((a, b) => b.minutes - a.minutes),
    analysed: rows.filter((r) => r.coach_analyzed === 1).length,
    plansFinished: countFinishedPlans(plans, activities),
    messages: (chat && chat.n) || 0,
    credit: sourceCredit(rows),
  };
}

const hasSomethingToShow = (stats) => stats.activities > 0 || stats.messages > 0;

// --- Words on the image ----------------------------------------------------

/** Five lanes at most: from the sixth sport on, the smallest ones share the last lane. */
function lanesFor(sports) {
  const timed = sports.filter((s) => s.minutes >= 1);
  if (timed.length <= MAX_LANES) return timed;
  const own = timed.filter((s) => s.sport !== "other").slice(0, MAX_LANES - 1);
  const rest = timed.filter((s) => !own.includes(s));
  return [...own, { sport: "other", minutes: rest.reduce((sum, s) => sum + s.minutes, 0), km: 0 }];
}

function buildCard(user, stats) {
  const copy = COPY[i18n.normalizeLang(user.language)];
  // The fonts only have Latin letters.
  const greeting = seasonal.greetingName(user.username);
  const name = /^\p{Script=Latin}+$/u.test(greeting) ? greeting : "";
  const f = (n, digits = 0) => n.toLocaleString(copy.locale, { maximumFractionDigits: digits }).replace(/[\u202f\u2009]/g, "\u00a0");
  const word = (n, [one, more]) => (n === 1 ? one : more);

  const period = stats.daysTogether === null || stats.daysTogether >= 70 ? "year" : stats.daysTogether >= 14 ? "weeks" : "days";
  const lanes = lanesFor(stats.sports);

  const totals = [];
  if (stats.activities) totals.push({ value: f(stats.activities), label: word(stats.activities, copy.activities) });
  const km = Math.round(stats.km);
  if (km) totals.push({ value: f(km), label: word(km, copy.kilometres) });
  const total = Math.round(stats.minutes);
  if (total >= 60) totals.push({ value: f(Math.round(total / 60)), label: word(Math.round(total / 60), copy.hours) });
  else if (total) totals.push({ value: f(total), label: word(total, copy.minutes) });

  const time = (minutes) => {
    const m = Math.round(minutes);
    if (m < 60) return `${m} min`;
    if (m >= 600) return `${f(Math.round(m / 60))} ${copy.hour}`;
    return `${Math.floor(m / 60)} ${copy.hour}${m % 60 ? ` ${String(m % 60).padStart(2, "0")}` : ""}`;
  };

  const sentences = [];
  if (stats.plansFinished || stats.analysed) sentences.push(copy.together(stats.plansFinished, stats.analysed, f));
  if (stats.messages) sentences.push(copy.messages(stats.messages, f));
  if (!stats.activities) sentences.push(copy.noWorkouts);
  else if (!sentences.length) sentences.push(copy.onlyWorkouts);
  if (stats.activities && period !== "year") sentences.push(copy.ending);

  const topSport = lanes[0] ? lanes[0].sport : stats.activities ? "other" : null;
  const artFile = topSport ? `${topSport}.jpg` : "restday.jpg";
  const hasArt = fs.existsSync(path.join(__dirname, "../assets/year-review", artFile));
  const since = stats.joinedDay
    ? copy.since(new Intl.DateTimeFormat(copy.locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${stats.joinedDay}T12:00:00Z`)))
    : "";

  return {
    art: hasArt ? artFile.replace(".jpg", "") : "default",
    title: copy.title[period](name),
    totals,
    lanes: lanes.map((l) => ({
      sport: l.sport,
      name: copy.sports[l.sport],
      minutes: l.minutes,
      time: time(l.minutes),
      distance: l.km >= 0.1 ? `${f(l.km, l.km < 10 ? 1 : 0)} km` : "",
    })),
    coach: sentences.join(" "),
    since,
    credit: stats.credit || "",
  };
}

/** The coach's message; the image is a paragraph of its own, so the app gives it its own bubble. */
function buildMessage(user, fileName) {
  const copy = COPY[i18n.normalizeLang(user.language)];
  const line = copy.chat[resolveCoachName(user)] || copy.chat.Benjamin;
  return {
    chat: `${copy.hi(seasonal.greetingName(user.username))} ${line}\n\n![${copy.alt}](/api/images/chat/${fileName})`,
    push: copy.push,
  };
}

// --- Making and sending ----------------------------------------------------

function recipients({ where = "1 = 1", params = [], includeTest = false } = {}) {
  return all(
    `SELECT u.id, u.username, u.language, u.timezone, u.coach_tone, u.coach_name, u.created_at, u.rooka_start_date,
            r.file_name, r.prepared_at, r.sent_at
       FROM users u
       LEFT JOIN year_reviews r ON r.user_id = u.id AND r.year = ${YEAR}
      WHERE u.deleted_at IS NULL AND u.onboarding_completed = 1
        ${includeTest ? "" : "AND COALESCE(u.is_test_account, 0) = 0"}
        AND ${where}
      ORDER BY u.id`,
    params,
  );
}

/** Saves an image where only this athlete can open it (GET /api/images/chat). */
async function saveImage(userId, png) {
  const fileName = `img_${userId}_year${YEAR}-${crypto.randomUUID()}.png`;
  await fs.promises.mkdir(IMAGE_DIR, { recursive: true });
  await fs.promises.writeFile(path.join(IMAGE_DIR, fileName), png);
  return fileName;
}

/** Makes one athlete's image. Returns its file name, or null when there is nothing to show. */
async function prepare(user) {
  const stats = await collectStats(user);
  const fileName = hasSomethingToShow(stats) ? await saveImage(user.id, await renderCard(buildCard(user, stats))) : null;
  await run(
    `INSERT INTO year_reviews (user_id, year, file_name, stats_json) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, year) DO UPDATE SET file_name = excluded.file_name, stats_json = excluded.stats_json, prepared_at = CURRENT_TIMESTAMP`,
    [user.id, YEAR, fileName, JSON.stringify(stats)],
  );
  return fileName;
}

let running = false;

/** Every 5 minutes: makes the images that are due, then sends the ones whose time has come. */
async function runYearReviewJob({ now = Date.now(), pushFn } = {}) {
  const result = { prepared: 0, sent: 0 };
  if (!isLive() || now < JOB_FROM || now > JOB_TO || running) return result;
  running = true;
  try {
    const hourFor = (user) => {
      const local = zonedParts(new Date(now), userTimezone(user));
      return local.day === DAY ? local.hour : -1;
    };
    const due = (await recipients()).filter((u) => !u.sent_at && hourFor(u) >= PREPARE_HOUR);

    // Whoever is due now goes first, so making images for others never delays a message.
    due.sort((a, b) => hourFor(b) - hourFor(a));
    for (const user of due) {
      try {
        let fileName = user.file_name;
        if (!user.prepared_at) {
          fileName = await prepare(user);
          result.prepared += 1;
        }
        if (!fileName || hourFor(user) < SEND_HOUR) continue;
        // deliver() checks the chat for the marker, so a restart halfway can't send it twice.
        if (await seasonal.deliver(user, buildMessage(user, fileName), MARKER, { pushFn, sound: "default" })) result.sent += 1;
        await run(`UPDATE year_reviews SET sent_at = CURRENT_TIMESTAMP WHERE user_id = ? AND year = ?`, [user.id, YEAR]);
      } catch (e) {
        console.error(`[YearReview] user ${user.id} failed:`, e.message);
      }
    }
    if (result.prepared || result.sent) console.log(`[YearReview] ${result.prepared} image(s) made, ${result.sent} sent.`);
  } finally {
    running = false;
  }
  return result;
}

/** One athlete's image in their own chat right now, as a test. The real one still comes on the 31st. */
async function sendTest(user, { pushFn } = {}) {
  const stats = await collectStats(user);
  if (!hasSomethingToShow(stats)) return false;
  const fileName = await saveImage(user.id, await renderCard(buildCard(user, stats)));
  const marker = JSON.stringify({ type: "year_review_test", at: Date.now() });
  return seasonal.deliver(user, buildMessage(user, fileName), marker, { pushFn, sound: "default" });
}

module.exports = {
  MARKER,
  IMAGE_DIR,
  isLive,
  sportOf,
  countFinishedPlans,
  collectStats,
  hasSomethingToShow,
  buildCard,
  buildMessage,
  recipients,
  runYearReviewJob,
  sendTest,
};
