// Post to Strava (services/stravaPost.js): only what the athlete typed goes out, once, on their
// tap, and nothing is ever read from Strava.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-strava-post-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.JWT_SECRET = "test";
process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef";
process.env.STRAVA_CLIENT_ID = "123";
process.env.STRAVA_CLIENT_SECRET = "shh";
process.env.STRAVA_POST_USERS = "2, Test Runner";
delete process.env.STRAVA_ENABLED;
delete process.env.STRAVA_SUBSCRIPTION_ID;

const authId = require.resolve("./services/auth");
require.cache[authId] = {
  id: authId,
  filename: authId,
  loaded: true,
  exports: {
    authenticateToken: (req, res, next) => {
      req.user = JSON.parse(req.headers["x-test-user"]);
      next();
    },
    revokeTokens: async () => {},
  },
};

// --- a small Strava
const calls = [];
const strava = { scope: "activity:write", create: null, revoked: new Set(), badTokens: new Set(), n: 0 };
const json = (status, body) => new Response(JSON.stringify(body), { status });
const realFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  if (!u.hostname.endsWith("strava.com")) return realFetch(url, opts);
  assert.strictEqual(opts.method, "POST", "rooka never reads from Strava");
  const form = Object.fromEntries(new URLSearchParams(opts.body));
  calls.push({ method: opts.method || "GET", path: u.pathname, form, auth: opts.headers.Authorization });
  if (u.pathname === "/oauth/token") {
    if (form.grant_type === "refresh_token" && strava.revoked.has(form.refresh_token)) {
      return json(400, { message: "Bad Request", errors: [{ resource: "RefreshToken", field: "refresh_token", code: "invalid" }] });
    }
    strava.n += 1;
    return json(200, { access_token: `access${strava.n}`, refresh_token: `refresh${strava.n}`, expires_at: Math.floor(Date.now() / 1000) + 21600, scope: strava.scope, athlete: { id: 555 } });
  }
  if (u.pathname === "/oauth/revoke") return new Response("", { status: 200 });
  if (u.pathname === "/api/v3/activities") {
    if (strava.badTokens.has(opts.headers.Authorization)) return json(401, { message: "Authorization Error" });
    if (strava.create) return strava.create();
    return new Response('{"id": 98765432109876543210, "name": "x", "athlete": {"id": 555}}', { status: 201 });
  }
  throw new Error(`Unexpected call: ${opts.method} ${url}`);
};

