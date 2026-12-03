// Training methods run as blocks (services/trainingMethods.js): which method each phase gets,
// that a block continues week after week, the beginner and time-limited rules, the athlete's own
// choice from the chat, and the text the planner and the chat see.
const path = require("path");
const os = require("os");
process.env.DB_PATH = path.join(os.tmpdir(), `rooka_methods_test_${process.pid}.db`);
const assert = require("assert");
const db = require("./services/db");
require("./services/seasonPlan");
const tm = require("./services/trainingMethods");

const ok = (label) => console.log(`✅ ${label}`);
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => (e ? rej(e) : res(r))));

const monday = (n) => {
  const d = new Date("2026-12-07T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + 7 * n);
  return d.toISOString().slice(0, 10);
};

/** A season from monday(0): phases as a list of [phase, weeks]. */
async function season(userId, eventType, phases, flags = {}) {
  await run(`DELETE FROM season_weeks WHERE user_id = ?`, [userId]);
  await run(`INSERT OR REPLACE INTO season_meta (user_id, event_type, race_name, race_date, flags_json) VALUES (?, ?, 'Race', '2027-06-01', ?)`, [userId, eventType, JSON.stringify(flags)]);
  let i = 0;
  const total = phases.reduce((a, [, w]) => a + w, 0);
  for (const [phase, weeks] of phases) {
    for (let k = 0; k < weeks; k++, i++) {
      await run(`INSERT INTO season_weeks (user_id, week_start, week_index, total_weeks, phase, is_recovery, unit) VALUES (?, ?, ?, ?, ?, ?, 'km')`, [userId, monday(i), i + 1, total, phase, i === 3 ? 1 : 0]);
    }
  }
}
const keyFor = async (userId, week, ctl = 40) => {
  const s = await tm.ensureBlock(userId, monday(week), { ctl });
  return s.block ? `${s.block.method_key} ${s.weekOfBlock}/${s.block.weeks}` : null;
};

(async () => {
  await new Promise((r) => setTimeout(r, 1500));

  // --- Phase mapping ----------------------------------------------------------------
  const c = (eventType, discipline, phase, ctl = 40) => tm.phaseCandidates({ eventType, discipline, phase, ctl }).map((x) => x.key);
  assert.deepStrictEqual(c("10k", "running", "base"), ["aerobic_base"]);
  assert.deepStrictEqual(c("10k", "running", "build"), ["norwegian_4x4", "threshold"]);
  assert.deepStrictEqual(c("10k", "running", "peak"), ["threshold"]);
  assert.deepStrictEqual(c("half", "running", "build"), ["norwegian_4x4", "threshold"]);
  assert.deepStrictEqual(c("marathon", "running", "build"), ["norwegian_4x4", "norwegian_singles"]);
  assert.deepStrictEqual(c("marathon", "running", "peak"), ["race_pace_long"]);
  assert.deepStrictEqual(c("olympic_tri", "triathlon", "build"), ["norwegian_4x4"]);
  assert.deepStrictEqual(c("olympic_tri", "triathlon", "build", 60), ["intervals_30_15"], "trained triathletes get 30/15");
  assert.deepStrictEqual(c("olympic_tri", "triathlon", "peak"), ["bricks"]);
  assert.deepStrictEqual(c("hyrox", "hyrox", "peak"), ["compromised_running"]);
  ok("Phase mapping per race");

  // --- A 10k season: base, then 4x4, then threshold, then peak, none in the taper ------
  await run(`INSERT INTO users (id, username) VALUES (1, 'runner'), (2, 'busy'), (3, 'newbie'), (4, 'free'), (5, 'chooser')`);
  await season(1, "10k", [["base", 3], ["build", 9], ["peak", 2], ["taper", 1]]);
  const seen = [];
  for (let w = 0; w < 15; w++) seen.push(await keyFor(1, w));
  assert.deepStrictEqual(seen, [
    "aerobic_base 1/3", "aerobic_base 2/3", "aerobic_base 3/3",
    "norwegian_4x4 1/6", "norwegian_4x4 2/6", "norwegian_4x4 3/6", "norwegian_4x4 4/6", "norwegian_4x4 5/6", "norwegian_4x4 6/6",
    "threshold 1/3", "threshold 2/3", "threshold 3/3",
    "threshold 1/2", "threshold 2/2",
    null,
  ]);
  assert.strictEqual(await keyFor(1, 5), "norwegian_4x4 3/6", "asking again gives the same block");
  assert.strictEqual((await all(`SELECT * FROM training_blocks WHERE user_id = 1`)).length, 4);
  ok("10k season: base, 4x4 for 6 weeks, threshold, peak; no block in the taper");

  // A 7-week build: 4x4 takes all 7 rather than leaving a 1-week threshold stub.
  await season(6, "10k", [["build", 7]]);
  await run(`INSERT INTO users (id, username) VALUES (6, 'short')`);
  assert.strictEqual(await keyFor(6, 0), "norwegian_4x4 1/7");
  ok("No block shorter than 2 weeks");

  // --- Time-limited: no long threshold work ------------------------------------------
  await season(2, "10k", [["build", 12]], { timeLimited: true });
  assert.strictEqual(await keyFor(2, 0), "norwegian_4x4 1/6");
  assert.strictEqual(await keyFor(2, 6), "sprint_intervals 1/4");
  ok("Time-limited athletes get sprint intervals instead of threshold");

  // --- Beginners: base whatever the phase, 4x4 once fitter ---------------------------
  await season(3, "10k", [["build", 10]]);
  assert.strictEqual(await keyFor(3, 0, 8), "aerobic_base 1/6");
  assert.strictEqual(await keyFor(3, 1, 9), "aerobic_base 2/6");
  assert.strictEqual(await keyFor(3, 2, 20), "norwegian_4x4 1/6", "fitter: the base block ends and 4x4 starts");
  ok("Beginners build a base first");

  // --- No race: rotating blocks -------------------------------------------------------
  const free = [];
  for (const w of [0, 5, 6, 11, 12]) free.push(await keyFor(4, w, 35));
  assert.deepStrictEqual(free, ["norwegian_4x4 1/6", "norwegian_4x4 6/6", "threshold 1/6", "threshold 6/6", "aerobic_base 1/6"]);
  ok("No race: 4x4, threshold, base, and round again");

  // --- The athlete chooses in chat ---------------------------------------------------
  await season(5, "10k", [["base", 8]]);
  assert.strictEqual(await keyFor(5, 0), "aerobic_base 1/6");
  assert.strictEqual(await keyFor(5, 1), "aerobic_base 2/6");
  assert.deepStrictEqual(await tm.setAthleteMethod(5, "norwegian_4x4", "2026-12-16"), { action: "set", key: "norwegian_4x4" });
  assert.strictEqual(await keyFor(5, 1), "norwegian_4x4 1/6", "starts this week");
  assert.strictEqual(await keyFor(5, 4), "norwegian_4x4 4/6", "the athlete's choice holds even outside the phase plan");
  assert.deepStrictEqual(
    (await all(`SELECT method_key, start_week, weeks, source FROM training_blocks WHERE user_id = 5 ORDER BY start_week`)).map((b) => `${b.method_key} ${b.start_week} ${b.weeks} ${b.source}`),
    ["aerobic_base 2026-12-07 1 auto", "norwegian_4x4 2026-12-14 6 athlete"],
  );
  assert.deepStrictEqual(await tm.setAthleteMethod(5, "made_up", "2026-12-16"), { action: "unknown_method" });
  await tm.setAthleteMethod(5, "auto", "2026-12-23");
  assert.strictEqual(await keyFor(5, 2), "aerobic_base 1/6", "auto: rooka picks again");
  ok("The athlete's choice starts this week; auto hands it back");

  // --- What the planner and the chat see ---------------------------------------------
  const p = tm.plannerBlock(await tm.ensureBlock(1, monday(3), { ctl: 40 }));
  assert.ok(p.includes("Norwegian 4×4") && p.includes("week 1 of 6") && p.includes('"method": "norwegian_4x4"') && p.includes("80/20"));
  assert.ok(p.includes("RECOVERY WEEK: 2 × 4 min"), "recovery week halves the key session");
  assert.ok(tm.plannerBlock(await tm.ensureBlock(1, monday(14), { ctl: 40 })).includes("Taper: no method block"));
  assert.ok(tm.chatContextLine(await tm.ensureBlock(1, monday(4), { ctl: 40 })).startsWith('CURRENT TRAINING METHOD: Norwegian 4×4 ("norwegian_4x4"), week 2 of 6'));
  await season(7, "olympic_tri", [["build", 8]]);
  assert.ok(tm.plannerBlock(await tm.ensureBlock(7, monday(0), { ctl: 40 })).includes('"method": "css_swim"'), "triathletes swim CSS every week");
  const { COACH_CHAT_RULES } = require("./routes/chat");
  assert.ok(COACH_CHAT_RULES.includes('"norwegian_4x4": Norwegian 4×4') && !COACH_CHAT_RULES.includes("{{"), "chat rules carry the catalogue");
  assert.ok(!/\+\d+(\.\d+)?%/.test(JSON.stringify(tm.METHODS)), "no promised percentages");
  assert.strictEqual(tm.cleanMethodKey("norwegian_4x4"), "norwegian_4x4");
  assert.strictEqual(tm.cleanMethodKey("4x4"), null);
  ok("Planner and chat text");

  // --- The app endpoint -------------------------------------------------------------
  await run(`INSERT INTO micro_plan (user_id, date, sport, description, method) VALUES (1, ?, 'Run', '4x4', 'norwegian_4x4')`, [monday(3).replace(/07$/, "09")]);
  const app = await tm.currentForApp(1, monday(3), 40);
  assert.strictEqual(app.method.key, "norwegian_4x4");
  assert.strictEqual(app.method.weekOfBlock, 1);
  assert.strictEqual(app.sessions.length, 1);
  ok("App: current block and this week's key sessions");

  // --- The app and the chat only read: no block before a planner made one ------------
  await run(`INSERT INTO users (id, username) VALUES (8, 'fresh')`);
  await season(8, "10k", [["build", 8]]);
  assert.strictEqual((await tm.currentForApp(8, monday(0), 40)).method, null);
  const fresh = await tm.ensureBlock(8, monday(0), { ctl: 40, create: false });
  assert.ok(tm.chatContextLine(fresh).includes("none yet"));
  assert.strictEqual((await all(`SELECT * FROM training_blocks WHERE user_id = 8`)).length, 0);
  ok("Reading never starts a block");

  console.log("All training method checks passed.");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
