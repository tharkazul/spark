// Wahoo: connecting, rides in (webhook, history, merging, laps from the FIT file but never the
// route), planned bike sessions out, privacy towards other athletes, and disconnecting, which
// removes Wahoo's data. Runs the real routes against scripts/mock-wahoo.js.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-wahoo-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test";
process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef";
process.env.NODE_ENV = "test";
process.env.WAHOO_CLIENT_ID = "id";
process.env.WAHOO_CLIENT_SECRET = "secret";
process.env.WAHOO_WEBHOOK_TOKEN = "hook-token";
process.env.WAHOO_REDIRECT_URI = "https://api.rooka.io/wahooredirect";
process.env.WAHOO_USERS = "1, Rider2";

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

const { createMockWahoo } = require("./scripts/mock-wahoo");
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

(async () => {
  const mock = createMockWahoo();
  process.env.WAHOO_BASE = await mock.listen();
  const db = require("./services/db");
  const get = (sql, p = []) => new Promise((res, rej) => db.get(sql, p, (e, r) => (e ? rej(e) : res(r))));
  const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => (e ? rej(e) : res(r))));
  const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
  const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
  await new Promise((r) => db.serialize(r));
  await settle(400);
  for (const col of ["average_watts REAL", "max_heartrate REAL", "polyline TEXT"]) await run(`ALTER TABLE activities ADD COLUMN ${col}`).catch(() => {});

  const wahoo = require("./services/wahoo");
  const ingest = require("./services/wahooIngest");
  const plans = require("./services/wahooPlans");
  const analysed = [];
  ingest.deps.utils = () => ({
    calculateRookaScoreZoned: async ({ movingTimeMin }) => Math.round(movingTimeMin),
    updateUserRookaAndCheckLevel: () => {},
    processActivityCoachAnalysis: async (userId, row) => analysed.push(row.name),
  });
  ingest.deps.sendSSEEvent = () => {};
  ingest.deps.fileRetryMs = [30, 30];

  const app = express();
  app.use(express.json());
  for (const r of ["wahoo", "social", "activities", "devices"]) app.use("/", require(`./routes/${r}`));
  const server = app.listen(0);
  const call = async (user, method, p, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`, {
      method,
      headers: { "content-type": "application/json", "x-test-user": JSON.stringify(user) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, body: json, text };
  };
  const me = { id: 1, username: "rider" };
  const friend = { id: 2, username: "friend" };
  const hook = async (w, token = "hook-token") => {
    const r = await call({}, "POST", "/api/webhooks/wahoo", mock.webhookFor(w, token));
    await settle();
    await ingest.idle();
    return r;
  };
  const own = (id) => get(`SELECT * FROM activities WHERE user_id = 1 AND wahoo_workout_id = ?`, [String(id)]);

  await run(`INSERT INTO users (id, username, timezone, ai_consent) VALUES (1, 'rider', 'Europe/Amsterdam', 1), (2, 'friend', 'Europe/Amsterdam', 1)`);
  await run(`INSERT INTO connections (user_id, friend_id, status) VALUES (1, 2, 'accepted'), (2, 1, 'accepted')`);

  // ---- who may use it
  assert.ok(wahoo.isAvailableTo(me) && wahoo.isAvailableTo({ id: 9, username: "rider2" }) && wahoo.isAvailableTo({ id: 9, role: "admin" }));
  assert.ok(!wahoo.isAvailableTo(friend), "not on the list");
  assert.strictEqual((await call(friend, "GET", "/api/wahoo/connect")).status, 503);

  // ---- connecting
  const { url } = (await call(me, "GET", "/api/wahoo/connect")).body;
  const q = new URL(url).searchParams;
  assert.strictEqual(q.get("scope"), "user_read workouts_read workouts_write plans_read plans_write offline_data");
  assert.strictEqual(q.get("redirect_uri"), process.env.WAHOO_REDIRECT_URI);
  const back = (params) => call({}, "GET", `/wahooredirect?${new URLSearchParams(params)}`);
  assert.match((await back({ error: "access_denied", state: q.get("state") })).text, /status=denied"/);
  assert.match((await back({ code: "good-code", state: "wahoo.1.2.3" })).text, /status=error"/, "a forged state connects nobody");
  assert.match((await back({ code: "good-code", state: require("./services/trainerday").signState(1) })).text, /status=error"/, "nor one made for TrainerDay");
  assert.match((await back({ code: "bad", state: q.get("state") })).text, /status=error"/);
  assert.ok(!(await wahoo.isConnected(1)));

  // Something to import: a ride with laps, one too old, a planned one, and one Garmin also has.
  const t = Date.now();
  const laps = [{ sec: 1800, meters: 15000, hr: 140, maxHr: 155, watts: 190 }, { sec: 1800, meters: 16000, hr: 150, maxHr: 171, watts: 210 }];
  const ride = mock.addRide({ startMs: t - 5 * DAY, sec: 3600, meters: 31000, name: "Evening ride", ascent_accum: "123.6", heart_rate_avg: "145.0", power_avg: "200.4", fit: { avgHr: 145, maxHr: 171, avgPower: 200, laps } });
  mock.addRide({ startMs: t - 200 * DAY, sec: 3600, meters: 30000 });
  mock.addRide({ startMs: t - 6 * DAY, sec: 300, typeId: 63, name: "Transition" });
  mock.state.workouts.set("77", { id: 77, starts: new Date(t + DAY).toISOString(), minutes: 60, name: "Planned elsewhere", workout_type_id: 0, workout_token: "x", workout_summary: null });
  await run(
    `INSERT INTO activities (id, user_id, name, sport_type, distance_km, moving_time_min, start_date, rooka_score, average_heartrate, laps_json, garmin_activity_id)
     VALUES (500, 1, 'Garmin ride', 'Bike', 40, 80, ?, 80, 130, '[]', 'g1')`,
    [new Date(t - 8 * DAY).toISOString()],
  );
  const shared = mock.addRide({ startMs: t - 8 * DAY + 60000, sec: 4800, meters: 40100, name: "Shared", power_avg: "180.0", heart_rate_avg: "131", fit: { avgHr: 131, maxHr: 166, laps } });

  assert.match((await back({ code: "good-code", state: q.get("state") })).text, /status=connected"/);
  await settle(300);
  await ingest.idle();
  assert.ok(await wahoo.isConnected(1));
  const tokens = await get(`SELECT * FROM wahoo_tokens WHERE user_id = 1`);
  assert.strictEqual(tokens.wahoo_user_id, "60462");
  assert.ok(!/access-|refresh-/.test(tokens.access_token + tokens.refresh_token), "tokens are encrypted");

  // ---- history
  const a = await own(ride.id);
  assert.strictEqual(a.name, "Evening ride");
  assert.strictEqual(a.sport_type, "Bike");
  assert.deepStrictEqual([a.distance_km, a.moving_time_min, a.elevation_m, a.average_heartrate, a.max_heartrate, a.average_watts], [31, 60, 124, 145, 171, 200]);
  assert.strictEqual(a.rooka_score, 60);
  assert.deepStrictEqual(JSON.parse(a.laps_json).map((l) => [l.lap_index, l.distance, l.moving_time, l.average_heartrate, l.average_watts]), [[1, 15000, 1800, 140, 190], [2, 16000, 1800, 150, 210]]);
  assert.ok(!a.polyline, "the route is never stored");
  assert.strictEqual((await all(`SELECT id FROM activities WHERE user_id = 1`)).length, 2, "old, planned and transition entries are left out, the shared ride is merged");
  let g = await get(`SELECT * FROM activities WHERE id = 500`);
  assert.deepStrictEqual([g.name, g.wahoo_workout_id, g.average_watts, g.max_heartrate, g.average_heartrate, g.distance_km], ["Garmin ride", String(shared.id), 180, 171, 130, 40]);
  assert.deepStrictEqual(Object.keys(JSON.parse(g.wahoo_values)).sort(), ["average_watts", "laps_json", "max_heartrate"], "only what Wahoo filled in");
  assert.strictEqual(analysed.length, 0, "history gets no coach messages");

  // ---- webhook
  const fresh = mock.addRide({ startMs: t - 2 * HOUR, sec: 3600, meters: 25000, name: "Lunch ride", heart_rate_avg: "140.0", fit: { avgHr: 140, maxHr: 160, laps } });
  assert.strictEqual((await hook(fresh, "wrong")).status, 401);
  assert.strictEqual((await call({}, "POST", "/api/webhooks/wahoo", {})).status, 401);
  assert.ok(!(await own(fresh.id)));
  assert.strictEqual((await hook(fresh)).status, 200);
  await hook(fresh); // Wahoo repeats itself
  assert.strictEqual((await all(`SELECT id FROM activities WHERE wahoo_workout_id = ?`, [String(fresh.id)])).length, 1);
  assert.deepStrictEqual(analysed, ["Lunch ride"], "one coach reaction");
  await run(`UPDATE activities SET name = 'My own title' WHERE wahoo_workout_id = ?`, [String(fresh.id)]);
  await hook({ ...fresh, workout_summary: { ...fresh.workout_summary, distance_accum: "26000" } });
  const edited = await own(fresh.id);
  assert.deepStrictEqual([edited.distance_km, edited.name], [26, "My own title"], "an update keeps the athlete's own title");
  const strangers = mock.webhookFor(fresh, "hook-token");
  strangers.user.id = 1;
  await call({}, "POST", "/api/webhooks/wahoo", strangers);
  assert.strictEqual((await all(`SELECT id FROM activities WHERE user_id = 2`)).length, 0);

  // A file that can't be fetched yet: the ride is in at once, the laps follow.
  const late = mock.addRide({ startMs: t - 5 * HOUR, sec: 2400, meters: 9000, typeId: 1, name: "Run", fit: { avgHr: 150, maxHr: 177, laps: laps.map((l) => ({ ...l, watts: 0 })) } });
  const file = mock.state.files.get(`/files/${late.id}.fit`);
  mock.state.files.delete(`/files/${late.id}.fit`);
  await call({}, "POST", "/api/webhooks/wahoo", mock.webhookFor(late, "hook-token"));
  await settle(15);
  mock.state.files.set(`/files/${late.id}.fit`, file);
  await settle(200);
  await ingest.idle();
  const lateRow = await own(late.id);
  assert.deepStrictEqual([lateRow.sport_type, JSON.parse(lateRow.laps_json).length, lateRow.max_heartrate], ["Run", 2, 177]);

  // Files only from Wahoo.
  for (const bad of ["http://cdn.wahooligan.com/a.fit", "https://wahooligan.com.evil.io/a", "https://evilwahooligan.com/a", "http://169.254.169.254/", "file:///etc/passwd", "x"]) assert.ok(!wahoo._isWahooFileUrl(bad), bad);
  assert.ok(wahoo._isWahooFileUrl("https://cdn.wahooligan.com/wahoo-cloud/x.fit"));

  // ---- other athletes don't see any of it
  const feed = (await call(friend, "GET", "/api/social/feed")).body.activities;
  assert.strictEqual(feed.length, 0, "not in a friend's feed, the merged ride included");
  assert.strictEqual((await call(friend, "GET", `/api/activity/${a.id}`)).status, 404);
  assert.strictEqual((await call(friend, "GET", `/api/activity/500`)).status, 404);
  const mine = (await call(me, "GET", "/api/social/feed")).body.activities;
  assert.ok(mine.length >= 4 && mine.every((r) => r.wahoo_attribution === "Wahoo" && !("wahoo_values" in r)));
  assert.strictEqual((await call(me, "GET", `/api/activity/${a.id}`)).body.wahoo_attribution, "Wahoo");
  const board = (await call(me, "GET", "/api/social/leaderboard")).body;
  assert.deepStrictEqual([board.wahoo_excluded, board.strava_excluded], [true, false]);

  // ---- planned sessions
  const { localDateString, addDays } = require("./services/timezone");
  const today = localDateString(new Date(), "Europe/Amsterdam");
  const zones = { powerZones: [{ zone: 1, min: 0, max: 137 }, { zone: 2, min: 138, max: 187 }, { zone: 4, min: 226, max: 262 }, { zone: 7, min: 376, max: null }], hrZones: [{ zone: 2, min: 125, max: 142 }], ftp: 250 };
  const steps = [
    { type: "warmup", condition_type: "time_sec", condition_value: 600, target_type: "heart.rate.zone", zone: 2 },
    { type: "repeat", iterations: 4, steps: [
      { type: "interval", condition_type: "time_sec", condition_value: 480, target_type: "power.zone", zone: 4 },
      { type: "recovery", condition_type: "time_sec", condition_value: 120, target_type: "power.zone", zone: 1 },
    ] },
    { type: "cooldown", condition_type: "time_sec", condition_value: 300, target_type: "no.target" },
  ];
  const plan = plans.buildPlan({ title: "4 x 8 min", details: "Hard but steady", steps }, zones);
  assert.deepStrictEqual(plan.header, { name: "4 x 8 min", version: "1.0.0", workout_type_family: 0, workout_type_location: 1, duration_s: 600 + 4 * 600 + 300, description: "Hard but steady", ftp: 250 });
  assert.deepStrictEqual(plan.intervals.map((i) => [i.exit_trigger_type, i.exit_trigger_value, i.intensity_type]), [["time", 600, "wu"], ["repeat", 3, undefined], ["time", 300, "cd"]], "Wahoo counts repeats after the first");
  assert.deepStrictEqual(plan.intervals[0].targets, [{ type: "hr", low: 125, high: 142 }]);
  assert.deepStrictEqual(plan.intervals[1].intervals.map((i) => i.targets), [[{ type: "watts", low: 226, high: 262 }], [{ type: "watts", low: 110, high: 137 }]]);
  const watts = plans.toIntervals([{ type: "active", condition_type: "time_sec", condition_value: 60, target_type: "power.exact", target_value: "200-220" }, { type: "active", condition_type: "time_sec", condition_value: 60, target_type: "power.zone", zone: 7 }], zones);
  assert.deepStrictEqual(watts.map((i) => i.targets[0]), [{ type: "watts", low: 200, high: 220 }, { type: "watts", low: 376, high: 451 }]);

  const planned = (day, title, sport = "BIKE") =>
    run(`INSERT INTO micro_plan (user_id, date, sport, description, target_rooka, steps_json) VALUES (1, ?, ?, ?, 60, ?)`, [addDays(today, day), sport, title, JSON.stringify(steps)]);
  await planned(0, "Today ride");
  await planned(2, "Intervals");
  await planned(2, "Second ride");
  await planned(3, "Easy run", "RUN");
  await planned(6, "Long ride");
  await planned(7, "Next week");
  const onWahoo = () => [...mock.state.workouts.values()].filter((w) => String(w.workout_token).startsWith("rooka:"));
  let r = await plans.syncPlan(1);
  assert.deepStrictEqual([r.status, r.body.syncedCount], [200, 4]);
  assert.deepStrictEqual(onWahoo().map((w) => w.name).sort(), ["Intervals", "Long ride", "Second ride", "Today ride"], "bike rides of today up to six days ahead");
  const intervals = onWahoo().find((w) => w.name === "Intervals");
  assert.strictEqual(intervals.starts.slice(0, 10), addDays(today, 2));
  assert.strictEqual(Number(intervals.day_code), (Date.parse(addDays(today, 2)) - Date.parse("2020-01-01")) / DAY);
  const sentPlan = mock.state.plans.get(intervals.plan_id);
  assert.match(sentPlan.file, /^data:application\/json;base64,/);
  assert.strictEqual(JSON.parse(Buffer.from(sentPlan.file.split(",")[1], "base64")).header.name, "Intervals");

  let before = mock.state.requests.length;
  await plans.syncPlan(1);
  assert.strictEqual(mock.state.requests.length, before, "an unchanged plan costs no requests");
  await run(`UPDATE micro_plan SET description = 'Harder intervals' WHERE user_id = 1 AND description = 'Intervals'`);
  await run(`DELETE FROM micro_plan WHERE user_id = 1 AND description = 'Long ride'`);
  r = await plans.syncPlan(1);
  assert.deepStrictEqual([r.body.syncedCount, r.body.deletedCount], [1, 1]);
  assert.deepStrictEqual(onWahoo().map((w) => w.name).sort(), ["Harder intervals", "Second ride", "Today ride"]);
  assert.strictEqual(mock.state.plans.size, 3);

  // Riding today's session: the ride lands in the planned workout, at the time it was ridden.
  const todayRow = onWahoo().find((w) => w.name === "Today ride");
  const rodeAt = Math.floor((t - 90 * 60000) / 1000) * 1000;
  const ridden = mock.addRide({ workoutId: todayRow.id, startMs: rodeAt, sec: 3300, meters: 27000, name: "Today ride", fit: { avgHr: 139, laps } });
  await run(`UPDATE micro_plan SET description = 'Changed after riding' WHERE user_id = 1 AND description = 'Today ride'`);
  await plans.syncPlan(1); // before any webhook: rooka asks first
  assert.strictEqual(mock.state.workouts.get(String(ridden.id)).name, "Today ride", "a finished ride is never changed");
  await run(`UPDATE wahoo_workouts SET completed = 0 WHERE workout_id = ?`, [String(ridden.id)]);
  await run(`DELETE FROM micro_plan WHERE user_id = 1 AND description = 'Changed after riding'`);
  await plans.syncPlan(1);
  assert.ok(mock.state.workouts.has(String(ridden.id)), "nor deleted");
  await hook(ridden);
  assert.strictEqual((await own(ridden.id)).start_date, new Date(rodeAt).toISOString());
  assert.strictEqual((await get(`SELECT completed FROM wahoo_workouts WHERE workout_id = ?`, [String(ridden.id)])).completed, 1);
  const noFile = ingest.parseWorkout({ ...ridden, workout_token: "rooka:x" }, { ...ridden.workout_summary, file: null });
  assert.strictEqual(Date.parse(noFile.startIso), rodeAt, "without a file: counted back from when it was saved");

  // The app's "Send to device".
  const send = (workouts) => call(me, "POST", "/api/devices/send-workouts", { workouts });
  r = await send([{ date: addDays(today, 2), sport: "BIKE", title: "Second ride", steps }]);
  assert.deepStrictEqual(r.body.devices.map((d) => [d.id, d.success, d.syncedCount]), [["wahoo", true, 1]]);
  assert.strictEqual(onWahoo().filter((w) => w.name === "Second ride").length, 1, "sending again makes no second one");
  assert.deepStrictEqual((await send([{ date: today, sport: "RUN", title: "Run", steps: [] }])).body.devices, [], "a run is left out");

  // ---- tokens
  const oldRefresh = tokens.refresh_token;
  await run(`UPDATE wahoo_tokens SET expires_at = 0 WHERE user_id = 1`);
  const got = await Promise.all([1, 2, 3].map(() => wahoo.getValidAccessToken(1)));
  assert.strictEqual(new Set(got).size, 1, "one refresh, however many ask");
  assert.notStrictEqual((await get(`SELECT refresh_token FROM wahoo_tokens`)).refresh_token, oldRefresh);
  assert.ok((await wahoo.apiRequest(1, "GET", "/v1/user")).ok);
  await run(`UPDATE wahoo_tokens SET refreshed_at = ? WHERE user_id = 1`, [Date.now() - 31 * DAY]);
  assert.deepStrictEqual(await wahoo.runDailyUpkeep(), { renewed: 1, cleared: 0 });
  assert.deepStrictEqual(await wahoo.runDailyUpkeep(), { renewed: 0, cleared: 0 });

  // ---- rate limit
  mock.state.rateLimited = true;
  r = await send([{ date: addDays(today, 2), sport: "BIKE", title: "Second ride", steps }]);
  assert.match(r.body.devices[0].error, /Wahoo is busy\. Please try again in 2 minutes\./);
  mock.state.rateLimited = false;
  before = mock.state.requests.length;
  await assert.rejects(() => wahoo.apiRequest(1, "GET", "/v1/user"), wahoo.WahooRateLimitError);
  assert.strictEqual(mock.state.requests.length, before, "no requests while Wahoo said to wait");
  wahoo._resetLimits();
  for (let i = 0; i < 180; i++) wahoo._takeSlot();
  assert.throws(() => wahoo._takeSlot(), wahoo.WahooRateLimitError);
  wahoo._resetLimits();

  // ---- the athlete ends it at Wahoo: disconnected in the app, their rides kept for two weeks
  mock.state.permitted = false;
  assert.strictEqual((await call(me, "POST", "/api/sync-wahoo")).status, 400);
  assert.ok(!(await wahoo.isConnected(1)));
  await hook(mock.addRide({ startMs: t - 30 * HOUR, sec: 3600, meters: 1000, name: "After" }));
  assert.ok(!(await get(`SELECT 1 FROM activities WHERE name = 'After'`)), "nothing comes in any more");
  assert.deepStrictEqual(await wahoo.runDailyUpkeep(), { renewed: 0, cleared: 0 });
  assert.ok(await own(ride.id));
  // Reconnecting picks up where it was.
  await back({ code: "good-code", state: q.get("state") });
  await settle(300);
  await ingest.idle();
  assert.ok(await wahoo.isConnected(1));

  // ---- disconnecting removes Wahoo's data
  await run(`INSERT INTO kudos (activity_id, user_id) VALUES (?, 2)`, [a.id]);
  await run(`INSERT INTO activities (id, user_id, name, sport_type, moving_time_min, start_date, rooka_score, average_watts, linked_activity_id, laps_json)
             VALUES (-5, 1, 'Logged by hand', 'Bike', 60, ?, 60, 200, ?, '[]')`, [new Date(t - 5 * DAY).toISOString(), a.id]);
  await settle(300);
  assert.strictEqual((await call(me, "POST", "/api/user/disconnect/wahoo")).status, 200);
  assert.strictEqual(mock.state.permitted, false, "ended at Wahoo too");
  assert.deepStrictEqual((await all(`SELECT id FROM activities WHERE user_id = 1 ORDER BY id`)).map((x) => x.id), [-5, 500], "rides only Wahoo had are gone");
  g = await get(`SELECT * FROM activities WHERE id = 500`);
  assert.deepStrictEqual([g.name, g.distance_km, g.average_heartrate, g.average_watts, g.max_heartrate, g.laps_json, g.wahoo_workout_id, g.wahoo_values], ["Garmin ride", 40, 130, null, null, "[]", null, null]);
  const hand = await get(`SELECT * FROM activities WHERE id = -5`);
  assert.deepStrictEqual([hand.average_watts, hand.linked_activity_id, hand.moving_time_min], [null, null, 60]);
  for (const table of ["wahoo_tokens", "wahoo_workouts", "kudos"]) assert.strictEqual((await all(`SELECT * FROM ${table}`)).length, 0, table);
  assert.strictEqual((await call(friend, "GET", `/api/activity/500`)).status, 200, "the Garmin ride is visible to friends again");

  // Two weeks after Wahoo ended a connection its data goes as well.
  await run(`INSERT INTO wahoo_tokens (user_id, wahoo_user_id, access_token, refresh_token, expires_at, lost_at) VALUES (1, '1', 'x', 'x', 0, ?)`, [Date.now() - 15 * DAY]);
  await run(`INSERT INTO activities (user_id, name, sport_type, moving_time_min, start_date, wahoo_workout_id) VALUES (1, 'Left over', 'Bike', 60, ?, 'w9')`, [new Date(t).toISOString()]);
  assert.deepStrictEqual(await wahoo.runDailyUpkeep(), { renewed: 0, cleared: 1 });
  assert.ok(!(await get(`SELECT 1 FROM activities WHERE name = 'Left over'`)));

  console.log("✅ Wahoo: connect, rides in once with laps and no route, planned rides out, private to the athlete, all removed on disconnect");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
