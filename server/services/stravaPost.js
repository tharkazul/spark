/**
 * Post to Strava: sends a workout the athlete logged by hand to their own Strava account, one at
 * a time and only when they tap it.
 *
 * This only writes. It asks for activity:write and nothing else, never fetches an activity, and
 * keeps the id of what it posted and nothing more. Strava's API Policy doesn't allow Strava data
 * in an app with an AI coach, so keep it that way: no reading, nothing from here to the coach, and
 * no text the coach wrote. That is why a workout logged through the chat can't be posted (the
 * coach writes its title), and one with watch data in it can't either (that data is not the
 * athlete's typing, and the watch usually puts it on Strava already).
 *
 * It shares nothing with the old import (stravaRemoval.js, routes/integrations.js), which is off.
 */
const db = require("./db");
const { encrypt, decrypt } = require("./crypto");
const { readStravaJson } = require("./stravaJson");
const { stravaUrl } = require("./stravaData");
const { signState, verifyState } = require("./trainerday");
const { userTimezone, zonedParts } = require("./timezone");

// Strava moves this to https://api-v3.strava.com, available from 4 January 2027.
const API = "https://www.strava.com/api/v3";
const OAUTH = "https://www.strava.com/oauth";
const REDIRECT_URI = process.env.STRAVA_REDIRECT_URI || "https://api.rooka.io/oauthredirect";
const SCOPE = "activity:write";
const REFRESH_MARGIN_SEC = 5 * 60;
const CLAIM_MS = 2 * 60 * 1000; // a post that never finished (server restart) may be tried again after this

// The sports of the app's logging form, as rooka stores them.
const STRAVA_SPORT = { Run: "Run", Bike: "Ride", Swim: "Swim", Strength: "WeightTraining", Walk: "Walk" };

const get = (sql, p = []) => new Promise((res, rej) => db.get(sql, p, (e, row) => (e ? rej(e) : res(row || null))));
const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, rows) => (e ? rej(e) : res(rows || []))));
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, function (e) { return e ? rej(e) : res(this); }));

const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

/**
 * Who has it. Admin accounts always do. STRAVA_POST_USERS adds others: ids or usernames with
 * commas between them, or "all". Strava itself allows 10 athletes until it has reviewed the app.
 */
function isAvailableTo(user) {
  if (!process.env.STRAVA_CLIENT_ID || !process.env.STRAVA_CLIENT_SECRET) return false;
  if (user.role === "admin") return true;
  const list = String(process.env.STRAVA_POST_USERS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.includes("all") || list.includes(String(user.id)) || list.includes(String(user.username || "").trim().toLowerCase());
}

/** Typed into the logging form by the athlete, with nothing from a watch or another workout in it. */
function isPostable(a) {
  return (
    a.logged_via === "form" &&
    Boolean(STRAVA_SPORT[a.sport_type]) &&
    !a.is_hidden &&
    !a.linked_activity_id &&
    !a.garmin_activity_id &&
    !a.suunto_workout_id &&
    !a.healthkit_workout_id &&
    !a.wahoo_workout_id &&
    !a.strava_activity_id
  );
}

// ---------------------------------------------------------------- connection

function authorizeUrl(userId) {
  const params = new URLSearchParams({
    client_id: process.env.STRAVA_CLIENT_ID,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    approval_prompt: "force",
    scope: SCOPE,
    state: signState(userId),
  });
  return `${OAUTH}/mobile/authorize?${params}`;
}

async function tokenRequest(form) {
  const res = await fetch(`${OAUTH}/token`, {
    signal: AbortSignal.timeout(15000),
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...form, client_id: process.env.STRAVA_CLIENT_ID, client_secret: process.env.STRAVA_CLIENT_SECRET }),
  });
  return { status: res.status, ok: res.ok, body: await readStravaJson(res).catch(() => ({})) };
}

/** Ends a token at Strava. Strava answers 200 as well when the athlete had already revoked it. */
async function revoke(refreshToken) {
  const basic = Buffer.from(`${process.env.STRAVA_CLIENT_ID}:${process.env.STRAVA_CLIENT_SECRET}`).toString("base64");
  const res = await fetch(`${OAUTH}/revoke`, {
    signal: AbortSignal.timeout(15000),
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: refreshToken, token_type_hint: "refresh_token" }),
  });
  if (!res.ok) throw new Error(`Strava answered HTTP ${res.status} to the disconnect`);
}

