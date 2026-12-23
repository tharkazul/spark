// In-app survey: which questions are due, answers are cleaned and stored once, closing
// counts as done, the admin results, and the answers go with the account and the export.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-survey-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");

// The athlete is picked per request with an x-user header; user 9 is the admin.
const authPath = require.resolve("./services/auth");
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: {
    authenticateToken: (req, res, next) => {
      const id = Number(req.headers["x-user"]) || 1;
      req.user = { id, role: id === 9 ? "admin" : "user" };
      next();
    },
  },
};

const db = require("./services/db");
const { dueSurveys, sanitizeAnswers } = require("./services/survey");
const { TABLES_WITH_USER_ID } = require("./services/accountDeletion");
const dbRun = (sql, params = []) => new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));
const dbAll = (sql, params = []) => new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

console.log("📋 Running survey tests...\n");

(async () => {
  // --- Pure logic ---
  const day = 86400000;
  const now = Date.parse("2026-12-04T12:00:00Z");
  assert.deepStrictEqual(dueSurveys({ createdAt: "2026-12-04 08:00:00", done: [], now }), [], "first day: no questions yet");
  assert.deepStrictEqual(dueSurveys({ createdAt: "2026-12-03 11:59:00", done: [], now }), ["source_v1"], "a day in: only the source question");
  assert.deepStrictEqual(dueSurveys({ createdAt: "2026-11-20T10:00:00.000Z", done: [], now }), ["source_v1", "feedback_v1"], "a week in: both");
  assert.deepStrictEqual(dueSurveys({ createdAt: "2026-11-27", done: [], now }), ["source_v1", "feedback_v1"], "a date-only sign-up exactly 7 days ago counts");
  assert.deepStrictEqual(dueSurveys({ createdAt: new Date(now - 6 * day).toISOString(), done: ["source_v1"], now }), [], "six days: nothing yet");
  assert.deepStrictEqual(dueSurveys({ createdAt: null, done: [], now }), ["source_v1"], "no sign-up date: never the feedback survey");
  assert.deepStrictEqual(dueSurveys({ createdAt: "2026-10-01", done: ["source_v1", "feedback_v1"], now }), [], "all done");
  console.log("✅ The source question comes first, the feedback after a week");

  const cleaned = sanitizeAnswers("feedback_v1", {
    tried_for: ["ai_coach", "hacked", "ai_coach", "other"],
    tried_for_other: "  my club   uses it  ",
    used_before: "runna",
    disappointed: "very",
    improve: "x".repeat(2000),
    may_contact: true,
    extra: "dropped",
  });
  assert.deepStrictEqual(cleaned.answers.tried_for, ["ai_coach", "other"], "unknown and doubled options are dropped");
  assert.strictEqual(cleaned.answers.tried_for_other, "my club uses it", "other text is tidied");
  assert.strictEqual(cleaned.answers.used_before, undefined, "a multi question needs a list");
  assert.strictEqual(cleaned.answers.improve.length, 1000, "free text is capped");
  assert.strictEqual(cleaned.answers.extra, undefined);
  assert.strictEqual(cleaned.answered, 3, "may_contact alone is not an answer");
  assert.strictEqual(sanitizeAnswers("source_v1", { heard_from: "strava", heard_from_other: "ignored" }).answers.heard_from_other, undefined, "other text only with Other");
  console.log("✅ Answers are cleaned against the question list");

  // --- Routes ---
  await new Promise((resolve) => db.serialize(resolve));
  await dbRun(`INSERT INTO users (id, username, email, created_at) VALUES (1, 'new', 'new@example.com', datetime('now', '-1 day'))`);
  await dbRun(`INSERT INTO users (id, username, email, created_at) VALUES (2, 'old', 'old@example.com', datetime('now', '-30 days'))`);
  await dbRun(`INSERT INTO users (id, username, email, created_at, is_test_account) VALUES (3, 'tester', 'test@rooka.io', datetime('now', '-30 days'), 1)`);
  await dbRun(`INSERT INTO users (id, username, email, created_at) VALUES (9, 'admin', 'admin@rooka.io', datetime('now', '-90 days'))`);

  const app = express();
  app.use(express.json());
  app.use("/", require("./routes/survey"));
  const server = app.listen(0);
  const call = (method, url, user, body) =>
    fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method,
      headers: { "Content-Type": "application/json", "x-user": String(user) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, body: await r.json() }));

  assert.deepStrictEqual((await call("GET", "/api/survey", 1)).body.due, ["source_v1"]);
  assert.deepStrictEqual((await call("GET", "/api/survey", 2)).body.due, ["source_v1", "feedback_v1"]);

  assert.strictEqual((await call("POST", "/api/survey/source_v1", 2, { answers: { heard_from: "nope" } })).status, 400, "no valid answer is refused");
  assert.strictEqual((await call("POST", "/api/survey/unknown", 2, { dismissed: true })).status, 404);

  const first = await call("POST", "/api/survey/source_v1", 2, {
    answers: { heard_from: "other", heard_from_other: "Parkrun" },
    platform: "ios",
    appVersion: "1.1.1",
    language: "nl",
  });
  assert.strictEqual(first.status, 200);
  assert.deepStrictEqual(first.body.due, ["feedback_v1"], "the answer comes back with what's still due");

  // Answered once: a second post doesn't overwrite it.
  await call("POST", "/api/survey/source_v1", 2, { answers: { heard_from: "strava" } });
  const [stored] = await dbAll(`SELECT * FROM survey_responses WHERE user_id = 2 AND survey = 'source_v1'`);
  assert.deepStrictEqual(JSON.parse(stored.answers_json), { heard_from: "other", heard_from_other: "Parkrun" });
  assert.strictEqual(stored.platform, "ios");
  assert.strictEqual(stored.language, "nl");

  const closed = await call("POST", "/api/survey/feedback_v1", 2, { dismissed: true });
  assert.deepStrictEqual(closed.body.due, [], "closing counts as done");
  console.log("✅ Answers are stored once and closing hides the card for good");

  await call("POST", "/api/survey/source_v1", 3, { answers: { heard_from: "linkedin" } });
  await call("POST", "/api/survey/source_v1", 1, { answers: { heard_from: "friend" } });

  // --- Admin ---
  assert.strictEqual((await call("GET", "/api/admin/survey", 1)).status, 403, "athletes can't read the results");
  const admin = await call("GET", "/api/admin/survey", 9);
  assert.strictEqual(admin.status, 200);
  assert.strictEqual(admin.body.responses.length, 4);
  const tester = admin.body.responses.find((r) => r.user_id === 3);
  assert.strictEqual(tester.is_test_account, 1, "test accounts are flagged");
  assert.strictEqual(admin.body.responses.find((r) => r.user_id === 2 && r.survey === "source_v1").answers.heard_from_other, "Parkrun");
  assert.deepStrictEqual(admin.body.eligible.source_v1, { all: 4, real: 3 });
  assert.deepStrictEqual(admin.body.eligible.feedback_v1, { all: 3, real: 2 }, "only accounts a week old count for the feedback");
  assert.ok(admin.body.surveys.feedback_v1.questions.length === 5, "labels come along for the page");
  console.log("✅ The admin page gets every response, labels and who could have answered");

  // --- Privacy ---
  assert.ok(TABLES_WITH_USER_ID.includes("survey_responses"), "answers are deleted with the account and exported");
  console.log("✅ Answers are part of the account deletion and the data export");

  server.close();
  console.log("\n🎉 All survey tests passed!");
  process.exit(0);
})().catch((err) => {
  console.error("❌ Survey test failed:", err);
  process.exit(1);
});
