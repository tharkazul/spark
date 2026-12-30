// The birth year from onboarding: max heart rate and zones follow the athlete's age every year.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rooka-birth-")), "test.db");
process.env.JWT_SECRET = "test";
const db = require("./services/db");
const athleteFacts = require("./services/athleteFacts");
const athleteZones = require("./services/athleteZones");
const zones = require("./services/zones");
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
const maxHr = async (id) => (await athleteFacts.listMetrics(id)).find((m) => m.key === "max_hr");
const top = async (id) => (await athleteZones.resolveZonesForUser(id, "Run")).hrZones.at(-1).max;
const year = new Date().getFullYear();
const born = (age) => `${year - age}-01-01`;

(async () => {
  await new Promise((r) => setTimeout(r, 1500)); // tables are made as the module loads
  const users = [[1, born(40)], [2, born(40)], [3, born(40)], [4, null], [5, born(5)]];
  for (const [id, dob] of users) {
    await run(`INSERT INTO users (id, username, password_hash, date_of_birth) VALUES (?, ?, 'x', ?)`, [id, `athlete${id}`, dob]);
  }

  assert.strictEqual(await athleteZones.refreshAgeEstimate(1), true);
  await athleteZones.seedDefaultZones(1);
  assert.strictEqual((await maxHr(1)).value, "180");
  assert.strictEqual(await top(1), 180);
  assert.strictEqual(await athleteZones.refreshAgeEstimate(1), false, "nothing to do until the next year");

  // A year later (the same athlete, born a year earlier)
  await run(`UPDATE users SET date_of_birth = ? WHERE id = 1`, [born(41)]);
  // Athlete 2 has measured their own max; athlete 3 made their own zones
  await athleteFacts.setMetric(2, "max_hr", "191", "athlete");
  await athleteZones.refreshAgeEstimate(3);
  await athleteZones.saveZones(3, "default", "hr", zones.buildHrZones(188), "manual");
  await run(`UPDATE users SET date_of_birth = ? WHERE id = 3`, [born(41)]);

  assert.strictEqual(await athleteZones.refreshAgeEstimates(), 2);
  assert.strictEqual((await maxHr(1)).value, "179");
  assert.strictEqual(await top(1), 179, "the zones move along");
  assert.strictEqual((await maxHr(2)).value, "191", "a measured max stays");
  assert.strictEqual(await top(3), 188, "the athlete's own zones stay");
  assert.strictEqual(await maxHr(4), undefined);
  assert.strictEqual(await maxHr(5), undefined, "an impossible birth year is ignored");
  assert.strictEqual(await athleteZones.refreshAgeEstimates(), 0);

  // An estimate from an older app version gives way once the athlete picks a birth year
  await athleteFacts.setMetric(4, "max_hr", "170", "onboarding");
  await run(`UPDATE users SET date_of_birth = ? WHERE id = 4`, [born(30)]);
  await athleteZones.refreshAgeEstimate(4, { replaces: ["onboarding"] });
  assert.strictEqual((await maxHr(4)).value, "190");
  console.log("✅ Birth year: max heart rate and zones follow the age, and own values are left alone");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
