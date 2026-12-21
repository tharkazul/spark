/**
 * ROO-29: a race moved in coach chat moves the goal itself, and the day after a race the
 * athlete is asked once how it went (morning message or 09:00 debrief, not both).
 * Throwaway database, LLM mocked.
 */
const assert = require("assert");
const os = require("os");
const path = require("path");
const Module = require("module");

process.env.DB_PATH = path.join(os.tmpdir(), `rooka_test_race_goal_move_${process.pid}.db`);

// LLM: record the prompts, answer with a fixed line.
const prompts = [];
const aiPath = require.resolve("./services/ai");
const aiMock = new Module(aiPath);
aiMock.filename = aiPath;
aiMock.loaded = true;
aiMock.exports = {
  generateWithFallback: async (prompt) => {
    prompts.push(prompt);
    return "Morning!";
  },
  generateImage: async () => null,
};
require.cache[aiPath] = aiMock;

// Week replan: record the call and the goal date at that moment (it must be taken before the write).
const replanCalls = [];
const rmPath = require.resolve("./services/raceMoveReplan");
const rmMock = new Module(rmPath);
rmMock.filename = rmPath;
rmMock.loaded = true;
rmMock.exports = {
  goalsAboutToChange: async (userId) => {
    const row = await get(`SELECT date FROM milestones WHERE user_id = ? AND name = 'Gouda 5k'`, [userId]);
    replanCalls.push({ userId, dateAtCall: row && row.date });
  },
};
require.cache[rmPath] = rmMock;

const db = require("./services/db");
const goals = require("./services/goals");
const racePlan = require("./services/racePlan");
const seasonPlan = require("./services/seasonPlan");
const { raceReviewMarker } = require("./services/raceReview");
const utils = require("./services/utils");

const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => (e ? rej(e) : res(r))));
const get = (sql, p = []) => new Promise((res, rej) => db.get(sql, p, (e, r) => (e ? rej(e) : res(r))));
const ok = (label) => console.log(`✅ ${label}`);

