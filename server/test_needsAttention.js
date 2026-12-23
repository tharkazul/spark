const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const jwt = require("jsonwebtoken");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-needs-attention-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test-needs-attention-secret";

const db = require("./services/db");
require("./routes/webhooks");
const adminRoutes = require("./routes/admin");
const { computeNeedsAttention } = adminRoutes;

const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));

console.log("🚨 Running Needs Attention triage tests (ROO-3)...\n");

(async () => {
  const now = Date.parse("2026-12-15T10:00:00Z");

  // 1. Pure computeNeedsAttention unit checks
  const unitUsers = [
    {
      id: 1,
      username: "founder",
      role: "admin",
      subscription_tier: "admin",
      created_at: "2026-10-01 08:00:00",
      activities_count: 0,
    },
    {
      id: 2,
      username: "fresh_signup_12h",
      role: "user",
      subscription_tier: "free",
      created_at: "2026-12-14 22:00:00",
      activities_count: 0,
      chat_count: 0,
    },
    {
      id: 3,
      username: "stuck_no_watch_no_workout",
      role: "user",
      subscription_tier: "free",
      language: "nl",
      created_at: "2026-12-12 08:00:00", // 74h old
      activities_count: 0,
      chat_count: 1,
      last_active_at: "2026-12-14 09:00:00",
    },
    {
      id: 4,
      username: "stuck_garmin_zero_workouts",
      role: "user",
      subscription_tier: "rooka_plus",
      language: "en",
      created_at: "2026-12-11 10:00:00", // 96h old
      garmin_connected: 1,
      activities_count: 0,
      chat_count: 2,
      last_active_at: "2026-12-13 10:00:00",
    },
    {
      id: 5,
      username: "healthy_active",
      role: "user",
      subscription_tier: "rooka_plus",
      created_at: "2026-11-20 10:00:00",
      garmin_connected: 1,
      strava_connected: 1,
      activities_count: 14,
      chat_count: 22,
      last_active_at: "2026-12-14 18:00:00",
    },
    {
      id: 6,
      username: "silent_veteran",
      role: "user",
      subscription_tier: "free",
      language: "de",
      created_at: "2026-11-01 10:00:00",
      suunto_connected: 1,
      activities_count: 9,
      chat_count: 5,
      last_active_at: "2026-12-04 10:00:00", // 11 days silent
    },
    {
      id: 7,
      username: "test_stuck",
      role: "user",
      subscription_tier: "free",
      is_test_account: 1,
      created_at: "2026-12-10 10:00:00",
      activities_count: 0,
    },
  ];

  const unitOom = [
    // Day 1 hit for user 2 -> ignored (still Day 1)
    { user_id: 2, day: "2026-12-14", created_at: "2026-12-14 23:00:00" },
    // Day 2+ hits for user 3 -> counted (2 hits, latest on Day 4)
    { user_id: 3, day: "2026-12-13", created_at: "2026-12-13 15:00:00" },
    { user_id: 3, day: "2026-12-15", created_at: "2026-12-15 08:30:00" },
    // Paid user 4 -> ignored (already rooka_plus)
    { user_id: 4, day: "2026-12-14", created_at: "2026-12-14 12:00:00" },
    // Stale >14d hit for user 6 -> ignored
    { user_id: 6, day: "2026-11-20", created_at: "2026-11-20 12:00:00" },
  ];

  const realTriage = computeNeedsAttention(unitUsers, unitOom, { now, includeTest: false });
  assert.deepStrictEqual(
    realTriage.stuckSignups.map((u) => [u.username, u.reason]),
    [
      ["stuck_no_watch_no_workout", "no_watch_no_workouts"],
      ["stuck_garmin_zero_workouts", "no_workouts"],
    ],
  );
  assert.deepStrictEqual(
    realTriage.silentAthletes.map((u) => [u.username, u.silent_days]),
    [["silent_veteran", 11]],
  );
  assert.strictEqual(realTriage.outOfMessages.length, 1);
  assert.strictEqual(realTriage.outOfMessages[0].username, "stuck_no_watch_no_workout");
  assert.strictEqual(realTriage.outOfMessages[0].hits, 2);
  assert.strictEqual(realTriage.outOfMessages[0].day_number, 4);
  assert.strictEqual(realTriage.counts.uniqueAthletes, 3);

  const withTest = computeNeedsAttention(unitUsers, unitOom, { now, includeTest: true });
  assert.strictEqual(withTest.stuckSignups.length, 3);
  assert.ok(withTest.stuckSignups.some((u) => u.username === "test_stuck" && u.is_test_account === 1));
  console.log("  ✓ computeNeedsAttention classifies stuck signups, silent athletes, and Day-2+ cap hits accurately");

  // 2. HTTP endpoint integration checks
  await new Promise((resolve) => db.serialize(resolve));
  await new Promise((resolve) => setTimeout(resolve, 100));

  await dbRun(`INSERT INTO users (id, username, role, subscription_tier, created_at) VALUES (1, 'admin', 'admin', 'admin', datetime('now', '-60 days'))`);
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier, language, created_at, last_active_at) VALUES (2, 'stalled_real', 'user', 'free', 'nl', datetime('now', '-4 days'), datetime('now', '-1 day'))`);
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier, created_at, last_active_at, chat_count) VALUES (3, 'silent_real', 'user', 'rooka_plus', datetime('now', '-30 days'), datetime('now', '-10 days'), 8)`);
  await dbRun(`INSERT INTO garmin_tokens (user_id, garmin_user_id, access_token, refresh_token, expires_at) VALUES (3, 'g3', 'a', 'r', 9999999999)`);
  await dbRun(`INSERT INTO activities (user_id, name, sport_type, start_date, moving_time_min, distance_km) VALUES (3, 'Morning Run', 'Run', datetime('now', '-12 days'), 30, 5.0)`);
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier, is_test_account, created_at) VALUES (4, 'stalled_tester', 'user', 'free', 1, datetime('now', '-5 days'))`);
  await dbRun(
    `INSERT INTO app_events (user_id, session_id, name, platform, day, created_at)
     VALUES (2, 'sess1', 'out_of_messages_shown', 'ios', date('now'), datetime('now', '-2 hours'))`,
  );

  const app = express();
  app.use(express.json());
  app.use("/", adminRoutes);
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const tokenFor = (id, username) => jwt.sign({ id, username }, process.env.JWT_SECRET, { expiresIn: "1h" });

  // Non-admin rejected
  const forbiddenRes = await fetch(`${baseUrl}/api/admin/needs-attention`, {
    headers: { Authorization: `Bearer ${tokenFor(2, "stalled_real")}` },
  });
  assert.strictEqual(forbiddenRes.status, 403);

  // Admin default excludes test accounts
  const adminToken = tokenFor(1, "admin");
  const defaultRes = await fetch(`${baseUrl}/api/admin/needs-attention`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.strictEqual(defaultRes.status, 200);
  const defaultBody = await defaultRes.json();
  assert.deepStrictEqual(defaultBody.stuckSignups.map((u) => u.username), ["stalled_real"]);
  assert.deepStrictEqual(defaultBody.silentAthletes.map((u) => u.username), ["silent_real"]);
  assert.deepStrictEqual(defaultBody.outOfMessages.map((u) => u.username), ["stalled_real"]);
  assert.deepStrictEqual(defaultBody.sharedEmails, [], "nobody shares an email address");

  // Admin with includeTest=1 returns test accounts flagged for client toggle
  const allRes = await fetch(`${baseUrl}/api/admin/needs-attention?includeTest=1`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.strictEqual(allRes.status, 200);
  const allBody = await allRes.json();
  assert.strictEqual(allBody.stuckSignups.length, 2);
  assert.ok(allBody.stuckSignups.some((u) => u.username === "stalled_tester" && u.is_test_account === 1));
  // Accounts that share an email address (ROO-45)
  await new Promise((resolve, reject) =>
    db.run(`INSERT INTO users (id, username, email) VALUES (801, 'twin_a', 'twin@example.com'), (802, 'twin_b', ' Twin@Example.com')`, (e) => (e ? reject(e) : resolve())),
  );
  const { sharedEmails } = await (
    await fetch(`${baseUrl}/api/admin/needs-attention`, { headers: { Authorization: `Bearer ${adminToken}` } })
  ).json();
  assert.deepStrictEqual(sharedEmails.map((x) => [x.email, x.accounts.map((a) => a.username)]), [["twin@example.com", ["twin_a", "twin_b"]]]);
  console.log("  ✓ GET /api/admin/needs-attention enforces admin auth and honors includeTest");

  server.close();
  db.close(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log("\n✅ All ROO-3 Needs Attention tests passed!");
  });
})().catch((err) => {
  console.error("❌ Needs Attention test failed:", err);
  process.exit(1);
});
