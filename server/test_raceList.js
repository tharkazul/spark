// The race suggestions in the goal form: the list itself, the search, and what onboarding saves.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-races-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const auth = require("./services/auth");
auth.authenticateToken = (req, res, next) => { req.user = { id: Number(req.headers["x-user"]) }; next(); };
const express = require("express");
const db = require("./services/db");
const { searchRaces, findRace, loadRaces } = require("./services/raceList");

const run = (sql, p = []) => new Promise((ok, no) => db.run(sql, p, (e) => (e ? no(e) : ok())));
const get = (sql, p = []) => new Promise((ok, no) => db.get(sql, p, (e, r) => (e ? no(e) : ok(r))));
const names = (q, today = "2026-12-28") => searchRaces(q, { today }).map((r) => r.name);

(async () => {
  const { races, problems } = loadRaces();
  assert.deepStrictEqual(problems, [], "every row of the list can be used");
  assert.ok(races.length >= 200);
  assert.strictEqual(new Set(races.map((r) => r.nameKey)).size, races.length, "no race is on the list twice");
  console.log(`✅ All ${races.length} races on the list can be used`);

  assert.strictEqual(names("rott")[0], "Rotterdam Marathon");
  assert.strictEqual(names("marathon van amsterdam")[0], "Amsterdam Marathon");
  assert.strictEqual(names("GOTEB")[0], "Göteborgsvarvet");
  assert.ok(names("parijs").includes("Paris Marathon"));
  assert.ok(names("keulen").includes("Köln Marathon"));
  assert.strictEqual(names("qatar")[0], "Qatar T100 Triathlon");
  for (const q of ["letape", "l etape", "L'Étape"]) assert.strictEqual(names(q)[0], "L'Étape du Tour de France", q);
  assert.deepStrictEqual(names("r"), []);
  assert.deepStrictEqual(names("Gouda 5k with friends"), []);
  assert.ok(names("ma").length <= 6);
  console.log("✅ Races are found without accents and in other languages");

  const [rotterdam] = searchRaces("rotterdam marathon", { today: "2026-12-28" });
  assert.strictEqual(rotterdam.date, "2027-04-11");
  assert.deepStrictEqual(rotterdam.distances, ["marathon"]);
  assert.strictEqual(searchRaces("rotterdam marathon", { today: "2027-04-12" })[0].date, null, "last year's date is never filled in");
  const [hyrox] = searchRaces("hyrox berlin", { today: "2027-05-25" });
  assert.deepStrictEqual([hyrox.date, hyrox.lastDay], ["2027-05-25", "2027-05-30"], "a race that has started offers the days that are left");
  console.log("✅ Dates in the past are left for the athlete");

  await new Promise((resolve) => db.serialize(resolve));
  await new Promise((resolve) => setTimeout(resolve, 300));
  const app = express();
  app.use(express.json());
  app.use("/api/races", require("./routes/races"));
  app.use("/api/onboarding", require("./routes/onboarding"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (url, user, body) => fetch(base + url, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", "x-user": String(user) }, body: body && JSON.stringify(body) });

  const reply = await (await call("/api/races?q=qatar", 1)).json();
  assert.deepStrictEqual(Object.keys(reply.races[0]).sort(), ["city", "country", "date", "distances", "lastDay", "name", "sport"]);
  assert.deepStrictEqual((await (await call("/api/races", 1)).json()).races, []);

  const finalize = async (id, body) => {
    await run(`INSERT INTO users (id, username, password_hash) VALUES (?, ?, 'x')`, [id, `u${id}`]);
    const res = await call("/api/onboarding/finalize", id, { coachTone: "Benjamin", athleteContext: "Endurance athlete.", language: "en", eventDate: "2027-12-10", ...body });
    assert.ok(res.ok, `finalize ${res.status}`);
    return {
      goal: await get(`SELECT name, event_type FROM milestones WHERE user_id = ? AND is_main = 1`, [id]),
      test: await get(`SELECT sport_type FROM benchmark_tests WHERE user_id = ?`, [id]),
    };
  };
  assert.strictEqual((await finalize(1, { targetEvent: "Qatar T100 Triathlon", eventType: "70.3" })).goal.event_type, "70.3", "the picked distance wins over the name");
  assert.strictEqual((await finalize(2, { targetEvent: "My village half marathon" })).goal.event_type, "half", "a typed race is worked out from its name");
  assert.strictEqual((await finalize(3, { targetEvent: "Village run 10k", eventType: "constructor" })).goal.event_type, "10k", "an unknown distance is ignored");
  assert.strictEqual((await finalize(4, { targetEvent: "Get fitter", goalType: "physiological", eventType: "half" })).goal.event_type, null, "no distance without a race");
  const bike = await finalize(5, { targetEvent: "Mallorca 312", eventType: "other" });
  assert.strictEqual(bike.test.sport_type, "Bike", "a cycling race gets a cycling test");
  assert.strictEqual(findRace("My village run"), null);
  console.log("✅ Onboarding saves the picked distance, and cyclists get a cycling test");

  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => {
  console.error("❌", e);
  process.exit(1);
});
