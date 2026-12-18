// Sparks (ROO-36): encouragement from friends. You can spark a connection's activity,
// not your own and not a stranger's. Taking a Spark back always works.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-sparks-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");

// The test picks the user per request through a header.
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

// No pushes leave the test.
const pushPath = require.resolve("./services/pushNotificationService");
require.cache[pushPath] = {
  id: pushPath,
  filename: pushPath,
  loaded: true,
  exports: { sendPushToUser: async () => {} },
};

const db = require("./services/db");
const social = require("./routes/social");

const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));
const sparksOn = (activityId) =>
  new Promise((resolve, reject) =>
    db.all(`SELECT user_id FROM kudos WHERE activity_id = ? ORDER BY user_id`, [activityId], (err, rows) =>
      err ? reject(err) : resolve(rows.map((r) => r.user_id)),
    ),
  );
const settle = () => new Promise((r) => setTimeout(r, 150));

console.log("⚡ Running spark tests...\n");

(async () => {
  const app = express();
  app.use(express.json());
  app.use("/", social);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const spark = (activityId) =>
    fetch(`${base}/api/social/kudos`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": JSON.stringify({ id: 1, username: "me" }) },
      body: JSON.stringify({ activityId }),
    });

  await new Promise((resolve) => db.serialize(resolve));
  await settle();

  await dbRun(`INSERT INTO users (id, username) VALUES (1, 'me'), (2, 'friend'), (3, 'stranger')`);
  await dbRun(`INSERT INTO connections (user_id, friend_id, status) VALUES (1, 2, 'accepted'), (2, 1, 'accepted')`);
  await dbRun(
    `INSERT INTO activities (id, user_id, name, sport_type) VALUES (101, 1, 'My run', 'Run'), (102, 2, 'Friend run', 'Run'), (103, 3, 'Stranger run', 'Run')`,
  );

  // Your own activity
  let res = await spark(101);
  assert.strictEqual(res.status, 403, "you can't spark your own activity");
  assert.deepStrictEqual(await sparksOn(101), []);
  console.log("✅ Your own activity can't be sparked");

  // A friend's activity: on, then off again
  res = await spark(102);
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { success: true, added: true });
  assert.deepStrictEqual(await sparksOn(102), [1]);
  res = await spark(102);
  assert.deepStrictEqual(await res.json(), { success: true, added: false });
  assert.deepStrictEqual(await sparksOn(102), []);
  console.log("✅ A friend's activity can be sparked and un-sparked");

  // A stranger's activity
  res = await spark(103);
  assert.strictEqual(res.status, 403);
  assert.deepStrictEqual(await sparksOn(103), []);
  console.log("✅ A stranger's activity can't be sparked");

  // A Spark given to yourself before this change can still be taken back
  await dbRun(`INSERT INTO kudos (activity_id, user_id) VALUES (101, 1)`);
  res = await spark(101);
  assert.deepStrictEqual(await res.json(), { success: true, added: false });
  assert.deepStrictEqual(await sparksOn(101), []);
  console.log("✅ An old Spark on your own activity can still be taken back");

  server.close();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  console.log("\n🎉 All spark tests passed!");
  process.exit(0);
})().catch((e) => {
  console.error("❌ Spark test failed:", e);
  process.exit(1);
});
