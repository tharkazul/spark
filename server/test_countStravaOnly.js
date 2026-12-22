// scripts/count-strava-only.js: who depends on Strava, and that counting changes nothing.
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const sqlite3 = require("sqlite3");

const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rooka-strava-count-")), "test.db");
const daysAgo = (d) => new Date(Date.now() - d * 24 * 3600 * 1000).toISOString();
const hash = () => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

(async () => {
  const db = new sqlite3.Database(file);
  const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
  await run(`CREATE TABLE users (id INTEGER PRIMARY KEY, strava_refresh_token TEXT, subscription_tier TEXT DEFAULT 'free', role TEXT DEFAULT 'user',
    is_test_account INTEGER DEFAULT 0, deleted_at TEXT, last_active_at TEXT, app_platform TEXT, apple_health_connected INTEGER DEFAULT 0)`);
  for (const t of ["strava_tokens", "garmin_tokens", "suunto_tokens"]) await run(`CREATE TABLE ${t} (user_id INTEGER)`);
  await run(`CREATE TABLE push_tokens (user_id INTEGER, device_type TEXT)`);
  await run(`CREATE TABLE activities (id INTEGER PRIMARY KEY, user_id INTEGER, start_date TEXT, is_hidden INTEGER, strava_activity_id TEXT,
    garmin_activity_id TEXT, suunto_workout_id TEXT, healthkit_workout_id TEXT)`);

  const user = (id, cols = {}) => {
    const row = { id, strava_refresh_token: "t", ...cols };
    return run(`INSERT INTO users (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`, Object.values(row));
  };
  const act = (user_id, start_date, cols) => {
    const row = { user_id, start_date, ...cols };
    return run(`INSERT INTO activities (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => "?")})`, Object.values(row));
  };

  // 1-2: only Strava (one still training and paying, one stopped long ago, known only by its token row)
  await user(1, { app_platform: "ios", subscription_tier: "rooka_plus", last_active_at: daysAgo(1) });
  await act(1, daysAgo(2), { strava_activity_id: "s1" });
  await act(1, daysAgo(200), { strava_activity_id: "s2" });
  await user(2, { strava_refresh_token: null });
  await run(`INSERT INTO strava_tokens VALUES (2)`);
  await run(`INSERT INTO push_tokens VALUES (2, 'android')`);
  await act(2, daysAgo(200), { strava_activity_id: "s3" });
  // 3: Apple Health is on, but the workouts come from Strava
  await user(3, { apple_health_connected: 1 });
  await act(3, daysAgo(3), { strava_activity_id: "s4" });
  // 4: Garmin brings the same workout, merged into one row
  await user(4);
  await run(`INSERT INTO garmin_tokens VALUES (4)`);
  await act(4, daysAgo(3), { strava_activity_id: "s5", garmin_activity_id: "g1" });
  // 5: Suunto connected, no workouts lately
  await user(5);
  await run(`INSERT INTO suunto_tokens VALUES (5)`);
  // Left out: test account, admin, deleted account, and one without Strava that still holds a Strava workout
  await user(6, { is_test_account: 1 });
  await user(7, { role: "admin" });
  await user(8, { deleted_at: daysAgo(1), strava_refresh_token: null });
  await user(9, { strava_refresh_token: "" });
  await act(9, daysAgo(5), { strava_activity_id: "s6" });
  await new Promise((r) => db.close(r));

  const { countStravaOnly } = require("./scripts/count-strava-only");
  const before = hash();
  const ro = new sqlite3.Database(file, sqlite3.OPEN_READONLY);
  const r = await countStravaOnly(ro, 60);
  await new Promise((res) => ro.close(res));

  assert.deepStrictEqual([r.realAthletes, r.stravaAthletes, r.connections, r.leftBehind], [6, 5, 7, 1]);
  const sizes = Object.fromEntries(Object.entries(r.groups).map(([k, g]) => [k, g.athletes]));
  assert.deepStrictEqual(sizes, { only_strava: 2, strava_carries: 1, covered: 1, quiet: 1 });
  assert.deepStrictEqual(r.groups.only_strava, { athletes: 2, training: 1, openedApp: 1, paying: 1, ios: 1, android: 1, unknownPhone: 0, stravaWorkouts: 3 });
  assert.strictEqual(r.groups.covered.stravaWorkouts, 0, "a merged Garmin workout doesn't exist only through Strava");
  console.log("✅ Every athlete with Strava is in the right group");

  const out = execFileSync(process.execPath, [path.join(__dirname, "scripts", "count-strava-only.js"), "--days=60"], { env: { ...process.env, DB_PATH: file }, encoding: "utf8" });
  assert.match(out, /1\. ONLY STRAVA, nothing else connected: 2 \(40%\)/);
  assert.match(out, /without Strava \(1 \+ 2\): 3, of which 2 trained/);
  assert.strictEqual(hash(), before, "the database file is untouched");
  console.log("✅ The script prints the totals and leaves the database as it was");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
