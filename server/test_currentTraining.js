// ROO-67: what a new athlete says they train sets the season start and the first week.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-current-training-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test";

const aiPath = require.resolve("./services/ai");
const prompts = [];
require.cache[aiPath] = { id: aiPath, filename: aiPath, loaded: true, exports: { generateWithFallback: async (user, system) => (prompts.push(system), "") } };

const express = require("express");
const jwt = require("jsonwebtoken");
const db = require("./services/db");
const ct = require("./services/currentTraining");
const sp = require("./services/seasonPlan");
const { minutesOf } = require("./services/availabilityFit");
const onboarding = require("./routes/onboarding");

const all = (sql, p = []) => new Promise((ok, no) => db.all(sql, p, (e, r) => (e ? no(e) : ok(r))));
const run = (sql, p = []) => new Promise((ok, no) => db.run(sql, p, (e) => (e ? no(e) : ok())));
const ROOMY = JSON.stringify(Object.fromEntries(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => [d, { available: true, maxMinutes: 240 }])));

(async () => {
  await new Promise((r) => db.serialize(r));
  await new Promise((r) => setTimeout(r, 1200));

  assert.strictEqual(ct.parseAnswer("km:15-30").value, 22);
  for (const bad of [null, "", "km", "km:1-2", "h:15-30", "__proto__:x", "km:constructor", {}]) assert.strictEqual(ct.parseAnswer(bad), null);
  // A goal in the other unit still gets a sensible start.
  assert.strictEqual(Math.round(ct.weeklyVolume(ct.parseAnswer("h:3-5"), "km")), 25);
  assert.strictEqual(ct.weeklyVolume(ct.parseAnswer("km:30-50"), "min"), 247);

  // The table Rutger approved on 30 December 2026: first 8 weeks of a 20-week marathon and a 24-week 70.3.
  const weeksFor = (raw, eventType, weeks) => {
    const answer = ct.parseAnswer(raw);
    const cfg = sp.EVENT_TYPES[eventType];
    return sp.computeSkeleton({ eventType, weeks, start: ct.seasonStart(answer, cfg), capVolume: ct.volumeCeiling(answer, cfg), maxLongShare: ct.MAX_LONG_SHARE });
  };
  const km = {
    "0-5": [8, 9, 9, 10, 11, 8, 12, 13], "5-15": [12, 13, 14, 15, 16, 12, 18, 19], "15-30": [22, 24, 26, 28, 30, 22, 32, 35],
    "30-50": [38, 41, 44, 48, 52, 39, 56, 60], "50-70": [58, 63, 68, 70, 70, 52, 70, 70], "70+": [75, 80, 85, 90, 90, 68, 90, 90],
  };
  for (const [r, want] of Object.entries(km)) assert.deepStrictEqual(weeksFor(`km:${r}`, "marathon", 20).slice(0, 8).map((w) => w.volume), want, r);
  const h = {
    "0-1": [1.0, 1.1, 0.8, 1.2, 1.3, 1.4, 1.0, 1.5], "1-3": [1.8, 2.0, 1.5, 2.1, 2.3, 2.5, 1.9, 2.7], "3-5": [3.7, 4.0, 3.0, 4.3, 4.6, 5.0, 3.7, 5.4],
    "5-8": [6.0, 6.5, 4.9, 7.0, 7.5, 8.2, 6.1, 8.8], "8-12": [9.3, 10.1, 7.6, 10.9, 11.2, 11.2, 8.4, 11.2], "12+": [12.0, 13.0, 9.7, 14.0, 14.4, 14.4, 10.8, 14.4],
  };
  for (const [r, want] of Object.entries(h)) assert.deepStrictEqual(weeksFor(`h:${r}`, "70.3", 24).slice(0, 8).map((w) => Number((w.volume / 60).toFixed(1))), want, r);
  // Long sessions never take over a time-based week.
  for (const type of ["sprint_tri", "olympic_tri", "70.3", "ironman", "hyrox", "other"]) {
    for (const r of Object.keys(h)) {
      for (const w of weeksFor(`h:${r}`, type, 24).filter((x) => x.phase !== "taper" && x.phase !== "race")) {
        const long = w.longSessions.reduce((s, l) => s + (l.unit === "km" ? l.value * 6.5 : l.value), 0);
        assert.ok(long <= w.volume * 0.55 + 6, `${type} ${r} week ${w.index}: ${long} of ${w.volume}`);
      }
    }
  }
  console.log("✅ The approved table");

  // Season: answer first, two weeks of workouts after that.
  const NOW = new Date("2027-01-13T12:00:00Z"); // a Wednesday
  const day = (n) => sp.addDays("2027-01-13", n);
  let actId = 0;
  const addRun = (user, date, kmValue) => run(`INSERT INTO activities (id, user_id, name, sport_type, distance_km, moving_time_min, start_date) VALUES (?, ?, 'r', 'Run', ?, ?, ?)`, [++actId + 9000, user, kmValue, kmValue * 6, `${date}T08:00:00Z`]);
  const addAthlete = async (id, answer) => {
    await run(`INSERT INTO users (id, username, password_hash, training_availability, current_training) VALUES (?, ?, 'x', ?, ?)`, [id, `u${id}`, ROOMY, answer]);
    await run(`INSERT INTO milestones (user_id, name, date, is_main, goal_type, event_type) VALUES (?, 'Marathon', '2027-05-30', 1, 'race', 'marathon')`, [id]);
  };
  const season = async (id) => {
    const rebuilt = await sp.ensureSeasonFresh(id, { now: NOW });
    const [w] = await all(`SELECT target_volume FROM season_weeks WHERE user_id = ? AND week_start = '2027-01-11'`, [id]);
    const [m] = await all(`SELECT flags_json FROM season_meta WHERE user_id = ?`, [id]);
    return { rebuilt, volume: w.target_volume, estimated: JSON.parse(m.flags_json).estimatedStart };
  };
  await addAthlete(1, "km:30-50");
  await addAthlete(2, null);
  assert.deepStrictEqual(await season(1), { rebuilt: true, volume: 38, estimated: true });
  assert.deepStrictEqual(await season(2), { rebuilt: true, volume: 15, estimated: true }, "skipped: as before");
  await run(`UPDATE users SET current_training = 'km:15-30' WHERE id = 1`);
  assert.deepStrictEqual(await season(1), { rebuilt: true, volume: 22, estimated: true }, "another answer rebuilds the season");
  await addRun(1, day(-2), 10);
  await addRun(1, day(-1), 5);
  assert.deepStrictEqual(await season(1), { rebuilt: false, volume: 22, estimated: true }, "a first week doesn't replace the answer");
  await run(`UPDATE users SET training_availability = '{}' WHERE id = 1`);
  assert.strictEqual((await season(1)).volume, 22, "not on a rebuild either");
  // A watch is connected and brings its history.
  for (const id of [1, 2]) for (const n of [-6, -8, -10, -13, -15, -17, -20]) await addRun(id, day(n), 15);
  for (const id of [1, 2]) {
    const s = await season(id);
    assert.ok(s.rebuilt && !s.estimated && s.volume > 25, `${id}: real workouts take over (${s.volume})`);
    assert.strictEqual((await season(id)).rebuilt, false, "once");
  }
  assert.strictEqual(await sp.getCurrentTrainingBlock(1, { now: NOW }), "");
  await run(`INSERT INTO users (id, username, password_hash, current_training) VALUES (3, 'c', 'x', 'h:5-8')`);
  assert.match(await sp.getCurrentTrainingBlock(3, { now: NOW }), /5-8 hours of training/);
  assert.strictEqual(await sp.getCurrentTrainingBlock(2, { now: NOW }), "");
  console.log("✅ The answer counts until there are two weeks of workouts");

  // The first week, through the real route.
  const app = express();
  app.use(express.json());
  app.use("/api/onboarding", onboarding);
  app.use("/api/races", require("./routes/races"));
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const finalize = async (id, body) => {
    await run(`INSERT INTO users (id, username, password_hash) VALUES (?, ?, 'x')`, [id, `f${id}`]);
    const token = jwt.sign({ id, username: `f${id}` }, process.env.JWT_SECRET);
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    const res = await fetch(`${base}/api/onboarding/finalize`, { method: "POST", headers, body: JSON.stringify({ trainingAvailability: JSON.parse(ROOMY), language: "en", ...body }) });
    assert.strictEqual(res.status, 200, await res.text());
    const rows = await all(`SELECT sport, details, steps_json FROM micro_plan WHERE user_id = ? ORDER BY date`, [id]);
    assert.strictEqual(rows.length, 7);
    const minutes = rows.map((r) => (r.sport === "Rest" ? 0 : Math.round(minutesOf(JSON.parse(r.steps_json), r.sport))));
    const [u] = await all(`SELECT current_training FROM users WHERE id = ?`, [id]);
    return { rows, minutes, total: minutes.reduce((a, b) => a + b, 0), saved: u.current_training, headers };
  };
  const marathon = { targetEvent: "Rotterdam Marathon", eventDate: "2027-05-30", goalType: "race" };
  const skipped = await finalize(20, marathon);
  assert.strictEqual(skipped.saved, null);
  const runTotals = [];
  for (const [i, r] of Object.keys(km).entries()) {
    const w = await finalize(21 + i, { ...marathon, currentTraining: `km:${r}` });
    assert.strictEqual(w.saved, `km:${r}`);
    runTotals.push(w.total);
    assert.strictEqual(/walking breaks/.test(w.rows[0].details), r === "0-5");
    console.log(`   km ${r}:`, w.minutes.join(" "), "=", w.total);
  }
  console.log("   skipped:", skipped.minutes.join(" "), "=", skipped.total);
  const hourTotals = [];
  for (const [i, r] of Object.keys(h).entries()) {
    const w = await finalize(31 + i, { targetEvent: "Ironman 70.3 Nice", eventDate: "2027-06-27", goalType: "race", currentTraining: `h:${r}` });
    hourTotals.push(w.total);
    console.log(`   h ${r}:`, w.minutes.join(" "), "=", w.total);
  }
  for (const list of [runTotals, hourTotals]) assert.deepStrictEqual(list, [...list].sort((a, b) => a - b), "more training now, a bigger first week");
  assert.ok(runTotals[0] < skipped.total && runTotals[4] > skipped.total);
  // One roomy day, somewhere in days 3 to 7: the long run goes there.
  const KEYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  for (const ahead of [2, 3, 4, 5, 6]) {
    const key = KEYS[(new Date().getDay() + ahead) % 7];
    const days = Object.fromEntries(KEYS.map((d) => [d, { available: true, maxMinutes: d === key ? 180 : 60 }]));
    const w = await finalize(50 + ahead, { ...marathon, trainingAvailability: days, currentTraining: "km:30-50" });
    assert.strictEqual(w.minutes[ahead], 110, `long run on day ${ahead + 1}: ${w.minutes}`);
    assert.ok(w.minutes.every((m, i) => i === ahead || m <= 60));
  }
  const odd = await finalize(40, { ...marathon, currentTraining: "km:999" });
  assert.deepStrictEqual([odd.saved, odd.total], [null, skipped.total], "nonsense is left out, not refused");
  const type = async (name) => (await fetch(`${base}/api/races/type?name=${encodeURIComponent(name)}`, { headers: skipped.headers })).json();
  assert.deepStrictEqual(await type("Rotterdam Marathon"), { eventType: "marathon", unit: "km" });
  assert.strictEqual((await type("Ironman 70.3 Nice")).unit, "min");
  assert.strictEqual((await type("")).unit, "min");
  console.log("✅ The first week follows the answer");

  // And the AI that rewrites it hears about it.
  await run(`UPDATE users SET ai_consent = 1 WHERE id IN (20, 21, 24, 35)`);
  for (const id of [20, 21, 24, 35]) await onboarding.tailorOnboardingPlan(id);
  assert.strictEqual(prompts.length, 4);
  assert.ok(!prompts[0].includes("CURRENT TRAINING"));
  assert.match(prompts[1], /3c\. CURRENT TRAINING: .*0-5 km of running a week.*about 8 km of running.*just starting/);
  assert.match(prompts[2], /30-50 km.*about 38 km of running.*longest run about 13 km/);
  assert.match(prompts[3], /8-12 hours.*9:20 h.*longest bike about 2:48 h, longest run about 16 km/);
  assert.ok(prompts.every((p) => !p.includes("undefined") && !p.includes("NaN")));
  console.log("✅ The AI week gets the same numbers");

  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => { console.error("❌", e); process.exit(1); });