(async () => {
  await new Promise((r) => setTimeout(r, 1500)); // db.js creates its schema without waiting

  // --- Which race the coach means --------------------------------------------------------
  const races = [
    { id: 1, name: "Gouda 5k", date: "2026-12-16" },
    { id: 2, name: "Rotterdam Marathon", date: "2027-04-11" },
  ];
  assert.strictEqual(goals.pickRace(races, { name: "gouda 5K" }).id, 1, "name, any case");
  assert.strictEqual(goals.pickRace(races, { name: "Rotterdam" }).id, 2, "one partial match");
  assert.strictEqual(goals.pickRace(races, { name: "Zwolle 10k", from: "2026-12-16" }).id, 1, "else the race on `from`");
  assert.strictEqual(goals.pickRace(races, { name: "Zwolle 10k" }), null, "never a guess between several races");
  assert.strictEqual(goals.pickRace([races[0]], { name: "the race" }).id, 1, "the only race");
  assert.strictEqual(goals.isCalendarDate("2026-12-18"), true);
  assert.strictEqual(goals.isCalendarDate("2026-02-30"), false);
  assert.strictEqual(goals.isCalendarDate("18-12-2026"), false);
  ok("move_goal picks the race by name, then by date, then the only race; never guesses");

  // --- Moving the goal ------------------------------------------------------------------
  // Wednesday 16 Dec 2026 (race day), 10:00 in Amsterdam: the athlete asks to race on Friday.
  const NOW = new Date("2026-12-16T10:00:00+01:00");
  await run(`INSERT INTO users (id, username, language, ai_consent, onboarding_completed) VALUES (1, 'tharaka', 'en', 1, 1)`);
  await run(`INSERT INTO milestones (user_id, name, date, goal_type, is_main) VALUES (1, 'Gouda 5k', '2026-12-16', 'race', 1)`);
  await run(`INSERT INTO milestones (user_id, name, date, goal_type, is_main) VALUES (1, 'Lose 3 kg', '2026-12-18', 'physiological', 0)`);

  const moved = await goals.moveRaceGoal(1, { name: "Gouda 5k", from: "2026-12-16", to: "2026-12-18" }, { now: NOW });
  assert.deepStrictEqual(moved, { action: "moved", name: "Gouda 5k", from: "2026-12-16", to: "2026-12-18" });
  assert.strictEqual((await get(`SELECT date FROM milestones WHERE user_id = 1 AND name = 'Gouda 5k'`)).date, "2026-12-18");
  assert.deepStrictEqual(replanCalls, [{ userId: 1, dateAtCall: "2026-12-16" }], "week replan remembers the old goals before the write");
  assert.strictEqual((await get(`SELECT date FROM milestones WHERE user_id = 1 AND name = 'Lose 3 kg'`)).date, "2026-12-18", "other goals untouched");
  ok("move_goal moves the race goal and sets off the week replan with the goals as they were");

  // afterGoalsChanged rebuilds the season from the goals; the season then aims at the new date.
  await seasonPlan.ensureSeasonFresh(1, { now: NOW });
  const meta = await get(`SELECT race_name, race_date FROM season_meta WHERE user_id = 1`);
  assert.ok(meta, "season plan built");
  assert.strictEqual(meta.race_date, "2026-12-18", "the season plan follows the moved race");
  ok("the season plan follows the moved race date");

  const before = replanCalls.length;
  assert.strictEqual((await goals.moveRaceGoal(1, { name: "Gouda 5k", to: "2026-12-18" }, { now: NOW })).action, "unchanged");
  assert.strictEqual((await goals.moveRaceGoal(1, { name: "Gouda 5k", to: "2026-12-15" }, { now: NOW })).action, "ignored", "not into the past");
  assert.strictEqual((await goals.moveRaceGoal(1, { name: "Gouda 5k", to: "2026-02-30" }, { now: NOW })).action, "ignored", "no impossible date");
  assert.strictEqual((await goals.moveRaceGoal(1, { name: "Gouda 5k" }, { now: NOW })).action, "ignored", "no date at all");
  await run(`INSERT INTO milestones (user_id, name, date, goal_type, is_main) VALUES (1, 'Zwolle 10k', '2027-01-10', 'race', 0)`);
  assert.strictEqual((await goals.moveRaceGoal(1, { name: "Utrecht Half", to: "2027-02-01" }, { now: NOW })).action, "ignored", "unknown race among several");
  assert.strictEqual(replanCalls.length, before, "nothing replanned when nothing moved");
  assert.strictEqual((await get(`SELECT date FROM milestones WHERE user_id = 1 AND name = 'Gouda 5k'`)).date, "2026-12-18");
  ok("move_goal leaves the goals alone for the same date, a past or impossible date, or an unknown race");

  // --- The day after: asked once --------------------------------------------------------
  // Real dates here: the morning message and the 09:00 job both use today's date.
  const yesterday = seasonPlan.addDays(seasonPlan.todayStr(), -1);
  await run(`INSERT INTO users (id, username, language, ai_consent, onboarding_completed) VALUES
    (2, 'morning', 'en', 1, 1), (3, 'reviewed', 'en', 1, 1), (4, 'no_ai', 'en', 0, 1)`);
  for (const uid of [2, 3, 4]) {
    await run(`INSERT INTO milestones (user_id, name, date, goal_type, is_main) VALUES (?, 'Gouda 5k', ?, 'race', 1)`, [uid, yesterday]);
  }
  // User 3's race-day review already asked how it felt.
  await run(`INSERT INTO chat_history (user_id, role, content, payload_json) VALUES (3, 'coach', 'Great race!', ?)`, [raceReviewMarker(yesterday)]);

  assert.strictEqual(await racePlan.debriefAlreadyAsked(2, yesterday), false);
  assert.strictEqual(await racePlan.debriefAlreadyAsked(3, yesterday), true, "the race-day review counts as asked");

  prompts.length = 0;
  const m2 = await utils.sendMorningMessageForUser(2, { force: true });
  assert.ok(m2 && m2.success, `morning message for user 2 sent (${JSON.stringify(m2)})`);
  assert.ok(prompts.some((p) => p.includes("CRITICAL - YESTERDAY WAS RACE DAY") && p.includes("Ask how the race went")), "morning message asks how the race went");
  assert.strictEqual(await racePlan.debriefAlreadyAsked(2, yesterday), true, "and claims the debrief");

  prompts.length = 0;
  const m3 = await utils.sendMorningMessageForUser(3, { force: true });
  assert.ok(m3 && m3.success, `morning message for user 3 sent (${JSON.stringify(m3)})`);
  const p3 = prompts.find((p) => p.includes("YESTERDAY WAS RACE DAY"));
  assert.ok(p3 && p3.includes("You already asked how the race went, so do not ask again"), "already asked: the morning message doesn't ask again");
  assert.ok(!p3.includes("Ask how the race went"));
  ok("the morning message asks about yesterday's race once, and not again after the race-day review");

  // The debrief's own text (user 1's moved race gets a taper offer from the same job, which is fine).
  const debriefText = require("./services/i18n").t("en", "season.debrief", { race: "Gouda 5k" });
  await racePlan.runDailyRaceMomentsJob();
  const debriefs = await all(`SELECT user_id FROM chat_history WHERE role = 'coach' AND content = ? ORDER BY user_id`, [debriefText]);
  assert.deepStrictEqual(debriefs.map((r) => r.user_id), [4], "only the athlete nobody asked yet gets the 09:00 debrief");
  await racePlan.runDailyRaceMomentsJob();
  const again = await all(`SELECT user_id FROM chat_history WHERE role = 'coach' AND content = ?`, [debriefText]);
  assert.strictEqual(again.length, 1, "and only once");
  ok("the 09:00 debrief skips athletes the morning message or race review already asked");

  console.log("\n🎉 All race goal move tests passed!");
  process.exit(0);
})().catch((err) => {
  console.error("❌", err);
  process.exit(1);
});