const db = require("./services/db");
const run = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
const all = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, rows) => (e ? rej(e) : res(rows))));
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await new Promise((r) => db.serialize(r));
  await settle();
  for (const col of ["average_watts REAL", "max_heartrate REAL", "polyline TEXT"]) {
    await run(`ALTER TABLE activities ADD COLUMN ${col}`).catch(() => {});
  }
  const stravaPost = require("./services/stravaPost");

  const app = express();
  app.use(express.json());
  for (const r of ["integrations", "activities", "stravaPost"]) app.use("/", require(`./routes/${r}`));
  const server = app.listen(0);
  const as = (user) => async (method, p, body) => {
    const res = await realFetch(`http://127.0.0.1:${server.address().port}${p}`, {
      method,
      headers: { "content-type": "application/json", "x-test-user": JSON.stringify({ role: "user", timezone: "Europe/Amsterdam", ...user }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text.startsWith("{") ? JSON.parse(text) : text };
  };
  await run(`INSERT INTO users (id, username, rooka_start_date) VALUES (1, 'Boss', '2020-01-01'), (2, 'Swimmer', '2020-01-01'), (3, 'Test Runner', '2020-01-01'), (4, 'Other', '2020-01-01')`);
  const swimmer = as({ id: 2, username: "Swimmer" });
  const other = as({ id: 4, username: "Other" });

  // --- 1. Who has it: admins, and the ids or usernames on the server's list
  const has = (u) => stravaPost.isAvailableTo(u);
  assert.deepStrictEqual(
    [has({ id: 1, role: "admin" }), has({ id: 2, username: "Swimmer" }), has({ id: 3, username: "test runner" }), has({ id: 4, username: "Other" })],
    [true, true, true, false],
  );
  process.env.STRAVA_POST_USERS = "";
  assert.deepStrictEqual([has({ id: 1, role: "admin" }), has({ id: 2, username: "Swimmer" }), has({ id: 9, username: "" })], [true, false, false]);
  process.env.STRAVA_POST_USERS = "all";
  assert.strictEqual(has({ id: 4, username: "Other" }), true);
  process.env.STRAVA_POST_USERS = "2, Test Runner";
  assert.strictEqual((await other("GET", "/api/strava-post/connect")).status, 403);

  // --- 2. Connecting asks to post and nothing else
  const { url } = (await swimmer("GET", "/api/strava-post/connect")).body;
  const asked = new URL(url).searchParams;
  assert.strictEqual(asked.get("scope"), "activity:write");
  assert.strictEqual(asked.get("redirect_uri"), "https://api.rooka.io/oauthredirect");
  const state = asked.get("state");
  assert.strictEqual((await swimmer("POST", "/api/strava-post/connect", { code: "c", state: "made.up" })).status, 400);
  assert.strictEqual((await as({ id: 3, username: "Test Runner" })("POST", "/api/strava-post/connect", { code: "c", state })).status, 400, "another athlete's sign-in");
  assert.strictEqual(calls.length, 0);

  strava.scope = "read";
  const noWrite = await swimmer("POST", "/api/strava-post/connect", { code: "c", state });
  assert.deepStrictEqual([noWrite.status, noWrite.body.code], [400, "STRAVA_NO_WRITE"]);
  assert.strictEqual(calls.at(-1).path, "/oauth/revoke", "a connection that can't post isn't kept at Strava");
  assert.strictEqual((await all(`SELECT * FROM strava_post_tokens`)).length, 0);
  strava.scope = "activity:write";
  assert.strictEqual((await swimmer("POST", "/api/strava-post/connect", { code: "c", state })).status, 200);
  const [token] = await all(`SELECT * FROM strava_post_tokens`);
  assert.ok(!/access|refresh/.test(token.access_token + token.refresh_token), "tokens are encrypted");
  assert.deepStrictEqual(await stravaPost.connectionStatus({ id: 2, username: "Swimmer" }), { available: true, connected: true });
  assert.strictEqual((await all(`SELECT strava_refresh_token AS t FROM users WHERE id = 2`))[0].t, null, "the old import doesn't see it");

  // --- 3. Posting a workout from the logging form
  const log = async (body) => (await swimmer("POST", "/api/activities", body)).body.activity.id;
  const runId = await log({ name: "Canal loop", sport_type: "RUN", moving_time_min: 42.5, distance_km: 8.2, start_date: "2026-12-22T23:30:00.000Z" });
  const detail = async (id, who = swimmer) => (await who("GET", `/api/activity/${id}`)).body;
  assert.deepStrictEqual((await detail(runId)).strava_post, { posted: false });
  await run(`INSERT INTO connections (user_id, friend_id, status) VALUES (4, 2, 'accepted')`);
  assert.strictEqual((await detail(runId, other)).name, "Canal loop", "a friend still sees the workout");
  assert.strictEqual((await detail(runId, other)).strava_post, null, "but nothing about Strava");
  assert.strictEqual((await other("POST", `/api/activities/${runId}/strava-post`)).status, 404);

  calls.length = 0;
  const [first, second] = await Promise.all([swimmer("POST", `/api/activities/${runId}/strava-post`), swimmer("POST", `/api/activities/${runId}/strava-post`)]);
  assert.strictEqual(calls.length, 1, "a double tap posts once");
  assert.deepStrictEqual(calls[0].form, {
    name: "Canal loop",
    sport_type: "Run",
    start_date_local: "2026-12-23T00:30:00Z", // the athlete's clock, past midnight in Amsterdam
    elapsed_time: "2550",
    distance: "8200",
  });
  const good = [first, second].find((r) => r.status === 200);
  assert.strictEqual(good.body.url, "https://www.strava.com/activities/98765432109876543210", "big ids survive");
  assert.deepStrictEqual((await detail(runId)).strava_post, { posted: true, url: good.body.url });
  assert.strictEqual((await swimmer("POST", `/api/activities/${runId}/strava-post`)).body.url, good.body.url);
  assert.strictEqual(calls.length, 1, "and later taps don't post again");
  const [row] = await all(`SELECT * FROM activities WHERE id = ?`, [runId]);
  assert.deepStrictEqual([row.strava_activity_id, row.name], [null, "Canal loop"], "the workout itself doesn't become Strava data");

  for (const [form, sport] of [["BIKE", "Ride"], ["SWIM", "Swim"], ["STRENGTH", "WeightTraining"], ["WALK", "Walk"]]) {
    await settle(5); // ids are timestamps
    const id = await log({ name: "x", sport_type: form, moving_time_min: 30 });
    assert.strictEqual((await swimmer("POST", `/api/activities/${id}/strava-post`)).status, 200);
    assert.strictEqual(calls.at(-1).form.sport_type, sport);
    assert.ok(!("distance" in calls.at(-1).form));
  }

  // --- 4. What can't be posted
  const add = (id, cols) => {
    const r = { id, user_id: 2, name: "n", sport_type: "Run", distance_km: 5, moving_time_min: 30, start_date: "2026-12-22T10:00:00Z", rooka_score: 1, ...cols };
    return run(`INSERT INTO activities (${Object.keys(r)}) VALUES (${Object.keys(r).map(() => "?")})`, Object.values(r));
  };
  calls.length = 0;
  await add(-1, {}); // logged through the chat: the coach wrote the title
  await add(-2, { logged_via: "form", garmin_activity_id: "g" });
  await add(-3, { logged_via: "form", healthkit_workout_id: "h" });
  await add(-4, { logged_via: "form", linked_activity_id: 7 });
  await add(5, { garmin_activity_id: "g5" });
  for (const id of [-1, -2, -3, -4, 5]) {
    assert.strictEqual((await detail(id)).strava_post, null, `no button on ${id}`);
    assert.strictEqual((await swimmer("POST", `/api/activities/${id}/strava-post`)).body.code, "STRAVA_NOT_POSTABLE");
  }
  assert.strictEqual(calls.length, 0);

  // --- 5. When Strava says no, or nothing
  await add(-20, { logged_via: "form" });
  const tryPost = async () => (await swimmer("POST", "/api/activities/-20/strava-post")).body.code;
  for (const [reply, code] of [
    [() => json(409, {}), "STRAVA_DUPLICATE"],
    [() => json(429, {}), "STRAVA_BUSY"],
    [() => json(400, {}), "STRAVA_FAILED"],
    [() => json(503, {}), "STRAVA_UNSURE"],
    [() => Promise.reject(new Error("timeout")), "STRAVA_UNSURE"],
  ]) {
    strava.create = reply;
    assert.strictEqual(await tryPost(), code);
  }
  strava.create = null;
  assert.deepStrictEqual((await detail(-20)).strava_post, { posted: false }, "it can be tried again");

  // An access token Strava no longer takes is renewed once.
  strava.badTokens.add(calls.at(-1).auth);
  calls.length = 0;
  assert.strictEqual((await swimmer("POST", "/api/activities/-20/strava-post")).status, 200);
  assert.deepStrictEqual(calls.map((c) => c.path), ["/api/v3/activities", "/oauth/token", "/api/v3/activities"]);

  // --- 6. The connection ends
  const webhook = () => as({ id: 0 })("POST", "/webhook/strava", { object_type: "athlete", object_id: 555, owner_id: 555, aspect_type: "update", updates: { authorized: "false" } });
  await webhook();
  await settle();
  assert.strictEqual((await all(`SELECT * FROM strava_post_tokens`)).length, 1, "a made-up revoke is ignored");
  strava.revoked.add(`refresh${strava.n}`);
  await webhook();
  await settle();
  assert.strictEqual((await all(`SELECT * FROM strava_post_tokens`)).length + (await all(`SELECT * FROM strava_posts`)).length, 0);
  assert.strictEqual((await detail(runId)).strava_post, null);
  assert.strictEqual(await tryPost(), "STRAVA_RECONNECT");

  const reconnect = async () => swimmer("POST", "/api/strava-post/connect", { code: "c", state: new URL((await swimmer("GET", "/api/strava-post/connect")).body.url).searchParams.get("state") });
  await reconnect();
  await swimmer("POST", "/api/activities/-20/strava-post");
  calls.length = 0;
  process.env.STRAVA_POST_USERS = ""; // no longer on the list: disconnecting still works
  assert.strictEqual((await swimmer("POST", "/api/strava-post/disconnect")).status, 200);
  assert.deepStrictEqual([calls.length, calls[0].path, calls[0].form.token], [1, "/oauth/revoke", `refresh${strava.n}`]);
  assert.strictEqual(calls[0].auth, `Basic ${Buffer.from("123:shh").toString("base64")}`);
  assert.strictEqual((await all(`SELECT * FROM strava_post_tokens`)).length + (await all(`SELECT * FROM strava_posts`)).length, 0);
  process.env.STRAVA_POST_USERS = "2";

  // Deleting a workout or the account leaves nothing here, and ends the connection.
  await reconnect();
  await swimmer("POST", "/api/activities/-20/strava-post");
  await swimmer("DELETE", "/api/activities/-20");
  await settle();
  assert.strictEqual((await all(`SELECT * FROM strava_posts`)).length, 0);
  calls.length = 0;
  await require("./services/accountDeletion").eraseAccount(2);
  assert.deepStrictEqual(calls.map((c) => c.path), ["/oauth/revoke"]);
  assert.strictEqual((await all(`SELECT * FROM strava_post_tokens`)).length, 0);

  server.close();
  console.log("✅ Post to Strava: connect, post once, refuse the rest, end cleanly");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
