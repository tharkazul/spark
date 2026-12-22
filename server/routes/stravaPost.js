/**
 * Post to Strava (services/stravaPost.js has the rules it follows).
 *
 * Connect flow: the app opens the URL from /connect in an auth session, Strava sends the browser
 * to /oauthredirect (routes/integrations.js), which deep-links back into the app, and the app
 * hands the code and state to POST /connect.
 */
const express = require("express");
const router = express.Router();
const { authenticateToken } = require("../services/auth");
const stravaPost = require("../services/stravaPost");

const answer = (handler) => async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (e) {
    if (!e.status) console.error("Strava post error:", e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : "Something went wrong.", code: e.code || "STRAVA_FAILED" });
  }
};

function requireAvailable(req, res, next) {
  if (stravaPost.isAvailableTo(req.user)) return next();
  res.status(403).json({ error: "Post to Strava isn't available for this account.", code: "STRAVA_NOT_AVAILABLE" });
}

router.get("/api/strava-post/connect", authenticateToken, requireAvailable, answer(async (req) => ({ url: stravaPost.authorizeUrl(req.user.id) })));

router.post("/api/strava-post/connect", authenticateToken, requireAvailable, answer(async (req) => {
  await stravaPost.connect(req.user.id, req.body || {});
  return { success: true };
}));

// Open to anyone who is connected, also after their access to the feature ended.
router.post("/api/strava-post/disconnect", authenticateToken, answer(async (req) => {
  await stravaPost.disconnect(req.user.id);
  return { success: true };
}));

router.post("/api/activities/:id/strava-post", authenticateToken, answer((req) => stravaPost.postWorkout(req.user, req.params.id)));

module.exports = router;
