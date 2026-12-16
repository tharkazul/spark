// rooka.io/get/<campaign>: one link for posters and QR codes that sends each phone to
// its own store with the campaign attached, and counts clicks without storing who clicked.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rooka-campaigns-"));
process.env.DB_PATH = path.join(tmpDir, "test.db");
process.env.APP_STORE_PROVIDER_TOKEN = "123456";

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

const db = require("./services/db");
const campaigns = require("./routes/campaigns");
const adminRoutes = require("./routes/admin");
const { normalizeCampaign, platformFor, storeUrl, summarizeCampaignClicks } = campaigns._test;

const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const WHATSAPP = "WhatsApp/2.24.21.80 A";

const allClicks = () =>
  new Promise((resolve, reject) =>
    // Inserts run in parallel, so compare them in a fixed order.
    db.all(`SELECT campaign, platform FROM campaign_clicks ORDER BY campaign, platform`, [], (err, rows) => (err ? reject(err) : resolve(rows))),
  );
const settle = () => new Promise((r) => setTimeout(r, 150));

console.log("🔗 Running campaign link tests...\n");

(async () => {
  // Helpers
  assert.strictEqual(normalizeCampaign("Club-Rotterdam"), "club-rotterdam");
  assert.strictEqual(normalizeCampaign("club rotterdam"), "direct", "spaces are refused");
  assert.strictEqual(normalizeCampaign("<script>"), "direct");
  assert.strictEqual(normalizeCampaign(""), "direct");
  assert.strictEqual(normalizeCampaign("a".repeat(41)), "direct", "at most 40 characters");
  assert.strictEqual(platformFor(IPHONE), "ios");
  assert.strictEqual(platformFor(ANDROID), "android");
  assert.strictEqual(platformFor(MAC), "other");
  assert.strictEqual(platformFor(undefined), "other");
  console.log("✅ Campaign names and platforms are recognised");

  const app = express();
  app.use(express.json());
  app.use("/", campaigns);
  app.use("/", adminRoutes);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (p, ua, headers = {}) => fetch(base + p, { redirect: "manual", headers: { "user-agent": ua, ...headers } });
  const adminHdr = { "x-test-user": JSON.stringify({ id: 1, username: "founder", role: "admin" }) };
  const userHdr = { "x-test-user": JSON.stringify({ id: 2, username: "runner", role: "user" }) };

  await new Promise((resolve) => db.serialize(resolve));
  await settle();

  // Empty-state SQLite fixtures (ROO-6)
  let emptyClicksRes = await get("/api/admin/campaign-clicks?days=90", MAC, adminHdr);
  assert.strictEqual(emptyClicksRes.status, 200);
  const emptyClicks = await emptyClicksRes.json();
  assert.deepStrictEqual(emptyClicks.rows, []);
  assert.deepStrictEqual(emptyClicks.campaigns, []);
  assert.deepStrictEqual(emptyClicks.totals, {
    total: 0,
    ios: 0,
    android: 0,
    desktop: 0,
    campaignsCount: 0,
    last_click: null,
  });

  assert.strictEqual((await get("/api/admin/waitlist", MAC, userHdr)).status, 403, "non-admins cannot read waitlist");
  let emptyWlRes = await get("/api/admin/waitlist", MAC, adminHdr);
  assert.strictEqual(emptyWlRes.status, 200);
  const emptyWl = await emptyWlRes.json();
  assert.deepStrictEqual(emptyWl, {
    counts: { total: 0, converted: 0, convertedPaid: 0 },
    leads: [],
  });
  console.log("✅ Empty-state campaign clicks and waitlist fixtures return clean zeroed structures");

  // iPhone: App Store campaign link with the provider token
  let res = await get("/get/club-rotterdam", IPHONE);
  assert.strictEqual(res.status, 302);
  assert.strictEqual(
    res.headers.get("location"),
    "https://apps.apple.com/app/apple-store/id6805854962?pt=123456&ct=club-rotterdam&mt=8",
  );
  assert.strictEqual(res.headers.get("cache-control"), "no-store", "a cache must not hand the iPhone answer to Android");
  console.log("✅ iPhones go to the App Store with the campaign");

  // Android: Play link with the UTM referrer
  res = await get("/get/club-rotterdam", ANDROID);
  const play = new URL(res.headers.get("location"));
  assert.strictEqual(play.origin + play.pathname, "https://play.google.com/store/apps/details");
  assert.strictEqual(play.searchParams.get("id"), "io.rooka.app");
  const referrer = new URLSearchParams(play.searchParams.get("referrer"));
  assert.strictEqual(referrer.get("utm_campaign"), "club-rotterdam");
  assert.strictEqual(referrer.get("utm_source"), "club-rotterdam");
  console.log("✅ Android phones go to Google Play with the campaign");

  // Desktop: the website's download section
  res = await get("/get/club-rotterdam", MAC);
  assert.strictEqual(res.headers.get("location"), "/#get");
  res = await get("/get", MAC);
  assert.strictEqual(res.headers.get("location"), "/#get");
  console.log("✅ Computers land on the website's download section");

  // Without a provider token the App Store link still works, just without attribution
  delete process.env.APP_STORE_PROVIDER_TOKEN;
  assert.strictEqual(storeUrl("ios", "x"), "https://apps.apple.com/app/id6805854962");
  process.env.APP_STORE_PROVIDER_TOKEN = "123456";

  // A WhatsApp link preview is redirected but not counted
  res = await get("/get/club-rotterdam", WHATSAPP);
  assert.strictEqual(res.status, 302);
  await settle();
  assert.deepStrictEqual(await allClicks(), [
    { campaign: "club-rotterdam", platform: "android" },
    { campaign: "club-rotterdam", platform: "ios" },
    { campaign: "club-rotterdam", platform: "other" },
    { campaign: "direct", platform: "other" },
  ]);
  console.log("✅ Clicks are counted per campaign and platform; link previews are not");

  // Counts & summarized attribution table are for admins only (populated fixtures)
  res = await get("/api/admin/campaign-clicks", MAC, userHdr);
  assert.strictEqual(res.status, 403, "a normal account cannot read the counts");
  res = await get("/api/admin/campaign-clicks?days=30", MAC, adminHdr);
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.days, 30);
  const ios = body.rows.find((r) => r.campaign === "club-rotterdam" && r.platform === "ios");
  assert.strictEqual(ios.clicks, 1);
  assert.strictEqual(body.totals.total, 4);
  assert.strictEqual(body.totals.ios, 1);
  assert.strictEqual(body.totals.android, 1);
  assert.strictEqual(body.totals.desktop, 2);
  assert.strictEqual(body.totals.campaignsCount, 2);
  assert.strictEqual(body.campaigns[0].campaign, "club-rotterdam");
  assert.strictEqual(body.campaigns[0].path, "/get/club-rotterdam");
  assert.strictEqual(body.campaigns[0].total, 3);
  assert.strictEqual(body.campaigns[0].ios, 1);
  assert.strictEqual(body.campaigns[0].android, 1);
  assert.strictEqual(body.campaigns[0].desktop, 1);
  assert.ok(body.campaigns[0].last_click);
  assert.strictEqual(summarizeCampaignClicks([]).campaigns.length, 0);
  console.log("✅ Only admins can read the click counts and platform breakdown summary");

  // Populated waitlist fixtures + email-to-account attribution (ROO-6)
  await dbRun(
    `INSERT INTO users (id, username, email, role, subscription_tier, created_at)
     VALUES (10, 'marieke', 'marieke@hyroxutrecht.nl', 'user', 'rooka_plus', '2026-12-12 09:00:00')`,
  );
  await dbRun(
    `INSERT INTO users (id, username, email, role, subscription_tier, is_test_account, created_at)
     VALUES (11, 'test_waitlist', 'tester@rooka.io', 'user', 'free', 1, '2026-12-13 09:00:00')`,
  );
  await dbRun(
    `INSERT INTO waitlist (email, notes, created_at) VALUES ('Marieke@HyroxUtrecht.nl', 'Hyrox Utrecht QR poster', '2026-12-10 18:00:00')`,
  );
  await dbRun(
    `INSERT INTO waitlist (email, notes, created_at) VALUES ('pending@triathlonclub.nl', 'Web TestFlight signup', '2026-12-14 11:30:00')`,
  );
  await dbRun(
    `INSERT INTO waitlist (email, notes, created_at) VALUES ('tester@rooka.io', 'Internal QA', '2026-12-13 08:00:00')`,
  );

  const wlPopRes = await get("/api/admin/waitlist", MAC, adminHdr);
  assert.strictEqual(wlPopRes.status, 200);
  const wlPop = await wlPopRes.json();
  assert.deepStrictEqual(wlPop.counts, {
    total: 3,
    converted: 1, // real non-test converted user
    convertedPaid: 1,
  });
  assert.strictEqual(wlPop.leads[0].email, "pending@triathlonclub.nl");
  assert.strictEqual(wlPop.leads[0].converted_user_id, null);
  const mariekeLead = wlPop.leads.find((l) => l.email.toLowerCase() === "marieke@hyroxutrecht.nl");
  assert.ok(mariekeLead);
  assert.strictEqual(mariekeLead.converted_user_id, 10);
  assert.strictEqual(mariekeLead.converted_username, "marieke");
  assert.strictEqual(mariekeLead.converted_tier, "rooka_plus");
  assert.strictEqual(mariekeLead.notes, "Hyrox Utrecht QR poster");
  console.log("✅ Populated waitlist leads match case-insensitively to registered athletes and exclude test accounts from real conversion counts");

  server.close();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  console.log("\n🎉 All campaign link tests passed!");
  process.exit(0);
})().catch((e) => {
  console.error("❌ Campaign link test failed:", e);
  process.exit(1);
});
