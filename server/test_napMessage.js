// The coach's message after a nap (services/napMessage.js): only when there's still a session to
// do that day, once a day, right after the nap. Made-up athletes, throwaway database, no real AI or push.
const path = require("path");
const os = require("os");
process.env.DB_PATH = path.join(os.tmpdir(), `rooka_nap_test_${process.pid}.db`);
process.env.JWT_SECRET = "test-secret";
const assert = require("assert");
const fs = require("fs");
const db = require("./services/db");
require("./services/athleteFacts");
const { latestNap, sessionsLeft, sendNapMessage } = require("./services/napMessage");

const run = (q, p = []) => new Promise((r, j) => db.run(q, p, function (e) { return e ? j(e) : r(this); }));
const all = (q, p = []) => new Promise((r, j) => db.all(q, p, (e, rows) => (e ? j(e) : r(rows))));
const ok = (label) => console.log(`✅ ${label}`);

const DAY = "2026-11-18";
const at = (hm, day = DAY) => Date.parse(`${day}T${hm}:00+01:00`); // Amsterdam, winter
const nap = (endHM, minutes) => ({ napStartTimeInSeconds: at(endHM) / 1000 - minutes * 60, napDurationInSeconds: minutes * 60 });
const steps = JSON.stringify([{ type: "step", condition_type: "time", condition_value: 40, zone: 2 }]);

const prompts = [];
const pushes = [];
const generate = async (prompt, system) => {
  prompts.push({ prompt, system });
  return "Nice nap. Take your time to wake up.";
};
const push = (userId, msg) => { pushes.push({ userId, ...msg }); return Promise.resolve(); };
const send = (userId, naps, hm, extra = {}) => sendNapMessage(userId, naps, { now: at(hm), generate, push, ...extra });

let nextId = 100;
async function athlete({ consent = 1, language = "en", zone = "Europe/Amsterdam", plan = [["Run", "Easy run"]] } = {}) {
  const id = nextId++;
  await run(
    `INSERT INTO users (id, username, password_hash, onboarding_completed, ai_consent, language, timezone, coach_tone) VALUES (?, ?, 'x', 1, ?, ?, ?, 'Empathetic')`,
    [id, `nap${id}`, consent, language, zone],
  );
  for (const [sport, title] of plan) {
    await run(`INSERT INTO micro_plan (user_id, date, sport, description, details, steps_json) VALUES (?, ?, ?, ?, '', ?)`, [id, DAY, sport, title, steps]);
  }
  return id;
}
const workout = (id, name, sport, startUtc) =>
  run(`INSERT INTO activities (user_id, name, sport_type, start_date, moving_time_min) VALUES (?, ?, ?, ?, 40)`, [id, name, sport, startUtc]);
const messages = (id) => all(`SELECT content, payload_json FROM chat_history WHERE user_id = ?`, [id]);

