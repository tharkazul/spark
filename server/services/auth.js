const jwt = require("jsonwebtoken");
const db = require("./db");
const { normalizeTimezone, DEFAULT_TIMEZONE } = require("./timezone");

// In-memory cache to throttle last_active_at updates (at most once every 5 minutes per user)
const lastActiveMap = new Map();

db.run(`ALTER TABLE users ADD COLUMN app_platform TEXT`, () => {});
db.run(`ALTER TABLE users ADD COLUMN app_caps TEXT`, () => {});
db.run(`ALTER TABLE users ADD COLUMN app_version TEXT`, () => {});
// Raised to end every session at once (password reset, "log out on all devices", account
// deletion): a token is only accepted while its `tv` matches. Tokens from before this column
// carry no `tv` and count as version 0, so nobody was logged out when it was added.
db.run(`ALTER TABLE users ADD COLUMN token_version INTEGER DEFAULT 0`, () => {});

const TOKEN_LIFETIME = "30d";

/** A login token for `user` (needs id, username and token_version). */
function signToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username, tv: user.token_version || 0 },
    process.env.JWT_SECRET,
    { expiresIn: TOKEN_LIFETIME },
  );
}

/** Ends every session of the athlete; resolves with the new version. */
function revokeTokens(userId) {
  return new Promise((resolve, reject) => {
    db.run(`UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?`, [userId], (err) => {
      if (err) return reject(err);
      db.get(`SELECT token_version FROM users WHERE id = ?`, [userId], (e, row) =>
        e ? reject(e) : resolve(row ? row.token_version : null),
      );
    });
  });
}

function sanitizeAppVersion(raw) {
  const trimmed = String(raw || "").trim().slice(0, 48);
  if (!trimmed || trimmed === "?") return null;
  return /^[0-9][0-9A-Za-z._+\-() ·]*$/.test(trimmed) ? trimmed : null;
}

// The app sends its platform, active build/OTA version, and the features its build has
// (X-App-Platform, X-App-Version, X-App-Caps), so the coach only points athletes at
// screens their app has and /admin always knows which build is running on the phone.
const clientMap = new Map();
function trackClient(userId, req) {
  const platform = String(req.headers["x-app-platform"] || "").toLowerCase().slice(0, 10);
  if (!userId || !["ios", "android"].includes(platform)) return;
  const caps = String(req.headers["x-app-caps"] || "")
    .split(",")
    .map((c) => c.trim().toLowerCase())
    .filter((c) => /^[a-z0-9-]{1,40}$/.test(c))
    .sort()
    .join(",");
  const appVersion = sanitizeAppVersion(req.headers["x-app-version"]);
  const value = `${platform}|${caps}|${appVersion || ""}`;
  if (clientMap.get(userId) === value) return;
  clientMap.set(userId, value);
  db.run(
    `UPDATE users SET app_platform = ?, app_caps = ?, app_version = COALESCE(?, app_version) WHERE id = ?`,
    [platform, caps, appVersion, userId],
    (err) => {
      if (err) console.error("Error updating app client info:", err.message);
    }
  );
}

// The phone's time zone (X-App-Timezone, ROO-10): saved when it changes, so the scheduled jobs
// (morning message, daily reset) know the athlete's clock even when the app isn't open.
function trackTimezone(user, headerZone) {
  if (!user || !headerZone || headerZone === user.timezone) return;
  db.run(`UPDATE users SET timezone = ? WHERE id = ?`, [headerZone, user.id], (err) => {
    if (err) console.error("Error updating timezone:", err.message);
  });
}

function trackUserActivity(userId) {
  if (!userId) return;
  const now = Date.now();
  const lastUpdate = lastActiveMap.get(userId) || 0;
  if (now - lastUpdate > 5 * 60 * 1000) {
    lastActiveMap.set(userId, now);
    db.run(
      `UPDATE users SET last_active_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [userId],
      (err) => {
        if (err) console.error("Error updating last_active_at:", err.message);
      }
    );
  }
}

/**
 * Verifies the bearer token AND re-checks the account behind it on every request.
 *
 * A signed JWT on its own is not proof that the session is still valid: the
 * account may have been deleted (hard or soft) since the token was issued.
 * Previously expiry was ignored and the user row was never looked at, so a
 * deleted account kept full access until its token was manually removed.
 */
function authenticateToken(req, res, next) {
  const authHeader = req.headers["authorization"];
  let token = authHeader && authHeader.split(" ")[1];
  if (!token && req.query.token) token = req.query.token;

  if (token == null || token === "null" || token === "undefined")
    return res.status(401).json({ error: "No token provided", code: "NO_TOKEN" });

  jwt.verify(token, process.env.JWT_SECRET, (err, payload) => {
    if (err) {
      console.error("JWT Verification failed:", err.message);
      const expired = err.name === "TokenExpiredError";
      return res.status(401).json({
        error: expired ? "Session expired" : "Invalid token",
        code: expired ? "TOKEN_EXPIRED" : "TOKEN_INVALID",
      });
    }

    db.get(
      `SELECT id, username, subscription_tier, role, deleted_at, language, timezone, token_version FROM users WHERE id = ?`,
      [payload.id],
      (dbErr, user) => {
        if (dbErr) {
          console.error("Auth user lookup failed:", dbErr.message);
          return res.status(500).json({ error: "Authentication lookup failed" });
        }
        if (!user) {
          return res
            .status(401)
            .json({ error: "Account no longer exists", code: "ACCOUNT_DELETED" });
        }
        if (user.deleted_at) {
          return res
            .status(401)
            .json({ error: "Account has been deleted", code: "ACCOUNT_DELETED" });
        }
        if ((payload.tv || 0) !== (user.token_version || 0)) {
          return res.status(401).json({
            error: "Signed out: your session has ended. Please log in again.",
            code: "TOKEN_REVOKED",
          });
        }

        // Record activity timestamp for active user safeguards
        trackUserActivity(user.id);
        trackClient(user.id, req);
        const headerZone = normalizeTimezone(req.headers["x-app-timezone"]);
        trackTimezone(user, headerZone);

        // Trust the database for identity, not the (possibly stale) token payload.
        req.user = {
          id: user.id,
          username: user.username,
          subscription_tier: user.subscription_tier || "free",
          role: user.role || "user",
          // Request-scoped language: the app's current UI language wins over the saved one.
          language: req.headers["x-app-language"] || user.language || "en",
          // Request-scoped time zone: the phone's current one wins over the saved one.
          timezone: headerZone || normalizeTimezone(user.timezone) || DEFAULT_TIMEZONE,
        };
        next();
      },
    );
  });
}

module.exports = {
  authenticateToken,
  signToken,
  revokeTokens,
  trackUserActivity,
  trackClient,
  trackTimezone,
  sanitizeAppVersion,
};
