/**
 * Wahoo Cloud API: the connection. OAuth 2.0 tokens, API requests within Wahoo's rate limits,
 * who may use it, and disconnecting. Finished workouts come in through services/wahooIngest.js,
 * planned rides go out through services/wahooPlans.js.
 *
 * Docs: https://cloud-api.wahooligan.com/
 *
 * Required env (server/.env), all from the app's page in Wahoo's developer portal:
 *   WAHOO_CLIENT_ID, WAHOO_CLIENT_SECRET
 *   WAHOO_WEBHOOK_TOKEN  - Wahoo sends it in the body of every webhook
 *   WAHOO_REDIRECT_URI   - exactly the one registered (https://api.rooka.io/wahooredirect)
 *   WAHOO_USERS          - who may connect besides admins: account ids or usernames with commas
 *                          between them, or "all". Nobody else sees Wahoo in the app.
 *
 * Tokens: an access token lasts two hours. A refresh returns a new pair, and Wahoo ends the old
 * one only when the new one is first used, with at most ten open tokens per athlete. So a token
 * is refreshed right before a request, never on a timer of its own. Wahoo deletes tokens after 60
 * days, and sends webhooks only for athletes with a live one: refreshIdleConnections() keeps them.
 *
 * The API Agreement asks for an athlete's data to be deleted when they end the connection (§8),
 * and not to show it to others without their consent (§7, see services/stravaData.js).
 */
const db = require("./db");
const { encrypt, decrypt } = require("./crypto");

// Overridable so the integration can be tested against a mock server.
const WAHOO_BASE = process.env.WAHOO_BASE || "https://api.wahooligan.com";
const SCOPES = "user_read workouts_read workouts_write plans_read plans_write offline_data";
const REFRESH_MARGIN_SEC = 5 * 60;
const DAY_MS = 24 * 3600 * 1000;
const IDLE_REFRESH_MS = 30 * DAY_MS;
// Wahoo ended the connection (or lost the tokens). The athlete can reconnect in this time
// without losing their rides; after it, their Wahoo data is deleted.
const LOST_GRACE_MS = 14 * DAY_MS;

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

function isConfigured() {
  return !!(process.env.WAHOO_CLIENT_ID && process.env.WAHOO_CLIENT_SECRET && process.env.WAHOO_REDIRECT_URI);
}