(async () => {
  await new Promise((r) => setTimeout(r, 1500)); // the tables and their columns

  // --- Which nap, which sessions --------------------------------------------------
  assert.strictEqual(latestNap(undefined), null);
  assert.strictEqual(latestNap([nap("13:00", 8)]), null, "8 minutes is too short to mention");
  assert.strictEqual(latestNap([nap("15:00", 20), nap("12:00", 45)]).minutes, 20, "the last one");
  const day = [{ sport: "Run", description: "Easy run" }, { sport: "Strength", description: "Gym" }, { sport: "Rest", description: "Rest" }];
  assert.deepStrictEqual(sessionsLeft(day, []).map((p) => p.sport), ["Run", "Strength"]);
  assert.deepStrictEqual(sessionsLeft(day, [{ rookaSport: "Run", sport_type: "Run", name: "Morning run" }]).map((p) => p.sport), ["Strength"]);
  const twoRuns = [{ sport: "Run", description: "Easy run" }, { sport: "Run", description: "Strides" }];
  assert.strictEqual(sessionsLeft(twoRuns, [{ rookaSport: "Run", sport_type: "Run", name: "Run" }]).length, 1, "one run counts for one session");
  ok("The last nap counts; finished sessions and rest don't");

  // --- A session left ---------------------------------------------------------------
  const a = await athlete();
  assert.strictEqual((await send(a, [nap("13:30", 45)], "13:40")).sent, true);
  const saved = await messages(a);
  assert.strictEqual(saved.length, 1);
  assert.deepStrictEqual(JSON.parse(saved[0].payload_json), { type: "nap_message", date: DAY });
  assert.ok(/nap of 45 minutes that ended at 13:30/.test(prompts[0].prompt));
  assert.ok(prompts[0].prompt.includes("Easy run"));
  assert.strictEqual(pushes.length, 1);
  assert.strictEqual(pushes[0].title, "Benjamin after your nap");
  ok("A nap with a run still to do: one message and one push");

  // Garmin sends the same day again, or a second nap follows.
  assert.strictEqual((await send(a, [nap("13:30", 45)], "14:00")).skipped, "already sent today");
  assert.strictEqual((await send(a, [nap("13:30", 45), nap("17:00", 20)], "17:10")).skipped, "already sent today");
  const b = await athlete();
  const both = await Promise.all([send(b, [nap("13:30", 45)], "13:40"), send(b, [nap("13:30", 45)], "13:40")]);
  assert.strictEqual(both.filter((r) => r.sent).length, 1, "two at the same moment");
  assert.strictEqual((await messages(b)).length, 1);
  ok("At most one a day");

  // --- Nothing to say ----------------------------------------------------------------
  const before = prompts.length;
  const skip = async (opts, naps, hm, why, prepare) => {
    const id = await athlete(opts);
    if (prepare) await prepare(id);
    assert.strictEqual((await send(id, naps, hm)).skipped, why, why);
    assert.strictEqual((await messages(id)).length, 0);
  };
  await skip({ plan: [] }, [nap("13:30", 45)], "13:40", "nothing left today");
  await skip({ plan: [["Rest", "Rest day"]] }, [nap("13:30", 45)], "13:40", "nothing left today");
  await skip({}, [nap("13:30", 45)], "13:40", "nothing left today", (id) => workout(id, "Morning run", "Run", "2026-11-18T07:00:00Z"));
  await skip({}, [nap("13:30", 45)], "16:45", "nap is too long ago");
  await skip({}, [nap("20:50", 30)], "21:05", "outside the day");
  await skip({ consent: 0 }, [nap("13:30", 45)], "13:40", "no AI consent");
  await skip({ consent: null }, [nap("13:30", 45)], "13:40", "no AI consent");
  assert.strictEqual(prompts.length, before, "and no AI call is made");
  ok("No session left, too late or no AI consent: silence, and no AI call");

  // --- The day's other workouts and the athlete's own clock ---------------------------
  const c = await athlete({ plan: [["Run", "Easy run"], ["Strength", "Gym"]] });
  await workout(c, "Morning run", "Run", "2026-11-18T07:00:00Z");
  assert.strictEqual((await send(c, [nap("13:30", 45)], "13:40")).sent, true);
  const last = prompts[prompts.length - 1].prompt;
  assert.ok(/STILL TO DO TODAY: .*Gym/.test(last) && !/STILL TO DO TODAY: .*Easy run/.test(last));
  assert.ok(/ALREADY DONE TODAY: Morning run/.test(last));
  const d = await athlete();
  await workout(d, "Yesterday's run", "Run", "2026-11-17T17:00:00Z");
  assert.strictEqual((await send(d, [nap("13:30", 45)], "13:40")).sent, true, "yesterday's run doesn't count for today");
  const perth = await athlete({ zone: "Australia/Perth" });
  assert.strictEqual((await send(perth, [nap("14:30", 45)], "14:40")).skipped, "outside the day", "21:40 in Perth");
  const nl = await athlete({ language: "nl" });
  await send(nl, [nap("13:30", 45)], "13:40");
  assert.ok(/exclusively in Dutch/.test(prompts[prompts.length - 1].prompt));
  assert.strictEqual(pushes[pushes.length - 1].title, "Benjamin na je dutje");
  ok("What's done, the athlete's time zone and language are respected");

  // --- The AI is down: nothing is stored, and the next Garmin message can try again -----
  const e = await athlete();
  await assert.rejects(send(e, [nap("13:30", 45)], "13:40", { generate: async () => { throw new Error("down"); } }));
  assert.strictEqual((await messages(e)).length, 0);
  assert.strictEqual((await send(e, [nap("13:30", 45)], "13:50")).sent, true);
  ok("A failed AI call leaves no half message");

  console.log("\nAll nap message tests passed.");
  fs.rmSync(process.env.DB_PATH, { force: true });
  process.exit(0);
})().catch((err) => {
  console.error("❌", err);
  process.exit(1);
});
