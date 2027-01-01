// ROO-70: a new athlete's fixed weekly sessions (club hockey, run club) are in the first week, both the
// ready-made one and the AI one, with nothing else on that day and no fitness test on or right after it.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-fixed-sessions-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test";

let aiWeek = null; // (system prompt) => plan
const prompts = [];
const aiPath = require.resolve("./services/ai");
require.cache[aiPath] = {
  id: aiPath, filename: aiPath, loaded: true,
  exports: { generateWithFallback: async (user, system) => { prompts.push(system); return aiWeek ? "```json" + JSON.stringify(aiWeek(system)) + "```" : ""; } },
};

const express = require("express");
const jwt = require("jsonwebtoken");
const db = require("./services/db");
const planning = require("./services/workoutPlanning");
const ct = require("./services/currentTraining");
const onboarding = require("./routes/onboarding");
const all = (sql, p = []) => new Promise((ok, no) => db.all(sql, p, (e, r) => (e ? no(e) : ok(r))));
const run = (sql, p = []) => new Promise((ok, no) => db.run(sql, p, (e) => (e ? no(e) : ok())));

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dates = Array.from({ length: 7 }, (_, i) => {
  const d = new Date();
  d.setDate(d.getDate() + i);
  return d.toLocaleDateString("en-CA");
});
const dayOf = (date) => DAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
const week = (off = [], long = "Sun") => Object.fromEntries(DAYS.map((d) => [d, off.includes(d) ? { available: false, maxMinutes: 0 } : { available: true, maxMinutes: d === long ? 120 : 60 }]));
const isTest = (row) => /5k|5 ?km|benchmark|time trial/i.test(row.description);

