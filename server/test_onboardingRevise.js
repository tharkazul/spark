// ROO-72: on the plan overview at the end of onboarding an athlete can change an answer. The plan,
// goal, season and welcome are replaced, never doubled, and only while nobody has used the plan yet.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-onboarding-revise-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test";
const aiPath = require.resolve("./services/ai");
require.cache[aiPath] = { id: aiPath, filename: aiPath, loaded: true, exports: { generateWithFallback: async () => "" } };

const express = require("express");
const jwt = require("jsonwebtoken");
const db = require("./services/db");
const sp = require("./services/seasonPlan");
const all = (sql, p = []) => new Promise((ok, no) => db.all(sql, p, (e, r) => (e ? no(e) : ok(r))));
const run = (sql, p = []) => new Promise((ok, no) => db.run(sql, p, (e) => (e ? no(e) : ok())));

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const week = (off) => Object.fromEntries(DAYS.map((d) => [d, off.includes(d) ? { available: false, maxMinutes: 0 } : { available: true, maxMinutes: 90 }]));
const race = sp.addDays(sp.todayStr(), 120);

(async () => {
  await new Promise((r) => db.serialize(r));
  await new Promise((r) => setTimeout(r, 1200));
  const app = express();
  app.use(express.json());
  app.use("/api/onboarding", require("./routes/onboarding"));
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const finalize = async (id, body) => {
    const token = jwt.sign({ id, username: `u${id}` }, process.env.JWT_SECRET);
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/onboarding/finalize`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ language: "en", ...body }),
    });
    assert.strictEqual(res.status, 200);
    return res.json();
  };
  const state = async (id) => ({
    plan: await all(`SELECT date, sport FROM micro_plan WHERE user_id = ? ORDER BY date`, [id]),
    chat: await all(`SELECT content, payload_json FROM chat_history WHERE user_id = ? AND role = 'coach' ORDER BY id`, [id]),
    goals: await all(`SELECT name, event_type FROM milestones WHERE user_id = ? AND is_main = 1`, [id]),
    tests: await all(`SELECT sport_type FROM benchmark_tests WHERE user_id = ?`, [id]),
    season: await sp.getSeason(id),
  });
  const marathon = { targetEvent: "Rotterdam Marathon", eventDate: race, goalType: "race", trainingAvailability: week([]), currentTraining: "km:15-30" };

  await run(`INSERT INTO users (id, username, password_hash) VALUES (1, 'u1', 'x'), (2, 'u2', 'x'), (3, 'u3', 'x')`);
  assert.strictEqual((await finalize(1, marathon)).canRevise, true);
  const first = await state(1);
  assert.strictEqual(first.season.raceName, "Rotterdam Marathon");
  assert.strictEqual(first.season.weeks.find((w) => w.isCurrent).volume, 22);

  // Another week: the days off are free.
  const off = [new Date().getDay(), (new Date().getDay() + 2) % 7].map((i) => DAYS[i]);
  await finalize(1, { ...marathon, trainingAvailability: week(off), revise: true });
  const days = await state(1);
  assert.strictEqual(days.plan.length, 7);
  for (const p of days.plan) if (off.includes(DAYS[new Date(`${p.date}T12:00:00`).getDay()])) assert.strictEqual(p.sport, "Rest", p.date);
  assert.strictEqual(days.season.weeks.length, first.season.weeks.length);

  // Another race: a new season, one goal, one test, one consent question and one welcome.
  await finalize(1, { targetEvent: "Ironman 70.3 Nice", eventDate: sp.addDays(race, 28), goalType: "race", trainingAvailability: week(off), revise: true });
  const goal = await state(1);
  assert.deepStrictEqual(goal.goals, [{ name: "Ironman 70.3 Nice", event_type: "70.3" }]);
  assert.strictEqual(goal.season.weeks.length, first.season.weeks.length + 4);
  assert.strictEqual(goal.season.unit, "min");
  assert.strictEqual(goal.tests.length, 1);
  assert.strictEqual(goal.chat.length, 2);
  assert.match(goal.chat[0].payload_json, /consent/);
  assert.strictEqual(goal.chat[1].payload_json, null);

  // No race after all: no season, a first week all the same.
  await finalize(1, { goalType: "physiological", trainingAvailability: week(off), revise: true });
  const none = await state(1);
  assert.deepStrictEqual([none.season, none.goals.length, none.plan.length, none.chat.length], [null, 0, 7, 2]);
  console.log("✅ A changed answer replaces the plan, goal, season and welcome");

  // Once the athlete has used it, the plan stays.
  await finalize(1, { ...marathon, revise: true });
  await run(`INSERT INTO chat_history (user_id, role, content) VALUES (1, 'user', 'hi')`);
  const kept = await finalize(1, { goalType: "physiological", trainingAvailability: week(off), revise: true });
  assert.ok(kept.alreadyCompleted && !kept.canRevise);
  assert.strictEqual((await state(1)).goals.length, 1);
  await run(`UPDATE users SET onboarding_completed = 1 WHERE id = 2`);
  await run(`INSERT INTO micro_plan (user_id, date, sport, description) VALUES (2, ?, 'Run', 'mine')`, [sp.todayStr()]);
  assert.ok((await finalize(2, { ...marathon, revise: true })).alreadyCompleted);
  assert.deepStrictEqual((await all(`SELECT description FROM micro_plan WHERE user_id = 2`)), [{ description: "mine" }]);
  await run(`UPDATE users SET ai_consent = 1 WHERE id = 3`);
  assert.strictEqual((await finalize(3, marathon)).canRevise, false, "the coach is already rewriting this week");
  console.log("✅ A plan in use is never rebuilt");

  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => { console.error("❌", e); process.exit(1); });
