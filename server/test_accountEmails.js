// ROO-45: one account per email address, addresses that are real and confirmed, password resets
// that reach the right account, and logins that don't tell who has an account.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const bcrypt = require("bcrypt");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-account-emails-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test-emails-secret";

// Keep the per-IP limits out of the way: every request here comes from one address.
const limitPath = require.resolve("./services/rateLimit");
const realLimits = require(limitPath);
const open = new Proxy({}, { get: () => [] });
const pass = new Proxy({}, { get: () => (req, res, next) => next() });
require.cache[limitPath].exports = { ...realLimits, authLimits: open, userLimits: pass };

// The emails the athletes would get.
const mails = [];
const emailPath = require.resolve("./services/emailService");
require.cache[emailPath] = {
  id: emailPath, filename: emailPath, loaded: true,
  exports: { sendPasswordResetEmail: async (m) => mails.push(m), sendDataRequestEmail: async () => {} },
};

// Google's answer about a login token.
const realFetch = global.fetch;
let googleSays = {};
global.fetch = (url, opts) =>
  String(url).startsWith("https://oauth2.googleapis.com/") ? Promise.resolve(new Response(JSON.stringify(googleSays))) : realFetch(url, opts);
process.env.GOOGLE_CLIENT_IDS = "rooka-app";

const db = require("./services/db");
require("./services/coachingTopics"); // these two add columns the settings read
require("./services/weather");
const { ensureUniqueEmails } = require("./services/emails");
const dbRun = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
const dbGet = (sql, p = []) => new Promise((res, rej) => db.get(sql, p, (e, r) => (e ? rej(e) : res(r))));

console.log("📧 Running account email tests...\n");

