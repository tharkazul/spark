// Swim strokes, drills and gear: one list for the Garmin export and the app's workout page.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rooka-swim-")), "test.db");
process.env.JWT_SECRET = "test";
const { strokeOf, drillOf, gearIn, SWIM_STEP_RULE } = require("./services/swimTerms");

assert.deepStrictEqual(gearIn("Freestyle with pull buoy and paddles"), ["SWIM_PULL_BUOY", "SWIM_PADDLES"]);
assert.deepStrictEqual(gearIn("Benen met vinnen en plankje"), ["SWIM_FINS", "SWIM_KICKBOARD"]);
for (const [text, key] of [["Kraul mit Flossen", "SWIM_FINS"], ["Battements avec planche", "SWIM_KICKBOARD"], ["Crol con aletas", "SWIM_FINS"], ["Pernada com prancha", "SWIM_KICKBOARD"], ["Respiration avec tuba", "SWIM_SNORKEL"]]) {
  assert.deepStrictEqual(gearIn(text), [key], text);
}
for (const text of ["Easy freestyle, no paddles", "Crawl zonder vinnen", "Kraul ohne Flossen", "Crawl sans palmes", "Finish strong", "", null]) {
  assert.deepStrictEqual(gearIn(text), [], String(text));
}
assert.deepStrictEqual(gearIn("First set without fins, second set with fins"), ["SWIM_FINS"]);
assert.strictEqual(strokeOf("Rugslag rustig"), "BACKSTROKE");
assert.strictEqual(drillOf("Kick with fins"), "KICK");

// The app has its own copy; the patterns have to stay the same.
const read = (f) => fs.readFileSync(path.join(__dirname, f), "utf8").replace(/'/g, '"');
const patterns = (src) => [...src.matchAll(/\["(SWIM_\w+)", (\/.*\/i)\]/g)].map((m) => `${m[1]} ${m[2]}`);
const [server, app] = [read("services/swimTerms.js"), read("../src/domain/swimTerms.ts")];
assert.strictEqual(patterns(server).length, 5);
assert.deepStrictEqual(patterns(app), patterns(server));
const without = (src) => src.match(/const WITHOUT = (.*);/)[1];
assert.strictEqual(without(app), without(server));

// Every place that writes a plan names swim steps the same way.
for (const f of ["services/workoutPlanning.js", "routes/activities.js"]) assert.ok(read(f).includes("${SWIM_STEP_RULE}"), f);
assert.ok(require("./routes/chat").COACH_CHAT_RULES.includes(SWIM_STEP_RULE), "chat rules carry the swim rule");
console.log("✅ Swim terms: six languages, 'without', and the same patterns in app and server");
process.exit(0);
