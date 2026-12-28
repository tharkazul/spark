/**
 * Taking Strava out: ending an athlete's connection and removing their Strava data.
 *
 * Strava's API Policy §7.4 wants Strava data, and what was worked out from it, deleted after a
 * disconnect. Used when an athlete disconnects, when they revoke rooka on strava.com, and by
 * scripts/stop-strava.js.
 *
 * What happens to a workout depends on where else it came from:
 *   remove   only Strava had it: deleted, with its sparks and comments
 *   clean    Garmin, Suunto or Apple Health had it too, or the athlete logged it by hand: the
 *            workout stays. Rows don't record which value came from which source, so everything
 *            that may be Strava's alone goes (title, laps, route, best efforts, power, max heart
 *            rate). Distance, time, elevation and average heart rate stay: every source reports
 *            those for the same session. Points are worked out again.
 *   restore  the athlete's own workout that was hidden behind a Strava one: visible again
 *
 * Not covered, because nothing links it to a workout: coach messages about a workout, and what
 * the coach remembers about the athlete.
 */
const db = require("./db");

const get = (sql, p = []) => new Promise((res, rej) => db.get(sql, p, (e, row) => (e ? rej(e) : res(row || null))));
const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, rows) => (e ? rej(e) : res(rows || []))));
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, function (e) { return e ? rej(e) : res(this); }));

/** Strava is off for everyone unless the server says otherwise (22 Dec 2026). */
const stravaEnabled = () => process.env.STRAVA_ENABLED === "1";

const hasOtherSource = (a) => Boolean(a.garmin_activity_id || a.suunto_workout_id || a.healthkit_workout_id || a.wahoo_workout_id);
const isLoggedByHand = (a) => a.id < 0; // manual workouts get a negative id
const isOwn = (a) => hasOtherSource(a) || isLoggedByHand(a);
// An old migration copied the row's own id (a timestamp) into strava_activity_id. Real Strava
// ids have 11 digits at most, so a row like this never came from Strava.
const hasFakeStravaId = (a) => a.id >= 1e12 && a.strava_activity_id === String(a.id);

