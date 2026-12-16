const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const jwt = require("jsonwebtoken");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-feedback-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.FEEDBACK_UPLOAD_DIR = path.join(tmpDir, "feedback_uploads");
process.env.JWT_SECRET = "test-feedback-secret";

// Stub emailService so unit/integration tests never attempt live SMTP calls
const emailPath = require.resolve("./services/emailService");
let emailedCount = 0;
require.cache[emailPath] = {
  id: emailPath,
  filename: emailPath,
  loaded: true,
  exports: {
    sendFeedbackEmail: async () => {
      emailedCount += 1;
    },
  },
};

const db = require("./services/db");
const feedbackRoutes = require("./routes/feedback");
const { sanitizeFeedbackFilename } = feedbackRoutes;
const { TABLES_WITH_USER_ID } = require("./services/accountDeletion");

const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));
const dbAll = (sql, params = []) =>
  new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));

// Valid 1x1 transparent PNG
const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

console.log("📬 Running Athlete Feedback Inbox tests (ROO-4)...\n");

(async () => {
  // 1. Filename sanitization unit checks
  assert.strictEqual(
    sanitizeFeedbackFilename("fb_12_550e8400-e29b-41d4-a716-446655440000.png"),
    "fb_12_550e8400-e29b-41d4-a716-446655440000.png",
  );
  assert.strictEqual(sanitizeFeedbackFilename("fb_3_abc-123_DEF.jpeg"), "fb_3_abc-123_DEF.jpeg");
  assert.strictEqual(sanitizeFeedbackFilename("../server.js"), null);
  assert.strictEqual(sanitizeFeedbackFilename("sub/fb_3_abc.png"), null);
  assert.strictEqual(sanitizeFeedbackFilename("fb_3_abc.svg"), null);
  assert.strictEqual(sanitizeFeedbackFilename("fb_3_abc.html"), null);
  assert.strictEqual(sanitizeFeedbackFilename("img_3_abc.png"), null);
  assert.strictEqual(sanitizeFeedbackFilename(""), null);
  console.log("  ✓ sanitizeFeedbackFilename blocks traversal, non-feedback files, and non-image extensions");

  // 2. Seed DB and mount feedback routes
  await new Promise((resolve) => db.serialize(resolve));
  await new Promise((resolve) => setTimeout(resolve, 100));

  await dbRun(
    `INSERT INTO users (id, username, email, role, subscription_tier, language) VALUES (1, 'founder', 'rutger@rooka.io', 'admin', 'admin', 'en')`,
  );
  await dbRun(
    `INSERT INTO users (id, username, email, role, subscription_tier, language, app_platform, app_version)
     VALUES (2, 'ana', 'ana@example.com', 'user', 'rooka_plus', 'pt', 'ios', '1.1.1 (36)')`,
  );
  await dbRun(
    `INSERT INTO users (id, username, email, role, subscription_tier, language, is_test_account)
     VALUES (3, 'qa_bot', 'qa@rooka.io', 'user', 'free', 'nl', 1)`,
  );

  const app = express();
  app.use(express.json({ limit: "5mb" }));
  app.use("/", feedbackRoutes);
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const tokenFor = (id, username) => jwt.sign({ id, username }, process.env.JWT_SECRET, { expiresIn: "1h" });

  const adminHeaders = { Authorization: `Bearer ${tokenFor(1, "founder")}`, "Content-Type": "application/json" };
  const athleteHeaders = { Authorization: `Bearer ${tokenFor(2, "ana")}`, "Content-Type": "application/json" };
  const testerHeaders = { Authorization: `Bearer ${tokenFor(3, "qa_bot")}`, "Content-Type": "application/json" };

  // 3. Athlete & test user submit feedback with screenshot
  const submit1 = await fetch(`${baseUrl}/api/feedback`, {
    method: "POST",
    headers: athleteHeaders,
    body: JSON.stringify({
      message: "Garmin sync button felt super snappy, could we also export fit files?",
      imagesBase64: [TINY_PNG_DATA_URL],
      platform: "ios",
      osVersion: "18.2",
      appVersion: "1.1.1 (36)",
    }),
  });
  assert.strictEqual(submit1.status, 200);
  assert.strictEqual(emailedCount, 1);

  const submit2 = await fetch(`${baseUrl}/api/feedback`, {
    method: "POST",
    headers: testerHeaders,
    body: JSON.stringify({
      message: "Test account ping",
      platform: "android",
    }),
  });
  assert.strictEqual(submit2.status, 200);

  // 4. Non-admin cannot access admin inbox, status update, or screenshot preview
  const athleteInboxRes = await fetch(`${baseUrl}/api/admin/feedback`, { headers: athleteHeaders });
  assert.strictEqual(athleteInboxRes.status, 403);
  const athletePatchRes = await fetch(`${baseUrl}/api/admin/feedback/1`, {
    method: "PATCH",
    headers: athleteHeaders,
    body: JSON.stringify({ status: "resolved" }),
  });
  assert.strictEqual(athletePatchRes.status, 403);

  // 5. Admin lists feedback entries with counts & athlete metadata
  const listRes = await fetch(`${baseUrl}/api/admin/feedback`, { headers: adminHeaders });
  assert.strictEqual(listRes.status, 200);
  const inbox = await listRes.json();
  assert.deepStrictEqual(inbox.counts, {
    open: 1,
    resolved: 0,
    archived: 0,
    total: 1,
    allOpen: 2,
    allTotal: 2,
  });
  const anaItem = inbox.items.find((it) => it.user_id === 2);
  assert.ok(anaItem);
  assert.strictEqual(anaItem.username, "ana");
  assert.strictEqual(anaItem.subscription_tier, "rooka_plus");
  assert.strictEqual(anaItem.language, "pt");
  assert.strictEqual(anaItem.app_platform, "ios");
  assert.strictEqual(anaItem.os_version, "18.2");
  assert.strictEqual(anaItem.app_version, "1.1.1 (36)");
  assert.strictEqual(anaItem.status, "open");
  assert.strictEqual(anaItem.emailed, true);
  assert.strictEqual(anaItem.images.length, 1);
  console.log("  ✓ GET /api/admin/feedback returns real vs all open counts, metadata, and screenshot filenames");

  // 6. Secure admin screenshot serving + nosniff + traversal rejection
  const imgName = anaItem.images[0];
  const unauthImgRes = await fetch(`${baseUrl}/api/admin/feedback/images/${imgName}`);
  assert.strictEqual(unauthImgRes.status, 401);

  const athleteImgRes = await fetch(`${baseUrl}/api/admin/feedback/images/${imgName}`, { headers: athleteHeaders });
  assert.strictEqual(athleteImgRes.status, 403);

  const badNameRes = await fetch(`${baseUrl}/api/admin/feedback/images/..%2Ftest.db`, { headers: adminHeaders });
  assert.strictEqual(badNameRes.status, 400);

  const missingImgRes = await fetch(`${baseUrl}/api/admin/feedback/images/fb_2_missing-file.png`, { headers: adminHeaders });
  assert.strictEqual(missingImgRes.status, 404);

  const okImgRes = await fetch(`${baseUrl}/api/admin/feedback/images/${imgName}`, { headers: adminHeaders });
  assert.strictEqual(okImgRes.status, 200);
  assert.strictEqual(okImgRes.headers.get("x-content-type-options"), "nosniff");
  assert.ok((okImgRes.headers.get("content-type") || "").includes("image/png"));
  const imgBytes = Buffer.from(await okImgRes.arrayBuffer());
  assert.ok(imgBytes.length > 20);
  console.log("  ✓ GET /api/admin/feedback/images/:filename enforces admin auth, filename allowlist, and nosniff");

  // 7. Mark resolved -> archived -> reopen + audit log verification
  const badStatusRes = await fetch(`${baseUrl}/api/admin/feedback/${anaItem.id}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ status: "bogus" }),
  });
  assert.strictEqual(badStatusRes.status, 400);

  const notFoundRes = await fetch(`${baseUrl}/api/admin/feedback/999`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ status: "resolved" }),
  });
  assert.strictEqual(notFoundRes.status, 404);

  const resolveRes = await fetch(`${baseUrl}/api/admin/feedback/${anaItem.id}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ status: "resolved" }),
  });
  assert.strictEqual(resolveRes.status, 200);
  const resolvedBody = await resolveRes.json();
  assert.strictEqual(resolvedBody.status, "resolved");
  assert.strictEqual(resolvedBody.resolved_by, "founder");
  assert.ok(resolvedBody.resolved_at);

  const afterResolve = await (await fetch(`${baseUrl}/api/admin/feedback`, { headers: adminHeaders })).json();
  assert.strictEqual(afterResolve.counts.open, 0);
  assert.strictEqual(afterResolve.counts.resolved, 1);

  const archiveRes = await fetch(`${baseUrl}/api/admin/feedback/${anaItem.id}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ status: "archived" }),
  });
  assert.strictEqual(archiveRes.status, 200);

  const reopenRes = await fetch(`${baseUrl}/api/admin/feedback/${anaItem.id}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ status: "open" }),
  });
  assert.strictEqual(reopenRes.status, 200);
  const reopenedBody = await reopenRes.json();
  assert.strictEqual(reopenedBody.status, "open");
  assert.strictEqual(reopenedBody.resolved_at, null);
  assert.strictEqual(reopenedBody.resolved_by, null);

  await new Promise((resolve) => setTimeout(resolve, 40));
  const audits = await dbAll(`SELECT action FROM audit_logs ORDER BY id ASC`);
  assert.deepStrictEqual(
    audits.map((a) => a.action),
    ["feedback_resolved", "feedback_archived", "feedback_reopened"],
  );
  assert.ok(TABLES_WITH_USER_ID.includes("feedback"));
  console.log("  ✓ PATCH /api/admin/feedback/:id updates status/counts and records audit trail");

  server.close();
  db.close(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log("\n✅ All ROO-4 Feedback Inbox tests passed!");
  });
})().catch((err) => {
  console.error("❌ Feedback test failed:", err);
  process.exit(1);
});
