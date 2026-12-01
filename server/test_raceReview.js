// Race day: the review compares the result with the goal and race plan, and the next-day debrief
// doesn't ask "how did it go?" once that review was sent (tester feedback, 1 Dec 2026).
const path = require("path");
const os = require("os");
process.env.DB_PATH = path.join(os.tmpdir(), `rooka_racereview_test_${process.pid}.db`);
const assert = require("assert");
const db = require("./services/db");
require("./services/racePlan");
require("./services/seasonPlan");
const seasonPlan = require("./services/seasonPlan");
const { raceOnDate, racePrompt, raceReviewMarker } = require("./services/raceReview");

const dbRun = (q, p = []) => new Promise((resolve, reject) => db.run(q, p, (err) => (err ? reject(err) : resolve())));
const dbAll = (q, p = []) => new Promise((resolve) => db.all(q, p, (err, rows) => resolve(rows || [])));
const ok = (label) => console.log(`✅ ${label}`);

(async () => {
  await new Promise((r) => setTimeout(r, 500));
  const yesterday = seasonPlan.addDays(seasonPlan.todayStr(), -1);
  await dbRun(`INSERT INTO users (id, username, password_hash, language) VALUES (1, 'tharaka', 'x', 'en'), (2, 'other', 'x', 'en')`);
  for (const uid of [1, 2]) {
    await dbRun(`INSERT INTO milestones (user_id, name, date, goal_type, target_mode, target_value, is_main) VALUES (?, '5K PB', ?, 'race', 'time', '20:00', 1)`, [uid, yesterday]);
  }
  await dbRun(`INSERT INTO season_meta (user_id, event_type, race_name, race_date) VALUES (1, '5k', '5K PB', ?)`, [yesterday]);
  await dbRun(`INSERT INTO race_plans (user_id, race_date, race_name, plan_json) VALUES (1, ?, '5K PB', ?)`, [
    yesterday,
    JSON.stringify({ summary: "Controlled start.", raceSteps: [{ distance_m: 1000, pace: "4:28" }, { distance_m: 3000, pace: "4:24" }, { distance_m: 1000, pace: "4:15" }] }),
  ]);

  const race = await raceOnDate(1, yesterday);
  assert.strictEqual(race.name, "5K PB");
  assert.strictEqual(race.distanceKm, 5);
  assert.match(race.goalText, /20:00/);
  assert.match(race.planText, /about 21:55/);
  assert.strictEqual(await raceOnDate(1, seasonPlan.todayStr()), null, "no race today");
  ok("The race, its goal and the race plan are found on race day");

  const prompt = racePrompt(race, { distanceKm: 5.02, movingTimeMin: 23.5, tone: "direct" });
  assert.match(prompt, /THIS WAS RACE DAY/);
  assert.match(prompt, /23:30 moving time/);
  assert.match(prompt, /never call it a "great run"/);
  assert.match(racePrompt(race, { distanceKm: 3.1, movingTimeMin: 13, tone: "direct" }), /clearly shorter than the 5 km race/);
  ok("The review compares the result with the goal and plan, and notices a stopped attempt");

  // Athlete 1 got a race review yesterday, athlete 2 didn't.
  await dbRun(`INSERT INTO chat_history (user_id, role, content, payload_json) VALUES (1, 'coach', 'Tough one: 23:30 against 20:00...', ?)`, [raceReviewMarker(yesterday)]);
  await require("./services/racePlan").runDailyRaceMomentsJob();
  const asked = async (uid) => (await dbAll(`SELECT content FROM chat_history WHERE user_id = ? AND content LIKE 'How did%'`, [uid])).length;
  assert.strictEqual(await asked(1), 0, "no 'how did it go?' after the race review");
  assert.strictEqual(await asked(2), 1, "without a review the debrief still asks");
  await require("./services/racePlan").runDailyRaceMomentsJob();
  assert.strictEqual(await asked(1), 0, "and not on a later run either");
  ok("The next-day debrief is skipped once the race was reviewed");

  console.log("All race review checks passed.");
  setTimeout(() => {
    try { require("fs").unlinkSync(process.env.DB_PATH); } catch (_) {}
    process.exit(0);
  }, 300);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
