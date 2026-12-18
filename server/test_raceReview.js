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
const { raceOnDate, raceSegment, racePrompt, raceReviewMarker } = require("./services/raceReview");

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

  // ROO-34: rooka's race-day workout records an open warm-up, the race in pacing steps and a
  // cool-down. The whole file (6.30 km in 38:30, 6:07/km) is not the race; laps 2-4 are.
  const laps = JSON.stringify([
    { distance: 1500, elapsed_time: 540, moving_time: 530, average_heartrate: 128, max_heartrate: 141 }, // warm-up until lap press
    { distance: 1000, elapsed_time: 282, moving_time: 282, average_heartrate: 168, max_heartrate: 174 },
    { distance: 3000, elapsed_time: 870, moving_time: 870, average_heartrate: 176, max_heartrate: 182 },
    { distance: 1000, elapsed_time: 288, moving_time: 288, average_heartrate: 181, max_heartrate: 189 },
    { distance: 800, elapsed_time: 330, moving_time: 325, average_heartrate: 142, max_heartrate: 160 }, // cool-down
  ]);
  const seg = raceSegment(race, laps);
  assert.strictEqual(seg.first, 2);
  assert.strictEqual(seg.last, 4);
  assert.strictEqual(seg.metres, 5000);
  assert.strictEqual(seg.seconds, 1440, "24:00 for the 5 km itself");
  assert.deepStrictEqual(seg.before, { metres: 1500, seconds: 540 });
  assert.deepStrictEqual(seg.after, { metres: 800, seconds: 330 });
  const racePromptText = racePrompt(race, { distanceKm: 6.3, movingTimeMin: 32.67, tone: "direct", segment: seg });
  assert.match(racePromptText, /Race result \(laps 2-4 of 5, the race itself\): 5\.00 km in 24:00 \(4:48\/km\), avg HR 175 bpm, max HR 189 bpm\./);
  assert.match(racePromptText, /a warm-up before it \(1\.50 km in 9:00\) and a cool-down after it \(0\.80 km in 5:30\)/);
  assert.match(racePromptText, /not part of the race/);
  assert.doesNotMatch(racePromptText, /Recorded result|6\.30 km|clearly shorter/, "the whole recording is not the result");
  ok("Warm-up + 5 km + cool-down laps give the 5 km time, with the warm-up and cool-down named apart");

  // No laps to tell the race apart: the whole recording, flagged when it is longer than the race.
  assert.strictEqual(raceSegment(race, "[]"), null);
  assert.strictEqual(raceSegment(race, JSON.stringify([{ distance: 6300, elapsed_time: 1960 }])), null, "one lap for everything");
  const noLaps = racePrompt(race, { distanceKm: 6.3, movingTimeMin: 32.67, tone: "direct", segment: null });
  assert.match(noLaps, /Recorded result: 6\.30 km/);
  assert.match(noLaps, /longer than the 5 km race/);
  assert.doesNotMatch(racePrompt(race, { distanceKm: 5.02, movingTimeMin: 23.5, tone: "direct" }), /longer than/);
  ok("Without such laps the whole recording is used, and a longer one is flagged");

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
