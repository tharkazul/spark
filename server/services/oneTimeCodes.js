// The 6-digit codes rooka emails: resetting a password (purpose null), deleting the account and
// confirming an email address. A code works once, for 15 minutes and 5 tries.
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const db = require("./db");

const MAX_ATTEMPTS = 5;

const run = (sql, params) =>
  new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));
const get = (sql, params) =>
  new Promise((resolve, reject) => db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));

/** A new code. Earlier ones for the same purpose stop working. */
async function issueCode(userId, purpose = null) {
  const code = crypto.randomInt(100000, 1000000).toString();
  const codeHash = await bcrypt.hash(code, 10);
  await run(`UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND purpose IS ? AND used_at IS NULL`, [userId, purpose]);
  await run(
    `INSERT INTO password_resets (user_id, code_hash, expires_at, purpose) VALUES (?, ?, datetime('now', '+15 minutes'), ?)`,
    [userId, codeHash, purpose],
  );
  return code;
}

/** 'ok' (and the code is used up), 'wrong', 'locked' after too many tries, or 'none' without a valid code. */
async function redeemCode(userId, purpose, code) {
  const record = await get(
    `SELECT * FROM password_resets
      WHERE user_id = ? AND purpose IS ? AND used_at IS NULL AND datetime(expires_at) > datetime('now')
      ORDER BY id DESC LIMIT 1`,
    [userId, purpose],
  );
  if (!record) return "none";
  if (record.attempts >= MAX_ATTEMPTS) return "locked";
  if (await bcrypt.compare(String(code || "").trim(), record.code_hash)) {
    await run(`UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE id = ?`, [record.id]);
    return "ok";
  }
  await run(`UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?`, [record.id]);
  return "wrong";
}

/** For when the address the codes went to is no longer the account's. */
const voidCodes = (userId) =>
  run(`UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND used_at IS NULL`, [userId]);

module.exports = { issueCode, redeemCode, voidCodes };