async function connect(userId, { code, state }) {
  if (!code || verifyState(state) !== userId) throw fail(400, "STRAVA_FAILED", "The Strava sign-in expired. Please try again.");
  const { ok, status, body } = await tokenRequest({ grant_type: "authorization_code", code: String(code) });
  if (!ok || !body.access_token || !body.refresh_token) {
    console.error(`Strava post: code exchange failed, HTTP ${status}:`, JSON.stringify(body.errors || body.message || null));
    throw fail(502, "STRAVA_FAILED", "Strava didn't accept the connection.");
  }
  // The athlete can untick posting on Strava's page; without it the connection is of no use.
  if (body.scope && !String(body.scope).split(/[\s,]+/).includes(SCOPE)) {
    await revoke(body.refresh_token).catch((e) => console.error("Strava post: revoke failed:", e.message));
    throw fail(400, "STRAVA_NO_WRITE", "Strava didn't get permission to receive workouts from rooka.");
  }
  await run(
    `INSERT OR REPLACE INTO strava_post_tokens (user_id, access_token, refresh_token, expires_at, strava_id) VALUES (?, ?, ?, ?, ?)`,
    [userId, encrypt(body.access_token), encrypt(body.refresh_token), Number(body.expires_at) || 0, body.athlete && body.athlete.id ? String(body.athlete.id) : null],
  );
}

const isConnected = async (userId) => Boolean(await get(`SELECT 1 AS ok FROM strava_post_tokens WHERE user_id = ?`, [userId]));

/** For the app's settings: whether to show the connection, and whether it is there. */
async function connectionStatus(user) {
  const connected = await isConnected(user.id).catch(() => false);
  return { available: isAvailableTo(user), connected };
}

async function forget(userId) {
  await run(`DELETE FROM strava_post_tokens WHERE user_id = ?`, [userId]);
  await run(`DELETE FROM strava_posts WHERE user_id = ?`, [userId]);
}

/** Ends the connection and forgets everything it left here. The posts stay on Strava: they are the athlete's. */
async function disconnect(userId) {
  const row = await get(`SELECT refresh_token FROM strava_post_tokens WHERE user_id = ?`, [userId]);
  if (row) {
    // The athlete wants out, so an unreachable Strava doesn't keep them connected here.
    await Promise.resolve().then(() => revoke(decrypt(row.refresh_token))).catch((e) => console.error(`Strava post: revoke failed for user ${userId}:`, e.message));
  }
  await forget(userId);
}

/** A working access token. Forgets the connection when the athlete ended it at Strava. */
async function accessToken(userId, { force = false } = {}) {
  const row = await get(`SELECT * FROM strava_post_tokens WHERE user_id = ?`, [userId]);
  if (!row) throw fail(409, "STRAVA_RECONNECT", "Connect Strava first.");
  if (!force && row.expires_at - REFRESH_MARGIN_SEC > Date.now() / 1000) return decrypt(row.access_token);

  const { ok, status, body } = await tokenRequest({ grant_type: "refresh_token", refresh_token: decrypt(row.refresh_token) });
  if (ok && body.access_token) {
    await run(`UPDATE strava_post_tokens SET access_token = ?, refresh_token = ?, expires_at = ? WHERE user_id = ?`, [
      encrypt(body.access_token),
      body.refresh_token ? encrypt(body.refresh_token) : row.refresh_token,
      Number(body.expires_at) || 0,
      userId,
    ]);
    return body.access_token;
  }
  // Only a refused refresh token means the athlete ended it; wrong app credentials answer 400/401 too.
  const refused = Array.isArray(body.errors) && body.errors.some((e) => /refresh_?token/i.test(`${e.resource} ${e.field}`));
  if ((status === 400 || status === 401) && refused) {
    await forget(userId);
    throw fail(409, "STRAVA_RECONNECT", "Strava is no longer connected.");
  }
  throw fail(502, "STRAVA_FAILED", `Strava answered HTTP ${status} to a token refresh.`);
}

/** Strava's webhook says an athlete revoked rooka. Anyone can post to it, so ask Strava first. */
async function handleDeauthorization(stravaAthleteId) {
  for (const { user_id: userId } of await all(`SELECT user_id FROM strava_post_tokens WHERE strava_id = ?`, [String(stravaAthleteId)])) {
    await accessToken(userId, { force: true }).catch((e) => {
      if (e.code !== "STRAVA_RECONNECT") console.error(`Strava post: deauthorization check failed for user ${userId}:`, e.message);
    });
  }
}

// ---------------------------------------------------------------- posting

/** What the workout screen shows its owner: a link once posted, a button while it can be, else null. */
async function viewFor(user, activity) {
  if (!activity || activity.user_id !== user.id) return null;
  const post = await get(`SELECT strava_activity_id FROM strava_posts WHERE activity_id = ? AND strava_activity_id IS NOT NULL`, [activity.id]);
  if (post) return { posted: true, url: stravaUrl(post.strava_activity_id) };
  return isAvailableTo(user) && isPostable(activity) && (await isConnected(user.id)) ? { posted: false } : null;
}

