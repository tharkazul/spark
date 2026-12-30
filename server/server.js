const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const http = require("http");
const express = require("express");
const cors = require("cors");
const bodyParser = require("body-parser");
const fs = require("fs");
const db = require("./services/db");

const app = express();
const server = http.createServer(app);

// api.rooka.io reaches us through a Cloudflare tunnel (cloudflared on this VM), so
// every request arrives from loopback. Trusting only loopback hops makes req.ip the
// address Cloudflare saw, while X-Forwarded-For from a direct caller is ignored.
app.set("trust proxy", "loopback");

app.use(cors());
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (req.path === "/admin" || req.path === "/admin.html" || req.path.startsWith("/api/admin")) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
  }
  next();
});
// Chat, voice transcription and feedback carry base64 images/audio in the JSON
// body; everything else is small, so the global limit stays tight.
app.post(["/api/chat", "/api/chat/transcribe", "/api/feedback"], bodyParser.json({ limit: "25mb" }));
// Strava webhooks carry activity and athlete ids that may exceed 2^53 from June 2027 on; keep them exact.
app.post("/webhook/strava", bodyParser.json({ limit: "1mb", reviver: require("./services/stravaJson").stravaReviver }));
// Garmin sends every second of a workout in one message (activity details).
app.post("/api/webhooks/garmin/:token/:kind", require("./routes/garmin").webhookBody);
app.use(bodyParser.json({ limit: "1mb" }));
// Localize API error/success messages into the athlete's selected language.
app.use(require("./services/i18n").localizeResponses);
app.use("/api", require("./services/rateLimit").apiLimit);
// One address for the homepage: /index.html would otherwise be a duplicate of / for search engines.
app.get("/index.html", (req, res) => {
  const query = req.originalUrl.indexOf("?");
  res.redirect(301, "/" + (query >= 0 ? req.originalUrl.slice(query) : ""));
});
app.use(express.static(path.join(__dirname, "../public")));
app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(path.join(__dirname, "../public/uploads")));
app.use("/uploads", express.static(path.join(__dirname, "public/uploads")));

// Admin & Legal static routing
app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "public", "admin.html")));
app.get("/privacy", (req, res) => res.sendFile(path.join(__dirname, "public", "privacy.html")));
app.get("/terms", (req, res) => res.sendFile(path.join(__dirname, "public", "terms.html")));
app.get("/support", (req, res) => res.sendFile(path.join(__dirname, "public", "support.html")));
// Uptime monitors poll this, so it has to touch the database, not just the process.
app.get("/status", (req, res) => {
  db.get("SELECT 1", (err) => {
    if (err) {
      console.error("[Status] database check failed:", err);
      return res.status(503).json({ status: "unhealthy", service: "rooka-api", error: "database unavailable", timestamp: new Date().toISOString() });
    }
    res.status(200).json({ status: "healthy", service: "rooka-api", timestamp: new Date().toISOString() });
  });
});

// Route modules
const authRoutes = require("./routes/auth");
const chatRoutes = require("./routes/chat");
const socialRoutes = require("./routes/social");
const gamificationRoutes = require("./routes/gamification");
const integrationsRoutes = require("./routes/integrations");
const physiqueRoutes = require("./routes/physique");
const activitiesRoutes = require("./routes/activities");
const settingsRoutes = require("./routes/settings");
const adminRoutes = require("./routes/admin");
const notificationsRoutes = require("./routes/notifications");
const discountsRoutes = require("./routes/discounts");
const onboardingRoutes = require("./routes/onboarding");
const webhooksRoutes = require("./routes/webhooks");

app.use("/api/auth", authRoutes);
app.use("/api/webhooks", webhooksRoutes);
app.use("/api/onboarding", onboardingRoutes);
app.use("/api/races", require("./routes/races"));
app.use("/", onboardingRoutes);
app.use("/", chatRoutes);
app.use("/", socialRoutes);
app.use("/", gamificationRoutes);
app.use("/", integrationsRoutes);
app.use("/", require("./routes/suunto"));
app.use("/", require("./routes/usage"));
app.use("/", require("./routes/trainerday"));
app.use("/", require("./routes/wahoo"));
app.use("/", require("./routes/stravaPost"));
app.use("/", require("./routes/garmin"));
app.use("/", require("./routes/devices"));
app.use("/", physiqueRoutes);
app.use("/", activitiesRoutes);
app.use("/", settingsRoutes);
app.use("/", adminRoutes);
app.use("/", notificationsRoutes);
app.use("/", discountsRoutes);
app.use("/", require("./routes/season"));
app.use("/", require("./routes/facts"));
app.use("/", require("./routes/feedback"));
app.use("/", require("./routes/survey"));
app.use("/", require("./routes/weather"));
app.use("/", require("./routes/liveCoach"));
app.use("/", require("./routes/campaigns"));

