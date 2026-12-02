// Which days get a morning message (morningSchedule.morningMessageReason): races, the first
// week, injuries, key sessions and recovery warnings do; rest days and routine sessions don't.
const assert = require("assert");
const { morningMessageReason: reason, isKeySession } = require("./services/morningSchedule");

const ok = (label) => console.log(`✅ ${label}`);
const today = "2026-12-02";
const steps = (arr) => JSON.stringify(arr);
const t = (min, zone) => ({ type: "step", condition_type: "time", condition_value: min, zone });

const easyRun = { sport: "Run", description: "Easy run", steps_json: steps([t(10, 1), t(30, 2), t(5, 1)]) };
const tempoRun = { sport: "Run", description: "Tempo", steps_json: steps([t(10, 1), t(20, 3), t(10, 1)]) };
const intervals = {
  sport: "Run",
  description: "Track",
  steps_json: steps([
    t(15, 1),
    { type: "repeat", iterations: 6, steps: [{ condition_type: "distance", condition_value: 800, target_type: "pace.exact", target_value: "3:50" }, t(2, 1)] },
    t(10, 1),
  ]),
};
const longRide = { sport: "Ride", description: "Endurance ride", steps_json: steps([t(100, 2)]) };
const longRunKm = { sport: "Run", description: "Long run", steps_json: steps([{ condition_type: "distance_km", condition_value: 18, zone: 2 }]) };
const noSteps = (description) => ({ sport: "Run", description, steps_json: "[]" });
const rest = { sport: "Rest", description: "Rest day", steps_json: "[]" };
const base = { today, signupDay: "2026-10-01", workouts: [easyRun], daysUntilRace: 40, biometrics: [] };

// --- Key sessions --------------------------------------------------------------
assert.strictEqual(isKeySession(easyRun), false);
assert.strictEqual(isKeySession(tempoRun), true, "a zone 3 block");
assert.strictEqual(isKeySession(intervals), true, "repeats with a pace target");
assert.strictEqual(isKeySession(longRide), true, "100 minutes");
assert.strictEqual(isKeySession(longRunKm), true, "18 km at about 6 min/km");
assert.strictEqual(isKeySession(noSteps("Drempeltraining")), true, "Dutch title, no steps");
assert.strictEqual(isKeySession(noSteps("Rodaje suave")), false);
assert.strictEqual(isKeySession({ ...rest, description: "Rest, no intervals today" }), false, "rest is never key");
ok("Key sessions: hard blocks, intervals and long sessions");

// --- Which days ----------------------------------------------------------------
assert.strictEqual(reason(base), null, "a routine easy run");
assert.strictEqual(reason({ ...base, workouts: [] }), null, "nothing planned");
assert.strictEqual(reason({ ...base, workouts: [rest] }), null, "a rest day");
assert.strictEqual(reason({ ...base, workouts: [easyRun, tempoRun] }), "key_session");
assert.strictEqual(reason({ ...base, raceToday: true, workouts: [] }), "race_today");
assert.strictEqual(reason({ ...base, raceYesterday: true, workouts: [] }), "race_yesterday");
assert.strictEqual(reason({ ...base, daysUntilRace: 3, workouts: [rest] }), "race_soon");
assert.strictEqual(reason({ ...base, daysUntilRace: 4 }), null);
assert.strictEqual(reason({ ...base, signupDay: "2026-11-26", workouts: [rest] }), "first_week", "day 7 of the first week");
assert.strictEqual(reason({ ...base, signupDay: "2026-11-25" }), null, "day 8");
assert.strictEqual(reason({ ...base, signupDay: null }), null, "unknown signup day");
assert.strictEqual(reason({ ...base, constraintsToday: 1 }), "constraint");
ok("Races, the first week and injuries get one; rest and routine days don't");

// --- Recovery warnings ---------------------------------------------------------
const week = [3, 4, 5, 6, 7, 8, 9].map((d) => ({ date: `2026-11-${String(30 - d + 2).padStart(2, "0")}`, resting_hr: 50, sleep_minutes: 450 }));
assert.strictEqual(reason({ ...base, biometrics: [{ date: today, sleep_minutes: 340, resting_hr: 50 }, ...week] }), "short_sleep");
assert.strictEqual(reason({ ...base, biometrics: [{ date: today, sleep_minutes: 450, resting_hr: 56 }, ...week] }), "resting_hr_up");
assert.strictEqual(reason({ ...base, biometrics: [{ date: today, sleep_minutes: 450, resting_hr: 54 }, ...week] }), null, "4 bpm up");
assert.strictEqual(reason({ ...base, biometrics: week }), null, "today's reading hasn't synced: older ones don't count");
assert.strictEqual(reason({ ...base, biometrics: [{ date: today, sleep_minutes: 450, resting_hr: 60 }, week[0]] }), null, "too little history for a baseline");
assert.strictEqual(reason({ ...base, workouts: [rest], biometrics: [{ date: today, sleep_minutes: 300, resting_hr: 50 }, ...week] }), null, "a bad night on a rest day");
ok("Recovery warnings: this morning's short sleep or raised resting heart rate, on a training day");

console.log("All morning day checks passed.");
