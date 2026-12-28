/**
 * Planned bike sessions on the athlete's Wahoo (ELEMNT bike computers and the Wahoo app).
 *
 * At Wahoo a planned session is two records: a plan (a JSON file with the intervals) and a
 * workout on a day that points to it. Bike computers show the ones for today up to six days
 * ahead, so that's the window kept in step with the rooka plan. Each session is made once and
 * then updated or deleted; wahoo_workouts maps ours to theirs, and an unchanged one costs no
 * requests.
 *
 * Riding a planned session stores the ride in that same Wahoo workout. Changing or deleting it
 * then would change or delete the athlete's ride, so a finished one is never touched:
 * wahooIngest marks it completed, and freeToChange() asks Wahoo first, for a ride we haven't
 * heard about yet.
 *
 * Targets are the athlete's own zones from rooka, as watts or beats per minute, so what the bike
 * computer shows is what the coach meant. A bike computer uses only the first target of a step.
 * Steps with a pace or no target have none. Wahoo has no "until you press lap": those steps get a
 * length in time.
 */
const crypto = require("crypto");
const db = require("./db");
const wahoo = require("./wahoo");
const { TOKEN_PREFIX } = require("./wahooIngest");
const { isBikeSport, stepDuration, cadenceOf, parseSteps } = require("./trainerday");
const { userTimezone, localDateString, zonedTimeToUtc, addDays } = require("./timezone");

const WINDOW_DAYS = 7; // today and the next six
const BIKING = 0; // workout type, and workout type family
const OUTDOOR = 1;
const BIKE_METERS_PER_SEC = 1000 / 120; // the ride speed rooka's planner reckons with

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

// ---------------------------------------------------------------------------
// rooka steps -> Wahoo's plan file (plan.json 1.0.0)
// ---------------------------------------------------------------------------

const STEP_LABEL = {
  warmup: "Warm-up",
  cooldown: "Cool-down",
  rest: "Rest",
  recovery: "Recovery",
  interval: "Interval",
  drill: "Drill",
  active: "Active",
};
const INTENSITY = { warmup: "wu", cooldown: "cd", rest: "rest", recovery: "recover" };
const POWER_INTENSITY = { 3: "tempo", 4: "lt", 5: "map", 6: "ac", 7: "nm" };

/** The athlete's band for a zone. The lowest starts at 0 and the highest has no end: both get a rideable one. */
function bandOf(table, zone) {
  const z = Array.isArray(table) && table.find((b) => Number(b.zone) === Number(zone));
  if (!z) return null;
  const min = Number(z.min) || 0;
  const max = z.max == null ? 0 : Number(z.max) || 0;
  if (min > 0 && max > min) return { low: Math.round(min), high: Math.round(max) };
  if (max > 0) return { low: Math.round(max * 0.8), high: Math.round(max) };
  return min > 0 ? { low: Math.round(min), high: Math.round(min * 1.2) } : null;
}

/** "200-220" -> 200 to 220; a single number gets 5% of room on both sides. */
function wattRange(value) {
  const n = (String(value ?? "").match(/\d+(\.\d+)?/g) || []).map(Number).filter((v) => v > 0);
  if (!n.length) return null;
  if (n.length > 1 && n[1] >= n[0]) return { low: Math.round(n[0]), high: Math.round(n[1]) };
  return { low: Math.round(n[0] * 0.95), high: Math.round(n[0] * 1.05) };
}

function targetsOf(step, ctx) {
  const targets = [];
  const type = step.target_type;
  const zone = parseInt(step.zone, 10);
  // A power zone with a wattage in target_value is that wattage, as on TrainerDay and Garmin.
  const watts = type === "power.exact" || type === "power.zone" ? wattRange(step.target_value) : null;
  const power = watts || (type === "power.zone" ? bandOf(ctx.powerZones, zone) : null);
  const hr = type === "heart.rate.zone" ? bandOf(ctx.hrZones, zone) : null;
  if (power) targets.push({ type: "watts", ...power });
  if (hr) targets.push({ type: "hr", ...hr });
  const cadence = cadenceOf(step);
  if (cadence) targets.push({ type: "rpm", low: cadence.min, high: Math.max(cadence.min, cadence.max || cadence.min + 5) });
  return targets;
}

