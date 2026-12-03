// Gym days that train (services/strengthTraining.js): the recent sessions the coach progresses
// from, the example it copies, and the rule in every prompt that writes Strength workouts.
// Tharaka, 3 Dec 2026: "gym sessions are quite timid".
const path = require("path");
const os = require("os");
process.env.DB_PATH = path.join(os.tmpdir(), `rooka_strength_test_${process.pid}.db`);
const assert = require("assert");
const db = require("./services/db");
const { STRENGTH_RULE, STRENGTH_EXAMPLE_STEPS, describeStrengthSteps, getStrengthHistoryText } = require("./services/strengthTraining");
const { calculateWorkoutDurationMinutes } = require("./services/workoutPlanning");

const ok = (label) => console.log(`✅ ${label}`);
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));

(async () => {
  await new Promise((r) => setTimeout(r, 1500));

  // --- The example is a real session ------------------------------------------------
  assert.deepStrictEqual(describeStrengthSteps(STRENGTH_EXAMPLE_STEPS), [
    "Barbell Back Squat 4x6 @ 80 kg",
    "Romanian Deadlift 3x8 @ 70 kg",
    "Bulgarian Split Squat 3x16 @ 16 kg",
    "Pallof Press 3x12",
  ]);
  const mins = calculateWorkoutDurationMinutes({ sport: "Strength", steps_json: JSON.stringify(STRENGTH_EXAMPLE_STEPS) });
  assert.ok(mins >= 40 && mins <= 55, `example lasts about 45 min in the app (got ${mins})`);
  ok("Example: heavy compound lifts, about 45 minutes");

  // --- Summaries ----------------------------------------------------------------------
  assert.deepStrictEqual(
    describeStrengthSteps(JSON.stringify([
      { type: "interval", exerciseName: "Deadlift", condition_type: "reps", condition_value: 5, weight: 100 },
      { type: "rest", condition_type: "time_sec", condition_value: 120 },
      { type: "interval", exerciseName: "Deadlift", condition_type: "reps", condition_value: 5, weight: 110 },
      { type: "repeat", iterations: 4, steps: [{ type: "interval", exerciseName: "Farmers Carry", condition_type: "distance", condition_value: 50, weight: 32 }] },
      { type: "interval", exerciseName: "Plank", condition_type: "time_sec", condition_value: 45 },
    ])),
    ["Deadlift 2x5 @ 100-110 kg", "Farmers Carry 4x50 m @ 32 kg", "Plank 1x45 s"],
  );
  assert.deepStrictEqual(describeStrengthSteps("not json"), []);
  ok("Summaries: sets counted, load ranges, carries and holds");

  // --- History from the plan, not from run best efforts --------------------------------
  await run(`INSERT INTO users (id, username) VALUES (1, 'lifter')`);
  const steps = (kg) => JSON.stringify([{ type: "repeat", iterations: 4, steps: [{ type: "interval", exerciseName: "Barbell Back Squat", condition_type: "reps", condition_value: 6, weight: kg }] }]);
  await run(`INSERT INTO micro_plan (user_id, date, sport, description, steps_json) VALUES (1, '2026-11-24', 'Strength', 'Legs', ?)`, [steps(75)]);
  await run(`INSERT INTO micro_plan (user_id, date, sport, description, steps_json) VALUES (1, '2026-12-01', 'Strength', 'Legs', ?)`, [steps(77.5)]);
  await run(`INSERT INTO micro_plan (user_id, date, sport, description, steps_json) VALUES (1, '2026-12-05', 'Strength', 'Legs', ?)`, [steps(80)]);
  await run(`INSERT INTO micro_plan (user_id, date, sport, description, steps_json) VALUES (1, '2026-10-01', 'Strength', 'Old', ?)`, [steps(50)]);
  await run(`INSERT INTO activities (id, user_id, name, sport_type, start_date, moving_time_min, sets_json) VALUES (1, 1, 'Gym', 'WeightTraining', '2026-12-01T18:00:00Z', 52.4, '[]')`);
  await run(`INSERT INTO activities (id, user_id, name, sport_type, start_date, moving_time_min, sets_json) VALUES (2, 1, 'Run', 'Run', '2026-12-02T07:00:00Z', 40, ?)`, [JSON.stringify([{ name: "5k", time: 1300 }])]);
  await run(`INSERT INTO activities (id, user_id, name, sport_type, start_date, moving_time_min) VALUES (3, 1, 'Gym', 'strength_training', '2026-11-27T18:00:00Z', 45)`);

  const text = await getStrengthHistoryText(1, "2026-12-03");
  const lines = text.split("\n");
  assert.ok(lines[1].startsWith("- 2026-12-01 (done, 52 min recorded): Barbell Back Squat 4x6 @ 77.5 kg"), lines[1]);
  assert.ok(lines[2].startsWith("- 2026-11-24 (no strength session recorded that day)"), lines[2]);
  assert.ok(text.includes("recorded without a plan (loads unknown): 2026-11-27"), "unplanned gym day");
  assert.ok(!text.includes("2026-12-05"), "no future sessions");
  assert.ok(!text.includes("2026-10-01"), "only the last 6 weeks");
  assert.ok(!text.includes("5k"), "run best efforts are not strength history");
  assert.ok((await getStrengthHistoryText(2, "2026-12-03")).startsWith("No gym sessions"), "nothing yet");
  ok("History: planned loads, done or not, newest first, no run PBs");

  // --- The rule is in every prompt that writes gym sessions -----------------------------
  const { COACH_CHAT_RULES } = require("./routes/chat");
  assert.ok(COACH_CHAT_RULES.includes(STRENGTH_RULE), "chat rules carry the strength rule");
  assert.ok(!COACH_CHAT_RULES.includes("{{"), "every placeholder in the chat rules is filled");
  assert.ok(COACH_CHAT_RULES.includes('"exerciseName":"Romanian Deadlift"'), "chat example is the heavy session");
  const fs = require("fs");
  for (const f of ["services/workoutPlanning.js", "routes/activities.js"]) {
    const src = fs.readFileSync(path.join(__dirname, f), "utf8");
    assert.ok(src.includes("${STRENGTH_RULE}") && src.includes("STRENGTH_EXAMPLE_STEPS"), `${f} uses the shared rule and example`);
    assert.ok(!src.includes("3x10 reps (90s rest)"), `${f} no longer has the light example`);
  }
  ok("Rule and example in the chat, the weekly planner and the plan generator");

  console.log("All strength training checks passed.");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
