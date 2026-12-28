// The fitness target of a race goal follows from its distance, wherever the goal is saved.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-goal-targets-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const auth = require("./services/auth");
auth.authenticateToken = (req, res, next) => { req.user = { id: Number(req.headers["x-user"]) }; next(); };
const express = require("express");
const db = require("./services/db");
const { EVENT_TYPES } = require("./services/seasonPlan");
const { targetCtlFor, correctSavedGoals } = require("./services/goalTargets");

const run = (sql, p = []) => new Promise((ok, no) => db.run(sql, p, (e) => (e ? no(e) : ok())));
const all = (sql, p = []) => new Promise((ok, no) => db.all(sql, p, (e, r) => (e ? no(e) : ok(r))));

(async () => {
  // Approved by Rutger on 2026-12-28.
  const approved = { "5k": 35, "10k": 50, half: 70, marathon: 90, sprint_tri: 35, olympic_tri: 50, "70.3": 95, ironman: 130, hyrox: 70, other: 70 };
  assert.deepStrictEqual(Object.fromEntries(Object.keys(EVENT_TYPES).map((t) => [t, targetCtlFor(t)])), approved);
  assert.strictEqual(targetCtlFor(null), 70);
  console.log("✅ Every distance has its approved target");

  await new Promise((r) => setTimeout(r, 1500));
  await run(`INSERT INTO users (id, username, password_hash) VALUES (1, 'a', 'x'), (2, 'b', 'x')`);
  const add = (name, type, ctl, goalType = "race") =>
    run(`INSERT INTO milestones (user_id, name, date, target_ctl, is_main, goal_type, event_type) VALUES (1, ?, '2027-10-31', ?, 0, ?, ?)`, [name, ctl, goalType, type]);
  await add("Amsterdam Marathon", "half", 90);
  await add("Media maratón Valencia", "marathon", 90);
  await add("Rotterdam Marathon", "marathon", 90);
  await add("Halve van Egmond marathon", null, 90);
  await add("Losing weight", null, 55, "physiological");
  const rows = async () => (await all(`SELECT name, event_type, target_ctl FROM milestones WHERE user_id = 1 ORDER BY id`)).map((r) => [r.event_type, r.target_ctl]);
  assert.deepStrictEqual(await correctSavedGoals(), { distances: 1, targets: 3 });
  assert.deepStrictEqual(await rows(), [["half", 70], ["half", 70], ["marathon", 90], [null, 70], [null, 55]]);
  assert.deepStrictEqual(await correctSavedGoals(), { distances: 0, targets: 0 }, "a second start changes nothing");
  await run(`UPDATE milestones SET event_type = 'marathon', target_ctl = 90 WHERE name LIKE 'Media%'`);
  await correctSavedGoals();
  assert.strictEqual((await rows())[1][0], "marathon", "a distance picked later stays");
  console.log("✅ Saved goals are corrected once");

  const app = express();
  app.use(express.json());
  app.use("/api/onboarding", require("./routes/onboarding"));
  app.use("/", require("./routes/gamification"));
  app.use("/", require("./routes/settings"));
  const server = app.listen(0);
  const post = async (url, body) => {
    await run(`DELETE FROM milestones WHERE user_id = 2`);
    const r = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method: "POST", headers: { "content-type": "application/json", "x-user": "2" }, body: JSON.stringify(body) });
    assert.strictEqual(r.status, 200, `${url} ${r.status}`);
    // The goals route answers just before its rows are written.
    for (let i = 0; i < 40; i++) {
      const [row] = await all(`SELECT event_type, target_ctl FROM milestones WHERE user_id = 2`);
      if (row) return row;
      await new Promise((ok) => setTimeout(ok, 50));
    }
  };
  const half = { event_type: "half", target_ctl: 70 };
  // 90 is what older app versions still send.
  assert.deepStrictEqual(await post("/api/milestones", { milestones: [{ name: "Amsterdam Marathon", date: "2027-10-31", is_main: 1, event_type: "half", target_ctl: 90 }] }), half);
  assert.deepStrictEqual(await post("/api/user/settings/coach", { targetEvent: "Amsterdam Marathon", eventDate: "2027-10-31", goalType: "race", eventType: "half", targetCtl: 90 }), half);
  assert.deepStrictEqual(await post("/api/onboarding/finalize", { targetEvent: "Meia maratona de Lisboa", eventDate: "2027-10-31", goalType: "race", targetCtl: 90 }), half);
  console.log("✅ Onboarding, goals and settings save the target of the distance");
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
