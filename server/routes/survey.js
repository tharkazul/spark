/**
 * The in-app survey (services/survey.js): which questions are due, the athlete's answers,
 * and the results for admin.html. Each survey is answered or closed once per account;
 * a second post for the same survey changes nothing.
 */
const express = require("express");
const router = express.Router();
const db = require("../services/db");
const { authenticateToken } = require("../services/auth");
const { SURVEYS, sanitizeAnswers, dueSurveys } = require("../services/survey");

const dbAll = (sql, params = []) => new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));
const dbGet = (sql, params = []) => new Promise((resolve, reject) => db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));
const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    }),
  );

const shortString = (v, max = 20) => (typeof v === "string" && v ? v.slice(0, max) : null);

async function dueFor(userId) {
  // created_at is only back-filled at server start; rooka_start_date is set at sign-up.
  const user = await dbGet(`SELECT COALESCE(NULLIF(created_at, ''), rooka_start_date) AS created_at FROM users WHERE id = ?`, [userId]);
  if (!user) return null;
  const rows = await dbAll(`SELECT survey FROM survey_responses WHERE user_id = ?`, [userId]);
  return dueSurveys({ createdAt: user.created_at, done: rows.map((r) => r.survey) });
}

router.get("/api/survey", authenticateToken, async (req, res) => {
  try {
    const due = await dueFor(req.user.id);
    if (!due) return res.status(404).json({ error: "User not found." });
    res.json({ due });
  } catch (err) {
    console.error("[Survey] Loading due surveys failed:", err.message);
    // The card simply doesn't show; the survey must never get in the way of the app.
    res.json({ due: [] });
  }
});

router.post("/api/survey/:survey", authenticateToken, async (req, res) => {
  const surveyId = req.params.survey;
  if (!SURVEYS[surveyId]) return res.status(404).json({ error: "Unknown survey." });

  const dismissed = req.body?.dismissed === true;
  const { answers, answered } = dismissed ? { answers: {}, answered: 0 } : sanitizeAnswers(surveyId, req.body?.answers);
  if (!dismissed && answered === 0) return res.status(400).json({ error: "No answers." });

  try {
    await dbRun(
      `INSERT OR IGNORE INTO survey_responses (user_id, survey, answers_json, dismissed, platform, app_version, language)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id,
        surveyId,
        JSON.stringify(answers),
        dismissed ? 1 : 0,
        shortString(req.body?.platform),
        shortString(req.body?.appVersion),
        shortString(req.body?.language, 8),
      ],
    );
    res.json({ success: true, due: (await dueFor(req.user.id)) || [] });
  } catch (err) {
    console.error("[Survey] Saving answers failed:", err.message);
    res.status(500).json({ error: "Could not save your answers." });
  }
});

const adminOnly = (req, res, next) =>
  req.user?.role === "admin" ? next() : res.status(403).json({ error: "Unauthorized: Admin access required" });

// Everything admin.html needs: the questions with their labels, every response with who
// gave it (test accounts are flagged so the page can leave them out), and how many
// athletes could have answered.
router.get("/api/admin/survey", authenticateToken, adminOnly, async (req, res) => {
  try {
    const responses = await dbAll(
      `SELECT r.id, r.user_id, r.survey, r.answers_json, r.dismissed, r.platform, r.app_version, r.language, r.created_at,
              u.username, u.email, COALESCE(u.is_test_account, 0) AS is_test_account
         FROM survey_responses r
         JOIN users u ON u.id = r.user_id
        ORDER BY r.created_at DESC, r.id DESC`,
    );
    const users = await dbAll(
      `SELECT id, COALESCE(NULLIF(created_at, ''), rooka_start_date) AS created_at, COALESCE(is_test_account, 0) AS is_test_account FROM users WHERE deleted_at IS NULL`,
    );
    // Who has been offered each survey: everyone for the first, accounts old enough for the rest.
    const eligible = {};
    for (const id of Object.keys(SURVEYS)) {
      const counts = { all: 0, real: 0 };
      for (const u of users) {
        if (dueSurveys({ createdAt: u.created_at, done: [] }).includes(id)) {
          counts.all++;
          if (!u.is_test_account) counts.real++;
        }
      }
      eligible[id] = counts;
    }
    res.json({
      surveys: SURVEYS,
      eligible,
      responses: responses.map(({ answers_json, ...r }) => {
        let answers = {};
        try {
          answers = JSON.parse(answers_json || "{}");
        } catch (_) {}
        return { ...r, answers };
      }),
    });
  } catch (err) {
    console.error("[Survey] Admin results failed:", err);
    res.status(500).json({ error: "Could not load the survey results" });
  }
});

module.exports = router;
