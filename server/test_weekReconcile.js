// The coach's weekly message and the calendar say the same thing (ROO-42). The planner runs for
// real against a throwaway database, with the LLM mocked: a race on Thursday, club tennis on Tuesday.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

const dbFile = path.join(os.tmpdir(), `rooka_test_week_reconcile_${process.pid}.db`);
process.env.DB_PATH = dbFile;

let plannerReplies = [];
const llmCalls = [];
const aiPath = require.resolve("./services/ai");
const aiMock = new Module(aiPath);
aiMock.filename = aiPath;
aiMock.loaded = true;
aiMock.exports = {
  generateWithFallback: async (prompt, systemPrompt) => {
    llmCalls.push({ prompt, systemPrompt });
    return plannerReplies.shift() || "";
  },
  generateImage: async () => null,
};
require.cache[aiPath] = aiMock;

const db = require("./services/db");
const { raceWeekDates, settleRecurringSessions, describeMoves, changesForChat } = require("./services/weekReconcile");
const { generateWeeklyPlanForUser } = require("./services/workoutPlanning");
const { messages } = require("./locales/serverMessages");
const ok = (label) => console.log(`✅ ${label}`);

const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => (e ? rej(e) : res(r))));

const WEEK = ["2027-03-08", "2027-03-09", "2027-03-10", "2027-03-11", "2027-03-12", "2027-03-13", "2027-03-14"];
const [MON, TUE, WED, THU, FRI, SAT, SUN] = WEEK;
const day = (date, sport, description, extra = {}) => ({ date, sport, description, target_rooka: sport === "Rest" ? 0 : 40, details: "x", steps: [], ...extra });
const reply = (text, plan) => `${text}\n\`\`\`json\n${JSON.stringify(plan)}\n\`\`\``;
const raceWeekPlan = (tuesday) => [
  day(MON, "Rest", "Rustdag"),
  ...(tuesday ? [tuesday] : []),
  day(WED, "Run", "Losse loop"),
  day(THU, "Run", "10 km wedstrijd"),
  day(FRI, "Rest", "Rustdag"),
  day(SAT, "Run", "Herstelloop"),
  day(SUN, "Rest", "Rustdag"),
];

// --- the pieces
assert.deepStrictEqual([...raceWeekDates(WEEK, [THU])], WEEK, "a race on Thursday makes it race week, before and after");
assert.deepStrictEqual([...raceWeekDates(WEEK, ["2027-03-16"])], [WED, THU, FRI, SAT, SUN], "a race next Tuesday: only the six days before it");
assert.deepStrictEqual([...raceWeekDates(WEEK, ["2027-03-07", "2027-05-01", null, ""])], [], "last week's race and a far one don't count");
const moves = describeMoves(
  [day(MON, "Rest", "Rest"), day(TUE, "Run", "Tempo"), day(WED, "Bike", "Ride")],
  [day(MON, "Run", "Tempo"), day(TUE, "Rest", "Rest"), day(WED, "Rest", "Rest")]
);
assert.deepStrictEqual(moves, [
  { kind: "moved", date: TUE, to: MON, title: "Tempo" },
  { kind: "dropped", date: WED, title: "Ride" },
]);
for (const lang of ["en", "nl", "de", "es", "fr", "pt"]) {
  for (const [key, entry] of Object.entries(messages.weekPlan)) assert.ok(entry[lang], `${key} in ${lang}`);
  const text = changesForChat([{ kind: "skipped", date: TUE, title: "Tennis" }, ...moves], lang);
  assert.strictEqual(text.split("\n").length, 3);
  assert.ok(!/[{}]/.test(text), text);
}
const keptLight = settleRecurringSessions([day(TUE, "Run", "Losloopje")], {
  recurringByDate: { [TUE]: [{ title: "Tennis" }] },
  skipDates: new Set([TUE]),
  lang: "nl",
});
assert.strictEqual(keptLight.plan.length, 1);
assert.ok(keptLight.plan[0].details.startsWith("Tennis overgeslagen: wedstrijdweek."), "a lighter session says what it replaces");
ok("Race week dates, moves and the lines in all six languages");