function intervalOf(step, ctx) {
  const { durationType, durationValue } = stepDuration(step);
  const out = {
    name: String(step.exerciseName || STEP_LABEL[step.type] || "Step").trim().slice(0, 80),
    exit_trigger_type: durationType === "meter" ? "distance" : "time",
    exit_trigger_value: durationValue,
    intensity_type: INTENSITY[step.type] || (step.target_type === "power.zone" && POWER_INTENSITY[parseInt(step.zone, 10)]) || "active",
  };
  const targets = targetsOf(step, ctx);
  if (targets.length) out.targets = targets;
  return out;
}

const timesOf = (step) => Math.max(1, parseInt(step.iterations || step.times || 1, 10) || 1);

/** A repeat inside a repeat is written out, so a set is never more than one level deep. */
function flat(steps, ctx) {
  return (Array.isArray(steps) ? steps : []).filter(Boolean).flatMap((step) => {
    if (step.type !== "repeat") return [intervalOf(step, ctx)];
    const inner = flat(step.steps, ctx);
    return Array.from({ length: timesOf(step) }, () => inner).flat();
  });
}

function toIntervals(steps, ctx = {}) {
  const out = [];
  for (const step of Array.isArray(steps) ? steps : []) {
    if (!step) continue;
    if (step.type !== "repeat") {
      out.push(intervalOf(step, ctx));
      continue;
    }
    const inner = flat(step.steps, ctx);
    if (!inner.length) continue;
    const times = timesOf(step);
    // Wahoo counts the repeats AFTER the first round.
    if (times > 1) out.push({ name: `${times} x`, exit_trigger_type: "repeat", exit_trigger_value: times - 1, intervals: inner });
    else out.push(...inner);
  }
  return out;
}

function secondsOf(intervals) {
  return intervals.reduce((sum, i) => {
    if (i.exit_trigger_type === "repeat") return sum + secondsOf(i.intervals) * (i.exit_trigger_value + 1);
    return sum + (i.exit_trigger_type === "distance" ? i.exit_trigger_value / BIKE_METERS_PER_SEC : i.exit_trigger_value);
  }, 0);
}

/** The plan file for a session. */
function buildPlan(w, ctx = {}) {
  let steps = parseSteps(w);
  if (!steps.length) {
    const minutes = Math.max(5, Math.round(((w.target_rooka || 50) / 55) * 60));
    steps = [{ type: "active", condition_type: "time_sec", condition_value: minutes * 60, target_type: "no.target" }];
  }
  const intervals = toIntervals(steps, ctx);
  const header = {
    name: w.title,
    version: "1.0.0",
    workout_type_family: BIKING,
    workout_type_location: OUTDOOR,
    duration_s: Math.round(secondsOf(intervals)),
  };
  if (w.details) header.description = w.details.slice(0, 5000);
  if (ctx.ftp > 0) header.ftp = Math.round(ctx.ftp);
  return { header, intervals };
}

// ---------------------------------------------------------------------------
// Which sessions
// ---------------------------------------------------------------------------

/** A client payload or a micro_plan row in one shape. */
function normalize(w) {
  return {
    date: String(w.date || "").slice(0, 10),
    title: String(w.title || w.description || "Bike workout").trim().slice(0, 120) || "Bike workout",
    details: String(w.details || (w.title && w.description !== w.title ? w.description : "") || "").trim(),
    target_rooka: w.rookaPoints || w.target_rooka,
    steps: parseSteps(w),
  };
}

/** The planned rides from `from` on, by key: the date and which ride of that day it is. */
async function plannedRides(userId, from) {
  const rows = await dbAll(
    `SELECT id, date, sport, description, details, target_rooka, steps_json FROM micro_plan WHERE user_id = ? AND date >= ? ORDER BY date, id`,
    [userId, from],
  );
  const perDay = new Map();
  const planned = new Map();
  for (const r of rows) {
    if (!isBikeSport(r.sport)) continue;
    const w = normalize({ ...r, title: r.description });
    const n = (perDay.get(w.date) || 0) + 1;
    perDay.set(w.date, n);
    planned.set(`${w.date}:bike:${n}`, w);
  }
  return planned;
}