(async () => {
  await new Promise((r) => db.serialize(r));
  await new Promise((r) => setTimeout(r, 1200));
  const app = express();
  app.use(express.json());
  app.use("/api/onboarding", onboarding);
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });

  let nextId = 1;
  const athlete = async (sessions, body = {}) => {
    const id = nextId++;
    await run(`INSERT INTO users (id, username, password_hash) VALUES (?, ?, 'x')`, [id, `u${id}`]);
    for (const [title, sport, day, minutes, intensity, active = 1] of sessions) {
      await run(`INSERT INTO recurring_trainings (user_id, title, sport, day_of_week, duration_minutes, intensity, start_time, is_active) VALUES (?, ?, ?, ?, ?, ?, '', ?)`, [id, title, sport, day, minutes, intensity, active]);
    }
    const token = jwt.sign({ id, username: `u${id}` }, process.env.JWT_SECRET);
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/onboarding/finalize`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ language: "en", trainingAvailability: week(), targetEvent: "Rotterdam Marathon", eventDate: "2027-10-10", goalType: "race", ...body }),
    });
    assert.strictEqual(res.status, 200);
    return id;
  };
  const plan = (id) => all(`SELECT * FROM micro_plan WHERE user_id = ? ORDER BY date, id`, [id]);
  const minutes = (rows) => rows.filter((r) => r.sport !== "Rest" && r.source !== "recurring").reduce((s, r) => s + planning.calculateWorkoutDurationMinutes(r), 0);

  // --- The ready-made week, hockey on every weekday ---------------------------------
  for (const answer of [undefined, "km:15-30", "h:5-8"]) {
    for (const date of dates) {
      const day = dayOf(date);
      const rows = await plan(await athlete([["Field Hockey", "Hockey", day, 90, "hard"]], { currentTraining: answer }));
      const label = `${answer} ${day}`;
      const own = rows.filter((r) => r.date === date);
      assert.strictEqual(own.length, 1, `${label}: only the hockey on its day`);
      assert.strictEqual(own[0].description, "Field Hockey", label);
      assert.strictEqual(own[0].source, "recurring");
      assert.strictEqual(own[0].sport, "Run", "recorded on the watch as a run");
      assert.strictEqual(own[0].target_rooka, 65);
      assert.strictEqual(planning.calculateWorkoutDurationMinutes(own[0]), 90, "the app shows its real length");
      assert.deepStrictEqual(rows.map((r) => r.date), dates, `${label}: seven days, one entry each`);
      assert.ok(rows.some((r) => r.sport === "Rest"), `${label}: a rest day is left`);
      const tests = rows.filter(isTest);
      assert.strictEqual(tests.length, 1, `${label}: the test is still there`);
      const before = new Date(`${tests[0].date}T12:00:00Z`);
      before.setUTCDate(before.getUTCDate() - 1);
      assert.notStrictEqual(dayOf(before.toISOString().slice(0, 10)), day, `${label}: no test the day after hard hockey`);
      for (const r of rows.filter((x) => x.source !== "recurring" && x.sport !== "Rest" && !isTest(x))) {
        assert.ok(planning.calculateWorkoutDurationMinutes(r) <= (dayOf(r.date) === "Sun" ? 120 : 60), `${label}: within the day's limit`);
      }
    }
  }
  console.log("✅ Ready-made week: hockey on any day, alone on it, and no test on top or right after");

  // --- Other cases ------------------------------------------------------------------
  const before = await plan(await athlete([]));
  const paused = await plan(await athlete([["Tennis", "Tennis", dayOf(dates[2]), 60, "moderate", 0]]));
  assert.deepStrictEqual(paused.map((r) => [r.date, r.sport, r.description, r.source]), before.map((r) => [r.date, r.sport, r.description, r.source]), "a paused session changes nothing");
  const offDay = dayOf(dates[3]);
  const off = await plan(await athlete([["Yoga Flow", "CrossTraining", offDay, 60, "easy"]], { trainingAvailability: week([offDay]) }));
  assert.deepStrictEqual(off.filter((r) => r.date === dates[3]).map((r) => r.description), ["Yoga Flow"], "also on a day without rooka training");
  const both = await plan(await athlete([["Gym", "Strength", dayOf(dates[2]), 45, "moderate"], ["Run club", "Run", dayOf(dates[2]), 60, "moderate"]]));
  assert.deepStrictEqual(both.filter((r) => r.date === dates[2]).map((r) => r.description).sort(), ["Gym", "Run club"], "two on one day");
  for (const currentTraining of ["h:5-8", "h:12+"]) {
    const two = [["Field Hockey", "Hockey", dayOf(dates[3]), 90, "hard"], ["Run club", "Run", dayOf(dates[6]), 60, "moderate"]];
    const rows = await plan(await athlete(two, { currentTraining, targetEvent: "" }));
    assert.strictEqual(rows.filter((r) => r.sport === "Rest").length, 1, "a busy week keeps a rest day");
    assert.strictEqual(rows.filter((r) => r.source === "recurring").length, 2);
    assert.strictEqual(rows.filter(isTest).length, 1);
  }
  const every = await plan(await athlete(DAYS.map((d) => ["Swim Club", "Swim", d, 60, "moderate"])));
  assert.ok(every.length === 7 && every.every((r) => r.source === "recurring"), "a full week of their own");
  console.log("✅ Paused, on a day off, two on a day, every day");

  // --- What they say they train includes their own sessions -------------------------
  const day3 = dayOf(dates[3]);
  const hockey = ["Field Hockey", "Hockey", day3, 90, "hard"];
  const tri = { targetEvent: "Ironman 70.3 Nice", eventDate: "2027-10-10", currentTraining: "h:3-5" };
  const without = minutes(await plan(await athlete([], tri)));
  const withHockey = minutes(await plan(await athlete([hockey], tri)));
  assert.ok(Math.abs(without - 90 - withHockey) <= 15, `hours count all sports: ${without} without, ${withHockey} + 90 with hockey`);
  const answerKm = ct.parseAnswer("km:15-30");
  const rt = { sport: "Hockey", duration_minutes: 90 };
  const km = require("./services/seasonPlan").EVENT_TYPES.marathon;
  assert.ok(!/already part/.test(ct.firstWeekRule(answerKm, km, 480, [rt])), "km are only running");
  assert.match(ct.firstWeekRule(answerKm, km, 480, [{ ...rt, sport: "Run" }]), /already part of that total/);
  console.log(`✅ The answer includes them: ${without} min without hockey, ${withHockey} + 90 with`);

  // --- The AI week ------------------------------------------------------------------
  const id = await athlete([["Field Hockey", "Hockey", dayOf(dates[2]), 90, "hard"]]);
  // An AI that ignores the rule: hockey itself, an interval run on top, and the test the day after.
  aiWeek = () => [
    { date: dates[0], sport: "Run", description: "Easy run", details: "Easy", steps: [{ type: "interval", condition_type: "time", condition_value: 30, zone: 2 }] },
    { date: dates[1], sport: "Rest", description: "Rest" },
    { date: dates[2], sport: "Run", description: "Hard intervals", details: "", steps: [{ type: "interval", condition_type: "time", condition_value: 50, zone: 4 }] },
    { date: dates[3], sport: "Run", description: "5k benchmark", is_benchmark: true, steps: [{ type: "interval", condition_type: "distance", condition_value: 5000 }] },
    { date: dates[4], sport: "Rest", description: "Rest" },
    { date: dates[5], sport: "Run", description: "Long run", details: "", steps: [{ type: "interval", condition_type: "time", condition_value: 55, zone: 2 }] },
    { date: dates[6], sport: "Rest", description: "Rest" },
  ];
  await run(`UPDATE users SET ai_consent = 1 WHERE id = ?`, [id]);
  await onboarding.tailorOnboardingPlan(id);
  const prompt = prompts[prompts.length - 1];
  assert.match(prompt, new RegExp(`${dates[2]}\\): TAKEN by the athlete's own weekly session "Field Hockey" \\(90 min, hard\\)`));
  assert.ok(!prompt.includes(`BENCHMARK ASSESSMENT: ${dates[2]}`) && !prompt.includes(`BENCHMARK ASSESSMENT: ${dates[3]}`));
  const ai = await plan(id);
  assert.deepStrictEqual(ai.map((r) => r.date), dates);
  assert.deepStrictEqual([ai[2].description, ai[2].source], ["Field Hockey", "recurring"]);
  assert.ok(!ai.some((r) => r.description === "Hard intervals"), "nothing on top, and not moved elsewhere");
  const test = ai.find((r) => r.description === "5k benchmark");
  assert.ok(test && test.date !== dates[2] && test.date !== dates[3], `the test moved to ${test && test.date}`);
  aiWeek = null;
  await onboarding.tailorOnboardingPlan(id);
  assert.strictEqual((await plan(id)).length, 7, "an AI that doesn't answer leaves the week alone");
  console.log("✅ AI week: told about the hockey, and corrected when it plans over it");

  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log("\nAll fixed session tests passed.");
  process.exit(0);
})().catch((e) => { console.error("❌", e); process.exit(1); });
