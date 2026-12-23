// Security re-audit (2026-10-29): rooka+ only when RevenueCat confirms it, safe
// usernames on /register, and account deletion that leaves nothing behind.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-account-security-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test";
delete process.env.REVENUECAT_SECRET_KEY;

// The test picks the athlete per request through a header.
const authPath = require.resolve("./services/auth");
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: {
    authenticateToken: (req, res, next) => {
      req.user = JSON.parse(req.headers["x-test-user"] || "{}");
      next();
    },
  },
};

// RevenueCat answers from this map; every other request goes out for real (to the test server).
const realFetch = global.fetch;
const revenuecatSubscribers = {};
const revenuecatCalls = [];
global.fetch = async (url, opts) => {
  if (String(url).startsWith("https://api.revenuecat.com/")) {
    revenuecatCalls.push({ url: String(url), auth: opts?.headers?.Authorization });
    const id = decodeURIComponent(String(url).split("/subscribers/")[1]);
    const entitlements = revenuecatSubscribers[id] || {};
    return new Response(JSON.stringify({ subscriber: { entitlements } }), { status: 200 });
  }
  return realFetch(url, opts);
};

const db = require("./services/db");
// Load every module that creates a user-owned table, so deletion is checked against all of them.
require("./services/seasonPlan");
require("./services/athleteFacts");
require("./services/coachingTopics");
require("./services/racePlan");
require("./services/liveSessionWorker");
require("./routes/webhooks");

const dbAll = (sql, params = []) => new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));
const dbRun = (sql, params = []) => new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));

console.log("🔐 Running account security tests...\n");

