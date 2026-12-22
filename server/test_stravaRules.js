// Strava's API Policy in rooka: an athlete's Strava data is shown to that athlete only (§2.3),
// nothing is written to Strava unless the athlete switched it on, and Strava is asked for
// activities only on connecting or on the Sync button, never on a timer or a screen refresh.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-strava-rules-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test";
process.env.STRAVA_ENABLED = "1"; // off by default; these are the rules for when it is on

const stub = (request, exports) => {
  const id = require.resolve(request);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
stub("./services/auth", {
  authenticateToken: (req, res, next) => {
    req.user = JSON.parse(req.headers["x-test-user"] || "{}");
    next();
  },
});
stub("./services/pushNotificationService", { sendPushToUser: async () => {} });

// Strava answers from here; requests to the test's own server go out for real.
const DAY = 24 * 3600 * 1000;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * DAY).toISOString().replace(/\.\d+Z$/, "Z");
const stravaCalls = [];
let stravaActivities = [];
const realFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (!u.includes("strava.com")) return realFetch(url, opts);
  stravaCalls.push({ method: opts.method || "GET", url: u, body: opts.body });
  const json = (b) => new Response(JSON.stringify(b), { status: 200 });
  if (u.endsWith("/oauth/token")) return json({ access_token: "a", refresh_token: "r", expires_at: 1, athlete: { id: 77 } });
  if (u.includes("/athlete/activities")) return json(stravaActivities);
  return json({ id: 1, laps: [], best_efforts: [] });
};
const listCalls = () => stravaCalls.filter((c) => c.url.includes("/athlete/activities"));
const writes = () => stravaCalls.filter((c) => c.method === "PUT");