// Body/upload limit errors as JSON the app can show, instead of Express's HTML page.
app.use((err, req, res, next) => {
  if (err && (err.type === "entity.too.large" || err.code === "LIMIT_FILE_SIZE")) {
    return res.status(413).json({ error: "Upload too large." });
  }
  if (err && (err.code === "UNSUPPORTED_FILE_TYPE" || err.name === "MulterError")) {
    return res.status(400).json({ error: err.message });
  }
  next(err);
});

// Utilities and cron jobs
const {
  runDailyRecoveryJob,
  resetDailyTokensForAllUsers,
  generateWeeklyAthleteDescriptionsJob,
  enforceMaxTitlesForAllUsers,
} = require("./services/utils");

const { sseClients, initWebSocketServer } = require("./services/sse");
const { runWeeklyFeatureOnboardingJob } = require("./services/onboarding");
const { runWeeklyWorkoutPlanningJob } = require("./services/workoutPlanning");
const { sendWeeklyNewUsersReport } = require("./services/weeklyReportService");
const cron = require('node-cron');

// Initialize WebSocket server attached to HTTP server
initWebSocketServer(server);

// Startup setup
db.serialize(() => {
  console.log("Database initialized (schema from services/db.js).");

  // Reset the chat budget of anyone whose day turned while the server was down
  resetDailyTokensForAllUsers().catch((err) => console.error("[Tokens] startup reset failed:", err));
  enforceMaxTitlesForAllUsers(5);
});

