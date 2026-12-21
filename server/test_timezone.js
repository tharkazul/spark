// Each athlete's own clock (ROO-10): the phone's IANA zone (X-App-Timezone) is checked and saved,
// and the chat budget, the nutrition day and the morning message turn over at the athlete's local
// midnight and morning. Lisbon/London (UTC+0), New York (UTC-5), Tokyo (UTC+9), a bad header.
// Uses a throwaway database.
const path = require("path");
const os = require("os");
process.env.TZ = "UTC"; // like the server
process.env.DB_PATH = path.join(os.tmpdir(), `rooka_timezone_test_${process.pid}.db`);
process.env.JWT_SECRET = process.env.JWT_SECRET || "timezone-test-secret";

const assert = require("assert");
const jwt = require("jsonwebtoken");
const db = require("./services/db");
const tz = require("./services/timezone");
const ms = require("./services/morningSchedule");
const { authenticateToken } = require("./services/auth");
const { resetDailyTokensForAllUsers, signupDay } = require("./services/utils");

const dbRun = (q, p = []) => new Promise((resolve, reject) => db.run(q, p, function (err) { err ? reject(err) : resolve(this); }));
const dbGet = (q, p = []) => new Promise((resolve, reject) => db.get(q, p, (err, row) => (err ? reject(err) : resolve(row))));
const ok = (label) => console.log(`✅ ${label}`);
const sleep = (ms_) => new Promise((r) => setTimeout(r, ms_));

