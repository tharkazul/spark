/**
 * Wahoo routes: connect, callback, webhook, sync and disconnect. The connection lives in
 * services/wahoo.js, finished workouts in services/wahooIngest.js, planned rides in
 * services/wahooPlans.js (sent through /api/devices/send-workouts and a timer).
 *
 * Connect flow: the app asks /api/wahoo/connect for Wahoo's page, opens it in an auth session,
 * and Wahoo sends the browser to /wahooredirect. That exchanges the code here on the server and
 * goes back into the app with the result.
 */
const express = require("express");
const router = express.Router();
const { authenticateToken } = require("../services/auth");
const wahoo = require("../services/wahoo");
const wahooIngest = require("../services/wahooIngest");
const wahooPlans = require("../services/wahooPlans");

router.get("/api/wahoo/connect", authenticateToken, (req, res) => {
  if (!wahoo.isAvailableTo(req.user)) return res.status(503).json({ error: "Wahoo is not available yet." });
  res.json({ url: wahoo.authorizeUrl(req.user.id) });
});

/** `status` is one of our own fixed words, never something from the address. */
function redirectPage(status) {
  return `<!DOCTYPE html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Wahoo - rooka</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #0d1117; color: #f0f6fc; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; text-align: center; }
      .card { background: #161b22; border: 1px solid #30363d; border-radius: 16px; padding: 32px; max-width: 360px; }
      h2 { margin-top: 0; }
      p { color: #8b949e; font-size: 14px; }
    </style>
    <script>
      window.location.href = "rookanative://wahooredirect?status=${status}";
      setTimeout(function() { window.location.href = "rooka://wahooredirect?status=${status}"; }, 300);
    </script>
  </head>
  <body>
    <div class="card"><h2>Wahoo ${status === "connected" ? "connected" : "not connected"}</h2><p>Returning to rooka...</p></div>
  </body>
</html>`;
}

/** Wahoo sends the browser here after its consent page (WAHOO_REDIRECT_URI). */
router.get("/wahooredirect", async (req, res) => {
  const { code, state, error } = req.query;
  if (error) return res.send(redirectPage(error === "access_denied" ? "denied" : "error"));
  const userId = wahoo.verifyState(state);
  if (!code || !userId || !wahoo.isConfigured()) return res.send(redirectPage("error"));
  try {
    await wahoo.exchangeCode(userId, String(code));
  } catch (err) {
    console.error("[Wahoo] connecting failed:", err.message);
    return res.send(redirectPage("error"));
  }
  res.send(redirectPage("connected"));

  // Past rides in, the coming week's rides out.
  wahooIngest
    .importHistory(userId)
    .catch((e) => console.error(`[Wahoo] first import for user ${userId} failed:`, e.message))
    .then(() => wahooPlans.syncPlan(userId))
    .catch((e) => console.error(`[Wahoo] first sync for user ${userId} failed:`, e.message));
});

/** The address registered in Wahoo's developer portal. The token is in the body. */
router.post("/api/webhooks/wahoo", async (req, res) => {
  if (!process.env.WAHOO_WEBHOOK_TOKEN) {
    console.error("[Wahoo Webhook] WAHOO_WEBHOOK_TOKEN is not set; rejecting request.");
    return res.status(503).json({ error: "Webhook not configured" });
  }
  if (!wahooIngest.isFromWahoo(req.body)) return res.status(401).json({ error: "Unauthorized" });
  // First the answer: fetching the ride's file can take a while, and Wahoo repeats what it thinks failed.
  res.status(200).json({ ok: true });
  try {
    const count = await wahooIngest.handleWebhook(req.body);
    console.log(`[Wahoo Webhook] ${req.body.event_type}: ${count} workout(s) stored`);
  } catch (err) {
    console.error("[Wahoo Webhook] failed:", err.message);
  }
});

/** The sync button: rides Wahoo didn't tell us about. */
router.post("/api/sync-wahoo", authenticateToken, async (req, res) => {
  try {
    if (!(await wahoo.isConnected(req.user.id))) return res.status(400).json({ error: "Wahoo is not connected." });
    const synced = await wahooIngest.importHistory(req.user.id);
    res.json({ success: true, synced });
  } catch (err) {
    if (err instanceof wahoo.WahooAuthError) return res.status(400).json({ error: "Wahoo is not connected." });
    console.error(`[Wahoo] sync for user ${req.user.id} failed:`, err.message);
    res.status(502).json({ error: "Wahoo sync failed. Please try again later." });
  }
});

router.post("/api/user/disconnect/wahoo", authenticateToken, async (req, res) => {
  try {
    await wahoo.disconnect(req.user.id);
    res.json({ message: "Wahoo disconnected successfully!" });
  } catch (err) {
    console.error(`[Wahoo] disconnecting user ${req.user.id} failed:`, err.message);
    res.status(500).json({ error: "Failed to disconnect Wahoo." });
  }
});

module.exports = router;
