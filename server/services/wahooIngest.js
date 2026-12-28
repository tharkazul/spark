/**
 * Finished workouts from Wahoo: the webhook, the history on first connect, and taking it all out
 * again when the athlete disconnects.
 *
 * Wahoo sends a `workout_summary` webhook when a workout is finished or its file changes, and
 * sends it again when it gets no 200. The summary has totals and averages only. The FIT file it
 * links to adds the real start time, the laps and the highest heart rate. The route in it is NOT
 * read: Wahoo's API Agreement (§7) forbids storing location data from the API. So there's no map.
 *
 * A planned session rooka sent (services/wahooPlans.js) and the ride done from it are one workout
 * at Wahoo. Its `starts` is then the planned time, which is why the file's start time leads, and
 * the session is marked completed here so the plan sync never touches it again.
 *
 * One athlete's workouts are handled one at a time, and each goes through activityMerge.js, so a
 * ride that also comes in from Garmin, Suunto or Apple Health stays one workout.
 */
const crypto = require("crypto");
const db = require("./db");
const activityMerge = require("./activityMerge");
const wahoo = require("./wahoo");
const { hasAiConsent } = require("./aiConsent");
const { readMessages } = require("./fitLaps");
const { userTimezone, zonedParts } = require("./timezone");

// Loaded when first needed (services/utils pulls in the AI and push modules), and replaceable in tests.
const deps = {
  utils: () => require("./utils"),
  sendSSEEvent: (...args) => require("./sse").sendSSEEvent(...args),
  downloadFile: (...args) => wahoo.downloadFile(...args),
  // Wahoo announces a file once, so a download that fails is tried again after these waits.
  fileRetryMs: [60 * 1000, 15 * 60 * 1000],
};

const DAY_MS = 24 * 3600 * 1000;
// A coach reaction says "you just did this": not for a workout from days ago.
const ANALYSIS_WINDOW_MS = 2 * DAY_MS;
const HISTORY_DAYS = 90;
const HISTORY_PAGES = 5;
// Older history gets no laps: it saves downloading a few hundred files on connect.
const HISTORY_FILE_DAYS = 28;

const dbGet = (sql, params = []) =>
  new Promise((resolve, reject) => db.get(sql, params, (e, row) => (e ? reject(e) : resolve(row))));
const dbAll = (sql, params = []) =>
  new Promise((resolve, reject) => db.all(sql, params, (e, rows) => (e ? reject(e) : resolve(rows || []))));
const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.run(sql, params, function (e) {
      return e ? reject(e) : resolve(this);
    }),
  );

// Wahoo sends its numbers as text ("124.54").
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const pos = (v) => (num(v) > 0 ? num(v) : null);
const rounded = (v) => (pos(v) === null ? null : Math.round(pos(v)));

const queues = new Map();
/** Runs `task` after this athlete's earlier Wahoo work, so two messages never interleave. */
function serialized(userId, task) {
  const next = (queues.get(userId) || Promise.resolve()).then(task);
  const tail = next.catch(() => {});
  queues.set(userId, tail);
  tail.then(() => {
    if (queues.get(userId) === tail) queues.delete(userId);
  });
  return next;
}

// ---------------------------------------------------------------------------
// Reading a workout
// ---------------------------------------------------------------------------

const ids = (...list) => new Set(list);
// Workout types from Wahoo's docs. Not here: Cardio.
const SPORTS = [
  ["Bike", ids(0, 11, 12, 13, 14, 15, 16, 21, 49, 61, 64, 68, 70)],
  ["Run", ids(1, 3, 4, 5, 19, 67, 71)],
  ["Walk", ids(6, 7, 8, 9, 10, 56)],
  ["Swim", ids(25, 26)],
  ["Strength", ids(42)],
  ["Mobility", ids(66)],
];
// Motorcycling, the change-over between two sports, and mental training are no workouts.
const NOT_A_WORKOUT = ids(17, 63, 69);

function wahooSport(typeId) {
  const id = Number(typeId);
  const hit = SPORTS.find(([, set]) => set.has(id));
  return hit ? hit[0] : "Cardio";
}

const SESSION = 18;
const LAP = 19;
const FIT_FIELDS = {
  [SESSION]: { 2: "start", 16: "avgHr", 17: "maxHr", 20: "avgPower" },
  [LAP]: { 7: "elapsedMs", 8: "timerMs", 9: "distanceCm", 15: "avgHr", 16: "maxHr", 19: "avgPower" },
};
const FIT_EPOCH_SEC = 631065600; // 31 December 1989, UTC

