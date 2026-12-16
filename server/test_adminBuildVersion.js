const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const jwt = require("jsonwebtoken");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-admin-build-version-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test-build-version-secret";

const db = require("./services/db");
require("./routes/webhooks");
const { authenticateToken, sanitizeAppVersion } = require("./services/auth");
const adminRoutes = require("./routes/admin");

const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));
const dbGet = (sql, params = []) =>
  new Promise((resolve, reject) => db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));

console.log("📱 Running admin active build version tests (ROO-27)...\n");

(async () => {
  await new Promise((resolve) => db.serialize(resolve));
  await new Promise((resolve) => setTimeout(resolve, 150));

  // 1. Unit checks for sanitizeAppVersion
  assert.strictEqual(sanitizeAppVersion("1.1.1 (36)"), "1.1.1 (36)");
  assert.strictEqual(sanitizeAppVersion("1.1.1 (36) · a1b2c3d"), "1.1.1 (36) · a1b2c3d");
  assert.strictEqual(sanitizeAppVersion("  1.2.0-rc.1 (40)  "), "1.2.0-rc.1 (40)");
  assert.strictEqual(sanitizeAppVersion("?"), null);
  assert.strictEqual(sanitizeAppVersion(""), null);
  assert.strictEqual(sanitizeAppVersion("<script>alert(1)</script>"), null);
  console.log("  ✓ sanitizeAppVersion accepts native + OTA build labels and rejects unsafe values");

  // 2. Seed users
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier) VALUES (1, 'founder', 'admin', 'admin')`);
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier) VALUES (2, 'ota_athlete', 'user', 'rooka_plus')`);
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier) VALUES (3, 'legacy_events_only', 'user', 'free')`);
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier) VALUES (4, 'no_version_yet', 'user', 'free')`);

  // Seed app_events for user 3 (has not updated to X-App-Version header yet, has OTA update_id in app_events)
  await dbRun(
    `INSERT INTO app_events (user_id, session_id, name, platform, app_version, update_id, day)
     VALUES (3, 's1', 'app_opened', 'ios', '1.1.0 (34)', NULL, '2026-12-10')`
  );
  await dbRun(
    `INSERT INTO app_events (user_id, session_id, name, platform, app_version, update_id, day)
     VALUES (3, 's2', 'app_opened', 'ios', '1.1.1 (35)', '7f8e9d0a-1111-2222-3333-444455556666', '2026-12-14')`
  );

  const app = express();
  app.use(express.json());
  app.get("/api/ping", authenticateToken, (req, res) => res.json({ ok: true }));
  app.use("/", adminRoutes);
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const tokenFor = (id, username) => jwt.sign({ id, username }, process.env.JWT_SECRET, { expiresIn: "1h" });

  // 3. Athlete 2 calls an authenticated endpoint with X-App-Platform + X-App-Version (usage stats off: 0 app_events)
  const athlete2Token = tokenFor(2, "ota_athlete");
  const pingRes = await fetch(`${baseUrl}/api/ping`, {
    headers: {
      Authorization: `Bearer ${athlete2Token}`,
      "X-App-Platform": "android",
      "X-App-Caps": "health-connect,home-town",
      "X-App-Version": "1.1.1 (36) · f4a9c12",
    },
  });
  assert.strictEqual(pingRes.status, 200);
  await new Promise((resolve) => setTimeout(resolve, 60));

  const row2 = await dbGet(`SELECT app_platform, app_version FROM users WHERE id = 2`);
  assert.strictEqual(row2.app_platform, "android");
  assert.strictEqual(row2.app_version, "1.1.1 (36) · f4a9c12");

  // Calling again without X-App-Version does not erase the known build version
  await fetch(`${baseUrl}/api/ping`, {
    headers: {
      Authorization: `Bearer ${athlete2Token}`,
      "X-App-Platform": "android",
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.strictEqual((await dbGet(`SELECT app_version FROM users WHERE id = 2`)).app_version, "1.1.1 (36) · f4a9c12");
  console.log("  ✓ trackClient persists X-App-Version on users and preserves it when omitted");

  // 4. GET /api/admin/usage returns both header-tracked and app_events-backfilled build versions
  const adminToken = tokenFor(1, "founder");
  const usageRes = await fetch(`${baseUrl}/api/admin/usage`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.strictEqual(usageRes.status, 200);
  const usageRows = await usageRes.json();
  const byId = new Map(usageRows.map((u) => [u.id, u]));

  assert.strictEqual(byId.get(2).app_version, "1.1.1 (36) · f4a9c12");
  assert.strictEqual(byId.get(2).android_device, 1);
  assert.strictEqual(byId.get(3).app_version, "1.1.1 (35) · 7f8e9d0");
  assert.strictEqual(byId.get(3).ios_device, 1);
  assert.strictEqual(byId.get(4).app_version, null);
  console.log("  ✓ GET /api/admin/usage exposes active build version with app_events fallback");

  // 5. GET /api/admin/user/:id/detail surfaces the build under devices even with 0 app_events
  const detailRes = await fetch(`${baseUrl}/api/admin/user/2/detail`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.strictEqual(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.strictEqual(detail.devices.length, 1);
  assert.strictEqual(detail.devices[0].platform, "android");
  assert.strictEqual(detail.devices[0].app_version, "1.1.1 (36) · f4a9c12");
  console.log("  ✓ GET /api/admin/user/:id/detail includes active phone build when usage stats are off");

  server.close();
  db.close(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log("\n✅ All ROO-27 tests passed!");
  });
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
