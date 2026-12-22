const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-strava-announce-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");

const db = require("./services/db");
const {
  runStravaAnnouncement,
  buildMessageForUser,
  NOTICE_MARKER,
  RESOLVED_MARKER,
} = require("./scripts/announce-strava-limit");

const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));
const dbAll = (sql, params = []) =>
  new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));

console.log("📣 Running Strava quota coach announcement script tests...\n");

(async () => {
  await new Promise((resolve) => db.serialize(resolve));
  await new Promise((resolve) => setTimeout(resolve, 120));

  // 1. All 6 languages & platform/connection variants
  for (const lang of ["en", "nl", "de", "es", "fr", "pt"]) {
    const iosNoTracker = buildMessageForUser({ username: "Ana Silva", language: lang, ios_device: 1 });
    assert.strictEqual(iosNoTracker.lang, lang);
    assert.ok(iosNoTracker.chat.includes("Ana"));
    assert.ok(iosNoTracker.chat.includes("Apple Health"));
    assert.ok(!iosNoTracker.chat.includes("Health Connect"));

    const androidNoTracker = buildMessageForUser({ username: "Steve Daels", language: lang, android_device: 1 });
    assert.ok(androidNoTracker.chat.includes("Garmin") && androidNoTracker.chat.includes("Suunto"));
    assert.ok(!androidNoTracker.chat.includes("Health Connect"), "rooka doesn't have Health Connect yet");
    assert.ok(!androidNoTracker.chat.includes("Apple Health"));

    const garminAlready = buildMessageForUser({ username: "Ola", language: lang, garmin_connected: 1 });
    assert.ok(garminAlready.chat.includes("Garmin"));

    const resolvedMsg = buildMessageForUser({ username: "Ana Silva", language: lang }, { resolved: true });
    assert.ok(resolvedMsg.chat.includes("Strava"));
  }
  console.log("  ✓ Localized messages render cleanly across en, nl, de, es, fr, pt with platform-aware alternatives");

  // 2. Seed database
  // User 1: Admin (excluded from broad broadcast)
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier, language) VALUES (1, 'Rutger', 'admin', 'admin', 'en')`);
  // User 2: Already connected to Strava (excluded!)
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier, language, strava_refresh_token) VALUES (2, 'ConnectedRunner', 'user', 'rooka_plus', 'en', 'tok_123')`);
  // User 3: Dutch athlete without Strava or watch (included!)
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier, language, app_platform) VALUES (3, 'Jeroen Bakker', 'user', 'free', 'nl', 'ios')`);
  // User 4: Portuguese athlete without Strava, already has Garmin connected (included with Garmin reassurance!)
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier, language, app_platform) VALUES (4, 'Sofia Costa', 'user', 'rooka_plus', 'pt', 'android')`);
  await dbRun(`INSERT INTO garmin_tokens (user_id, garmin_user_id, access_token, refresh_token, expires_at) VALUES (4, 'g4', 'a', 'r', 9999999999)`);
  // User 5: Test account without Strava (excluded unless --include-test!)
  await dbRun(`INSERT INTO users (id, username, role, subscription_tier, language, is_test_account) VALUES (5, 'TestBot', 'user', 'free', 'en', 1)`);

  const pushes = [];
  const mockPush = async (userId, payload) => {
    pushes.push({ userId, payload });
    return true;
  };

  // 3. Dry run writes 0 rows and sends 0 pushes
  const dry = await runStravaAnnouncement({ send: false, pushFn: mockPush, quiet: true });
  assert.strictEqual(dry.dryRun, true);
  assert.strictEqual(dry.skippedStravaConnected, 1);
  assert.deepStrictEqual(dry.targeted.map((u) => [u.id, u.language]), [[3, "nl"], [4, "pt"]]);
  assert.strictEqual((await dbAll(`SELECT * FROM chat_history`)).length, 0);
  assert.strictEqual(pushes.length, 0);
  console.log("  ✓ Dry run previews exact non-Strava real athletes and writes nothing");

  // 4. --send writes localized chat messages + sends pushes once (idempotent on repeat!)
  const sent = await runStravaAnnouncement({ send: true, pushFn: mockPush, quiet: true });
  assert.strictEqual(sent.sentCount, 2);
  assert.strictEqual(sent.pushedCount, 2);
  assert.strictEqual(pushes.length, 2);

  const storedChats = await dbAll(`SELECT user_id, content, payload_json FROM chat_history ORDER BY user_id ASC`);
  assert.strictEqual(storedChats.length, 2);
  assert.strictEqual(storedChats[0].user_id, 3);
  assert.ok(storedChats[0].content.includes("Profiel → Koppelingen"));
  assert.strictEqual(storedChats[0].payload_json, NOTICE_MARKER);
  assert.strictEqual(storedChats[1].user_id, 4);
  assert.ok(storedChats[1].content.includes("Garmin"));

  // Second run skips both!
  const repeat = await runStravaAnnouncement({ send: true, pushFn: mockPush, quiet: true });
  assert.strictEqual(repeat.sentCount, 0);
  assert.strictEqual(repeat.skippedAlreadySent, 2);
  console.log("  ✓ --send delivers localized coach notes + pushes and is 100% idempotent on re-run");

  // 5. --resolved follow-up notifies only those who got the notice and still aren't on Strava
  // Suppose user 3 connected Strava meanwhile, while user 4 has not yet:
  await dbRun(`UPDATE users SET strava_refresh_token = 'now_connected' WHERE id = 3`);
  const resolvedRun = await runStravaAnnouncement({ send: true, resolved: true, pushFn: mockPush, quiet: true });
  assert.strictEqual(resolvedRun.sentCount, 1);
  assert.deepStrictEqual(resolvedRun.targeted.map((u) => u.id), [4]);
  const resolvedRows = await dbAll(`SELECT user_id FROM chat_history WHERE payload_json = ?`, [RESOLVED_MARKER]);
  assert.deepStrictEqual(resolvedRows.map((r) => r.user_id), [4]);
  console.log("  ✓ --resolved follow-up notifies remaining non-Strava recipients when quota is approved");

  db.close(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log("\n✅ All Strava announcement script tests passed!");
  });
})().catch((err) => {
  console.error("❌ Strava announcement test failed:", err);
  process.exit(1);
});