// Periodic Jobs
// Daily chat budget: every 15 minutes, everyone whose own midnight has passed (users.timezone,
// ROO-10; quarter hours so zones like India's +05:30 turn on time too). The nutrition day needs
// no reset: it's keyed by the athlete's local date.
cron.schedule('*/15 * * * *', () => {
  resetDailyTokensForAllUsers().catch((err) => console.error("[Tokens] daily reset failed:", err));
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Free periods from free-access discount codes: back to free once one ends (services/freeAccess.js).
cron.schedule('23 * * * *', () => {
  require("./services/freeAccess").expireEndedFreeAccess().catch((err) => console.error("[FreeAccess] hourly check failed:", err));
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Usage statistics: today and yesterday every hour, the whole open window (85 days) nightly,
// which also deletes raw events older than 90 days. The summaries the admin charts read stay.
cron.schedule('7 * * * *', () => {
  require("./services/usageAnalytics").runRollup({ days: 1 }).catch((err) => console.error("[Usage] hourly rollup failed:", err));
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});
cron.schedule('40 2 * * *', () => {
  require("./services/usageAnalytics")
    .runRollup()
    .then((r) => r.purged && console.log(`[Usage] deleted ${r.purged} raw event(s) older than 90 days`))
    .catch((err) => console.error("[Usage] nightly rollup failed:", err));
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Race moments every day at 09:00: race-plan offer when the taper starts, debrief the day after a race
cron.schedule('0 9 * * *', () => {
  require("./services/racePlan").runDailyRaceMomentsJob().catch((err) => console.error("[RaceMoments] job failed:", err));
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Garmin refresh tokens last ~90 days; renew the ones running out so idle athletes stay connected
cron.schedule('30 3 * * *', () => {
  require("./services/garmin")
    .refreshExpiringConnections()
    .then((r) => r.checked && console.log(`[Garmin] renewed ${r.renewed}/${r.checked} expiring connection(s)`))
    .catch((err) => console.error("[Garmin] token renewal job failed:", err));
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Morning message: every 5 minutes, for the athletes whose own clock reads 06:00 to 11:55, each
// once their watch says they're up (from 07:00) or at their own latest time (08:30 by default).
// Rules in services/morningSchedule.js.
cron.schedule('*/5 * * * *', () => {
  require("./services/morningSchedule").sendDueMorningMessages().catch((err) =>
    console.error('[CRON] Morning message job failed:', err)
  );
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Happy new year from the coach when each athlete's own clock passes midnight on 1 January 2027.
// Does nothing outside that night; remove it later (services/seasonalMessages.js).
cron.schedule('*/5 * * * *', () => {
  require("./services/seasonalMessages").sendDueNewYearMessages().catch((err) =>
    console.error('[CRON] New year message job failed:', err)
  );
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// "Your year with rooka": the image is made from 19:00 and sent by the coach at 20:00 on 31 December
// 2026, on each athlete's own clock. Only with YEAR_REVIEW_LIVE=1 in server/.env, and does nothing
// on other days; remove it later (services/yearReview.js).
cron.schedule('*/5 * * * *', () => {
  require("./services/yearReview").runYearReviewJob().catch((err) =>
    console.error('[CRON] Year review job failed:', err)
  );
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Schedule daily recovery & degradation job to run every day at 00:05 AM (Europe/Amsterdam timezone)
cron.schedule('5 0 * * *', () => {
  runDailyRecoveryJob();
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Schedule weekly feature onboarding check on Sundays at 10:00 AM (Europe/Amsterdam timezone)
cron.schedule('0 10 * * 0', () => {
  runWeeklyFeatureOnboardingJob();
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Schedule weekly workout plan generation for coming week (Mon-Sun) on Sundays at 20:00 (Europe/Amsterdam timezone)
cron.schedule('0 20 * * 0', () => {
  runWeeklyWorkoutPlanningJob().catch((err) =>
    console.error('[CRON] Weekly workout planning job failed:', err)
  );
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Schedule weekly new athlete registration & subscription digest on Sundays at 21:00 (Europe/Amsterdam timezone)
cron.schedule('0 21 * * 0', () => {
  sendWeeklyNewUsersReport().catch((err) =>
    console.error('[CRON] Weekly athlete digest email failed:', err)
  );
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Schedule weekly public athlete description generator on Sunday nights at 23:00 (Europe/Amsterdam timezone)
cron.schedule('0 23 * * 0', () => {
  generateWeeklyAthleteDescriptionsJob();
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Schedule automated daily database snapshot at 03:00 AM (Europe/Amsterdam timezone)
const { createSnapshot } = require("./services/backup");
cron.schedule('0 3 * * *', () => {
  createSnapshot('daily_auto').catch(err => console.error('[BACKUP] Daily snapshot failed:', err));
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Every 5 minutes: read Expo push receipts and drop tokens of uninstalled apps
cron.schedule('*/5 * * * *', () => {
  require("./services/pushNotificationService").processPushReceipts().catch((err) =>
    console.error('[CRON] Push receipt check failed:', err)
  );
});

// Every 15 minutes: mirror plan changes onto connected TrainerDay calendars (only changed sessions cost API requests)
cron.schedule('*/15 * * * *', () => {
  require("./services/trainerday").syncAllTrainerDayUsers().catch((err) =>
    console.error('[CRON] TrainerDay sync failed:', err)
  );
});

// Every 15 minutes: mirror plan changes onto connected Wahoo bike computers (unchanged sessions cost no requests)
cron.schedule('*/15 * * * *', () => {
  require("./services/wahooPlans").syncAllUsers().catch((err) =>
    console.error('[CRON] Wahoo workout sync failed:', err)
  );
});

// A max heart rate estimated from the birth year moves with the athlete's age
cron.schedule('10 4 * * *', () => {
  require("./services/athleteZones")
    .refreshAgeEstimates()
    .then((n) => n && console.log(`[Zones] max heart rate updated with age for ${n} athlete(s)`))
    .catch((err) => console.error("[CRON] Age estimate job failed:", err));
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Wahoo deletes tokens after 60 days; keep idle athletes connected, and clear data of connections Wahoo ended
cron.schedule('50 3 * * *', () => {
  require("./services/wahoo")
    .runDailyUpkeep()
    .then((r) => (r.renewed || r.cleared) && console.log(`[Wahoo] renewed ${r.renewed} connection(s), cleared ${r.cleared}`))
    .catch((err) => console.error("[CRON] Wahoo upkeep failed:", err));
}, {
  scheduled: true,
  timezone: "Europe/Amsterdam"
});

// Every 15 minutes: mirror plan changes onto Garmin calendars over the official connection (Training API; unchanged sessions cost no calls)
cron.schedule('*/15 * * * *', () => {
  require("./services/garminTraining").syncAllGarminUsers().catch((err) =>
    console.error('[CRON] Garmin workout sync failed:', err)
  );
});

// Graceful Shutdown (SIGINT from the terminal, SIGTERM from systemd/pm2 on a restart)
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, closing server and database connection...`);
  server.close(() => {
    db.close(() => {
      console.log("Database and server closed.");
      process.exit(0);
    });
  });
  // In-flight requests get 5s to finish; open SSE streams would otherwise keep
  // server.close() waiting forever.
  setTimeout(() => server.closeAllConnections(), 5000).unref();
  setTimeout(() => {
    console.error("Shutdown took longer than 10s, exiting anyway.");
    process.exit(1);
  }, 10000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

// With this many crons and background workers, one forgotten .catch() would
// otherwise take the whole API down (Node exits on an unhandled rejection).
process.on("unhandledRejection", (reason) => {
  console.error("🚨 [UNHANDLED REJECTION] (process kept alive):", reason);
});
// After an uncaught exception the process state is unknown: log and exit so the
// process manager restarts a clean one.
process.on("uncaughtException", (err, origin) => {
  console.error(`🚨 [FATAL] Uncaught exception (${origin}), exiting:`, err);
  process.exit(1);
});

const PORT = process.env.PORT || 3001;
require("./services/goalTargets").correctSavedGoals().catch((err) => console.error("[Goals] correction failed:", err.message));

server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
  // Usernames that are still an email address get a handle (safe to run on every start).
  require("./services/usernames")
    .renameEmailUsernames(db)
    .then(() => require("./services/emails").ensureUniqueEmails(db));
  require("./services/liveSessionWorker")
    .resumeLiveSessions()
    .catch((err) => console.error("[LiveCoach] resume failed:", err));
});
