/**
 * ROO-30: seconds written into a "time" step (a 10-minute warm-up stored as 600) ran for
 * 10 hours on an Apple Watch. The shared rule lives in services/stepUnits.js; the app's twin
 * (src/domain/stepUnits.ts) is checked against it in src/domain/__tests__/stepUnits.test.ts.
 */
const path = require("path");
const os = require("os");
// The Suunto and Garmin modules load the database: use a throwaway one, never a real file.
process.env.DB_PATH = path.join(os.tmpdir(), `rooka_test_step_units_${process.pid}.db`);
const assert = require("assert");
const units = require("./services/stepUnits");
const { planDayTargetRooka } = require("./services/zones");
const { plannedMinutes } = require("./services/morningSchedule");
const garmin = require("./services/garminTraining");
const suunto = require("./routes/suunto");

const ok = (label) => console.log(`✅ ${label}`);

// A threshold session as the weekly planner stored it: seconds in the warm-up and cool-down.
const THRESHOLD_RUN = [
  { type: "warmup", exerciseName: "Warm-up", condition_type: "time", condition_value: 600, target_type: "no.target" },
  {
    type: "repeat",
    iterations: 3,
    steps: [
      { type: "interval", exerciseName: "Threshold", condition_type: "distance", condition_value: 1300, target_type: "pace.exact", target_value: "4:35" },
      { type: "rest", condition_type: "time_sec", condition_value: 120, target_type: "heart.rate.zone", zone: 1 },
    ],
  },
  { type: "cooldown", exerciseName: "Cool-down", condition_type: "time", condition_value: 300, target_type: "no.target" },
];
// A home strength session with the same fault: planned at over 600 minutes.
const HOME_STRENGTH = [
  { type: "warmup", exerciseName: "Mobility", condition_type: "time", condition_value: 300, target_type: "no.target" },
  { type: "repeat", iterations: 3, steps: [
    { type: "interval", exerciseName: "Bodyweight Squat", condition_type: "reps", condition_value: 16, target_type: "no.target" },
    { type: "rest", condition_type: "time_sec", condition_value: 60, target_type: "no.target" },
  ] },
  { type: "repeat", iterations: 3, steps: [
    { type: "interval", exerciseName: "Plank", condition_type: "time_sec", condition_value: 45, target_type: "no.target" },
    { type: "rest", condition_type: "time_sec", condition_value: 45, target_type: "no.target" },
  ] },
  { type: "cooldown", exerciseName: "Stretching", condition_type: "time", condition_value: 300, target_type: "no.target" },
];

// 1. Saving: the warm-up and cool-down become time_sec; nothing else moves.
const fixed = units.normalizeStepUnits(THRESHOLD_RUN);
assert.strictEqual(fixed.changed, 2);
assert.strictEqual(fixed.steps[0].condition_type, "time_sec");
assert.strictEqual(fixed.steps[2].condition_type, "time_sec");
assert.strictEqual(fixed.steps[0].condition_value, 600, "the value stays: it was seconds all along");
assert.deepStrictEqual(fixed.steps[1], THRESHOLD_RUN[1], "intervals and rests untouched");
assert.strictEqual(THRESHOLD_RUN[0].condition_type, "time", "the input is not modified");
ok("save: a 600 warm-up and 300 cool-down become time_sec, the rest of the session is untouched");

// 2. The planned load and duration follow: 614 minutes / 466 rooka was the symptom.
const before = plannedMinutes(HOME_STRENGTH, "Strength");
const strengthDay = units.normalizePlanDay({ sport: "Strength", steps: HOME_STRENGTH.map((s) => ({ ...s })) });
const after = plannedMinutes(strengthDay.steps, "Strength");
assert.ok(before > 600, `before: ${before} min`);
assert.ok(after > 10 && after < 30, `after: ${after} min`);
const loadBefore = planDayTargetRooka({ sport: "Strength", steps: HOME_STRENGTH });
const loadAfter = planDayTargetRooka(strengthDay);
assert.ok(loadBefore > 300 && loadAfter < 60, `load ${loadBefore} -> ${loadAfter}`);
ok(`planned strength session: ${Math.round(before)} -> ${Math.round(after)} min, load ${loadBefore} -> ${loadAfter} rooka`);

// 3. Stored strings: rewritten only when something changed; unreadable or empty left alone.
const json = JSON.stringify(THRESHOLD_RUN);
assert.notStrictEqual(units.normalizeStepsJson(json), json);
assert.strictEqual(JSON.parse(units.normalizeStepsJson(json))[2].condition_type, "time_sec");
const good = JSON.stringify([{ type: "warmup", condition_type: "time", condition_value: 10 }]);
assert.strictEqual(units.normalizeStepsJson(good), good, "a correct workout keeps its exact string");
for (const raw of ["[]", "", "not json", null, undefined]) assert.strictEqual(units.normalizeStepsJson(raw), raw);
const daySteps = units.normalizePlanDay({ steps_json: json });
assert.strictEqual(JSON.parse(daySteps.steps_json)[0].condition_type, "time_sec");
ok("steps_json strings: rewritten only when needed, bad input passed through");

// 4. Cases that must stay minutes, and the reading rule.
const sec = units.timeStepSeconds;
assert.strictEqual(sec({ type: "warmup", condition_type: "time", condition_value: 10 }), 600);
assert.strictEqual(sec({ type: "interval", condition_type: "time", condition_value: 35 }), 2100);
assert.strictEqual(sec({ type: "interval", condition_type: "time", condition_value: 180 }), 10800, "a 180-minute long ride stays 3 hours");
assert.strictEqual(sec({ type: "rest", condition_type: "time_sec", condition_value: 90 }), 90, "a 90 s rest stays 90 s");
assert.strictEqual(sec({ type: "rest", condition_type: "time", condition_value: 90 }), 90, "a 90-minute rest is 90 seconds");
assert.strictEqual(sec({ type: "warmup", condition_type: "time", condition_value: 45 }), 2700, "a 45-minute warm-up is possible");
assert.strictEqual(sec({ type: "interval", condition_type: "reps", condition_value: 10 }), null);
const longRide = [{ type: "interval", condition_type: "time", condition_value: 180 }];
assert.strictEqual(units.normalizeStepUnits(longRide).changed, 0);
assert.strictEqual(units.normalizeStepUnits([{ type: "repeat", iterations: 4, steps: [{ type: "interval", condition_type: "time", condition_value: 300 }] }]).changed, 1, "4 x 300 is seconds");
assert.strictEqual(units.normalizeStepUnits([{ type: "interval", condition_type: "time", condition_value: 240 }]).changed, 0, "a single 240 is left as written");
ok("reading: 180-minute ride, 90 s rest, 45-minute warm-up stay as meant");

// 5. Watch exports: Garmin and Suunto send the warm-up as 10 minutes.
const garminWarmup = garmin.toGarminSteps([THRESHOLD_RUN[0]], "RUNNING")[0];
assert.strictEqual(garminWarmup.durationType, "TIME");
assert.strictEqual(garminWarmup.durationValue, 600);
const suuntoWarmup = suunto.buildGuideStep(THRESHOLD_RUN[0], "run", null);
assert.strictEqual(suuntoWarmup.trigger.value, 600, `Suunto sends ${suuntoWarmup.trigger.value} s (was 36000)`);
const suuntoTen = suunto.buildGuideStep({ type: "warmup", condition_type: "time", condition_value: 10 }, "run", null);
assert.strictEqual(suuntoTen.trigger.value, 600);
ok("Garmin and Suunto send a 600 warm-up as 10 minutes");

console.log("\n🎉 All step unit tests passed!");
process.exit(0);