(async () => {
  await sleep(300); // let db.js finish its migrations

  // --- The header ------------------------------------------------------------------
  assert.strictEqual(tz.normalizeTimezone("Europe/Lisbon"), "Europe/Lisbon");
  assert.strictEqual(tz.normalizeTimezone("America/New_York"), "America/New_York");
  assert.strictEqual(tz.normalizeTimezone(" Asia/Tokyo "), "Asia/Tokyo");
  assert.strictEqual(tz.normalizeTimezone("UTC"), "UTC");
  for (const bad of ["Mars/Olympus_Mons", "", null, undefined, "../../etc/passwd", "Europe/Lisbon; DROP TABLE users", "x".repeat(80), 42]) {
    assert.strictEqual(tz.normalizeTimezone(bad), null, `rejects ${JSON.stringify(bad)}`);
  }
  assert.strictEqual(tz.userTimezone("Not/A_Zone"), "Europe/Amsterdam", "a bad zone falls back to Amsterdam");
  assert.strictEqual(tz.userTimezone({ timezone: null }), "Europe/Amsterdam", "no zone yet: Amsterdam");
  assert.strictEqual(tz.userTimezone({ timezone: "Asia/Tokyo" }), "Asia/Tokyo");
  ok("Valid IANA zones are kept; anything else falls back to Amsterdam");

  // --- The local day ---------------------------------------------------------------
  // 21 Dec 2026 23:30 UTC: Lisbon and London still the 21st, Amsterdam and Tokyo the 22nd, New York the 21st.
  const late = new Date("2026-12-21T23:30:00Z");
  assert.strictEqual(tz.localDateString(late, "Europe/Lisbon"), "2026-12-21");
  assert.strictEqual(tz.localDateString(late, "Europe/London"), "2026-12-21");
  assert.strictEqual(tz.localDateString(late, "Europe/Amsterdam"), "2026-12-22");
  assert.strictEqual(tz.localDateString(late, "America/New_York"), "2026-12-21");
  assert.strictEqual(tz.localDateString(late, "Asia/Tokyo"), "2026-12-22");
  // 21 Dec 04:30 UTC: still the 20th in New York (23:30).
  assert.strictEqual(tz.localDateString(new Date("2026-12-21T04:30:00Z"), "America/New_York"), "2026-12-20");
  const p = tz.zonedParts(late, "Asia/Tokyo");
  assert.deepStrictEqual([p.day, p.hm, p.weekday], ["2026-12-22", "08:30", 2], "Tuesday 08:30 in Tokyo");
  assert.strictEqual(tz.zonedParts(new Date("2026-12-21T05:00:00Z"), "America/New_York").hm, "00:00", "midnight reads 00:00, not 24:00");
  ok("The athlete's calendar day and weekday come from their zone");

  // --- Offsets and daylight saving -------------------------------------------------
  assert.strictEqual(tz.offsetMinutes("Europe/Lisbon", new Date("2026-01-15T12:00:00Z")), 0);
  assert.strictEqual(tz.offsetMinutes("Europe/Lisbon", new Date("2026-07-15T12:00:00Z")), 60);
  assert.strictEqual(tz.offsetMinutes("America/New_York", new Date("2026-01-15T12:00:00Z")), -300);
  assert.strictEqual(tz.offsetMinutes("America/New_York", new Date("2026-07-15T12:00:00Z")), -240);
  assert.strictEqual(tz.offsetMinutes("Asia/Tokyo", new Date("2026-07-15T12:00:00Z")), 540);
  assert.strictEqual(tz.offsetMinutes("Asia/Kolkata", new Date("2026-07-15T12:00:00Z")), 330);
  // 04:00 local as UTC: the morning-message "day started" line.
  assert.strictEqual(ms.morningStartUtc("2026-11-23"), "2026-11-23 03:00:00", "Amsterdam winter, unchanged");
  assert.strictEqual(ms.morningStartUtc("2026-07-01"), "2026-07-01 02:00:00", "Amsterdam summer, unchanged");
  assert.strictEqual(ms.morningStartUtc("2026-12-21", "Europe/Lisbon"), "2026-12-21 04:00:00");
  assert.strictEqual(ms.morningStartUtc("2026-12-21", "America/New_York"), "2026-12-21 09:00:00");
  assert.strictEqual(ms.morningStartUtc("2026-12-21", "Asia/Tokyo"), "2026-12-20 19:00:00");
  assert.strictEqual(ms.morningStartUtc("2026-03-08", "America/New_York"), "2026-03-08 08:00:00", "the morning the US clocks go forward");
  assert.strictEqual(ms.morningStartUtc("2026-03-29", "Europe/Lisbon"), "2026-03-29 03:00:00", "the morning the EU clocks go forward");
  assert.strictEqual(ms.morningStartUtc("2026-10-25", "Europe/Amsterdam"), "2026-10-25 03:00:00", "the morning the EU clocks go back");
  ok("Offsets and 04:00 local follow daylight saving");

  // --- Athletes ------------------------------------------------------------------------
  await dbRun(`DELETE FROM users`);
  const mk = async (username, timezone) =>
    (await dbRun(
      `INSERT INTO users (username, email, timezone, onboarding_completed, ai_consent, subscription_tier, daily_token_usage, last_token_reset_date)
       VALUES (?, ?, ?, 1, 1, 'free', 1234, '2026-12-21')`,
      [username, `${username}@example.test`, timezone],
    )).lastID;
  const ids = {
    lisbon: await mk("tz_lisbon", "Europe/Lisbon"),
    newYork: await mk("tz_newyork", "America/New_York"),
    tokyo: await mk("tz_tokyo", "Asia/Tokyo"),
    amsterdam: await mk("tz_unknown", null),
  };
  const usage = async () => {
    const out = {};
    for (const [k, id] of Object.entries(ids)) {
      const r = await dbGet(`SELECT daily_token_usage, last_token_reset_date FROM users WHERE id = ?`, [id]);
      out[k] = `${r.daily_token_usage}@${r.last_token_reset_date}`;
    }
    return out;
  };

  // --- The header on a request saves the zone -----------------------------------------
  const callAuth = (userId, zoneHeader) =>
    new Promise((resolve) => {
      const req = { headers: { authorization: `Bearer ${jwt.sign({ id: userId }, process.env.JWT_SECRET)}` }, query: {} };
      if (zoneHeader !== undefined) req.headers["x-app-timezone"] = zoneHeader;
      const res = { status: (code) => ({ json: (body) => resolve({ code, body }) }) };
      authenticateToken(req, res, () => resolve({ user: req.user }));
    });
  let r = await callAuth(ids.amsterdam, "America/Sao_Paulo");
  assert.strictEqual(r.user.timezone, "America/Sao_Paulo", "the phone's zone wins for the request");
  await sleep(100);
  assert.strictEqual((await dbGet(`SELECT timezone FROM users WHERE id = ?`, [ids.amsterdam])).timezone, "America/Sao_Paulo", "and is saved");
  r = await callAuth(ids.amsterdam, "Mars/Olympus_Mons");
  assert.strictEqual(r.user.timezone, "America/Sao_Paulo", "a bad header keeps the saved zone");
  r = await callAuth(ids.amsterdam);
  assert.strictEqual(r.user.timezone, "America/Sao_Paulo", "an older app without the header keeps the saved zone");
  await sleep(100);
  assert.strictEqual((await dbGet(`SELECT timezone FROM users WHERE id = ?`, [ids.amsterdam])).timezone, "America/Sao_Paulo", "a bad header never overwrites it");
  await dbRun(`UPDATE users SET timezone = NULL WHERE id = ?`, [ids.amsterdam]);
  r = await callAuth(ids.amsterdam, "garbage");
  assert.strictEqual(r.user.timezone, "Europe/Amsterdam", "nothing saved and a bad header: Amsterdam");
  await sleep(100);
  assert.strictEqual((await dbGet(`SELECT timezone FROM users WHERE id = ?`, [ids.amsterdam])).timezone, null, "nothing stored from a bad header");
  ok("X-App-Timezone is validated, saved when it changes, and falls back safely");

  // --- The chat budget resets at each athlete's midnight -----------------------------
  // 21 Dec 15:30 UTC: midnight has passed only in Tokyo (00:30 on the 22nd).
  await resetDailyTokensForAllUsers(new Date("2026-12-21T15:30:00Z"));
  assert.deepStrictEqual(await usage(), {
    lisbon: "1234@2026-12-21",
    newYork: "1234@2026-12-21",
    tokyo: "0@2026-12-22",
    amsterdam: "1234@2026-12-21",
  });
  // 23:15 UTC: Amsterdam's midnight (00:15), not yet Lisbon's (23:15).
  await resetDailyTokensForAllUsers(new Date("2026-12-21T23:15:00Z"));
  assert.deepStrictEqual(await usage(), {
    lisbon: "1234@2026-12-21",
    newYork: "1234@2026-12-21",
    tokyo: "0@2026-12-22",
    amsterdam: "0@2026-12-22",
  });
  // 00:15 UTC on the 22nd: Lisbon. 05:15 UTC: New York.
  await resetDailyTokensForAllUsers(new Date("2026-12-22T00:15:00Z"));
  assert.strictEqual((await usage()).lisbon, "0@2026-12-22");
  assert.strictEqual((await usage()).newYork, "1234@2026-12-21", "still the 21st in New York (19:15)");
  await resetDailyTokensForAllUsers(new Date("2026-12-22T05:15:00Z"));
  assert.strictEqual((await usage()).newYork, "0@2026-12-22");
  // A later run the same day changes nothing (usage since the reset is kept).
  await dbRun(`UPDATE users SET daily_token_usage = 77`);
  await resetDailyTokensForAllUsers(new Date("2026-12-22T06:00:00Z"));
  assert.ok(Object.values(await usage()).every((v) => v === "77@2026-12-22"), "no second reset the same day");
  ok("The daily chat budget starts over at each athlete's own midnight");

  // --- Signup day (first-day budget) on the athlete's clock --------------------------
  // Signed up 21 Dec 16:00 UTC: already the 22nd in Tokyo, the 21st in New York and Amsterdam.
  assert.strictEqual(signupDay({ created_at: "2026-12-21 16:00:00", timezone: "Asia/Tokyo" }), "2026-12-22");
  assert.strictEqual(signupDay({ created_at: "2026-12-21 16:00:00", timezone: "America/New_York" }), "2026-12-21");
  assert.strictEqual(signupDay({ created_at: "2026-12-21 16:00:00" }), "2026-12-21");
  ok("The signup day is the athlete's local day");

  // --- Morning messages go out in each athlete's morning -----------------------------
  await dbRun(`DELETE FROM chat_history`);
  await dbRun(`DELETE FROM biometrics`);
  const runAt = async (iso) => {
    const calls = [];
    const result = await ms.sendDueMorningMessages({
      now: new Date(iso),
      send: async (userId, opts) => {
        calls.push({ userId, zone: opts && opts.timezone });
        return { success: true };
      },
    });
    return { sent: result.sent.map((s) => s.userId).sort(), calls };
  };
  const name = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
  const who = (res) => res.sent.map((id) => name[id]).sort();

  // 08:30 UTC: 08:30 in Lisbon (due at the default latest time), 09:30 in Amsterdam (due),
  // 03:30 in New York (too early), 17:30 in Tokyo (past the morning).
  let run = await runAt("2026-12-21T08:30:00Z");
  assert.deepStrictEqual(who(run), ["amsterdam", "lisbon"]);
  assert.strictEqual(run.calls.find((c) => c.userId === ids.lisbon).zone, "Europe/Lisbon", "sent on the athlete's clock");
  assert.strictEqual(run.calls.find((c) => c.userId === ids.amsterdam).zone, "Europe/Amsterdam");
  // 13:30 UTC: 08:30 in New York.
  run = await runAt("2026-12-21T13:30:00Z");
  assert.deepStrictEqual(who(run), ["newYork"]);
  // 23:30 UTC: 08:30 on the 22nd in Tokyo.
  run = await runAt("2026-12-21T23:30:00Z");
  assert.deepStrictEqual(who(run), ["tokyo"]);
  // 05:30 UTC: nobody's morning (06:30 Amsterdam and 05:30 Lisbon are before 08:30 with no watch,
  // 00:30 New York, 14:30 Tokyo).
  run = await runAt("2026-12-21T05:30:00Z");
  assert.deepStrictEqual(who(run), []);
  // A Tokyo athlete who already wrote to the coach this (Tokyo) morning is skipped.
  await dbRun(`INSERT INTO chat_history (user_id, role, content, timestamp) VALUES (?, 'user', 'hi', '2026-12-21 22:00:00')`, [ids.tokyo]);
  run = await runAt("2026-12-21T23:30:00Z");
  assert.deepStrictEqual(who(run), [], "07:00 Tokyo counts as this morning (after 04:00 local)");
  ok("Morning messages follow each athlete's morning");

  db.close(() => {
    try {
      require("fs").unlinkSync(process.env.DB_PATH);
    } catch (_) {}
    console.log("All time zone tests passed.");
  });
})().catch((err) => {
  console.error("❌", err);
  process.exit(1);
});