/** What the file adds: { startMs, average_heartrate, max_heartrate, average_watts, laps_json }. */
function readFitFile(buf) {
  const found = readMessages(buf, FIT_FIELDS);
  const session = found[SESSION][0] || {};
  const laps = found[LAP].map((l, i) => {
    const distance = Math.round((l.distanceCm || 0) / 10) / 10;
    const moving = Math.round((l.timerMs || 0) / 1000);
    return {
      lap_index: i + 1,
      distance,
      elapsed_time: Math.round((l.elapsedMs ?? l.timerMs ?? 0) / 1000),
      moving_time: moving,
      average_speed: moving > 0 ? Math.round((distance / moving) * 1000) / 1000 : null,
      average_heartrate: l.avgHr || null,
      max_heartrate: l.maxHr || null,
      average_watts: l.avgPower || null,
    };
  });
  const maxHr = Math.max(0, session.maxHr || 0, ...laps.map((l) => l.max_heartrate || 0));
  return {
    startMs: session.start ? (session.start + FIT_EPOCH_SEC) * 1000 : null,
    average_heartrate: session.avgHr || null,
    max_heartrate: maxHr || null,
    average_watts: session.avgPower || null,
    laps_json: laps.length >= 2 ? JSON.stringify(laps) : "[]",
  };
}

/**
 * The workout in one message, or null when there's nothing to keep. `workout` and `summary` are
 * Wahoo's objects, `fit` what readFitFile found (null without a file).
 */
function parseWorkout(workout, summary, fit = null) {
  if (!workout || !workout.id || !summary) return null;
  if (NOT_A_WORKOUT.has(Number(workout.workout_type_id))) return null;
  const seconds = pos(summary.duration_active_accum) ?? pos(summary.duration_total_accum);
  if (seconds === null) return null; // planned, or never started

  let startMs = fit && fit.startMs;
  if (!startMs && isOwnToken(workout.workout_token)) {
    // `starts` is the time we planned it for: count back from when the ride was saved.
    startMs = Date.parse(summary.created_at) - (pos(summary.duration_total_accum) ?? seconds) * 1000;
  }
  if (!startMs) startMs = Date.parse(workout.starts);
  if (!Number.isFinite(startMs)) return null;

  const distance = num(summary.distance_accum);
  const ascent = num(summary.ascent_accum);
  const sport = wahooSport(workout.workout_type_id);
  return {
    wahooId: String(workout.id),
    startIso: new Date(startMs).toISOString(),
    name: String(summary.name || workout.name || "").trim().slice(0, 200) || sport,
    sport_type: sport,
    moving_time_min: seconds / 60,
    distance_km: distance === null ? 0 : distance / 1000,
    elevation_m: ascent === null ? null : Math.round(ascent),
    average_heartrate: rounded(summary.heart_rate_avg) ?? (fit && fit.average_heartrate) ?? null,
    average_watts: rounded(summary.power_avg) ?? (fit && fit.average_watts) ?? null,
    max_heartrate: (fit && fit.max_heartrate) || null,
    laps_json: fit ? fit.laps_json : null,
  };
}

/** Sessions rooka sends carry this in workout_token. */
const TOKEN_PREFIX = "rooka:";
const isOwnToken = (token) => String(token || "").startsWith(TOKEN_PREFIX);

// ---------------------------------------------------------------------------
// Storing it
// ---------------------------------------------------------------------------

const FIELDS = [
  "name",
  "sport_type",
  "distance_km",
  "elevation_m",
  "moving_time_min",
  "average_heartrate",
  "max_heartrate",
  "average_watts",
  "laps_json",
];

const present = (v) => v !== null && v !== undefined && v !== "" && v !== 0 && v !== "[]";
const tssFor = (movingMin) => Math.round(((movingMin || 0) / 60) * 50);
const parseValues = (json) => {
  try {
    return JSON.parse(json || "{}") || {};
  } catch (_) {
    return {};
  }
};

/** rooka points like every other import: the athlete's own zones, from their rooka start date. */
async function scoreFor(userId, a) {
  const user = await dbGet(`SELECT rooka_start_date FROM users WHERE id = ?`, [userId]);
  const startDay = user && user.rooka_start_date ? user.rooka_start_date.substring(0, 10) : null;
  if (startDay && String(a.start_date).substring(0, 10) < startDay) return 0;
  return deps.utils().calculateRookaScoreZoned({
    userId,
    movingTimeMin: a.moving_time_min,
    avgHr: a.average_heartrate || undefined,
    avgWatts: a.average_watts || undefined,
    sport: a.sport_type,
  });
}

