// Strava is off (22 Dec 2026): nothing is fetched, connected or stored any more, and an athlete's
// Strava data can be removed without touching what their watch or they themselves brought in.
// Also covers scripts/stop-strava.js on a throwaway database.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-strava-stop-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test";
delete process.env.STRAVA_ENABLED;
delete process.env.STRAVA_SUBSCRIPTION_ID;

const stub = (request, exports) => {
  const id = require.resolve(request);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
stub("./services/auth", {
  authenticateToken: (req, res, next) => {
    req.user = JSON.parse(req.headers["x-test-user"] || "{}");
    next();
  },
  revokeTokens: async () => {},
});
stub("./services/pushNotificationService", { sendPushToUser: async () => {} });

const calls = [];
let down = false; // Strava unreachable
const revoked = new Set(); // refresh tokens Strava no longer accepts
const realFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (!u.includes("strava.com")) return realFetch(url, opts);
  calls.push(u);
  if (down) throw new Error("connect ETIMEDOUT");
  if (u.endsWith("/oauth/token")) {
    const token = JSON.parse(opts.body).refresh_token;
    return revoked.has(token)
      ? new Response(JSON.stringify({ message: "Bad Request", errors: [{ resource: "RefreshToken", field: "refresh_token", code: "invalid" }] }), { status: 400 })
      : new Response(JSON.stringify({ access_token: `access-${token}`, refresh_token: token }), { status: 200 });
  }
  return new Response("{}", { status: 200 });
};

const db = require("./services/db");
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, rows) => (e ? rej(e) : res(rows))));
const get = async (sql, p) => (await all(sql, p))[0];
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const day = (daysAgo) => new Date(Date.now() - daysAgo * 24 * 3600 * 1000).toISOString();