/** Who may connect Wahoo: see WAHOO_USERS above. */
function isAvailableTo(user) {
  if (!isConfigured() || !user) return false;
  if (user.role === "admin") return true;
  const list = String(process.env.WAHOO_USERS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.includes("all") || list.includes(String(user.id)) || list.includes(String(user.username || "").trim().toLowerCase());
}

// ---------------------------------------------------------------------------
// OAuth
// ---------------------------------------------------------------------------

// The state names the athlete; the prefix keeps one made for another service from working here.
const STATE_PREFIX = "wahoo.";

function authorizeUrl(userId) {
  const params = new URLSearchParams({
    client_id: process.env.WAHOO_CLIENT_ID,
    redirect_uri: process.env.WAHOO_REDIRECT_URI,
    response_type: "code",
    scope: SCOPES,
    state: STATE_PREFIX + require("./trainerday").signState(userId),
  });
  return `${WAHOO_BASE}/oauth/authorize?${params.toString()}`;
}

/** The athlete a valid, unexpired state was made for, else null. */
function verifyState(state) {
  const s = String(state || "");
  return s.startsWith(STATE_PREFIX) ? require("./trainerday").verifyState(s.slice(STATE_PREFIX.length)) : null;
}

/** Wahoo no longer accepts this athlete's tokens. */
class WahooAuthError extends Error {}

async function postToken(form) {
  const res = await fetch(`${WAHOO_BASE}/oauth/token`, {
    signal: AbortSignal.timeout(15000),
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      ...form,
      client_id: process.env.WAHOO_CLIENT_ID,
      client_secret: process.env.WAHOO_CLIENT_SECRET,
    }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    // Only invalid_grant means the athlete's tokens are dead; wrong app keys also answer 401.
    const Err = data.error === "invalid_grant" ? WahooAuthError : Error;
    throw new Err(`Wahoo token request failed: ${data.error_description || data.error || `HTTP ${res.status}`}`);
  }
  return data;
}

const expiryOf = (data, now) => Math.floor(now / 1000) + (Number(data.expires_in) || 7200);

/** Finishes connecting: tokens, plus Wahoo's own id for the athlete (webhooks name only that). */
async function exchangeCode(userId, code) {
  const data = await postToken({ grant_type: "authorization_code", code, redirect_uri: process.env.WAHOO_REDIRECT_URI });
  const me = await send(data.access_token, "GET", "/v1/user");
  const wahooUserId = me.json && me.json.id;
  if (!me.ok || !wahooUserId) throw new Error(`Wahoo did not say whose account this is (HTTP ${me.status})`);
  const before = await dbGet(`SELECT wahoo_user_id FROM wahoo_tokens WHERE user_id = ?`, [userId]);
  // Sessions sent to another Wahoo account aren't ours to change from this one.
  if (before && before.wahoo_user_id !== String(wahooUserId)) await dbRun(`DELETE FROM wahoo_workouts WHERE user_id = ?`, [userId]);
  const now = Date.now();
  await dbRun(
    `INSERT INTO wahoo_tokens (user_id, wahoo_user_id, access_token, refresh_token, expires_at, refreshed_at, lost_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT(user_id) DO UPDATE SET
       wahoo_user_id = excluded.wahoo_user_id, access_token = excluded.access_token, refresh_token = excluded.refresh_token,
       expires_at = excluded.expires_at, refreshed_at = excluded.refreshed_at, lost_at = NULL, connected_at = CURRENT_TIMESTAMP`,
    [userId, String(wahooUserId), encrypt(data.access_token), encrypt(data.refresh_token), expiryOf(data, now), now],
  );
}

const liveRow = (userId) => dbGet(`SELECT * FROM wahoo_tokens WHERE user_id = ? AND lost_at IS NULL`, [userId]);

// One refresh at a time per athlete: two in parallel would each make the other's tokens void.
const refreshing = new Map();

/** A working access token, or null when the athlete isn't connected (any more). */
async function getValidAccessToken(userId, { force = false } = {}) {
  if (refreshing.has(userId)) return refreshing.get(userId);
  const row = await liveRow(userId);
  if (!row) return null;
  if (!force && row.expires_at - REFRESH_MARGIN_SEC > Math.floor(Date.now() / 1000)) return decrypt(row.access_token);
  if (!refreshing.has(userId)) {
    const p = (async () => {
      try {
        const old = decrypt(row.refresh_token);
        const data = await postToken({ grant_type: "refresh_token", refresh_token: old });
        const now = Date.now();
        await dbRun(`UPDATE wahoo_tokens SET access_token = ?, refresh_token = ?, expires_at = ?, refreshed_at = ? WHERE user_id = ?`, [
          encrypt(data.access_token),
          encrypt(data.refresh_token || old),
          expiryOf(data, now),
          now,
          userId,
        ]);
        return data.access_token;
      } catch (e) {
        if (!(e instanceof WahooAuthError)) throw e;
        await dbRun(`UPDATE wahoo_tokens SET lost_at = ? WHERE user_id = ? AND lost_at IS NULL`, [Date.now(), userId]);
        console.warn(`[Wahoo] user ${userId} is no longer connected: ${e.message}`);
        return null;
      }
    })().finally(() => refreshing.delete(userId));
    refreshing.set(userId, p);
  }
  return refreshing.get(userId);
}

async function isConnected(userId) {
  return !!(await liveRow(userId).catch(() => null));
}

/** For the app: whether to show Wahoo, and whether it's connected. */
async function connectionStatus(user) {
  return { available: isAvailableTo(user), connected: await isConnected(user.id) };
}

// ---------------------------------------------------------------------------
// API requests. Wahoo counts them for the whole app (production: 200 per 5 minutes,
// 1000 an hour, 5000 a day), so these limits are shared by all athletes. Token requests and
// file downloads don't count.
// ---------------------------------------------------------------------------

const LIMITS = [
  { ms: 5 * 60 * 1000, max: 180 },
  { ms: 3600 * 1000, max: 950 },
  { ms: DAY_MS, max: 4800 },
];
let requestTimes = [];
let pausedUntil = 0;

class WahooRateLimitError extends Error {
  constructor(retryAfterMs) {
    super("Wahoo rate limit reached");
    this.retryAfterMs = Math.max(1000, retryAfterMs);
  }
}

function takeSlot(now = Date.now()) {
  if (pausedUntil > now) throw new WahooRateLimitError(pausedUntil - now);
  requestTimes = requestTimes.filter((t) => t > now - DAY_MS);
  for (const { ms, max } of LIMITS) {
    const recent = requestTimes.filter((t) => t > now - ms);
    if (recent.length >= max) throw new WahooRateLimitError(recent[0] + ms - now);
  }
  requestTimes.push(now);
}

async function send(accessToken, method, pathname, form) {
  takeSlot();
  const headers = { Authorization: `Bearer ${accessToken}`, Accept: "application/json" };
  if (form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  const res = await fetch(`${WAHOO_BASE}${pathname}`, {
    signal: AbortSignal.timeout(20000),
    method,
    headers,
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  if (res.status === 429) {
    const seconds = Number(res.headers.get("retry-after")) || Number(res.headers.get("x-ratelimit-reset"));
    const ms = seconds > 0 && seconds <= 86400 ? seconds * 1000 : LIMITS[0].ms;
    pausedUntil = Date.now() + ms;
    throw new WahooRateLimitError(ms);
  }
  const text = await res.text().catch(() => "");
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_) {}
  return { status: res.status, ok: res.ok, json, text };
}

/** A request for this athlete. Throws WahooAuthError when they aren't connected (any more). */
async function apiRequest(userId, method, pathname, form) {
  let token = await getValidAccessToken(userId);
  if (!token) throw new WahooAuthError("Wahoo is not connected.");
  let r = await send(token, method, pathname, form);
  if (r.status === 401) {
    // Ended early: a new token works, or tells us the athlete took the access away.
    token = await getValidAccessToken(userId, { force: true });
    if (!token) throw new WahooAuthError("Wahoo is not connected.");
    r = await send(token, method, pathname, form);
  }
  return r;
}

/** Only Wahoo's own servers: the address comes from a message. */
function isWahooFileUrl(url) {
  try {
    const u = new URL(url);
    if (process.env.WAHOO_BASE && u.origin === new URL(WAHOO_BASE).origin) return true;
    return u.protocol === "https:" && /(^|\.)wahooligan\.com$/i.test(u.hostname);
  } catch (_) {
    return false;
  }
}

const MAX_FILE_BYTES = 30 * 1024 * 1024;

/** The FIT file of a workout as a Buffer. */
async function downloadFile(url) {
  if (!isWahooFileUrl(url)) throw new Error("not a Wahoo file address");
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: "error" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get("content-length")) > MAX_FILE_BYTES) throw new Error("file is too large");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_FILE_BYTES) throw new Error("file is too large");
  return buf;
}