async function update(id, fields) {
  const cols = Object.keys(fields);
  await dbRun(`UPDATE activities SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`, [...cols.map((c) => fields[c]), id]);
}

/** The columns of `after` that Wahoo filled: changed from `before`, and now holding its value. */
function filledByWahoo(before, after, incoming) {
  const out = {};
  for (const c of FIELDS) if (present(after[c]) && after[c] === incoming[c] && before[c] !== after[c]) out[c] = after[c];
  return out;
}

const hasOtherSource = (row) =>
  Boolean(row.strava_activity_id || row.suunto_workout_id || row.garmin_activity_id || row.healthkit_workout_id);
const isLoggedByHand = (row) => row.id < 0; // manual workouts get a negative id

/** A newer message about a workout already stored from Wahoo. */
async function updateOwn(userId, row, a) {
  const known = parseValues(row.wahoo_values);
  const fields = {};
  if (hasOtherSource(row) || isLoggedByHand(row)) {
    // Another source has this workout too: only replace what came from Wahoo, or is missing.
    for (const c of FIELDS) {
      if (present(a[c]) && (!present(row[c]) || (c in known && row[c] === known[c]))) fields[c] = a[c];
    }
  } else {
    for (const c of FIELDS) if (present(a[c])) fields[c] = a[c];
    // The athlete renamed it in rooka.
    if ("name" in known && row.name !== known.name) delete fields.name;
    fields.start_date = a.startIso;
  }
  const merged = { ...row, ...fields };
  if (["moving_time_min", "average_heartrate", "average_watts", "sport_type", "start_date"].some((c) => merged[c] !== row[c])) {
    fields.rooka_score = await scoreFor(userId, merged);
    fields.tss = tssFor(merged.moving_time_min);
  }
  const filled = Object.fromEntries(FIELDS.filter((c) => c in fields).map((c) => [c, fields[c]]));
  fields.wahoo_values = JSON.stringify({ ...known, ...filled });
  await update(row.id, fields);
}

/** What every import does after storing a workout: rooka total, app refresh, coach reaction. */
async function afterImport(userId, id, { created, quiet }) {
  if (quiet) return;
  const utils = deps.utils();
  utils.updateUserRookaAndCheckLevel(userId, { isRealtime: true });
  deps.sendSSEEvent(userId, "sync_complete", { provider: "wahoo", activityId: id });
  if (!created) return;
  const row = await dbGet(`SELECT * FROM activities WHERE id = ?`, [id]);
  if (!row || row.coach_analyzed === 1) return;
  if (Date.now() - Date.parse(row.start_date) > ANALYSIS_WINDOW_MS) return;
  if (!(await hasAiConsent(userId))) return;
  // The plan is looked up by the athlete's own day, not the UTC one.
  const user = await dbGet(`SELECT timezone FROM users WHERE id = ?`, [userId]);
  const local = zonedParts(new Date(row.start_date), userTimezone(user));
  Promise.resolve(
    utils.processActivityCoachAnalysis(userId, { ...row, start_date_local: `${local.day}T${local.hm}:00` }, { isRealtime: true }),
  ).catch((e) => console.error(`[Wahoo] coach analysis for activity ${id} failed:`, e.message));
}