/** Everything Strava gets. Strava reads start_date_local as the athlete's wall clock, whatever zone it carries. */
function buildPost(activity, timezone) {
  const p = zonedParts(new Date(activity.start_date), userTimezone(timezone));
  const two = (n) => String(n).padStart(2, "0");
  const form = {
    name: String(activity.name || activity.sport_type).slice(0, 255),
    sport_type: STRAVA_SPORT[activity.sport_type],
    start_date_local: `${p.year}-${two(p.month)}-${two(p.dayOfMonth)}T${two(p.hour)}:${two(p.minute)}:${two(p.second)}Z`,
    elapsed_time: String(Math.round(activity.moving_time_min * 60)),
  };
  if (activity.distance_km > 0) form.distance = String(Math.round(activity.distance_km * 1000));
  return form;
}

const send = (token, form) =>
  fetch(`${API}/activities`, {
    signal: AbortSignal.timeout(20000),
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });

async function sendToStrava(user, activity) {
  const form = buildPost(activity, user.timezone);
  let token = await accessToken(user.id);
  // Strava may have received it, so the athlete should look before trying again.
  const unsure = (why) => {
    console.error(`Strava post: no clear answer for user ${user.id}:`, why);
    return fail(502, "STRAVA_UNSURE", "Strava didn't answer. Check Strava before you try again.");
  };
  const attempt = () => send(token, form).catch((e) => { throw unsure(e.message); });
  let res = await attempt();
  if (res.status === 401) {
    token = await accessToken(user.id, { force: true });
    res = await attempt();
  }
  if (res.ok) {
    const { id } = await readStravaJson(res).catch(() => ({}));
    if (!stravaUrl(id)) throw unsure("no activity id");
    return String(id);
  }
  const text = (await res.text().catch(() => "")).slice(0, 300);
  if (res.status >= 500) throw unsure(`HTTP ${res.status}`);
  console.error(`Strava post: refused for user ${user.id}, HTTP ${res.status}: ${text}`);
  if (res.status === 401 || res.status === 403) throw fail(409, "STRAVA_RECONNECT", "Strava didn't accept the connection.");
  if (res.status === 409) throw fail(409, "STRAVA_DUPLICATE", "Strava already has a workout at this time.");
  if (res.status === 429) throw fail(429, "STRAVA_BUSY", "Strava is busy. Try again later.");
  throw fail(502, "STRAVA_FAILED", "Strava didn't accept the workout.");
}

/** Posts one workout and returns its link. Asking again returns the same link, never a second post. */
async function postWorkout(user, activityId) {
  const activity = await get(`SELECT * FROM activities WHERE id = ? AND user_id = ?`, [activityId, user.id]);
  if (!activity) throw fail(404, "NOT_FOUND", "Activity not found.");
  const done = await get(`SELECT strava_activity_id FROM strava_posts WHERE activity_id = ? AND strava_activity_id IS NOT NULL`, [activity.id]);
  if (done) return { url: stravaUrl(done.strava_activity_id) };
  if (!isAvailableTo(user)) throw fail(403, "STRAVA_NOT_AVAILABLE", "Post to Strava isn't available for this account.");
  if (!isPostable(activity)) throw fail(400, "STRAVA_NOT_POSTABLE", "Only workouts you logged by hand can be posted.");

  // Claimed before Strava is asked, so a double tap can't post twice.
  await run(`DELETE FROM strava_posts WHERE activity_id = ? AND strava_activity_id IS NULL AND created_at < ?`, [activity.id, Date.now() - CLAIM_MS]);
  const claim = await run(`INSERT OR IGNORE INTO strava_posts (activity_id, user_id, created_at) VALUES (?, ?, ?)`, [activity.id, user.id, Date.now()]);
  if (!claim.changes) throw fail(409, "STRAVA_BUSY", "This workout is being posted already.");
  try {
    const stravaId = await sendToStrava(user, activity);
    await run(`UPDATE strava_posts SET strava_activity_id = ? WHERE activity_id = ?`, [stravaId, activity.id]);
    return { url: stravaUrl(stravaId) };
  } catch (e) {
    await run(`DELETE FROM strava_posts WHERE activity_id = ? AND strava_activity_id IS NULL`, [activity.id]);
    throw e;
  }
}

module.exports = {
  isAvailableTo,
  isPostable,
  authorizeUrl,
  connect,
  connectionStatus,
  disconnect,
  handleDeauthorization,
  viewFor,
  buildPost,
  postWorkout,
};
