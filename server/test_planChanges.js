// What the coach changed in the plan from the chat (services/planChanges.js): the summaries
// keep only sport, minutes, hardest zone and rooka target, and the classification tells
// longer, shorter, harder, easier, moved, swapped, cancelled and added apart.
const path = require("path");
const os = require("os");
process.env.DB_PATH = path.join(os.tmpdir(), `rooka_planchanges_test_${process.pid}.db`);
const assert = require("assert");
const { summarize, classify } = require("./services/planChanges");

const ok = (label) => console.log(`✅ ${label}`);
const step = (min, zone) => ({ condition_type: "time", condition_value: min, zone });
const row = (date, sport, steps, extra = {}) => ({ date, sport, steps_json: JSON.stringify(steps), description: "secret text", details: "more text", ...extra });
const S = (...rows) => rows.map(summarize);
const kinds = (before, after, day = "2026-12-02") => classify(day, before, after).kinds;

// --- Summaries keep no text ---------------------------------------------------
const s = summarize(row("2026-12-02", "Run", [step(10, 1), { type: "repeat", iterations: 5, steps: [step(3, 4), step(2, 1)] }, step(10, 1)], { target_rooka: 61.4 }));
assert.deepStrictEqual(s, { date: "2026-12-02", sport: "Run", min: 45, zone: 4, rooka: 61 });
assert.ok(!JSON.stringify(s).includes("secret"), "no description or details");
assert.deepStrictEqual(summarize({ date: "2026-12-03", sport: "Ride", steps: [step(60, 2)] }).min, 60, "coach entries carry steps as an array");
ok("Summaries: sport, minutes, hardest zone, rooka target; no text");

// --- Kinds of change -----------------------------------------------------------
const easy40 = row("2026-12-02", "Run", [step(40, 2)]);
assert.deepStrictEqual(kinds(S(easy40), S(row("2026-12-02", "Run", [step(45, 2)]))), ["longer"], "add 5 minutes");
assert.deepStrictEqual(kinds(S(easy40), S(row("2026-12-02", "Run", [step(30, 2)]))), ["shorter"]);
assert.deepStrictEqual(kinds(S(easy40), S(row("2026-12-02", "Run", [step(10, 2), step(20, 4), step(10, 1)]))), ["harder"]);
assert.deepStrictEqual(kinds(S(row("2026-12-02", "Run", [step(40, 4)])), S(easy40)), ["easier"]);
assert.deepStrictEqual(kinds(S(easy40), S(row("2026-12-04", "Run", [step(40, 2)]))), ["moved to another day"]);
assert.deepStrictEqual(kinds(S(easy40), S(row("2026-12-02", "Ride", [step(60, 2)]))), ["swapped sport"]);
assert.deepStrictEqual(kinds(S(easy40), S(row("2026-12-02", "Rest", []))), ["cancelled (rest)"]);
assert.deepStrictEqual(kinds([], S(row("2026-12-05", "Swim", [step(30, 2)]))), ["added a session"]);
assert.deepStrictEqual(kinds(S(easy40), S(easy40)), ["rewritten (same length and zone)"]);
assert.deepStrictEqual(
  kinds(S(easy40, row("2026-12-03", "Ride", [step(60, 2)])), S(row("2026-12-02", "Run", [step(50, 2)]), row("2026-12-03", "Rest", []))).sort(),
  ["cancelled (rest)", "longer"],
  "one change, two things",
);
ok("Longer, shorter, harder, easier, moved, swapped, cancelled, added");

// --- When, and how many days ---------------------------------------------------
assert.strictEqual(classify("2026-12-02", S(easy40), S(easy40)).when, "today");
assert.strictEqual(classify("2026-12-01", S(easy40), S(easy40)).when, "tomorrow");
assert.strictEqual(classify("2026-11-28", S(easy40), S(easy40)).when, "later this week");
const week = classify("2026-12-02", [], S(...[2, 3, 4, 5].map((d) => row(`2026-12-0${d}`, "Run", [step(30, 2)]))));
assert.strictEqual(week.days, 4);
ok("How far ahead, and how many days");

console.log("All plan change checks passed.");
process.exit(0);