(async () => {
  await new Promise((resolve) => db.serialize(resolve));
  await new Promise((resolve) => setTimeout(resolve, 300));
  const app = express();
  app.use(express.json());
  app.use("/api/auth", require("./routes/auth"));
  app.use("/", require("./routes/settings"));
  const server = app.listen(0);
  const call = (method, url, body, token) =>
    realFetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const register = (body) => call("POST", "/api/auth/register", { password: "pw123456", ...body });
  const login = (username, password) => call("POST", "/api/auth/login", { username, password });
  const byId = (id) => dbGet(`SELECT * FROM users WHERE id = ?`, [id]);

  try {
    // --- Sign-up -----------------------------------------------------------------
    for (const email of ["notanemail", "a@b", "two words@x.nl", ""]) {
      assert.strictEqual((await register({ email })).status, 400, `"${email}" is refused`);
    }
    assert.strictEqual((await register({ email: "short@example.com", password: "abc1234" })).status, 400, "7 characters is too short");
    let r = await register({ email: " Case@Example.com " });
    assert.strictEqual(r.status, 201);
    const caseId = r.body.userId;
    assert.strictEqual((await byId(caseId)).email, "case@example.com");
    assert.strictEqual((await byId(caseId)).email_unverified, 1);
    r = await register({ email: "CASE@example.com" });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.code, "EMAIL_TAKEN");
    assert.ok(r.body.error.includes("already exist"), "older app versions look for this and try to log in");
    await register({ email: "one@example.com", username: "runner" });
    r = await register({ email: "two@example.com", username: "runner" });
    assert.strictEqual(r.body.code, "USERNAME_TAKEN");
    console.log("✅ Sign-up wants a real, unused email address and 8 characters");

    assert.strictEqual(await ensureUniqueEmails(db), true);
    const both = await Promise.all([register({ email: "race@example.com" }), register({ email: "race@example.com" })]);
    assert.deepStrictEqual(both.map((x) => x.status).sort(), [201, 409], "two sign-ups at once make one account");
    console.log("✅ The database refuses a second account too");

    // --- Login -------------------------------------------------------------------
    const unknown = await login("nobody@example.com", "pw123456");
    const wrong = await login("case@example.com", "wrong-password");
    assert.deepStrictEqual([unknown.status, unknown.body], [wrong.status, wrong.body], "unknown and wrong look the same");
    assert.strictEqual((await login("case@example.com", { $ne: 1 })).status, 400, "only text is a password");
    const { token } = (await login("case@example.com", "pw123456")).body;
    assert.ok(token);
    console.log("✅ Every failed login gets the same answer");

    // --- Confirming the address ----------------------------------------------------
    const settings = async () => (await call("GET", "/api/user/settings", null, token)).body;
    assert.strictEqual((await settings()).emailUnverified, true);
    await call("POST", "/api/user/email/code", {}, token);
    let mail = mails.pop();
    assert.deepStrictEqual([mail.toEmail, mail.purpose], ["case@example.com", "verify"]);
    r = await call("POST", "/api/user/email/confirm", { code: mail.resetCode === "111111" ? "222222" : "111111" }, token);
    assert.strictEqual(r.status, 400, "a wrong code doesn't confirm");
    r = await call("POST", "/api/auth/reset-password", { email: "case@example.com", code: mail.resetCode, newPassword: "pw-new-123" });
    assert.strictEqual(r.status, 400, "this code can't reset the password");
    assert.strictEqual((await call("POST", "/api/user/email/confirm", { code: mail.resetCode }, token)).status, 200);
    assert.strictEqual((await settings()).emailUnverified, false);

    await call("POST", "/api/auth/forgot-password", { email: "case@example.com" });
    const oldAddressCode = mails.pop().resetCode;
    assert.strictEqual((await call("POST", "/api/user/settings/account", { email: "nope" }, token)).status, 400);
    assert.strictEqual((await call("POST", "/api/user/settings/account", { email: "ONE@example.com" }, token)).status, 400, "taken");
    assert.strictEqual((await call("POST", "/api/user/settings/account", { email: "case@example.com" }, token)).status, 200);
    assert.strictEqual((await settings()).emailUnverified, false, "saving the same address keeps it confirmed");
    await call("POST", "/api/auth/forgot-password", { email: "case@example.com" });
    const codeBeforeChange = mails.pop().resetCode;
    assert.strictEqual((await call("POST", "/api/user/settings/account", { email: "New@example.com" }, token)).status, 200);
    assert.strictEqual((await settings()).emailUnverified, true, "a new address has to be confirmed again");
    for (const code of [oldAddressCode, codeBeforeChange]) {
      r = await call("POST", "/api/auth/reset-password", { email: "new@example.com", code, newPassword: "pw-new-123" });
      assert.strictEqual(r.status, 400, "codes sent to the old address stop working");
    }
    console.log("✅ An address is confirmed with a code, and a changed one starts over");

    // --- Reset ---------------------------------------------------------------------
    await call("POST", "/api/auth/forgot-password", { email: " NEW@example.com" });
    mail = mails.pop();
    r = await call("POST", "/api/auth/reset-password", { email: "new@example.com", code: mail.resetCode, newPassword: "1234567" });
    assert.strictEqual(r.status, 400, "the new password needs 8 characters too");
    r = await call("POST", "/api/auth/reset-password", { email: "new@example.com", code: mail.resetCode, newPassword: "pw-new-123" });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await settings()).emailUnverified, undefined, "the old session has ended");
    assert.strictEqual((await byId(caseId)).email_unverified, 0, "the reset code came by email, so that confirms it");
    r = await call("POST", "/api/auth/forgot-password", { email: "nobody@example.com" });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(mails.length, 0);

    // Accounts from before this change can share an address.
    await dbRun(`DROP INDEX idx_users_unique_email`);
    const hash = await bcrypt.hash("old-pass-1", 10);
    await dbRun(`INSERT INTO users (id, username, email, password_hash) VALUES (901, 'first', 'shared@example.com', ?), (902, 'second', 'Shared@example.com ', ?)`, [hash, hash]);
    assert.strictEqual(await ensureUniqueEmails(db), false, "no index while they do, and no crash");
    await call("POST", "/api/auth/forgot-password", { email: "shared@example.com" });
    assert.strictEqual(mails.length, 1, "one email for both");
    const { accounts } = mails.pop();
    assert.deepStrictEqual(accounts.map((a) => a.username), ["first", "second"]);
    r = await call("POST", "/api/auth/reset-password", { email: "shared@example.com", code: accounts[1].code, newPassword: "second-pass" });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await byId(901)).password_hash, hash, "the first account keeps its password");
    assert.ok(await bcrypt.compare("second-pass", (await byId(902)).password_hash), "the code opens the account it belongs to");
    const attempts = [];
    await call("POST", "/api/auth/forgot-password", { email: "one@example.com" });
    const { resetCode } = mails.pop();
    for (let i = 0; i < 5; i++) attempts.push(await call("POST", "/api/auth/reset-password", { email: "one@example.com", code: "000000", newPassword: "pw-new-123" }));
    r = await call("POST", "/api/auth/reset-password", { email: "one@example.com", code: resetCode, newPassword: "pw-new-123" });
    assert.strictEqual(r.status, 400, "after 5 wrong codes the right one is refused too");
    console.log("✅ A reset opens the account the code belongs to, also when two share an address");

    // --- Google proves an address someone else typed in --------------------------------
    r = await register({ email: "victim@example.com", password: "attacker-pw" });
    const squatted = r.body.userId;
    const attacker = (await login("victim@example.com", "attacker-pw")).body.token;
    await dbRun(`UPDATE users SET onboarding_completed = 1, login_count = 9 WHERE id = ?`, [squatted]);
    googleSays = { sub: "g-1", aud: "rooka-app", email: "victim@example.com", email_verified: "true", name: "Victim" };
    r = await call("POST", "/api/auth/google", { idToken: "x" });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await call("GET", "/api/user/settings", null, r.body.token)).body.emailUnverified, false);
    assert.strictEqual((await login("victim@example.com", "attacker-pw")).status, 401, "their password is gone");
    assert.strictEqual((await call("GET", "/api/user/settings", null, attacker)).status, 401, "and so is their session");

    r = await register({ email: "honest@example.com" });
    const honest = (await login("honest@example.com", "pw123456")).body.token;
    await call("POST", "/api/user/email/code", {}, honest);
    await call("POST", "/api/user/email/confirm", { code: mails.pop().resetCode }, honest);
    await dbRun(`UPDATE users SET onboarding_completed = 1 WHERE id = ?`, [r.body.userId]);
    googleSays = { ...googleSays, sub: "g-2", email: "honest@example.com" };
    await call("POST", "/api/auth/google", { idToken: "x" });
    assert.strictEqual((await login("honest@example.com", "pw123456")).status, 200, "a confirmed account keeps its password");
    console.log("✅ Signing in with Google takes back an address someone else had typed in");

    console.log("\n🎉 All account email tests passed!");
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  process.exit(0);
})().catch((e) => {
  console.error("❌", e);
  process.exit(1);
});