(async () => {
  await new Promise((r) => setTimeout(r, 1500)); // schema creation in db.js is fire-and-forget
  const addUser = async (id, { race, availability = null, sessionTitle = "Tennis training" }) => {
    await run(`INSERT INTO users (id, username, language, athlete_context, ai_consent, training_availability) VALUES (?, ?, 'nl', 'Runner', 1, ?)`, [id, `tester${id}`, availability]);
    if (race) await run(`INSERT INTO milestones (user_id, name, date, is_main, goal_type) VALUES (?, '10 km', ?, 1, 'race')`, [id, race]);
    await run(`INSERT INTO recurring_trainings (user_id, title, day_of_week, start_time, duration_minutes, sport, intensity, is_active) VALUES (?, ?, 'Tue', '19:00', 60, 'Other', 'moderate', 1)`, [id, sessionTitle]);
  };
  const planFor = async (id, text, plan) => {
    plannerReplies = [reply(text, plan), reply(text, plan)];
    await generateWeeklyPlanForUser(id, WEEK, { notify: false });
    await new Promise((r) => setTimeout(r, 50));
    const rows = await all(`SELECT date, sport, description, details, source, target_rooka FROM micro_plan WHERE user_id = ? ORDER BY date, id`, [id]);
    const [chat] = await all(`SELECT content FROM chat_history WHERE user_id = ? AND role = 'coach' ORDER BY id DESC LIMIT 1`, [id]);
    return { on: (d) => rows.filter((r) => r.date === d), chat: chat.content };
  };

  // 1. Race week, the coach skips tennis: with a rest day, with its own "no tennis" title, or by leaving the day out.
  const tuesdays = [day(TUE, "Rest", "Rustdag", { details: "Benen omhoog." }), day(TUE, "Rest", "Rustdag, geen tennis training"), null];
  for (let i = 0; i < tuesdays.length; i++) {
    const id = i + 1;
    await addUser(id, { race: THU });
    const { on, chat } = await planFor(id, "Maandag en dinsdag rust. We slaan de tennistraining bewust over.", raceWeekPlan(tuesdays[i]));
    assert.strictEqual(on(TUE).length, 1, `one entry on Tuesday: ${JSON.stringify(on(TUE))}`);
    const [tue] = on(TUE);
    assert.deepStrictEqual([tue.sport, tue.description, tue.source, tue.target_rooka], ["Rest", "Tennis training overgeslagen: wedstrijdweek", "recurring", 0]);
    if (i === 0) assert.strictEqual(tue.details, "Benen omhoog.", "the coach's own text stays");
    assert.ok(chat.includes("Tennis training op dinsdag 9 maart slaan we over"), chat);
  }
  assert.ok(llmCalls[0].systemPrompt.includes(`RACE WEEK EXCEPTION (${TUE})`), "the coach is told it may skip");
  ok("Race week: skipped tennis stays skipped, on the calendar and in the message");

  // 2. Race week, the coach keeps tennis.
  await addUser(4, { race: THU });
  let r = await planFor(4, "Dinsdag rustig tennissen.", raceWeekPlan(day(TUE, "Run", "Tennis training")));
  assert.deepStrictEqual(r.on(TUE).map((x) => [x.sport, x.description]), [["Run", "Tennis training"]]);
  assert.ok(!r.chat.includes("slaan we over"), r.chat);
  ok("Race week: tennis the coach keeps is simply planned");

  // 3. No race: a session the coach forgot comes back, in Dutch, without a rest entry beside it, and the message says so.
  await addUser(5, { race: null });
  const calls = llmCalls.length;
  r = await planFor(5, "Een rustige week.", raceWeekPlan(day(TUE, "Rest", "Rustdag")));
  assert.deepStrictEqual(r.on(TUE).map((x) => [x.sport, x.description, x.source]), [["Run", "Tennis training", "recurring"]]);
  assert.strictEqual(r.on(TUE)[0].details, "Tennis training (60 min om 19:00) - Vaste terugkerende training.");
  assert.ok(r.chat.includes("je vaste Tennis training op dinsdag 9 maart"), r.chat);
  assert.ok(!llmCalls[calls].systemPrompt.includes("RACE WEEK EXCEPTION ("), "no exception without a race");
  ok("Normal week: a forgotten session is put back in the athlete's language, and the message says so");

  // 4. A workout on a day off (Sunday 0 min): moved in a normal week, never onto a chosen rest day in race week.
  const week = (m) => JSON.stringify(Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((k) => [k, { available: k !== "sun", max_minutes: k === "sun" ? 0 : m }])));
  const withSunday = [...raceWeekPlan(day(TUE, "Rest", "Rustdag")).filter((p) => p.date !== SUN), day(SUN, "Run", "Duurloop")];
  await addUser(6, { race: null, availability: week(60) });
  r = await planFor(6, "Een mooie week.", withSunday);
  assert.ok(/"Duurloop" verplaatst van zondag 14 maart naar (maandag 8|vrijdag 12) maart/.test(r.chat), r.chat);
  await addUser(7, { race: THU, availability: week(60) });
  r = await planFor(7, "Maandag rust.", withSunday);
  assert.strictEqual(r.on(MON)[0].sport, "Rest", "the rest day before the race stays rest");
  assert.strictEqual(r.on(SUN)[0].sport, "Rest");
  assert.ok(r.chat.includes('"Duurloop" op zondag 14 maart weggelaten'), r.chat);
  ok("A workout on a day off: moved or left out, and the message says which");

  // 5. The planner gave nothing: the backup week keeps tennis, also in race week.
  await addUser(8, { race: THU });
  plannerReplies = [];
  await generateWeeklyPlanForUser(8, WEEK, { notify: false, retryDelayMs: 0 });
  const backup = await all(`SELECT sport, description FROM micro_plan WHERE user_id = 8 AND date = ?`, [TUE]);
  assert.ok(backup.some((x) => x.description === "Tennis training" && x.sport === "Run"), JSON.stringify(backup));
  ok("Backup week: nobody chose to skip, so tennis is there");

  console.log("\nAll week reconcile checks passed.");
  db.close(() => {
    fs.rmSync(dbFile, { force: true });
    process.exit(0);
  });
})().catch((err) => {
  console.error("❌", err);
  fs.rmSync(dbFile, { force: true });
  process.exit(1);
});