async function contextFor(userId) {
  const { resolveZonesForUser } = require("./athleteZones");
  const user = await dbGet(`SELECT timezone FROM users WHERE id = ?`, [userId]);
  const z = await resolveZonesForUser(userId, "Bike").catch(() => ({}));
  const zone = userTimezone(user);
  return { zone, today: localDateString(new Date(), zone), hrZones: z.hrZones, powerZones: z.powerZones, ftp: z.ftp };
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

const hashOf = (w, plan) => crypto.createHash("sha1").update(JSON.stringify([w.date, plan])).digest("hex");

const fail = (what, r) => new Error(`Wahoo refused the ${what} (HTTP ${r.status}) ${String(r.text || "").slice(0, 300)}`);

/**
 * May this workout still be changed? "gone" when the athlete deleted it at Wahoo, "ridden" when
 * it holds a finished ride (and it's then marked as such here).
 */
async function stateAtWahoo(userId, row) {
  const r = await wahoo.apiRequest(userId, "GET", `/v1/workouts/${encodeURIComponent(row.workout_id)}`);
  if (r.status === 404) return "gone";
  if (!r.ok) throw fail("workout check", r);
  if (!r.json || !r.json.workout_summary) return "planned";
  await dbRun(`UPDATE wahoo_workouts SET completed = 1 WHERE user_id = ? AND workout_key = ?`, [userId, row.workout_key]);
  return "ridden";
}

const saveRow = (userId, key, date, { planId, workoutId, hash }) =>
  dbRun(
    `INSERT INTO wahoo_workouts (user_id, workout_key, plan_id, workout_id, calendar_date, source_hash, completed, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP)
     ON CONFLICT(user_id, workout_key) DO UPDATE SET plan_id = excluded.plan_id, workout_id = excluded.workout_id,
       calendar_date = excluded.calendar_date, source_hash = excluded.source_hash, updated_at = CURRENT_TIMESTAMP`,
    [userId, key, planId, workoutId, date, hash],
  );

/** Makes or updates one session. Returns whether anything was sent. */
async function upsert(userId, key, w, ctx, { force = false } = {}) {
  const known = await dbGet(`SELECT * FROM wahoo_workouts WHERE user_id = ? AND workout_key = ?`, [userId, key]);
  if (known && known.completed) return false;
  const plan = buildPlan(w, ctx);
  const hash = hashOf(w, plan);
  if (known && known.workout_id && known.source_hash === hash && !force) return false;

  let workoutId = known && known.workout_id;
  let planId = known && known.plan_id;
  if (workoutId) {
    const state = await stateAtWahoo(userId, known);
    if (state === "ridden") return false;
    if (state === "gone") workoutId = null;
  }

  const planForm = {
    "plan[file]": `data:application/json;base64,${Buffer.from(JSON.stringify(plan)).toString("base64")}`,
    "plan[filename]": "plan.json",
    "plan[external_id]": `${TOKEN_PREFIX}${userId}:${key}`,
    "plan[provider_updated_at]": new Date().toISOString(),
  };
  if (planId) {
    const put = await wahoo.apiRequest(userId, "PUT", `/v1/plans/${encodeURIComponent(planId)}`, planForm);
    if (put.status === 404) planId = null;
    else if (!put.ok) throw fail("plan", put);
  }
  if (!planId) {
    const post = await wahoo.apiRequest(userId, "POST", "/v1/plans", planForm);
    if (!post.ok || !post.json || !post.json.id) throw fail("plan", post);
    planId = String(post.json.id);
    // Kept right away: if the next request fails, the following sync goes on from here.
    await saveRow(userId, key, w.date, { planId, workoutId: workoutId || null, hash: null });
  }

  const workoutForm = {
    "workout[name]": w.title,
    "workout[workout_token]": `${TOKEN_PREFIX}${key}`,
    "workout[workout_type_id]": String(BIKING),
    "workout[starts]": zonedTimeToUtc(w.date, "12:00", ctx.zone).toISOString(),
    "workout[day_code]": String(Math.round((Date.parse(`${w.date}T00:00:00Z`) - Date.UTC(2020, 0, 1)) / 86400000)),
    "workout[minutes]": String(Math.max(1, Math.round(plan.header.duration_s / 60))),
    "workout[plan_id]": planId,
  };
  const r = workoutId
    ? await wahoo.apiRequest(userId, "PUT", `/v1/workouts/${encodeURIComponent(workoutId)}`, workoutForm)
    : await wahoo.apiRequest(userId, "POST", "/v1/workouts", workoutForm);
  if (!r.ok) throw fail("workout", r);
  if (!workoutId) {
    if (!r.json || !r.json.id) throw new Error("Wahoo made the workout but returned no id");
    workoutId = String(r.json.id);
  }
  await saveRow(userId, key, w.date, { planId, workoutId, hash });
  return true;
}

/** Takes a session that is no longer planned off the athlete's Wahoo. Returns whether it was there to remove. */
async function remove(userId, row) {
  if (row.workout_id) {
    const state = await stateAtWahoo(userId, row);
    if (state === "ridden") return false;
    if (state === "planned") {
      const r = await wahoo.apiRequest(userId, "DELETE", `/v1/workouts/${encodeURIComponent(row.workout_id)}`);
      if (!r.ok && r.status !== 404) throw fail("workout delete", r);
    }
  }
  if (row.plan_id) {
    const r = await wahoo.apiRequest(userId, "DELETE", `/v1/plans/${encodeURIComponent(row.plan_id)}`);
    if (!r.ok && r.status !== 404) throw fail("plan delete", r);
  }
  await dbRun(`DELETE FROM wahoo_workouts WHERE user_id = ? AND workout_key = ?`, [userId, row.workout_key]);
  return true;
}

const notConnected = () => ({ status: 400, body: { error: "Wahoo is not connected." } });
const sent = (count, extra = {}) => ({
  status: 200,
  body: { success: true, message: `Successfully sent ${count} workout${count === 1 ? "" : "s"} to Wahoo!`, syncedCount: count, ...extra },
});
const nothingToSend = () => ({ status: 200, body: { success: true, skipped: true, syncedCount: 0 } });

function busy(e, count) {
  if (count > 0) return sent(count);
  const minutes = Math.max(1, Math.ceil(e.retryAfterMs / 60000));
  // 503, not 429: the app treats a 429 as rooka's own rate limit.
  return { status: 503, body: { success: false, syncedCount: 0, error: `Wahoo is busy. Please try again in ${minutes} minutes.` } };
}

/** Runs `one` for every item; stops when Wahoo is busy or the connection is gone. */
async function each(items, one) {
  let count = 0;
  let lastError = null;
  for (const item of items) {
    try {
      if (await one(item)) count++;
    } catch (e) {
      if (e instanceof wahoo.WahooRateLimitError) return { count, stop: busy(e, count) };
      if (e instanceof wahoo.WahooAuthError) return { count, stop: notConnected() };
      lastError = e.message;
      console.error("[Wahoo] sending a session failed:", e.message);
    }
  }
  return { count, lastError };
}

// One at a time per athlete: the timer and a tap on "Send" together would make two of each.
const running = new Map();
function exclusive(userId, task) {
  const next = (running.get(userId) || Promise.resolve()).then(task, task);
  const tail = next.catch(() => {});
  running.set(userId, tail);
  tail.then(() => {
    if (running.get(userId) === tail) running.delete(userId);
  });
  return next;
}

/**
 * Sends rides to the athlete's Wahoo. Other sports are left out, with `skipped` when that leaves
 * nothing. Shared by the app's "Send to device" (routes/devices.js) and the background sync.
 *
 * @param {number} userId
 * @param {Array|null} selected workouts from the app, or null to bring Wahoo in step with the plan
 * @returns {Promise<{ status: number, body: object }>}
 */
async function pushWorkouts(userId, selected) {
  try {
    if (!Array.isArray(selected) || !selected.length) return await syncPlan(userId);
    if (!(await wahoo.isConnected(userId))) return notConnected();
    return await exclusive(userId, async () => {
      const ctx = await contextFor(userId);
      const planned = await plannedRides(userId, ctx.today);
      const taken = new Set();
      const items = [];
      for (const w of selected.filter((s) => s && isBikeSport(s.sport)).map(normalize)) {
        if (!(w.date >= ctx.today)) continue;
        // The key of the same ride in the plan, so the background sync keeps following it.
        const sameDay = [...planned].filter(([k]) => k.startsWith(`${w.date}:`) && !taken.has(k));
        const hit = sameDay.find(([, p]) => p.title === w.title) || sameDay[0];
        const key = hit ? hit[0] : `${w.date}:bike:1`;
        if (taken.has(key)) continue;
        taken.add(key);
        items.push({ key, w });
      }
      if (!items.length) return nothingToSend();
      const { count, lastError, stop } = await each(items, ({ key, w }) => upsert(userId, key, w, ctx, { force: true }));
      if (stop) return stop;
      if (!count && lastError) return { status: 502, body: { error: "Failed to send workouts to Wahoo.", details: lastError } };
      return sent(count);
    });
  } catch (e) {
    console.error("[Wahoo] push error:", e.message);
    return { status: 500, body: { error: "Failed to send workouts to Wahoo.", details: e.message } };
  }
}

/** Brings Wahoo in step with the plan: new and changed rides in the window, and removed ones. */
async function syncPlan(userId) {
  if (!(await wahoo.isConnected(userId))) return notConnected();
  return exclusive(userId, async () => {
    const ctx = await contextFor(userId);
    const horizon = addDays(ctx.today, WINDOW_DAYS - 1);
    const planned = await plannedRides(userId, ctx.today);
    // Days gone by: what's there stays at Wahoo, we stop following it.
    await dbRun(`DELETE FROM wahoo_workouts WHERE user_id = ? AND calendar_date < ?`, [userId, ctx.today]);
    const tracked = await dbAll(`SELECT * FROM wahoo_workouts WHERE user_id = ? AND completed = 0`, [userId]);
    const trackedKeys = new Set(tracked.map((r) => r.workout_key));

    const gone = await each(tracked.filter((r) => !planned.has(r.workout_key)), (row) => remove(userId, row));
    if (gone.stop) return gone.stop;
    // Past the window, only rides the athlete already sent are kept up to date.
    const wanted = [...planned].filter(([key, w]) => w.date <= horizon || trackedKeys.has(key));
    const put = await each(wanted, ([key, w]) => upsert(userId, key, w, ctx));
    if (put.stop) return put.stop;
    const lastError = put.lastError || gone.lastError;
    if (lastError && !put.count && !gone.count) return { status: 502, body: { error: "Failed to send workouts to Wahoo.", details: lastError } };
    return sent(put.count, { deletedCount: gone.count });
  });
}

let syncing = false;
/** Cron: every connected athlete. Costs nothing for a plan that didn't change. */
async function syncAllUsers() {
  if (!wahoo.isConfigured() || syncing) return;
  syncing = true;
  try {
    for (const { user_id: userId } of await dbAll(`SELECT user_id FROM wahoo_tokens WHERE lost_at IS NULL`)) {
      try {
        const r = await syncPlan(userId);
        if (r.status === 503) break; // the app is out of requests: the next run goes on
        if (r.status >= 400) console.warn(`[Wahoo] sync for user ${userId}: ${r.body.error}${r.body.details ? ` (${r.body.details})` : ""}`);
      } catch (e) {
        console.error(`[Wahoo] sync for user ${userId} failed:`, e.message);
      }
    }
  } finally {
    syncing = false;
  }
}

module.exports = { toIntervals, buildPlan, pushWorkouts, syncPlan, syncAllUsers };
