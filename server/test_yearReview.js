// "Your year with rooka" (31 December 2026): the numbers, the words, and that it goes out once,
// at 20:00 on the athlete's own clock.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-year-"));
process.env.DB_PATH = path.join(TMP, "test.db");
delete process.env.YEAR_REVIEW_LIVE;

const db = require("./services/db");
const y = require("./services/yearReview");
const { renderCard } = require("./services/yearReviewImage");
const { runCheck } = require("./scripts/year-review");
const run = (sql, p = []) => new Promise((ok, no) => db.run(sql, p, (e) => (e ? no(e) : ok())));
const all = (sql, p = []) => new Promise((ok, no) => db.all(sql, p, (e, r) => (e ? no(e) : ok(r))));
const quiet = () => {};
const USER_ID = 990001; // far from real ids: the images land in the real upload folder

let nextId = 1;
const activity = (userId, day, sport, minutes, km, extra = {}) => {
  const a = { id: nextId++, name: "Workout", garmin_activity_id: `g${nextId}`, coach_analyzed: 1, ...extra };
  return run(
    `INSERT INTO activities (id, user_id, name, sport_type, distance_km, moving_time_min, start_date, coach_analyzed, garmin_activity_id, strava_activity_id, is_hidden)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [a.id, userId, a.name, sport, km, minutes, `${day}T09:00:00Z`, a.coach_analyzed, a.garmin_activity_id, a.strava_activity_id || null, a.is_hidden || 0],
  );
};
const madeFiles = () => fs.existsSync(y.IMAGE_DIR) ? fs.readdirSync(y.IMAGE_DIR).filter((f) => /^img_99000\d_/.test(f)) : [];

(async () => {
  await new Promise((r) => db.serialize(r));
  await new Promise((r) => setTimeout(r, 1500));
  try {
    // Sports
    assert.strictEqual(y.sportOf("VirtualRide"), "bike");
    assert.strictEqual(y.sportOf("WeightTraining"), "strength");
    assert.strictEqual(y.sportOf("TrailRun"), "run");
    assert.strictEqual(y.sportOf("Run", "Hockeytraining"), "hockey");
    assert.strictEqual(y.sportOf("Run", "Voetbalwedstrijd"), "soccer");
    assert.strictEqual(y.sportOf("Ride", "Ride to tennis"), "bike");
    assert.strictEqual(y.sportOf(null), "other");

    // Finished plans: same day and sport, each workout once, rest never
    const plans = [
      { date: "2026-09-01", sport: "Run", description: "Easy run" },
      { date: "2026-09-01", sport: "Run", description: "Strides" },
      { date: "2026-09-02", sport: "Rest", description: "Rest" },
      { date: "2026-09-03", sport: "Run", description: "Hockey training" },
      { date: "2026-09-04", sport: "Bike", description: "Endurance" },
    ];
    const done = [
      { day: "2026-09-01", sport: "run" },
      { day: "2026-09-02", sport: "run" },
      { day: "2026-09-03", sport: "run" },
      { day: "2026-09-04", sport: "swim" },
    ];
    assert.strictEqual(y.countFinishedPlans(plans, done), 2);

    // Athletes: Sam (Amsterdam), Noor (New York), nothing to show, only messages
    const user = (i, name, lang, tz, created) =>
      run(`INSERT INTO users (id, username, password_hash, language, timezone, created_at, onboarding_completed) VALUES (?, ?, 'x', ?, ?, ?, 1)`, [USER_ID + i, name, lang, tz, created]);
    await user(0, "Sam Jansen", "en", "Europe/Amsterdam", "2026-03-13 23:30:00"); // already the 14th in Amsterdam
    await user(1, "noor-77", "nl", "America/New_York", "2026-12-19T12:00:00.000Z");
    await user(2, "Leeg", "nl", "Europe/Amsterdam", "2026-10-01 10:00:00");
    await user(3, "Praat", "nl", "Europe/Amsterdam", "2026-10-01 10:00:00");
    await activity(USER_ID, "2026-03-01", "Run", 60, 10); // before joining
    await activity(USER_ID, "2026-04-01", "Run", 60, 10);
    await activity(USER_ID, "2026-04-02", "Ride", 120, 60, { coach_analyzed: 0 });
    await activity(USER_ID, "2026-04-03", "Run", 50, 9, { is_hidden: 1 });
    await activity(USER_ID, "2026-04-04", "Run", 50, 9, { garmin_activity_id: null, strava_activity_id: "12345678901" }); // only Strava
    await activity(USER_ID, "2026-04-05", "Run", 30, 5, { strava_activity_id: "12345678902" }); // Garmin has it too
    await activity(USER_ID + 1, "2026-12-20", "Run", 40, 7);
    await run(`INSERT INTO micro_plan (user_id, date, sport, description) VALUES (?, '2026-04-01', 'Run', 'Easy run')`, [USER_ID]);
    for (const id of [USER_ID, USER_ID + 3]) await run(`INSERT INTO chat_history (user_id, role, content) VALUES (?, 'user', 'hi')`, [id]);

    const [sam] = await y.recipients({ where: "u.id = ?", params: [USER_ID] });
    const stats = await y.collectStats(sam);
    assert.strictEqual(stats.joinedDay, "2026-03-14");
    assert.deepStrictEqual(
      [stats.activities, stats.minutes, stats.km, stats.analysed, stats.plansFinished, stats.messages],
      [3, 210, 75, 2, 1, 1],
    );
    assert.strictEqual(stats.sports[0].sport, "bike");

    // Words: singular, no zeros, every language complete
    const card = y.buildCard(sam, stats);
    assert.strictEqual(card.title[0], "Sam’s year");
    assert.strictEqual(card.art, "bike");
    assert.strictEqual(card.credit, "Garmin", "Garmin's rules: its name on every shared image with its data");
    await run(`UPDATE activities SET garmin_device = 'Forerunner 265' WHERE user_id = ?`, [USER_ID]);
    assert.strictEqual((await y.collectStats(sam)).credit, "Garmin Forerunner 265");
    await run(`UPDATE activities SET garmin_device = NULL, garmin_activity_id = NULL WHERE user_id = ? AND strava_activity_id IS NULL`, [USER_ID]);
    assert.strictEqual((await y.collectStats(sam)).credit, "Garmin", "Garmin next to other sources");
    await run(`UPDATE activities SET is_hidden = 1 WHERE user_id = ? AND strava_activity_id = '12345678902'`, [USER_ID]);
    assert.strictEqual((await y.collectStats(sam)).credit, null, "no Garmin data, no Garmin name");
    await run(`UPDATE activities SET wahoo_workout_id = 'w' || id WHERE user_id = ? AND strava_activity_id IS NULL`, [USER_ID]);
    assert.strictEqual((await y.collectStats(sam)).credit, "Wahoo", "Wahoo is named when it supplied a workout");
    await run(`UPDATE activities SET wahoo_workout_id = NULL WHERE user_id = ?`, [USER_ID]);
    assert.ok(card.coach.includes("*1\u00a0planned workout*") && card.coach.includes("*1\u00a0message*"));
    assert.strictEqual(card.since, "Together since 14 March 2026");
    const many = ["bike", "run", "swim", "strength", "walk", "hockey"].map((sport, i) => ({ sport, minutes: 1000 - i * 100, km: 10 }));
    const COPY = require("./services/yearReviewCopy");
    for (const lang of ["en", "nl", "de", "es", "fr", "pt"]) {
      assert.deepStrictEqual(Object.keys(COPY[lang]).sort(), Object.keys(COPY.en).sort());
      assert.deepStrictEqual(Object.keys(COPY[lang].sports).sort(), Object.keys(COPY.en.sports).sort());
      for (const daysTogether of [5, 30, 300, null]) {
        for (const username of ["Anna Bos", "kim-8888", "Дмитрий"]) {
          const c = y.buildCard({ username, language: lang }, { ...stats, daysTogether, sports: many });
          assert.strictEqual(c.lanes.length, 5);
          assert.strictEqual(Math.round(c.lanes[4].minutes), 600 + 500);
          assert.ok(!/undefined|NaN|Rooka/.test(JSON.stringify(c)), JSON.stringify(c));
          assert.ok(!/\b0\b/.test(c.coach));
        }
      }
      for (const coach_tone of ["Friendly", "Strict with data", "cheerleader", "custom"]) {
        const m = y.buildMessage({ username: "Sam", language: lang, coach_tone }, "img_1_x.png");
        assert.ok(m.chat.endsWith("(/api/images/chat/img_1_x.png)") && !/undefined/.test(m.chat));
      }
    }
    const five = y.buildCard(sam, { ...stats, sports: many.slice(0, 5) });
    assert.deepStrictEqual(five.lanes.map((l) => l.sport), ["bike", "run", "swim", "strength", "walk"], "five sports each have their own lane");
    const png = await renderCard(card);
    assert.strictEqual(png.readUInt32BE(16), 1200);
    assert.strictEqual(png.readUInt32BE(20), 1800);

    // Off until it is switched on
    const pushes = [];
    const pushFn = async (id, m) => { pushes.push([id, m]); };
    const job = (iso) => y.runYearReviewJob({ now: Date.parse(iso), pushFn });
    assert.deepStrictEqual(await job("2026-12-31T19:00:00Z"), { prepared: 0, sent: 0 });
    process.env.YEAR_REVIEW_LIVE = "1";
    assert.deepStrictEqual(await job("2026-12-30T19:00:00Z"), { prepared: 0, sent: 0 }, "not a day early");
    assert.deepStrictEqual(await job("2026-12-31T17:55:00Z"), { prepared: 0, sent: 0 }, "18:55 in Amsterdam");

    // 19:00 makes, 20:00 sends, once; the one with nothing to show gets nothing
    assert.deepStrictEqual(await job("2026-12-31T18:00:00Z"), { prepared: 3, sent: 0 });
    assert.strictEqual(madeFiles().length, 2);
    assert.deepStrictEqual(await job("2026-12-31T18:05:00Z"), { prepared: 0, sent: 0 });
    assert.strictEqual(pushes.length, 0);
    assert.deepStrictEqual(await job("2026-12-31T19:00:00Z"), { prepared: 0, sent: 2 });
    assert.deepStrictEqual(await job("2026-12-31T19:05:00Z"), { prepared: 0, sent: 0 });
    // A restart between the chat message and the bookkeeping doesn't send it again
    await run(`UPDATE year_reviews SET sent_at = NULL`);
    assert.deepStrictEqual(await job("2026-12-31T19:10:00Z"), { prepared: 0, sent: 0 });
    // New York's 20:00; the server was down at 19:00, so it's made and sent at once
    assert.deepStrictEqual(await job("2027-01-01T01:00:00Z"), { prepared: 1, sent: 1 });
    assert.deepStrictEqual(pushes.map((p) => p[0]), [USER_ID, USER_ID + 3, USER_ID + 1]);
    const [msg] = await all(`SELECT content, payload_json FROM chat_history WHERE user_id = ? AND role = 'coach'`, [USER_ID]);
    const file = /\/api\/images\/chat\/([^)]+)/.exec(msg.content)[1];
    assert.ok(/^img_\d+_[A-Za-z0-9_-]+\.png$/.test(file), "matches the image route's file name rule");
    assert.ok(fs.existsSync(path.join(y.IMAGE_DIR, file)));
    assert.strictEqual(msg.payload_json, y.MARKER);

    // The check script makes images and sends nothing; a test goes to one athlete
    const outDir = path.join(TMP, "out");
    const checked = await runCheck({ outDir, log: quiet });
    assert.deepStrictEqual([checked.made, checked.nothing, checked.failed], [3, 1, 0]);
    assert.ok(fs.existsSync(path.join(outDir, "index.html")));
    assert.strictEqual(pushes.length, 3);
    await assert.rejects(runCheck({ send: true, outDir, log: quiet }), /--user/);
    assert.strictEqual((await runCheck({ userArg: "Sam Jansen", send: true, pushFn, log: quiet })).sent, true);
    assert.strictEqual(pushes.length, 4);
    console.log("✅ year review: numbers, words, timing, once only");
  } finally {
    madeFiles().forEach((f) => fs.unlinkSync(path.join(y.IMAGE_DIR, f)));
  }
  process.exit(0);
})().catch((e) => {
  console.error("❌", e);
  process.exit(1);
});
