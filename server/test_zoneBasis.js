// "Based on ..." under a workout: what the athlete's zones rest on, and nothing when that is a guess.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rooka-basis-")), "test.db");
process.env.JWT_SECRET = "test";
const db = require("./services/db");
const athleteZones = require("./services/athleteZones");
const zones = require("./services/zones");
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
const metric = (id, m, v) => run(`INSERT INTO athlete_metrics (user_id, metric, value) VALUES (?, ?, ?)`, [id, m, String(v)]);

(async () => {
  await new Promise((r) => setTimeout(r, 1500)); // tables are made as the module loads
  const born = `${new Date().getFullYear() - 40}-01-01`;
  for (const [id, dob] of [[1, null], [2, born], [3, born], [4, born], [5, null]]) {
    await run(`INSERT INTO users (id, username, password_hash, date_of_birth) VALUES (?, ?, 'x', ?)`, [id, `athlete${id}`, dob]);
  }
  const get = athleteZones.resolveZonesForUser;

  let z = await get(1, "Run");
  assert.ok(z.hrZones, "still scored with the stand-in");
  assert.strictEqual(z.hrBasis, null, "a stand-in is not shown as the athlete's own");
  await athleteZones.seedDefaultZones(1);
  assert.strictEqual((await get(1, "Run")).hrBasis, null, "nor once it has been saved at onboarding");

  z = await get(2, "Run");
  assert.deepStrictEqual(z.hrBasis, { kind: "age", value: 180 });
  await athleteZones.seedDefaultZones(2);
  assert.deepStrictEqual((await get(2, "Run")).hrBasis, { kind: "age", value: 180 });

  await metric(3, "max_hr", 184);
  await athleteZones.seedDefaultZones(3);
  assert.deepStrictEqual((await get(3, "Run")).hrBasis, { kind: "max_hr", value: 184 });

  await athleteZones.saveZones(4, "default", "hr", zones.buildHrZones(175), "manual");
  assert.deepStrictEqual((await get(4, "Run")).hrBasis, { kind: "own" });

  await metric(5, "ftp", 250);
  await athleteZones.seedDefaultZones(5);
  assert.deepStrictEqual((await get(5, "Bike")).powerBasis, { kind: "ftp", value: 250 });
  assert.strictEqual((await get(5, "Run")).powerBasis, null, "cycling power is not running power");
  await athleteZones.saveZones(5, "Run", "power", zones.buildPowerZones(300), "manual");
  assert.deepStrictEqual((await get(5, "Run")).powerBasis, { kind: "own" });

  // Pace zones, from the table approved for ROO-73. "4:34" is where Z2 ends and Z3 starts.
  const limits = (sport, sec) => zones.buildPaceZones(sport, sec).slice(0, 4).map((b) => zones.formatPace(b.min));
  assert.deepStrictEqual(limits("Run", 240), ["5:10", "4:34", "4:14", "3:58"]);
  assert.deepStrictEqual(limits("Run", 300), ["6:27", "5:42", "5:18", "4:57"]);
  assert.deepStrictEqual(limits("Run", 360), ["7:44", "6:50", "6:22", "5:56"]);
  assert.deepStrictEqual(limits("Swim", 90), ["1:48", "1:39", "1:34", "1:28"]);
  assert.deepStrictEqual(limits("Swim", 108), ["2:10", "1:59", "1:52", "1:46"]);
  assert.deepStrictEqual(limits("Swim", 130), ["2:36", "2:23", "2:15", "2:07"]);
  assert.strictEqual(zones.buildPaceZones("Bike", 240), null);
  for (const [raw, sec] of [["4:15", 255], ["4:15 min/km", 255], ["1:48/100m", 108], ["4:10-4:20/km", 255], ["12.5 km/h", null], ["fast", null], [null, null]]) {
    assert.strictEqual(zones.parsePace(raw), sec, String(raw));
  }
  assert.strictEqual(Math.round(zones.parsePace("6:50/mi")), 255);
  assert.strictEqual(Math.round(zones.parsePace("6:50 min/mile")), 255);
  assert.strictEqual(zones.buildPaceZones("Run", zones.parsePace("0:45")), null, "a typo gives no zones");

  assert.deepStrictEqual([(await get(1, "Run")).paceZones, (await get(1, "Run")).paceBasis], [null, null]);
  await metric(1, "Threshold Pace", "5:00 min/km");
  await metric(1, "css", "1:48");
  z = await get(1, "Run");
  assert.deepStrictEqual(z.paceBasis, { kind: "threshold_pace", value: 300 });
  assert.deepStrictEqual(z.paceZones[3], { zone: 4, min: 297, max: 318 });
  assert.deepStrictEqual((await get(1, "Swim")).paceBasis, { kind: "css", value: 108 });
  assert.strictEqual((await get(1, "Bike")).paceZones, null);
  const text = await athleteZones.formatPaceZonesForPrompt(1);
  assert.ok(text.includes("Run (from threshold pace 5:00): Z1 slower than 6:27/km, Z2 6:27-5:42/km"), text);
  assert.ok(text.includes("Z5 faster than 1:46/100m"), text);
  assert.strictEqual(await athleteZones.formatPaceZonesForPrompt(2), "");
  // The rooka score doesn't look at them.
  const step = [{ type: "interval", condition_type: "time", condition_value: 10, target_type: "pace.exact", target_value: "4:50" }];
  assert.strictEqual(zones.scoreSteps(step, { sport: "Run" }), 13);
  console.log("✅ Pace zones: the approved table, other notations, and the same ranges for the coach");

  console.log("✅ Zone basis: own table, max HR, age estimate, FTP, and nothing for a stand-in");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