(async () => {
  await new Promise((resolve) => db.serialize(resolve));
  await new Promise((resolve) => setTimeout(resolve, 200));

  const app = express();
  app.use(express.json());
  app.use("/api/auth", require("./routes/auth"));
  app.use("/api/onboarding", require("./routes/onboarding"));
  app.use("/", require("./routes/physique"));
  app.use("/", require("./routes/activities"));
  app.use("/", require("./routes/settings"));
  app.use("/", require("./routes/admin"));
  const server = app.listen(0);
  const call = (method, url, user, body) =>
    realFetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method,
      headers: { "Content-Type": "application/json", "x-test-user": JSON.stringify(user || {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const tierOf = async (id) => (await dbAll(`SELECT subscription_tier FROM users WHERE id = ?`, [id]))[0].subscription_tier;

  // --- 1. sync-subscription ---------------------------------------------------
  await dbRun(`INSERT INTO users (id, username, subscription_tier) VALUES (101, 'freebie', 'free')`);
  await dbRun(`INSERT INTO users (id, username, subscription_tier) VALUES (102, 'payer', 'free')`);
  await dbRun(`INSERT INTO users (id, username, subscription_tier) VALUES (103, 'lapsed', 'free')`);
  const claim = { hasActiveEntitlement: true, entitlementId: "rooka" };

  let r = await call("POST", "/api/user/sync-subscription", { id: 101 }, claim);
  assert.deepStrictEqual(r.body, { success: true, tier: "free" }, "no key: claim is ignored");
  assert.strictEqual(await tierOf(101), "free");
  assert.strictEqual(revenuecatCalls.length, 0, "no key: RevenueCat is not called");
  console.log("  ✓ without REVENUECAT_SECRET_KEY nobody is upgraded");

  process.env.REVENUECAT_SECRET_KEY = "sk_test";
  r = await call("POST", "/api/user/sync-subscription", { id: 101 }, claim);
  assert.deepStrictEqual(r.body, { success: true, tier: "free" }, "unconfirmed claim is ignored");
  assert.strictEqual(await tierOf(101), "free");
  assert.strictEqual(revenuecatCalls[0].url, "https://api.revenuecat.com/v1/subscribers/101");
  assert.strictEqual(revenuecatCalls[0].auth, "Bearer sk_test");
  console.log("  ✓ a claim RevenueCat does not confirm leaves the athlete on free");

  revenuecatSubscribers["103"] = { rooka: { expires_date: new Date(Date.now() - 60000).toISOString() } };
  r = await call("POST", "/api/user/sync-subscription", { id: 103 }, claim);
  assert.strictEqual(r.body.tier, "free", "expired entitlement does not upgrade");
  console.log("  ✓ an expired entitlement does not upgrade");

  revenuecatSubscribers["102"] = { rooka: { expires_date: new Date(Date.now() + 86400000).toISOString() } };
  r = await call("POST", "/api/user/sync-subscription", { id: 102 }, claim);
  assert.deepStrictEqual(r.body, { success: true, tier: "rooka_plus" });
  assert.strictEqual(await tierOf(102), "rooka_plus");
  console.log("  ✓ a confirmed entitlement upgrades to rooka_plus");

  // --- 2. /register username validation --------------------------------------
  r = await call("POST", "/api/auth/register", null, { username: "<img src=x onerror=alert(1)>", email: "new1@example.com", password: "pw123456" });
  assert.strictEqual(r.status, 400, "HTML in a username is refused");
  r = await call("POST", "/api/auth/register", null, { username: "o'brien", email: "new2@example.com", password: "pw123456" });
  assert.strictEqual(r.status, 400, "quotes are refused");
  r = await call("POST", "/api/auth/register", null, { username: "ab", email: "new3@example.com", password: "pw123456" });
  assert.strictEqual(r.status, 400, "too short");
  r = await call("POST", "/api/auth/register", null, { username: "x".repeat(41), email: "new4@example.com", password: "pw123456" });
  assert.strictEqual(r.status, 400, "too long");
  r = await call("POST", "/api/auth/register", null, { username: "validname", email: "new5@example.com", password: "" });
  assert.strictEqual(r.status, 400, "empty password refused");
  r = await call("POST", "/api/auth/register", null, { username: "validname2", email: "new6@example.com", password: "1234567" });
  assert.strictEqual(r.status, 400, "short password refused");
  r = await call("POST", "/api/auth/register", null, { username: "  Jürgen Müller  ", email: "juergen@example.com", password: "pw123456" });
  assert.strictEqual(r.status, 201, "unicode letters and spaces are fine");
  // Usernames are public, so an email is never one (ROO-44): it becomes the login email and
  // the athlete gets a handle.
  r = await call("POST", "/api/auth/register", null, { username: "sanne.de-vries+run@example.com", password: "pw123456" });
  assert.strictEqual(r.status, 201, "an email in the username field still signs up");
  let [saved] = await dbAll(`SELECT username, email FROM users WHERE id = ?`, [r.body.userId]);
  assert.match(saved.username, /^sanne-\d{4}$/, `handle instead of the email, got ${saved.username}`);
  assert.strictEqual(saved.email, "sanne.de-vries+run@example.com");
  r = await call("POST", "/api/auth/register", null, { username: "", email: "Kees@Example.com ", password: "pw123456" });
  assert.strictEqual(r.status, 201);
  [saved] = await dbAll(`SELECT username, email FROM users WHERE id = ?`, [r.body.userId]);
  assert.match(saved.username, /^kees-\d{4}$/);
  assert.strictEqual(saved.email, "kees@example.com");
  r = await call("POST", "/api/auth/register", null, { username: "me@mail.com", email: "other@mail.com", password: "pw123456" });
  assert.strictEqual(r.status, 400, "a chosen username can't be an email address");
  console.log("  ✓ /register refuses markup characters, empty/short passwords, and turns email usernames into a handle");

  // --- 2b. /api/onboarding/finalize tier safety & DELETE /api/physique/:id biometrics safety ---
  r = await call("POST", "/api/onboarding/finalize", { id: 101 }, {
    subscriptionTier: "rooka_plus",
    force: true,
    language: "en",
  });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(await tierOf(101), "free", "finalize cannot self-upgrade a free user to rooka_plus");

  r = await call("POST", "/api/onboarding/finalize", { id: 102 }, {
    subscriptionTier: "free",
    force: true,
    language: "en",
  });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(await tierOf(102), "rooka_plus", "finalize preserves an existing rooka_plus subscriber's tier");
  console.log("  ✓ /api/onboarding/finalize blocks free rooka_plus self-upgrade and preserves existing rooka_plus tier");

  await dbRun(
    `INSERT INTO biometrics (user_id, date, weight_kg, sleep_minutes, hrv_rmssd, resting_hr)
     VALUES (102, '2026-12-01', 74.2, 460, 68, 49)`,
  );
  await dbRun(`INSERT INTO physique_logs (id, user_id, date, weight_kg) VALUES (555, 102, '2026-12-01', 74.2)`);
  r = await call("DELETE", "/api/physique/555", { id: 102 });
  assert.strictEqual(r.status, 200);
  const bioAfter = (await dbAll(`SELECT weight_kg, sleep_minutes, hrv_rmssd, resting_hr FROM biometrics WHERE user_id = 102 AND date = '2026-12-01'`))[0];
  assert.ok(bioAfter, "biometrics row is kept when deleting a physique log");
  assert.strictEqual(bioAfter.weight_kg, null, "deleted physique weight is cleared");
  assert.strictEqual(bioAfter.sleep_minutes, 460, "watch sleep_minutes preserved");
  assert.strictEqual(bioAfter.hrv_rmssd, 68, "watch HRV preserved");
  assert.strictEqual(bioAfter.resting_hr, 49, "watch resting HR preserved");
  console.log("  ✓ DELETE /api/physique/:id clears weight without deleting watch biometrics");

  // --- 3. account deletion ----------------------------------------------------
  await dbRun(`INSERT INTO users (id, username, role) VALUES (201, 'boss', 'admin')`);
  const tables = (await dbAll(`SELECT name FROM sqlite_master WHERE type = 'table'`)).map((t) => t.name);
  const userTables = [];
  for (const table of tables) {
    if ((await dbAll(`PRAGMA table_info(${table})`)).some((c) => c.name === "user_id")) userTables.push(table);
  }

  // Put a row for the athlete in every table that has a user_id column, a friend
  // link, a RevenueCat event and one file in every upload folder.
  const seedAthlete = async (id, username) => {
    await dbRun(`INSERT INTO users (id, username) VALUES (?, ?)`, [id, username]);
    for (const table of userTables) {
      const cols = await dbAll(`PRAGMA table_info(${table})`);
      const names = [];
      const values = [];
      const rowidPk = cols.filter((c) => c.pk).length === 1 && cols.find((c) => c.pk && /^INTEGER$/i.test(c.type));
      for (const c of cols) {
        if (c.name === "user_id") {
          names.push(c.name);
          values.push(id);
        } else if ((c.notnull || c.pk) && c.dflt_value == null && c !== rowidPk) {
          names.push(c.name);
          values.push(/INT|REAL|NUM/i.test(c.type) ? 1 : `x_${c.name}_${id}`);
        }
      }
      await dbRun(`INSERT INTO ${table} (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`, values);
    }
    await dbRun(`INSERT INTO connections (user_id, friend_id) VALUES (1, ?)`, [id]);
    await dbRun(`INSERT INTO revenuecat_events (event_id, type, app_user_id) VALUES (?, 'RENEWAL', ?)`, [`evt_${id}`, String(id)]);

    const uploads = [
      "../public/uploads/profiles/profile_%_1.jpg",
      "../public/uploads/coaches/coach_%_neutral_1.jpg",
      "../public/uploads/milestones/milestone_%_3_1.png",
      "../secure_uploads/physique/physique_%_abc.jpg",
      "../secure_uploads/chat_images/img_%_abc.png",
      "secure_uploads/chat_images/img_%_def.png",
      "../secure_uploads/feedback/fb_%_abc.png",
    ].map((p) => path.join(__dirname, "routes", p.replace("%", id)));
    // Another athlete whose id starts with the same digits must keep their file.
    const bystander = path.join(__dirname, "public/uploads/profiles", `profile_${id}0_1.jpg`);
    for (const file of [...uploads, bystander]) {
      let topMissing = null;
      for (let dir = path.dirname(file); !fs.existsSync(dir); dir = path.dirname(dir)) topMissing = dir;
      if (topMissing) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        createdDirs.push(topMissing);
      }
      fs.writeFileSync(file, "x");
      createdFiles.push(file);
    }
    return { uploads, bystander };
  };

  const assertErased = async (id, { uploads, bystander }) => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    for (const table of userTables) {
      const left = await dbAll(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, [id]);
      assert.strictEqual(left[0].n, 0, `${table} still has rows for the deleted athlete`);
    }
    assert.strictEqual((await dbAll(`SELECT COUNT(*) AS n FROM users WHERE id = ?`, [id]))[0].n, 0);
    assert.strictEqual((await dbAll(`SELECT COUNT(*) AS n FROM connections WHERE friend_id = ?`, [id]))[0].n, 0);
    assert.strictEqual((await dbAll(`SELECT COUNT(*) AS n FROM revenuecat_events WHERE app_user_id = ?`, [String(id)]))[0].n, 0);
    assert.strictEqual((await dbAll(`SELECT COUNT(*) AS n FROM revenuecat_events WHERE event_id = ?`, [`evt_${id}`]))[0].n, 1, "event id kept for dedup");
    for (const file of uploads) assert.ok(!fs.existsSync(file), `${file} survived deletion`);
    assert.ok(fs.existsSync(bystander), "another athlete's file was removed");
  };

  const createdFiles = [];
  const createdDirs = [];
  try {
    // The athlete deletes their own account.
    const leaver = 987650 + Math.floor(Math.random() * 9);
    const leaverFiles = await seedAthlete(leaver, "leaver");

    r = await call("DELETE", "/api/user/account", { id: 201, role: "admin" });
    assert.strictEqual(r.status, 403, "admins cannot delete themselves here");

    // Deleting needs the password (ROO-46).
    await dbRun(`UPDATE users SET password_hash = ? WHERE id = ?`, [await require("bcrypt").hash("leaver-pw", 4), leaver]);
    r = await call("DELETE", "/api/user/account", { id: leaver, role: "user" });
    assert.strictEqual(r.status, 400, "no password or code: refused");
    r = await call("DELETE", "/api/user/account", { id: leaver, role: "user" }, { password: "wrong" });
    assert.strictEqual(r.status, 403, "wrong password: refused");
    r = await call("DELETE", "/api/user/account", { id: leaver, role: "user" }, { password: "leaver-pw" });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    await assertErased(leaver, leaverFiles);
    console.log(`  ✓ self-deletion clears all ${userTables.length} user_id tables, connections and the RevenueCat link`);
    console.log("  ✓ self-deletion removes the athlete's uploads and nobody else's");

    // An admin deletes an athlete from admin.html.
    const removed = 876540 + Math.floor(Math.random() * 9);
    const removedFiles = await seedAthlete(removed, "removed athlete");

    r = await call("DELETE", `/api/admin/delete-user/${encodeURIComponent("removed athlete")}`, { id: removed, role: "user", username: "removed athlete" });
    assert.strictEqual(r.status, 403, "only admins reach the admin delete");
    assert.strictEqual((await dbAll(`SELECT COUNT(*) AS n FROM users WHERE id = ?`, [removed]))[0].n, 1);

    r = await call("DELETE", "/api/admin/delete-user/nobody-by-that-name", { id: 201, role: "admin", username: "boss" });
    assert.strictEqual(r.status, 404);

    r = await call("DELETE", `/api/admin/delete-user/${encodeURIComponent("removed athlete")}`, { id: 201, role: "admin", username: "boss" });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    await assertErased(removed, removedFiles);
    const audit = await dbAll(`SELECT admin_username, action, target_username FROM audit_logs WHERE target_username = 'removed athlete'`);
    assert.deepStrictEqual(audit, [{ admin_username: "boss", action: "delete_user", target_username: "removed athlete" }]);
    console.log("  ✓ admin delete erases the same rows and files, and leaves an audit_logs entry");
  } finally {
    for (const file of createdFiles) fs.rmSync(file, { force: true });
    for (const dir of createdDirs.reverse()) fs.rmSync(dir, { recursive: true, force: true });
  }

  // --- 5. Image magic-byte validation -----------------------------------------
  {
    const { detectImageFormat, isValidImageBuffer, verifyUploadedImage } = require("./services/imageUpload");
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const gifBuf = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00", "binary");
    const webpBuf = Buffer.from("RIFF\x24\x00\x00\x00WEBP", "binary");
    const heicBuf = Buffer.from("\x00\x00\x00\x18ftypheic", "binary");
    const htmlBuf = Buffer.from("<html><script>alert(1)</script></html>");

    assert.strictEqual(detectImageFormat(pngBuf), "png");
    assert.strictEqual(detectImageFormat(jpgBuf), "jpeg");
    assert.strictEqual(detectImageFormat(gifBuf), "gif");
    assert.strictEqual(detectImageFormat(webpBuf), "webp");
    assert.strictEqual(detectImageFormat(heicBuf), "heic");
    assert.strictEqual(isValidImageBuffer(htmlBuf), false);

    // verifyUploadedImage deletes spoofed file on disk and returns 400
    const spoofPath = path.join(tmpDir, "spoofed.png");
    fs.writeFileSync(spoofPath, htmlBuf);
    let status = 200;
    let nextCalled = false;
    verifyUploadedImage(
      { file: { path: spoofPath } },
      { status: (s) => { status = s; return { json: () => {} }; } },
      () => { nextCalled = true; },
    );
    assert.strictEqual(status, 400);
    assert.strictEqual(nextCalled, false);
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(!fs.existsSync(spoofPath), "spoofed upload file should be deleted");
    console.log("  ✓ image magic-byte check accepts JPEG/PNG/GIF/WebP/HEIC and deletes spoofed uploads");
  }

  // --- 6. Manual activity bounds validation -----------------------------------
  {
    const badPayloads = [
      { sport_type: "Run", moving_time_min: -30, distance_km: 5 },
      { sport_type: "Run", moving_time_min: 99999, distance_km: 5 },
      { sport_type: "Run", moving_time_min: 30, distance_km: -5 },
      { sport_type: "Run", moving_time_min: 30, distance_km: 1000 },
      { sport_type: "Run", moving_time_min: 30, elevation_m: -100 },
      { sport_type: "Run", moving_time_min: 30, average_heartrate: 350 },
    ];
    for (const payload of badPayloads) {
      const res = await call("POST", "/api/activities", { id: 101, subscription_tier: "free", role: "user" }, payload);
      assert.strictEqual(res.status, 400, `Expected 400 for ${JSON.stringify(payload)}, got ${res.status}`);
    }
    const okAct = await call("POST", "/api/activities", { id: 101, subscription_tier: "free", role: "user" }, {
      name: "Easy 5K",
      sport_type: "Run",
      moving_time_min: 30,
      distance_km: 5,
      elevation_m: 40,
      average_heartrate: 145,
    });
    assert.strictEqual(okAct.status, 200, JSON.stringify(okAct.body));
    console.log("  ✓ POST /api/activities rejects negative/absurd metrics and accepts realistic workouts");
  }

  server.close();
  console.log("\n✅ Account security tests passed.");
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
