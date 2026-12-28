// ROO-66: the first AI week after onboarding follows the athlete's days and minutes.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-onboarding-avail-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test";

// The AI answers with whatever the test puts here; its prompts are kept.
const aiPath = require.resolve("./services/ai");
let aiReply = "";
const prompts = [];
require.cache[aiPath] = {
  id: aiPath,
  filename: aiPath,
  loaded: true,
  exports: { generateWithFallback: async (user, system) => (prompts.push(`${system}\n${user}`), aiReply) },
};

const db = require("./services/db");
const { parseAvailability } = require("./services/workoutPlanning");
const { benchmarkDate, capSteps, minutesOf, fitWeekToAvailability, describeAvailability } = require("./services/availabilityFit");
const { tailorOnboardingPlan } = require("./routes/onboarding");

const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, rows) => (e ? rej(e) : res(rows))));
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
const time = (type, value, extra = {}) => ({ type, condition_type: "time", condition_value: value, ...extra });
const KEYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayOf = (date) => KEYS[new Date(`${date}T12:00:00Z`).getUTCDay()];

(async () => {
  // Mon 4 Jan 2027 .. Sun 10 Jan 2027; free on three days only.
  const dates = Array.from({ length: 7 }, (_, i) => `2027-01-${String(4 + i).padStart(2, "0")}`);
  const off = { available: false, maxMinutes: 0 };
  const availability = { Mon: off, Tue: { available: true, maxMinutes: 30 }, Wed: off, Thu: { available: true, maxMinutes: 45 }, Fri: off, Sat: off, Sun: { available: true, maxMinutes: 90 } };
  const map = parseAvailability(availability);

  const text = describeAvailability(dates, map);
  assert.ok(!text.includes("undefined"));
  assert.ok(text.includes("Monday (2027-01-04): REST DAY"));
  assert.ok(text.includes("Tuesday (2027-01-05): available, at most 30 minutes"));
  assert.ok(describeAvailability(dates, parseAvailability({ mon: { max_minutes: 50 } })).includes("at most 50 minutes"), "older field name");
  assert.strictEqual(benchmarkDate(dates, map), "2027-01-07", "first day with room for the test");
  console.log("✅ The prompt lists the real days and minutes");

  // Every kind of step fits
  const cases = [
    ["Run", [time("warmup", 10), time("interval", 60), time("cooldown", 5)], 45],
    ["Run", [time("warmup", 15), { type: "repeat", iterations: 6, steps: [time("interval", 4), time("recovery", 3)] }, time("cooldown", 10)], 45],
    ["Run", [time("warmup", 20), time("interval", 30), time("cooldown", 15)], 30],
    ["Run", [{ type: "interval", condition_type: "distance_km", condition_value: 16 }], 45],
    ["Swim", [{ type: "repeat", iterations: 40, steps: [{ type: "interval", condition_type: "distance", condition_value: 100 }, { type: "rest", condition_type: "time_sec", condition_value: 15 }] }], 30],
    ["Strength", Array.from({ length: 8 }, () => ({ type: "repeat", iterations: 1, steps: [{ type: "interval", condition_type: "reps", condition_value: 100 }] })), 30],
    ["Bike", [{ type: "repeat", iterations: 1, steps: [time("interval", 120)] }], 60],
  ];
  cases.forEach(([sport, steps, limit], i) => {
    assert.ok(minutesOf(steps, sport) > limit, `case ${i} starts too long`);
    const total = minutesOf(capSteps(steps, sport, limit), sport);
    assert.ok(total <= limit && total >= limit * 0.5, `case ${i}: ${total} of ${limit} min`);
  });
  const short = [time("interval", 30)];
  assert.strictEqual(capSteps(short, "Run", 45), short, "a session that fits is left alone");
  // 240 in "time" is seconds; shrinking it must not turn it into 120 minutes.
  const secs = capSteps([time("interval", 240), time("interval", 60)], "Run", 32);
  assert.ok(minutesOf(secs, "Run") <= 32);
  console.log("✅ Sessions are shortened to the day's limit");

  // Text follows the steps, dates outside the week and double days are ignored
  const fitted = fitWeekToAvailability([
    { date: "2027-01-05", sport: "Run", description: "60 min easy run", details: "60 minutes with 3 x 40 min blocks", steps_json: JSON.stringify([time("interval", 60)]) },
    { date: "2027-01-05", sport: "Bike", description: "Second", steps_json: "[]" },
    { date: "2027-02-01", sport: "Run", description: "Elsewhere", steps_json: "[]" },
  ], map, dates);
  assert.strictEqual(fitted.length, 1);
  assert.strictEqual(fitted[0].description, "30 min easy run");
  assert.strictEqual(fitted[0].details, "30 minutes with 3 x 40 min blocks");
  const [testDay] = fitWeekToAvailability([{ date: "2027-01-05", sport: "Run", description: "5k", is_benchmark: true, steps: [time("warmup", 10), { type: "interval", condition_type: "distance", condition_value: 5000 }] }], map, dates);
  assert.strictEqual(testDay.steps[1].condition_value, 5000, "the 5 km test stays 5 km");
  console.log("✅ Titles match, stray days are dropped, the 5 km test stays whole");

  // End to end: the AI ignores the limits, the saved week doesn't
  await new Promise((resolve) => db.serialize(resolve));
  await new Promise((resolve) => setTimeout(resolve, 300));
  await run(`INSERT INTO users (id, username, password_hash, training_availability, language, ai_consent) VALUES (1, 'a', 'x', ?, 'en', 1)`, [JSON.stringify(availability)]);
  await run(`INSERT INTO benchmark_tests (user_id, sport_type, test_name, metrics_json, coach_notes) VALUES (1, 'Run', 't', '{}', 'Initial Onboarding Baseline Assessment')`);
  const upcoming = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i);
    return d.toLocaleDateString("en-CA");
  });
  aiReply = "Here you go\n```json\n" + JSON.stringify(upcoming.map((date) => ({ date, sport: "Run", description: "Easy run", target_rooka: 60, details: "Easy", steps_json: JSON.stringify([time("interval", 120)]) }))) + "\n```";
  await tailorOnboardingPlan(1);
  assert.strictEqual(prompts.length, 1);
  assert.ok(!prompts[0].includes("undefined"), "no undefined in the prompt");
  const rows = await all(`SELECT date, sport, steps_json FROM micro_plan WHERE user_id = 1 ORDER BY date`);
  assert.strictEqual(rows.length, 7);
  rows.forEach((row) => {
    const limit = availability[dayOf(row.date)];
    if (!limit.available) assert.strictEqual(row.sport, "Rest", `${row.date} is a day off`);
    else {
      assert.strictEqual(row.sport, "Run");
      assert.ok(minutesOf(JSON.parse(row.steps_json), "Run") <= limit.maxMinutes, `${row.date} fits`);
    }
  });
  console.log("✅ A free-on-3-days athlete gets a week that fits, whatever the AI writes");

  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => {
  console.error("❌", e);
  process.exit(1);
});