const db = require("./services/db");
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await new Promise((r) => db.serialize(r));
  await settle();
  for (const col of ["average_watts REAL", "max_heartrate REAL", "polyline TEXT"]) {
    await run(`ALTER TABLE activities ADD COLUMN ${col}`).catch(() => {});
  }

  const app = express();
  app.use(express.json());
  for (const r of ["social", "activities", "integrations"]) app.use("/", require(`./routes/${r}`));
  const server = app.listen(0);
  const as = (id) => async (method, p, body) => {
    const res = await realFetch(`http://127.0.0.1:${server.address().port}${p}`, {
      method,
      headers: { "content-type": "application/json", "x-test-user": JSON.stringify({ id, username: `u${id}` }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  const me = as(1);
  const friend = as(2);

  await run(`INSERT INTO users (id, username, subscription_tier) VALUES (1, 'me', 'free'), (2, 'friend', 'free'), (3, 'paid', 'rooka_plus')`);
  await run(`INSERT INTO connections (user_id, friend_id, status) VALUES (1, 2, 'accepted'), (2, 1, 'accepted')`);
  const add = (id, user, name, cols = {}) => {
    const row = { id, user_id: user, name, sport_type: "Run", distance_km: 10, moving_time_min: 50, start_date: iso(1), rooka_score: 50, tss: 50, laps_json: "[]", sets_json: "[]", ...cols };
    return run(`INSERT INTO activities (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`, Object.values(row));
  };
  await add(201, 2, "Strava only", { strava_activity_id: "9001" });
  await add(202, 2, "Garmin only", { garmin_activity_id: "g1", garmin_device: "Forerunner 965", rooka_score: 30 });
  await add(203, 2, "Strava and Garmin", { strava_activity_id: "9003", garmin_activity_id: "g3" });
  await add(204, 2, "Logged, linked to Strava", { linked_activity_id: 205 });
  await add(205, 2, "Hidden Strava half", { strava_activity_id: "9005", is_hidden: 1, rooka_score: 0, linked_activity_id: 204 });
  await add(206, 1, "My Strava run", { strava_activity_id: "9006" });
  const ids = (rows) => rows.map((r) => r.id).sort();

  // Shown to the athlete only
  assert.deepStrictEqual(ids((await me("GET", "/api/social/feed")).body.activities), [202, 206], "a friend's feed has no Strava data");
  assert.deepStrictEqual(ids((await friend("GET", "/api/social/feed")).body.activities), [201, 202, 203, 204], "the athlete still sees their own");
  for (const id of [201, 203, 204, 9001]) {
    assert.strictEqual((await me("GET", `/api/activity/${id}`)).status, 404, `activity ${id} can't be opened by a friend`);
  }
  assert.strictEqual((await me("GET", "/api/activity/202")).status, 200);
  for (const id of [201, 203, 204]) {
    assert.strictEqual((await me("POST", "/api/social/kudos", { activityId: id })).status, 403, `activity ${id} can't be sparked`);
  }
  assert.strictEqual((await me("POST", "/api/social/kudos", { activityId: 202 })).status, 200);
  console.log("✅ Feed, detail and sparks: a friend's Strava workouts stay out");

  const board = (await me("GET", "/api/social/leaderboard")).body;
  const score = Object.fromEntries(board.leaderboard.map((r) => [r.username, [r.total_rooka_score, r.total_activities]]));
  assert.deepStrictEqual(score, { friend: [30, 1], me: [0, 0] }, "Strava workouts count for no one");
  assert.strictEqual(board.strava_excluded, true, "the athlete is told their own were left out");
  assert.deepStrictEqual(ids(board.topActivities), [202]);
  await run(`UPDATE activities SET start_date = ? WHERE id = 206`, [iso(20)]);
  assert.strictEqual((await me("GET", "/api/social/leaderboard")).body.strava_excluded, false, "nothing of this week was left out");
  console.log("✅ Leaderboard: the same ranking for everyone, without Strava");

  const seen = (await me("GET", "/api/social/profile/2")).body;
  assert.deepStrictEqual(ids(seen.activities), [202]);
  assert.ok(Math.max(...seen.trends.atl) < Math.max(...(await friend("GET", "/api/my-profile")).body.trends.atl), "trends leave Strava out too");
  assert.strictEqual(ids((await friend("GET", "/api/my-profile")).body.activities).length, 5);
  console.log("✅ Public profile: workouts and trends without Strava");

  // "View on Strava" for the athlete, also when the id sits on the linked half
  assert.strictEqual((await friend("GET", "/api/activity/201")).body.strava_url, "https://www.strava.com/activities/9001");
  assert.strictEqual((await friend("GET", "/api/activity/204")).body.strava_url, "https://www.strava.com/activities/9005");
  assert.strictEqual((await friend("GET", "/api/activity/202")).body.strava_url, null);
  const history = (await friend("GET", "/api/history")).body;
  assert.strictEqual(history.find((a) => a.id === 203).strava_url, "https://www.strava.com/activities/9003");
  assert.ok(!("strava_source_id" in history[0]));
  console.log("✅ The athlete gets a link to the activity on Strava");

  // Writing to Strava is opt-in
  const { getStravaShareSettings } = require("./services/utils");
  const OFF = { shareName: false, shareScore: false, shareStructure: false, shareLink: false };
  const store = (user, value) =>
    run(`INSERT INTO athlete_metrics (user_id, metric, value) VALUES (?, 'strava_share_settings', ?) ON CONFLICT(user_id, metric) DO UPDATE SET value = excluded.value`, [user, JSON.stringify(value)]);
  assert.deepStrictEqual(await getStravaShareSettings(1, "Run"), OFF, "nothing is on by default");
  let settings = (await me("GET", "/api/user/strava-share-settings")).body;
  assert.deepStrictEqual(settings.shareSettings.Run, OFF);
  assert.strictEqual(settings.linkIsOptional, true, "older app builds unlock the rooka.io toggle");

  const saved = { Run: { shareName: false, shareScore: true, shareStructure: true, shareLink: true } };
  await store(1, saved);
  await store(3, saved);
  assert.deepStrictEqual(await getStravaShareSettings(1, "TrailRun"), { ...OFF, shareScore: true, shareStructure: true }, "a free account's locked credit was never a choice");
  assert.strictEqual((await getStravaShareSettings(3, "Run")).shareLink, true, "a paid account's was");

  await me("POST", "/api/user/strava-share-settings", { shareSettings: { Bike: { ...OFF, shareLink: true } } });
  assert.strictEqual((await getStravaShareSettings(1, "Ride")).shareLink, true, "a free account can switch the credit on");
  assert.strictEqual((await getStravaShareSettings(1, "Run")).shareLink, false, "saving one sport doesn't bring the old credit back");
  assert.strictEqual((await getStravaShareSettings(1, "Run")).shareScore, true);
  await me("POST", "/api/user/strava-share-settings", { shareSettings: { Bike: OFF } });
  assert.deepStrictEqual(await getStravaShareSettings(1, "Ride"), OFF, "and off again");
  console.log("✅ Nothing is written to Strava unless the athlete switched it on");

  // Asking Strava for activities
  const stravaRun = (id, daysAgo) => ({ id, name: `Run ${id}`, sport_type: "Run", start_date: iso(daysAgo), distance: 5000, moving_time: 1500, total_elevation_gain: 5 });
  stravaActivities = [stravaRun(9101, 0.5), stravaRun(9102, 40)];
  await store(3, { ...saved, optIn: true });
  stravaCalls.length = 0;
  const paid = as(3);
  assert.strictEqual((await paid("POST", "/api/user/settings/strava-exchange", { code: "c" })).status, 200);
  await settle();
  assert.strictEqual(listCalls().length, 1, "connecting imports the history once");
  assert.ok(!/after=/.test(listCalls()[0].url), "all of it");
  assert.strictEqual((await paid("GET", "/api/history")).body.length, 2);
  assert.deepStrictEqual(writes().map((c) => c.url), ["https://www.strava.com/api/v3/activities/9101"], "old workouts are not rewritten");

  const again = await paid("POST", "/api/sync-strava");
  assert.deepStrictEqual([again.status, again.body.synced, listCalls().length], [200, 0, 1], "a refresh right after costs Strava nothing");

  const realNow = Date.now;
  Date.now = () => realNow() + 16 * 60 * 1000;
  await paid("POST", "/api/sync-strava");
  Date.now = realNow;
  assert.strictEqual(listCalls().length, 2);
  const after = Number(/after=(\d+)/.exec(listCalls()[1].url)[1]) * 1000;
  assert.ok(Math.abs(after - (Date.parse(stravaActivities[0].start_date) - 14 * DAY)) < 1000, "a later sync only asks for the last weeks");
  assert.strictEqual((await me("POST", "/api/sync-strava")).status, 400, "not connected");
  console.log("✅ Strava is asked once on connecting, and at most once per 15 minutes after that");

  await settle(100);
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log("\n✅ Strava rules: all checks passed");
  process.exit(0);
})().catch((e) => {
  console.error("❌", e);
  process.exit(1);
});
