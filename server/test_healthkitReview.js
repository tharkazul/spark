const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rooka-hkreview-")), "test.db");

// Apple Health: which workout the coach reacts to.
const { pickWorkoutToReview: pick } = require("./services/healthkitReview");
const now = Date.parse("2026-12-27T14:00:00Z");
const w = (source, hoursAgo, min = 45) => ({ source, name: `Bike (${source})`, start_date: new Date(now - hoursAgo * 3600e3).toISOString(), moving_time_min: min });
assert.strictEqual(pick([w("Apple Watch", 30), w("TrainerDay", 1)], { garmin: true }, now).source, "TrainerDay");
assert.strictEqual(pick([w("Strava", 1)], {}, now), null);
assert.strictEqual(pick([w("Connect", 1)], { garmin: true }, now), null);
assert.strictEqual(pick([w("Connect", 1)], {}, now).source, "Connect");
assert.strictEqual(pick([w("Suunto", 1)], { suunto: true }, now), null);
assert.strictEqual(pick([w("TrainerDay", 60), w("TrainerDay", 1, 5)], {}, now), null);

console.log("✅ Apple Health reviews");
process.exit(0);
