// ROO-44 and ROO-46: usernames are never an email address, search and profiles show only
// what they should, sessions can be ended, and deleting an account needs a password or code.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-sessions-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test-sessions-secret";

// No real email: the code the athlete would receive is kept here.
const emailPath = require.resolve("./services/emailService");
const sentCodes = [];
require.cache[emailPath] = {
  id: emailPath,
  filename: emailPath,
  loaded: true,
  exports: {
    sendPasswordResetEmail: async (args) => sentCodes.push(args),
    sendDataRequestEmail: async () => {},
  },
};

const db = require("./services/db");
const { renameEmailUsernames, handleStem } = require("./services/usernames");

const dbRun = (sql, params = []) => new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));
const dbGet = (sql, params = []) => new Promise((resolve, reject) => db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));

console.log("🔑 Running session and privacy tests...\n");

(async () => {
  await new Promise((resolve) => db.serialize(resolve));
  await new Promise((resolve) => setTimeout(resolve, 300));

  const app = express();
  app.use(express.json());
  app.use("/api/auth", require("./routes/auth"));
  app.use("/", require("./routes/settings"));
  app.use("/", require("./routes/social"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, url, token, body) =>
    fetch(`${base}${url}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const login = async (username, password) => (await call("POST", "/api/auth/login", null, { username, password })).body.token;

  try {
    // --- Handles ------------------------------------------------------------------
    assert.strictEqual(handleStem("sam.tester@example.com"), "sam");
    assert.strictEqual(handleStem("jdoe1985@x.nl"), "jdoe");
    assert.strictEqual(handleStem("rutgervandenberg@x.nl"), "rutgervand", "at most 10 letters");
    assert.strictEqual(handleStem("12345@x.nl"), "athlete");

    // Accounts from before: one with an empty email column, one with an email.
    const pw = await bcrypt.hash("secret-pw", 4);
    await dbRun(`INSERT INTO users (id, username, email, password_hash) VALUES (11, 'Old.Timer@Example.com', NULL, ?)`, [pw]);
    await dbRun(`INSERT INTO users (id, username, email, password_hash) VALUES (12, 'second@example.com', 'second@example.com', ?)`, [pw]);
    await dbRun(`INSERT INTO users (id, username, email, password_hash) VALUES (13, 'Lotte', 'lotte@example.com', ?)`, [pw]);
    assert.strictEqual(await renameEmailUsernames(db), 2);
    const u11 = await dbGet(`SELECT username, email FROM users WHERE id = 11`);
    assert.match(u11.username, /^old-\d{4}$/);
    assert.strictEqual(u11.email, "old.timer@example.com", "the address moves to the email column");
    assert.strictEqual((await dbGet(`SELECT username FROM users WHERE id = 13`)).username, "Lotte", "chosen names stay");
    assert.strictEqual(await renameEmailUsernames(db), 0, "runs once");
    assert.ok(await login("old.timer@example.com", "secret-pw"), "still logs in with the address");
    console.log("  ✓ email-address usernames become a handle; logging in with the address keeps working");

    // --- Search -------------------------------------------------------------------
    const lotte = await login("lotte@example.com", "secret-pw");
    let r = await call("POST", "/api/social/search", lotte, { query: "@" });
    assert.strictEqual(r.body.found, false, "no username has an @ anymore");
    r = await call("POST", "/api/social/search", lotte, { query: "o" });
    assert.strictEqual(r.body.found, false, "one character finds nobody");
    r = await call("POST", "/api/social/search", lotte, { query: "%%" });
    assert.strictEqual(r.body.found, false, "% is matched literally");
    r = await call("POST", "/api/social/search", lotte, { query: "old" });
    assert.strictEqual(r.body.users.length, 1);
    assert.deepStrictEqual(Object.keys(r.body.users[0]).sort(), ["id", "profile_picture_url", "status", "username"]);
    console.log("  ✓ search needs 2 characters, treats % literally, and returns no tier or role");

    // --- Profiles -----------------------------------------------------------------
    await dbRun(`INSERT INTO users (id, username, email, password_hash, search_privacy) VALUES (14, 'Hidden', 'hidden@example.com', ?, 1)`, [pw]);
    r = await call("GET", "/api/social/profile/14", lotte);
    assert.strictEqual(r.status, 404, "a stranger can't open a hidden athlete's profile");
    r = await call("GET", "/api/social/profile/Hidden", lotte);
    assert.strictEqual(r.status, 404, "not by username either");
    r = await call("GET", "/api/social/profile/11", lotte);
    assert.strictEqual(r.status, 200, "findable athletes can be opened");
    await dbRun(`INSERT INTO connections (user_id, friend_id, status) VALUES (14, 13, 'pending'), (13, 14, 'pending_received')`);
    r = await call("GET", "/api/social/profile/14", lotte);
    assert.strictEqual(r.status, 200, "someone who sent you a request can be opened");
    const hidden = await login("hidden@example.com", "secret-pw");
    r = await call("GET", "/api/social/profile/14", hidden);
    assert.strictEqual(r.status, 200, "your own profile");
    console.log("  ✓ profiles of hidden athletes open only for themselves and their connections");

    // --- Sessions -----------------------------------------------------------------
    const legacy = jwt.sign({ id: 13, username: "Lotte" }, process.env.JWT_SECRET, { expiresIn: "1h" });
    r = await call("GET", "/api/social/connections", legacy);
    assert.strictEqual(r.status, 200, "tokens from before token_version still work");
    const otherPhone = await login("lotte@example.com", "secret-pw");
    r = await call("POST", "/api/user/logout-all", lotte);
    assert.strictEqual(r.status, 200);
    for (const token of [lotte, otherPhone, legacy]) {
      r = await call("GET", "/api/social/connections", token);
      assert.strictEqual(r.status, 401);
      assert.strictEqual(r.body.code, "TOKEN_REVOKED");
    }
    const fresh = await login("lotte@example.com", "secret-pw");
    assert.strictEqual((await call("GET", "/api/social/connections", fresh)).status, 200, "logging in again works");
    console.log("  ✓ log out on all devices ends every earlier token, old ones included");

    // A password reset ends the other sessions and hands out a working token.
    r = await call("POST", "/api/auth/forgot-password", null, { email: "lotte@example.com" });
    assert.strictEqual(r.status, 200);
    const resetCode = sentCodes.pop().resetCode;
    r = await call("POST", "/api/auth/reset-password", null, { email: "lotte@example.com", code: resetCode, newPassword: "new-secret" });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual((await call("GET", "/api/social/connections", fresh)).status, 401, "the old session ended");
    assert.strictEqual((await call("GET", "/api/social/connections", r.body.token)).status, 200, "the reset token works");
    console.log("  ✓ a password reset ends earlier sessions");

    // --- Deleting the account -------------------------------------------------------
    const lotte2 = await login("lotte@example.com", "new-secret");
    r = await call("DELETE", "/api/user/account", lotte2);
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.body.code, "REAUTH_REQUIRED");
    r = await call("DELETE", "/api/user/account", lotte2, { password: "secret-pw" });
    assert.strictEqual(r.status, 403, "the old password no longer counts");
    // A code sent for deleting can't reset the password, and vice versa.
    r = await call("POST", "/api/user/account/delete-code", lotte2);
    assert.strictEqual(r.status, 200);
    const sent = sentCodes.pop();
    assert.strictEqual(sent.purpose, "delete");
    assert.strictEqual(sent.toEmail, "lotte@example.com");
    r = await call("POST", "/api/auth/reset-password", null, { email: "lotte@example.com", code: sent.resetCode, newPassword: "hijack" });
    assert.strictEqual(r.status, 400, "a delete code is not a reset code");
    r = await call("DELETE", "/api/user/account", lotte2, { code: "000000" === sent.resetCode ? "111111" : "000000" });
    assert.strictEqual(r.status, 403, "wrong code");
    r = await call("DELETE", "/api/user/account", lotte2, { code: sent.resetCode });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(await dbGet(`SELECT id FROM users WHERE id = 13 AND deleted_at IS NULL`), undefined, "account gone");
    console.log("  ✓ deleting the account needs the password or the emailed code");

    // An athlete without an email address confirms with the password.
    await dbRun(`INSERT INTO users (id, username, password_hash) VALUES (15, 'NoMail', ?)`, [pw]);
    const noMail = await login("NoMail", "secret-pw");
    r = await call("POST", "/api/user/account/delete-code", noMail);
    assert.strictEqual(r.status, 400);
    r = await call("DELETE", "/api/user/account", noMail, { password: "secret-pw" });
    assert.strictEqual(r.status, 200);
    console.log("  ✓ without an email address the password confirms it");

    console.log("\n✅ Session and privacy tests passed.");
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    server.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})();