/** Sorts the athlete's workouts into what the removal does with each. Changes nothing. */
async function planRemoval(userId) {
  const rows = await all(`SELECT * FROM activities WHERE user_id = ?`, [userId]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const plan = { remove: [], clean: [], restore: [], unstamp: [] };
  const strava = rows.filter((r) => r.strava_activity_id);
  for (const r of strava) {
    if (hasFakeStravaId(r)) plan.unstamp.push(r);
    else (isOwn(r) ? plan.clean : plan.remove).push(r);
  }
  const removed = new Set(plan.remove.map((r) => r.id));
  const cleaned = new Set(plan.clean.map((r) => r.id));
  for (const r of rows) {
    if (r.strava_activity_id || !r.linked_activity_id) continue;
    const partner = byId.get(r.linked_activity_id);
    if (!partner || !(removed.has(partner.id) || cleaned.has(partner.id))) continue;
    if (!r.is_hidden) {
      // Linked by hand to a hidden Strava workout: linking copied Strava's numbers into this row.
      if (partner.is_hidden) plan.clean.push(r);
    } else if (!isOwn(r)) {
      // A duplicate folded into the Strava row, which took over its ids: it may be Strava's copy.
      plan.remove.push(r);
    } else if (removed.has(partner.id)) {
      plan.restore.push(r);
    }
  }
  return plan;
}

async function scoreOf(userId, a, startDay) {
  if (startDay && String(a.start_date || "").slice(0, 10) < startDay) return 0;
  const utils = require("./utils");
  return utils.calculateRookaScoreZoned({
    userId,
    movingTimeMin: a.moving_time_min,
    avgHr: a.average_heartrate || undefined,
    avgWatts: a.average_watts || undefined,
    sport: utils.mapStravaSportToRooka(a.sport_type),
  });
}

/** Best efforts are Strava's; sets the athlete logged are their own. */
function ownSets(setsJson) {
  try {
    const sets = JSON.parse(setsJson || "[]");
    return Array.isArray(sets) && sets.some((s) => s && s.is_milestone) ? "[]" : setsJson;
  } catch (_) {
    return setsJson;
  }
}

/** Removes an athlete's Strava data. Safe to run again: a second run finds nothing left. */
async function removeStravaData(userId) {
  const utils = require("./utils");
  const plan = await planRemoval(userId);
  const user = await get(`SELECT rooka_start_date FROM users WHERE id = ?`, [userId]);
  const startDay = user && user.rooka_start_date ? String(user.rooka_start_date).slice(0, 10) : null;

  for (const a of plan.unstamp) await run(`UPDATE activities SET strava_activity_id = NULL WHERE id = ?`, [a.id]);

  const removed = new Set(plan.remove.map((a) => a.id));
  const cleaned = new Map(plan.clean.map((a) => [a.id, a]));
  // The sport as a title: "TrailRun" -> "Trail Run", "Tennis" -> "Tennis".
  const plainName = (a) => String(a.sport_type || "Workout").replace(/([a-z])([A-Z])/g, "$1 $2");

  for (const a of plan.clean) {
    const linkGone = removed.has(a.linked_activity_id);
    // Hidden behind a workout that goes: this one takes its place.
    const hidden = Boolean(a.is_hidden) && !linkGone;
    const linked = cleaned.get(a.linked_activity_id);
    const next = {
      strava_activity_id: null,
      // Linking by hand keeps the athlete's own title; merging takes Strava's.
      name: a.strava_activity_id ? plainName(a) : a.name,
      laps_json: "[]",
      polyline: null,
      average_watts: null,
      max_heartrate: null,
      sets_json: ownSets(a.sets_json),
      is_hidden: hidden ? 1 : 0,
      linked_activity_id: linkGone ? null : a.linked_activity_id,
      linked_activity_name: linkGone ? null : linked && linked.strava_activity_id && a.linked_activity_name ? plainName(linked) : a.linked_activity_name,
      tss: Math.round(((a.moving_time_min || 0) / 60) * 50),
    };
    next.rooka_score = hidden ? 0 : await scoreOf(userId, { ...a, ...next }, startDay);
    const cols = Object.keys(next).filter((c) => c in a); // older databases miss some columns
    await run(`UPDATE activities SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`, [...cols.map((c) => next[c]), a.id]);
  }

  for (const a of plan.restore) {
    await run(`UPDATE activities SET is_hidden = 0, linked_activity_id = NULL, linked_activity_name = NULL, rooka_score = ? WHERE id = ?`, [
      await scoreOf(userId, a, startDay),
      a.id,
    ]);
  }

  let tests = 0;
  for (const a of plan.remove) {
    // A fitness test measured on this workout, unless the athlete typed the result in.
    tests += (
      await run(
        `DELETE FROM benchmark_tests WHERE user_id = ? AND completed_at IS NOT NULL
            AND COALESCE(coach_notes, '') != 'Manually logged benchmark baseline'
            AND (activity_id = ? OR (activity_id IS NULL AND completed_at = ? AND json_valid(metrics_json) AND json_extract(metrics_json, '$.activity') = ?))`,
        [userId, a.id, a.start_date, a.name],
      )
    ).changes;
    await run(`DELETE FROM kudos WHERE activity_id = ?`, [a.id]);
    await run(`DELETE FROM activity_comments WHERE activity_id = ?`, [String(a.id)]);
    await run(`DELETE FROM activities WHERE id = ? AND user_id = ?`, [a.id, userId]);
  }

  await run(`DELETE FROM athlete_metrics WHERE user_id = ? AND metric IN ('strava_share_settings', 'strava_opt_out_activities')`, [userId]);
  await run(`DELETE FROM public_profile_cache WHERE user_id = ?`, [userId]);
  utils.updateUserRookaAndCheckLevel(userId);
  return { removed: plan.remove.length, cleaned: plan.clean.length, restored: plan.restore.length, tests };
}

/**
 * Asks Strava for a fresh access token. { revoked: true } when the athlete already took rooka's
 * access away; throws when Strava can't be reached, so nobody mistakes an outage for a revoke.
 */
async function freshAccess(userId, refreshToken) {
  const res = await fetch("https://www.strava.com/oauth/token", {
    signal: AbortSignal.timeout(15000),
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: process.env.STRAVA_CLIENT_ID,
      client_secret: process.env.STRAVA_CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.ok && body.access_token) {
    if (body.refresh_token && body.refresh_token !== refreshToken) {
      await run(`UPDATE users SET strava_refresh_token = ? WHERE id = ?`, [body.refresh_token, userId]);
      await run(`UPDATE strava_tokens SET refresh_token = ? WHERE user_id = ?`, [body.refresh_token, userId]);
    }
    return { accessToken: body.access_token };
  }
  // Only a refused refresh token means "revoked". Wrong app credentials also answer 400/401.
  const refused = Array.isArray(body.errors) && body.errors.some((e) => /refresh_?token/i.test(`${e.resource} ${e.field}`));
  if ((res.status === 400 || res.status === 401) && refused) return { revoked: true };
  throw new Error(`Strava answered HTTP ${res.status} to a token refresh`);
}

const refreshTokenOf = async (userId) => {
  const row = await get(
    `SELECT COALESCE(NULLIF(u.strava_refresh_token, ''), (SELECT refresh_token FROM strava_tokens WHERE user_id = u.id)) AS token FROM users u WHERE u.id = ?`,
    [userId],
  );
  return row ? row.token : null;
};

async function forgetTokens(userId) {
  await run(`UPDATE users SET strava_refresh_token = NULL WHERE id = ?`, [userId]);
  await run(`DELETE FROM strava_tokens WHERE user_id = ?`, [userId]);
}

/**
 * Ends the connection at Strava, then forgets the tokens. Throws when Strava can't be reached;
 * the tokens then stay, because without them rooka's access can't be ended later.
 */
async function endStravaAccess(userId) {
  const refreshToken = await refreshTokenOf(userId);
  if (refreshToken) {
    const access = await freshAccess(userId, refreshToken);
    if (access.accessToken) {
      const res = await fetch("https://www.strava.com/oauth/deauthorize", {
        signal: AbortSignal.timeout(15000),
        method: "POST",
        headers: { Authorization: `Bearer ${access.accessToken}` },
      });
      if (!res.ok && res.status !== 401) throw new Error(`Strava answered HTTP ${res.status} to the disconnect`);
    }
  }
  await forgetTokens(userId);
}

/** Did the athlete really revoke rooka on strava.com? Anyone can post to a webhook, so ask Strava. */
async function isRevokedAtStrava(userId) {
  const refreshToken = await refreshTokenOf(userId);
  return !refreshToken || Boolean((await freshAccess(userId, refreshToken)).revoked);
}

module.exports = { stravaEnabled, planRemoval, removeStravaData, endStravaAccess, isRevokedAtStrava, forgetTokens };