/** Stores one workout. Returns "created", "merged", "updated" or null (nothing to keep). */
async function store(userId, a, { quiet = false } = {}) {
  const own = await dbGet(`SELECT * FROM activities WHERE user_id = ? AND wahoo_workout_id = ?`, [userId, a.wahooId]);
  if (own) {
    // Linked into another workout by the athlete: that one carries it now.
    if (own.is_hidden) return null;
    await updateOwn(userId, own, a);
    await afterImport(userId, own.id, { created: false, quiet });
    return "updated";
  }

  const row = { start_date: a.startIso };
  for (const c of FIELDS) row[c] = a[c];
  row.rooka_score = await scoreFor(userId, row);
  row.tss = tssFor(a.moving_time_min);

  const incoming = { ...row, source: "wahoo", sourceId: a.wahooId };
  const before = await activityMerge.findDuplicate(userId, incoming);
  const mergedId = await activityMerge.absorbIfDuplicate(userId, incoming);
  if (mergedId !== null) {
    const after = await dbGet(`SELECT * FROM activities WHERE id = ?`, [mergedId]);
    const values = before && before.id === mergedId ? filledByWahoo(before, after, incoming) : {};
    await update(mergedId, { wahoo_values: JSON.stringify(values) });
    await afterImport(userId, mergedId, { created: true, quiet }); // skipped when the coach already reacted
    return "merged";
  }

  row.user_id = userId;
  row.wahoo_workout_id = a.wahooId;
  row.wahoo_values = JSON.stringify(Object.fromEntries(FIELDS.filter((c) => present(a[c])).map((c) => [c, a[c]])));
  const cols = Object.keys(row);
  const res = await dbRun(`INSERT INTO activities (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, cols.map((c) => row[c]));
  await afterImport(userId, res.lastID, { created: true, quiet });
  return "created";
}

const fileUrlOf = (summary) => (summary && summary.file && summary.file.url) || null;

/** One workout from Wahoo, with its file when it has one. */
async function importWorkout(userId, workout, summary, { withFile = true, quiet = false, attempt = 0 } = {}) {
  // First of all, so the plan sync can't touch it while the file is on its way.
  if (workout && workout.id && summary) {
    await dbRun(`UPDATE wahoo_workouts SET completed = 1 WHERE user_id = ? AND workout_id = ?`, [userId, String(workout.id)]);
  }
  if (!parseWorkout(workout, summary)) return null;
  const url = fileUrlOf(summary);
  let fit = null;
  if (withFile && url) {
    try {
      fit = readFitFile(await deps.downloadFile(url));
    } catch (e) {
      console.warn(`[Wahoo] file of workout ${workout.id} for user ${userId}: ${e.message}`);
      const wait = deps.fileRetryMs[attempt];
      if (wait !== undefined && !quiet) {
        setTimeout(() => {
          serialized(userId, async () => {
            if (await wahoo.isConnected(userId)) await importWorkout(userId, workout, summary, { attempt: attempt + 1 });
          }).catch((err) => console.error(`[Wahoo] retry of workout ${workout.id} failed:`, err.message));
        }, wait).unref();
      }
      if (attempt > 0) return null; // the totals are already stored
    }
  }
  return store(userId, parseWorkout(workout, summary, fit), { quiet });
}

// ---------------------------------------------------------------------------
// Webhook and history
// ---------------------------------------------------------------------------

/** Whether a webhook body carries the token only Wahoo and we know. */
function isFromWahoo(body) {
  const secret = Buffer.from(String(process.env.WAHOO_WEBHOOK_TOKEN || ""));
  const given = Buffer.from(String((body && body.webhook_token) || ""));
  return secret.length > 0 && secret.length === given.length && crypto.timingSafeEqual(secret, given);
}

/** Handles one webhook; returns how many athletes' workouts were stored. */
async function handleWebhook(body) {
  const summary = body && body.workout_summary;
  const wahooUserId = body && body.user && body.user.id;
  if (!body || body.event_type !== "workout_summary" || !summary || !wahooUserId) return 0;
  const accounts = await dbAll(
    `SELECT t.user_id FROM wahoo_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.wahoo_user_id = ? AND t.lost_at IS NULL AND u.deleted_at IS NULL`,
    [String(wahooUserId)],
  );
  let stored = 0;
  for (const { user_id: userId } of accounts) {
    try {
      // Asked again when it's this one's turn: the athlete may have disconnected meanwhile.
      if (await serialized(userId, async () => (await wahoo.isConnected(userId)) && importWorkout(userId, summary.workout, summary))) stored++;
    } catch (e) {
      console.error(`[Wahoo] workout ${summary.workout && summary.workout.id} for user ${userId} failed:`, e.message);
    }
  }
  return stored;
}

/** The athlete's recent workouts: on first connect, and when they tap sync. Returns how many are new. */
async function importHistory(userId, { days = HISTORY_DAYS } = {}) {
  return serialized(userId, async () => {
    const since = Date.now() - days * DAY_MS;
    const filesSince = Date.now() - HISTORY_FILE_DAYS * DAY_MS;
    let added = 0;
    let handled = 0;
    for (let page = 1; page <= HISTORY_PAGES; page++) {
      const r = await wahoo.apiRequest(userId, "GET", `/v1/workouts?page=${page}&per_page=60`);
      if (!r.ok) throw new Error(`Wahoo answered HTTP ${r.status} to the workout list`);
      const list = Array.isArray(r.json && r.json.workouts) ? r.json.workouts : [];
      for (const w of list) {
        const at = Date.parse(w.starts);
        if (!w.workout_summary || !(at >= since)) continue;
        const known = await dbGet(`SELECT 1 AS ok FROM activities WHERE user_id = ? AND wahoo_workout_id = ?`, [userId, String(w.id)]);
        if (known) continue;
        try {
          const result = await importWorkout(userId, w, w.workout_summary, { withFile: at >= filesSince || isOwnToken(w.workout_token), quiet: true });
          if (result) handled++;
          if (result === "created") added++;
        } catch (e) {
          console.error(`[Wahoo] history workout ${w.id} for user ${userId} failed:`, e.message);
        }
      }
      // Newest first: done once a page reaches past the window.
      if (list.length < 60 || list.some((w) => Date.parse(w.starts) < since)) break;
    }
    if (handled) {
      deps.utils().updateUserRookaAndCheckLevel(userId);
      deps.sendSSEEvent(userId, "sync_complete", { provider: "wahoo" });
    }
    return added;
  });
}

// ---------------------------------------------------------------------------
// Taking it out again
// ---------------------------------------------------------------------------

const plainName = (row) => String(row.sport_type || "Workout");

/** The changes that take Wahoo's values out of a workout another source has too. */
function withoutWahoo(row, values) {
  const next = { wahoo_workout_id: null, wahoo_values: null };
  for (const [c, v] of Object.entries(values)) {
    if (!FIELDS.includes(c) || row[c] !== v) continue;
    if (c === "name") next.name = plainName(row);
    else if (c === "laps_json") next.laps_json = "[]";
    else if (c === "average_watts" || c === "max_heartrate") next[c] = null;
    // Sport, time, distance, climb and average heart rate stay: the other source reports those
    // for the same workout, and without them there'd be no workout left.
  }
  return next;
}

/**
 * Removes an athlete's Wahoo data (API Agreement §8). A workout only Wahoo had is deleted, with
 * its sparks and comments. One that also came from another source, or was logged by hand, stays
 * without what Wahoo filled in. Coach messages about a workout stay in the chat.
 */
async function removeWahooData(userId) {
  return serialized(userId, async () => {
    const rows = await dbAll(`SELECT * FROM activities WHERE user_id = ? AND wahoo_workout_id IS NOT NULL`, [userId]);
    const out = { removed: 0, cleaned: 0 };
    if (!rows.length) return out;
    for (const row of rows) {
      const values = parseValues(row.wahoo_values);
      // Workouts linked to this one by the athlete: linking copied numbers from one to the other.
      const linked = await dbAll(`SELECT * FROM activities WHERE user_id = ? AND linked_activity_id = ? AND id != ?`, [userId, row.id, row.id]);
      const goes = !hasOtherSource(row) && !isLoggedByHand(row);
      for (const l of linked) {
        const next = withoutWahoo(l, values);
        delete next.wahoo_workout_id;
        delete next.wahoo_values;
        if (goes) Object.assign(next, { is_hidden: 0, linked_activity_id: null, linked_activity_name: null });
        const after = { ...l, ...next };
        next.rooka_score = after.is_hidden ? 0 : await scoreFor(userId, after);
        await update(l.id, next);
      }
      if (goes) {
        await dbRun(
          `DELETE FROM benchmark_tests WHERE user_id = ? AND activity_id = ? AND completed_at IS NOT NULL
             AND COALESCE(coach_notes, '') != 'Manually logged benchmark baseline'`,
          [userId, row.id],
        );
        await dbRun(`DELETE FROM kudos WHERE activity_id = ?`, [row.id]);
        await dbRun(`DELETE FROM activity_comments WHERE activity_id = ?`, [String(row.id)]);
        await dbRun(`DELETE FROM activities WHERE id = ? AND user_id = ?`, [row.id, userId]);
        out.removed++;
      } else {
        const next = withoutWahoo(row, values);
        const after = { ...row, ...next };
        if (after.average_watts !== row.average_watts) next.rooka_score = row.is_hidden ? 0 : await scoreFor(userId, after);
        await update(row.id, next);
        out.cleaned++;
      }
    }
    await dbRun(`DELETE FROM public_profile_cache WHERE user_id = ?`, [userId]);
    deps.utils().updateUserRookaAndCheckLevel(userId);
    return out;
  });
}

/** "Wahoo" for a workout with Wahoo data in it: the agreement (§5) asks to name the source. */
const wahooAttribution = (row) => (row && row.wahoo_workout_id ? "Wahoo" : null);

module.exports = {
  TOKEN_PREFIX,
  isFromWahoo,
  handleWebhook,
  importHistory,
  removeWahooData,
  wahooAttribution,
  // for tests
  deps,
  wahooSport,
  readFitFile,
  parseWorkout,
  idle: async () => {
    while (queues.size) await Promise.all([...queues.values()]);
  },
};