// ---------------------------------------------------------------------------
// Ending a connection
// ---------------------------------------------------------------------------

/**
 * Ends the connection at Wahoo (best effort: the athlete wants out, so an unreachable Wahoo
 * doesn't keep them in) and deletes the tokens and everything that came from Wahoo. Wahoo itself
 * clears the upcoming sessions and plans rooka put there.
 */
async function disconnect(userId) {
  if (await liveRow(userId)) {
    await apiRequest(userId, "DELETE", "/v1/permissions")
      .then((r) => !r.ok && console.error(`[Wahoo] ending access for user ${userId}: HTTP ${r.status}`))
      .catch((e) => console.error(`[Wahoo] ending access for user ${userId} failed:`, e.message));
  }
  const row = await dbGet(`SELECT 1 AS ok FROM wahoo_tokens WHERE user_id = ?`, [userId]);
  await dbRun(`DELETE FROM wahoo_tokens WHERE user_id = ?`, [userId]);
  await dbRun(`DELETE FROM wahoo_workouts WHERE user_id = ?`, [userId]);
  if (row) return require("./wahooIngest").removeWahooData(userId);
  return { removed: 0, cleaned: 0 };
}

/** Nightly: keeps idle athletes connected, and clears up after connections Wahoo ended. */
async function runDailyUpkeep(now = Date.now()) {
  const out = { renewed: 0, cleared: 0 };
  for (const { user_id: userId } of await dbAll(`SELECT user_id FROM wahoo_tokens WHERE lost_at < ?`, [now - LOST_GRACE_MS])) {
    await disconnect(userId);
    out.cleared++;
  }
  if (!isConfigured()) return out;
  const idle = await dbAll(`SELECT user_id FROM wahoo_tokens WHERE lost_at IS NULL AND COALESCE(refreshed_at, 0) < ?`, [now - IDLE_REFRESH_MS]);
  for (const { user_id: userId } of idle) {
    try {
      // The new token counts once it's used.
      const token = await getValidAccessToken(userId, { force: true });
      if (token && (await send(token, "GET", "/v1/user")).ok) out.renewed++;
    } catch (e) {
      if (e instanceof WahooRateLimitError) break;
      console.error(`[Wahoo] renewing user ${userId} failed:`, e.message);
    }
  }
  return out;
}

module.exports = {
  SCOPES,
  WahooAuthError,
  WahooRateLimitError,
  isConfigured,
  isAvailableTo,
  isConnected,
  connectionStatus,
  authorizeUrl,
  verifyState,
  exchangeCode,
  getValidAccessToken,
  apiRequest,
  downloadFile,
  disconnect,
  runDailyUpkeep,
  // for tests
  _isWahooFileUrl: isWahooFileUrl,
  _takeSlot: takeSlot,
  _resetLimits: () => {
    requestTimes = [];
    pausedUntil = 0;
  },
};
