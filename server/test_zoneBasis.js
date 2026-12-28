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

  console.log("✅ Zone basis: own table, max HR, age estimate, FTP, and nothing for a stand-in");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