(async () => {
  await new Promise((r) => db.serialize(r));
  await settle();
  for (const col of ["average_watts REAL", "max_heartrate REAL", "polyline TEXT"]) {
    await run(`ALTER TABLE activities ADD COLUMN ${col}`).catch(() => {});
  }
  const { removeStravaData } = require("./services/stravaRemoval");

  const add = (id, user, name, cols = {}) => {
    const row = { id, user_id: user, name, sport_type: "Run", distance_km: 10, moving_time_min: 50, average_heartrate: 140, start_date: day(1), rooka_score: 50, tss: 77, laps_json: "[]", sets_json: "[]", ...cols };
    return run(`INSERT INTO activities (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`, Object.values(row));
  };
  const act = (id) => get(`SELECT * FROM activities WHERE id = ?`, [id]);
  const connect = async (id) => {
    await run(`UPDATE users SET strava_refresh_token = ? WHERE id = ?`, [`r${id}`, id]);
    await run(`INSERT INTO strava_tokens (user_id, access_token, refresh_token, expires_at, strava_id) VALUES (?, 'a', ?, 0, ?)`, [id, `r${id}`, `70${id}`]);
  };
  const tokens = async (id) =>
    Boolean((await get(`SELECT strava_refresh_token AS t FROM users WHERE id = ?`, [id])).t) || (await all(`SELECT 1 FROM strava_tokens WHERE user_id = ?`, [id])).length > 0;

  const app = express();
  app.use(express.json());
  for (const r of ["integrations", "activities"]) app.use("/", require(`./routes/${r}`));
  const server = app.listen(0);
  const as = (id) => async (method, p, body) => {
    const res = await realFetch(`http://127.0.0.1:${server.address().port}${p}`, {
      method,
      headers: { "content-type": "application/json", "x-test-user": JSON.stringify({ id, username: `u${id}` }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text.startsWith("{") ? JSON.parse(text) : text };
  };

  // --- 1. What is removed, kept and restored
  await run(`INSERT INTO users (id, username, language, rooka_start_date, total_rooka) VALUES (1, 'Ana Silva', 'pt', '2020-01-01', 900), (2, 'Friend', 'en', '2020-01-01', 0)`);
  await run(`INSERT INTO athlete_metrics (user_id, metric, value) VALUES (1, 'strava_share_settings', '{}'), (1, 'ftp', '250')`);
  const extras = { laps_json: '[{"lap_index":1}]', polyline: "abc", average_watts: 200, max_heartrate: 180, sets_json: '[{"name":"5k","is_milestone":true}]' };
  await add(11, 1, "Strava only", { strava_activity_id: "9011", ...extras });
  await add(12, 1, "Strava title", { strava_activity_id: "9012", garmin_activity_id: "g12", sport_type: "TrailRun", ...extras });
  await add(13, 1, "Garmin only", { garmin_activity_id: "g13", ...extras });
  await add(-14, 1, "Strava title", { strava_activity_id: "9014", sets_json: '[{"exercise":"Squat","reps":5}]' });
  await add(-15, 1, "My tempo run", { linked_activity_id: 16, linked_activity_name: "Strava half", ...extras });
  await add(16, 1, "Strava half", { strava_activity_id: "9016", is_hidden: 1, rooka_score: 0, linked_activity_id: -15 });
  await add(17, 1, "Strava in front", { strava_activity_id: "9017" });
  await add(18, 1, "Garmin behind it", { garmin_activity_id: "g18", is_hidden: 1, rooka_score: 0, linked_activity_id: 17 });
  await add(1700000000001, 1, "Apple run", { strava_activity_id: "1700000000001", healthkit_workout_id: "h1", ...extras });
  await add(21, 2, "Friend's Strava run", { strava_activity_id: "9021" });
  await run(`INSERT INTO kudos (activity_id, user_id) VALUES (11, 2), (13, 2)`);
  await run(`INSERT INTO activity_comments (activity_id, user_id, comment) VALUES ('11', 2, 'nice'), ('13', 2, 'nice')`);
  await run(
    `INSERT INTO benchmark_tests (user_id, sport_type, test_name, metrics_json, coach_notes, completed_at, activity_id)
     VALUES (1, 'Run', 'on Strava', '{}', NULL, ?, 11), (1, 'Run', 'typed in', '{}', 'Manually logged benchmark baseline', ?, 11), (1, 'Run', 'on Garmin', '{}', NULL, ?, 13)`,
    [day(1), day(1), day(1)],
  );

  const garminBefore = await act(13);
  const done = await removeStravaData(1);
  await settle();
  assert.deepStrictEqual(done, { removed: 3, cleaned: 3, restored: 1, tests: 1 });
  assert.deepStrictEqual((await all(`SELECT id FROM activities WHERE user_id = 1 ORDER BY id`)).map((r) => r.id), [-15, -14, 12, 13, 18, 1700000000001]);
  assert.deepStrictEqual(await act(13), garminBefore, "a Garmin workout isn't touched");
  const both = await act(12);
  assert.deepStrictEqual(
    [both.strava_activity_id, both.garmin_activity_id, both.name, both.laps_json, both.polyline, both.average_watts, both.max_heartrate, both.sets_json, both.distance_km, both.moving_time_min],
    [null, "g12", "Trail Run", "[]", null, null, null, "[]", 10, 50],
    "Garmin and Strava: the workout stays, Strava's parts go",
  );
  assert.ok(both.rooka_score > 0);
  const manual = await act(-14);
  assert.deepStrictEqual([manual.name, manual.strava_activity_id, manual.sets_json], ["Run", null, '[{"exercise":"Squat","reps":5}]'], "a logged workout keeps its sets");
  const linked = await act(-15);
  assert.deepStrictEqual([linked.name, linked.linked_activity_id, linked.linked_activity_name, linked.polyline], ["My tempo run", null, null, null], "linked by hand: own title, no Strava numbers");
  const back = await act(18);
  assert.deepStrictEqual([back.is_hidden, back.linked_activity_id], [0, null], "a hidden Garmin workout comes back");
  assert.ok(back.rooka_score > 0);
  const apple = await act(1700000000001);
  assert.deepStrictEqual([apple.name, apple.strava_activity_id, apple.polyline], ["Apple run", null, "abc"], "never came from Strava: only the wrong id goes");
  assert.deepStrictEqual((await all(`SELECT activity_id FROM kudos`)).map((r) => r.activity_id), [13]);
  assert.deepStrictEqual((await all(`SELECT activity_id FROM activity_comments`)).map((r) => r.activity_id), ["13"]);
  assert.deepStrictEqual((await all(`SELECT test_name FROM benchmark_tests ORDER BY id`)).map((r) => r.test_name), ["typed in", "on Garmin"]);
  assert.deepStrictEqual((await all(`SELECT metric FROM athlete_metrics WHERE user_id = 1`)).map((r) => r.metric), ["ftp"]);
  const sum = (await get(`SELECT SUM(rooka_score) AS s FROM activities WHERE user_id = 1 AND COALESCE(is_hidden, 0) = 0`)).s;
  assert.ok(Math.abs((await get(`SELECT total_rooka AS t FROM users WHERE id = 1`)).t - sum) < 0.2, "the points total follows");
  assert.ok(await act(21), "another athlete's workouts stay");
  const rowsAfter = await all(`SELECT * FROM activities WHERE user_id = 1`);
  assert.deepStrictEqual(await removeStravaData(1), { removed: 0, cleaned: 0, restored: 0, tests: 0 });
  assert.deepStrictEqual(await all(`SELECT * FROM activities WHERE user_id = 1`), rowsAfter, "running it again changes nothing");
  console.log("✅ Removal: Strava's data goes, the athlete's own and their watch's stay");

  // --- 2. Strava is off
  await connect(2);
  calls.length = 0;
  for (const [p, body] of [["/api/sync-strava"], ["/api/user/settings/strava-exchange", { code: "c" }], ["/api/user/settings/strava", { stravaRefreshToken: "x" }]]) {
    const r = await as(2)("POST", p, body);
    assert.strictEqual(r.status, 410, p);
    assert.strictEqual(r.body.error, "rooka no longer works with Strava.");
  }
  assert.strictEqual((await as(2)("GET", "/api/activity/21")).status, 200);
  const hook = (body) => as(0)("POST", "/webhook/strava", body);
  assert.strictEqual((await hook({ aspect_type: "create", object_type: "activity", object_id: 5, owner_id: 702 })).status, 200);
  assert.strictEqual((await hook({ aspect_type: "update", object_type: "activity", object_id: 9021, owner_id: 702, updates: { title: "New" } })).status, 200);
  await settle();
  assert.deepStrictEqual(calls, [], "Strava isn't asked for anything");
  assert.strictEqual((await act(21)).name, "Friend's Strava run");
  console.log("✅ Off: no connecting, syncing, details or webhook imports");

  // --- 3. Disconnecting removes the data, also when the athlete does it on strava.com
  const bye = { aspect_type: "update", object_type: "athlete", object_id: 702, owner_id: 702, updates: { authorized: "false" } };
  await hook(bye);
  await settle();
  assert.ok((await tokens(2)) && (await act(21)), "a made-up deauthorization does nothing");
  revoked.add("r2");
  await hook(bye);
  await settle();
  assert.ok(!(await tokens(2)) && !(await act(21)), "a real one removes tokens and data");
  revoked.clear();
  await connect(2);
  await add(22, 2, "Again", { strava_activity_id: "9022" });
  down = true;
  assert.strictEqual((await as(2)("POST", "/api/user/disconnect/strava")).status, 200);
  down = false;
  assert.ok(!(await tokens(2)) && !(await act(22)), "disconnecting works while Strava is down");
  console.log("✅ Disconnecting removes the Strava data");

  // --- 4. The one-time script
  const { stopStrava, stoppedMessage, correctionMessage } = require("./scripts/stop-strava");
  const { NOTICE_MARKER } = require("./scripts/announce-strava-limit");
  await run(`INSERT INTO users (id, username, language, app_platform, is_test_account, deleted_at) VALUES
    (31, 'Jeroen Bakker', 'nl', 'android', 0, NULL), (32, 'Lena Vogt', 'de', 'ios', 0, NULL), (33, 'TestBot', 'en', 'ios', 1, NULL),
    (34, 'Gone', 'en', 'ios', 0, '2026-01-01'), (35, 'Leftover', 'fr', 'ios', 0, NULL), (36, 'Told Wrong', 'en', 'android', 0, NULL), (37, 'Told Right', 'en', 'ios', 0, NULL)`);
  for (const id of [31, 32, 33, 34]) await connect(id);
  await run(`INSERT INTO garmin_tokens (user_id, garmin_user_id, access_token, refresh_token, expires_at) VALUES (32, 'g32', 'a', 'r', 9999999999)`);
  for (const id of [31, 32, 33, 34, 35]) await add(id * 10, id, "Strava run", { strava_activity_id: `9${id}` });
  await add(321, 32, "Garmin run", { garmin_activity_id: "g321" });
  await run(`INSERT INTO chat_history (user_id, role, content, payload_json) VALUES (36, 'coach', 'connect Garmin, Health Connect or Suunto', ?), (37, 'coach', 'connect Garmin, Apple Health or Suunto', ?)`, [NOTICE_MARKER, NOTICE_MARKER]);

  const dump = async () => JSON.stringify([await all(`SELECT * FROM activities`), await all(`SELECT * FROM users`), await all(`SELECT * FROM strava_tokens`), await all(`SELECT * FROM chat_history`)]);
  const pushes = [];
  let snapshots = 0;
  let out = [];
  const options = { pushFn: async (id, m) => pushes.push([id, m.title]), snapshotFn: async () => ({ filename: `s${++snapshots}.db` }), log: (l) => out.push(l) };

  const before = await dump();
  calls.length = 0;
  const preview = await stopStrava(options);
  assert.strictEqual(await dump(), before, "the preview changes nothing");
  assert.deepStrictEqual([calls.length, pushes.length, snapshots], [0, 0, 0]);
  assert.deepStrictEqual([preview.accounts, preview.removed, preview.messages, preview.corrections], [5, 5, 3, 1]);
  assert.ok(out.join("\n").includes("PREVIEW"));

  out = [];
  revoked.add("r34");
  const applied = await stopStrava({ ...options, apply: true });
  await settle();
  assert.deepStrictEqual([applied.disconnected, applied.removed, applied.messages, applied.corrections, applied.failed, snapshots], [4, 5, 3, 1, [], 1]);
  assert.strictEqual(calls.filter((u) => u.endsWith("/oauth/deauthorize")).length, 3, "one had already revoked it");
  assert.strictEqual((await get(`SELECT COUNT(*) AS n FROM activities WHERE strava_activity_id IS NOT NULL`)).n, 0);
  assert.strictEqual((await get(`SELECT COUNT(*) AS n FROM strava_tokens`)).n, 0);
  assert.ok(await act(321));
  assert.deepStrictEqual(pushes.map((p) => p[0]), [31, 32, 35, 36], "not the test or the deleted account");
  const chat = async (id) => (await get(`SELECT content FROM chat_history WHERE user_id = ? AND role = 'coach' ORDER BY id DESC LIMIT 1`, [id])).content;
  assert.ok(/Garmin of Suunto|Garmin.*Suunto/.test(await chat(31)) && !/Health/.test(await chat(31)), "Android: no Apple Health, no Health Connect");
  assert.ok(/Garmin/.test(await chat(32)) && !/Suunto/.test(await chat(32)), "already covered: nothing to do");
  assert.ok(/Apple Health/.test(await chat(35)));
  assert.ok(/doesn't have it yet/.test(await chat(36)));

  const settled = await dump();
  const again = await stopStrava({ ...options, apply: true });
  assert.deepStrictEqual([again.accounts, again.messages, again.corrections, pushes.length, snapshots], [0, 0, 0, 4, 1]);
  assert.strictEqual(await dump(), settled, "a second run finds nothing left");

  // Strava unreachable: the data goes, the tokens stay for the next run, and one message is enough
  await run(`INSERT INTO users (id, username, language, app_platform) VALUES (38, 'Later', 'es', 'ios')`);
  await connect(38);
  await add(380, 38, "Strava run", { strava_activity_id: "938" });
  down = true;
  const partly = await stopStrava({ ...options, apply: true });
  down = false;
  assert.deepStrictEqual([partly.failed, partly.removed, partly.messages, await tokens(38)], [[38], 1, 1, true]);
  const retry = await stopStrava({ ...options, apply: true });
  assert.deepStrictEqual([retry.failed, retry.disconnected, retry.messages, await tokens(38)], [[], 1, 0, false]);
  console.log("✅ Script: previews, disconnects, removes, tells each athlete once, and can be run again");

  // --- 5. Every language, and nothing rooka doesn't have
  for (const language of ["en", "nl", "de", "es", "fr", "pt"]) {
    const phone = { ios: { ios_device: 1 }, android: { android_device: 1 } };
    for (const [name, p] of Object.entries(phone)) {
      const m = stoppedMessage({ username: "Ana Silva", language, ...p });
      const text = [m.title, m.body, m.chat].join("\n");
      assert.ok(m.chat.includes("Ana") && m.chat.includes("Garmin") && m.chat.includes("Suunto"), language);
      assert.strictEqual(m.chat.includes("Apple Health"), name === "ios", `${language} ${name}`);
      assert.ok(!/Health Connect|undefined|Rooka/.test(text), `${language} ${name}`);
    }
    const fix = correctionMessage({ username: "Ana Silva", language });
    assert.ok(fix.chat.includes("Health Connect") && fix.chat.includes("Garmin") && !/Apple Health|undefined|Rooka/.test(fix.chat), language);
  }
  console.log("✅ Messages: six languages, per phone");

  await settle();
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log("\n✅ Strava stop: all checks passed");
  process.exit(0);
})().catch((e) => {
  console.error("❌", e);
  process.exit(1);
});
