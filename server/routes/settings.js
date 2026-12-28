const { stravaEnabled } = require('../services/stravaRemoval');
const seasonPlan = require('../services/seasonPlan');
const athleteFacts = require('../services/athleteFacts');
const express = require("express");
const router = express.Router();
const path = require("path");
const fs = require("fs");
const multer = require("multer");
const { imageUploadOptions, verifyUploadedImage } = require("../services/imageUpload");
const db = require("../services/db");
const { authenticateToken, revokeTokens } = require("../services/auth");
const { normalizeEmail, isEmail, emailOwner } = require("../services/emails");
const { issueCode, redeemCode, voidCodes } = require("../services/oneTimeCodes");
const bcrypt = require("bcrypt");
const { userLimits } = require("../services/rateLimit");
const { sendPasswordResetEmail } = require("../services/emailService");
const { setAiConsent } = require("../services/aiConsent");
const { getRookaLevelInfo, getUserGamificationContext } = require("../services/utils");
const athleteZones = require("../services/athleteZones");
const revenuecat = require("../services/revenuecat");
const { eraseAccount } = require("../services/accountDeletion");
const zoneModel = require("../services/zones");

const profileStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, "../public/uploads/profiles");
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `profile_${req.user.id}_${Date.now()}${ext}`);
  },
});
const uploadProfile = multer({ storage: profileStorage, ...imageUploadOptions });

const coachAvatarStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, "../public/uploads/coaches");
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const mood = req.body.mood || "neutral";
    cb(null, `coach_${req.user.id}_${mood}_${Date.now()}${ext}`);
  },
});
const uploadCoachAvatar = multer({ storage: coachAvatarStorage, ...imageUploadOptions });


router.post("/api/settings/privacy", authenticateToken, (req, res) => {
  const { searchPrivacy } = req.body;
  db.run(
    `UPDATE users SET search_privacy = ? WHERE id = ?`,
    [searchPrivacy ? 1 : 0, req.user.id],
    function (err) {
      if (err) return res.status(500).json({ error: "DB_ERROR" });
      res.json({ success: true });
    },
  );
});

// Accept or withdraw consent for AI processing (Google Gemini). Answering the
// coach's consent card and the switch in Profile both land here.
// Latest time for the morning message ("08:30"); it comes earlier when the watch says the athlete is up.
router.post("/api/user/morning-time", authenticateToken, (req, res) => {
  const time = require("../services/morningSchedule").normalizeMorningTime(req.body?.time);
  if (!time) return res.status(400).json({ error: "time must be a quarter hour between 06:30 and 11:00" });
  db.run(`UPDATE users SET morning_message_time = ? WHERE id = ?`, [time, req.user.id], (err) => {
    if (err) return res.status(500).json({ error: "Could not save the setting" });
    res.json({ success: true, morningMessageTime: time });
  });
});

// Usage statistics switch. Off also deletes what was recorded (privacy policy, section 9).
router.post("/api/user/usage-stats", authenticateToken, async (req, res) => {
  if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "enabled must be true or false" });
  try {
    await require("../services/usageAnalytics").setUsageStatsEnabled(req.user.id, req.body.enabled);
    res.json({ success: true, usageStatsEnabled: req.body.enabled });
  } catch (err) {
    console.error("[Usage] Could not change usage statistics:", err.message);
    res.status(500).json({ error: "Could not save the setting" });
  }
});

router.post("/api/user/ai-consent", authenticateToken, async (req, res) => {
  if (typeof req.body.consent !== "boolean") {
    return res.status(400).json({ error: "consent must be true or false." });
  }
  try {
    await setAiConsent(req.user.id, req.body.consent);
  } catch (err) {
    return res.status(500).json({ error: "DB_ERROR" });
  }
  res.json({ success: true, aiConsent: req.body.consent });

  if (req.body.consent) {
    // Onboarding left its AI plan tailoring for this moment.
    db.get(`SELECT onboarding_ai_pending FROM users WHERE id = ?`, [req.user.id], (err, row) => {
      if (!err && row && row.onboarding_ai_pending === 1) {
        setImmediate(() => require("./onboarding").tailorOnboardingPlan(req.user.id));
      }
    });
  }
});

router.post("/api/notifications/register-push-token", authenticateToken, (req, res) => {
  const { pushToken, platform } = req.body;
  if (!pushToken) return res.status(400).json({ error: "Missing pushToken" });

  db.run(
    `INSERT INTO push_tokens (user_id, token, device_type) VALUES (?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, device_type = excluded.device_type, updated_at = CURRENT_TIMESTAMP`,
    [req.user.id, pushToken, platform || 'ios'],
    function (err) {
      if (err) {
        console.error("Push token save error:", err);
        return res.status(500).json({ error: "DB_ERROR" });
      }
      res.json({ success: true });
    }
  );
});

router.post(
  "/api/settings/profile-picture",
  authenticateToken,
  uploadProfile.single("photo"),
  verifyUploadedImage,
  (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });

    const url = `/uploads/profiles/${req.file.filename}`;

    db.run(
      `UPDATE users SET profile_picture_url = ? WHERE id = ?`,
      [url, req.user.id],
      function (err) {
        if (err) {
          console.error(err);
          return res.status(500).json({ error: "DB_ERROR" });
        }
        res.json({ success: true, url });
      },
    );
  },
);

const handleCoachAvatarUpload = (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  const mood = (req.body.mood || "neutral").toLowerCase();
  const url = `/uploads/coaches/${req.file.filename}`;

  let colName = "coach_avatar_neutral";
  if (mood === "hype") colName = "coach_avatar_hype";
  else if (mood === "disappointed") colName = "coach_avatar_disappointed";

  db.run(
    `UPDATE users SET ${colName} = ? WHERE id = ?`,
    [url, req.user.id],
    function (err) {
      if (err) {
        console.error(err);
        return res.status(500).json({ error: "DB_ERROR" });
      }
      res.json({ success: true, mood, url });
    },
  );
};

router.post(
  "/api/settings/coach-avatar",
  authenticateToken,
  uploadCoachAvatar.single("photo"),
  verifyUploadedImage,
  handleCoachAvatarUpload
);

router.post(
  "/api/user/settings/coach-avatar",
  authenticateToken,
  uploadCoachAvatar.single("photo"),
  verifyUploadedImage,
  handleCoachAvatarUpload
);

router.get("/api/user/settings", authenticateToken, (req, res) => {
  db.get(
    `SELECT id, username, email, email_unverified, strava_refresh_token, coach_tone, coach_name, coach_context, coach_avatar_neutral, coach_avatar_hype, coach_avatar_disappointed, athlete_context, gender, language, last_cycle_start, average_cycle_length, search_privacy, profile_picture_url, training_availability, total_rooka, daily_token_usage, daily_token_limit, token_bonus, token_bonus_until, subscription_tier, rooka_start_date, created_at, last_token_reset_date, onboarding_completed, ai_consent, usage_stats_enabled, morning_message_time, detail_level, home_place FROM users WHERE id = ?`,
    [req.user.id],
    (err, row) => {
      if (err || !row) return res.status(500).json({ error: "DB Error" });
      let availability = {};
      if (row.training_availability) {
        try {
          availability = JSON.parse(row.training_availability);
        } catch (e) {}
      }
      const sparkLevelInfo = getRookaLevelInfo(row.total_rooka);
      
      const { getEffectiveTokenLimit, isFirstDay } = require('../services/utils');
      // The athlete's own day (ROO-10), the same clock the chat and the reset job stamp the budget on.
      row.timezone = req.user.timezone;
      const currentLimit = getEffectiveTokenLimit(row);
      const firstDayActive = isFirstDay(row);
      const signupDateVal = row.rooka_start_date || row.created_at || null;
      const todayStr = require('../services/timezone').localDateString(new Date(), req.user.timezone);
      const dailyUsage = (row.last_token_reset_date === todayStr) ? (row.daily_token_usage || 0) : 0;

      db.get(
        `SELECT name, date, target_ctl, goal_type, target_mode, target_value, target_weight, target_vo2max, event_type FROM milestones WHERE user_id = ? AND is_main = 1 ORDER BY date DESC LIMIT 1`,
        [req.user.id],
        async (mErr, mRow) => {
          let needsZoneSetup = true;
          try {
            const resolved = await athleteZones.resolveZonesForUser(req.user.id, 'default');
            needsZoneSetup = !resolved.hrZones && !resolved.powerZones;
          } catch (_) {}

          let currentStreak = 0;
          try {
            const gamCtx = await getUserGamificationContext(req.user.id);
            currentStreak = gamCtx?.streak || 0;
          } catch (_) {}

          const hasSuunto = await new Promise((resolve) =>
            db.get(`SELECT 1 AS ok FROM suunto_tokens WHERE user_id = ?`, [req.user.id], (e, r) =>
              resolve(!e && !!r),
            ),
          );

          const trainerDayStatus = await require('../services/trainerday').connectionStatus(req.user.id);
          const stravaPostStatus = await require('../services/stravaPost').connectionStatus(req.user);
          const wahooStatus = await require('../services/wahoo').connectionStatus(req.user);
          const garminStatus = await require('../services/garmin').connectionStatus(req.user.id);
          // Only when the athlete allowed workout import on Garmin's page (same rule as
          // the send fan-out in routes/devices.js).
          const garminTakesWorkouts = await require('../services/garminTraining').canReceiveWorkouts(req.user.id);

          res.json({
            needsZoneSetup,
            id: row.id,
            username: row.username,
            email: row.email,
            emailUnverified: Boolean(row.email && row.email_unverified),
            hasStrava: stravaEnabled() && !!row.strava_refresh_token,
            hasGarmin: garminStatus.connected,
            // 'official' (Garmin's API) or null; older app builds also knew 'legacy'
            garminConnection: garminStatus.connected ? 'official' : null,
            garminTakesWorkouts,
            hasSuunto,
            hasTrainerDay: trainerDayStatus.connected,
            trainerdayPro: trainerDayStatus.pro,
            hasWahoo: wahooStatus.connected,
            // Only for the accounts in WAHOO_USERS until Wahoo is open to everyone.
            wahooAvailable: wahooStatus.available,
            // Posting hand-logged workouts to Strava; nothing to do with hasStrava, the old import.
            stravaPost: stravaPostStatus,
            coachTone: row.coach_tone,
            coachName: row.coach_name || 'Rooka',
            coachContext: row.coach_context || '',
            detailLevel: ['short', 'normal', 'deep'].includes(row.detail_level) ? row.detail_level : 'short',
            eventType: mRow ? mRow.event_type || null : null,
            coachAvatarNeutral: row.coach_avatar_neutral || null,
            coachAvatarHype: row.coach_avatar_hype || null,
            coachAvatarDisappointed: row.coach_avatar_disappointed || null,
            athleteContext: row.athlete_context,
            gender: row.gender,
            language: row.language || 'en',
            lastCycleStart: row.last_cycle_start,
            averageCycleLength: row.average_cycle_length || 28,
            searchPrivacy: row.search_privacy === 1,
            // null = not answered yet, true = accepted, false = declined
            aiConsent: row.ai_consent === null || row.ai_consent === undefined ? null : row.ai_consent === 1,
            usageStatsEnabled: row.usage_stats_enabled !== 0,
            morningMessageTime: require("../services/morningSchedule").latestTimeFor(row.morning_message_time),
            homeTown: row.home_place || null,
            profilePictureUrl: row.profile_picture_url,
            trainingAvailability: availability,
            sparkLevel: sparkLevelInfo,
            level: sparkLevelInfo?.level || 1,
            levelInfo: sparkLevelInfo,
            total_rooka: Math.round(row.total_rooka || 0),
            totalRooka: Math.round(row.total_rooka || 0),
            dailyTokenUsage: dailyUsage,
            dailyTokenLimit: currentLimit,
            isFirstDay: firstDayActive,
            is_first_day: firstDayActive,
            rookaStartDate: signupDateVal,
            rooka_start_date: signupDateVal,
            subscriptionTier: row.subscription_tier || 'free',
            subscription_tier: row.subscription_tier || 'free',
            onboardingCompleted: row.onboarding_completed === 1,
            onboarding_completed: row.onboarding_completed === 1,
            target_event: mRow?.name || null,
            event_date: mRow?.date || null,
            target_ctl: mRow?.target_ctl || null,
            targetEvent: mRow?.name || null,
            eventDate: mRow?.date || null,
            targetCtl: mRow?.target_ctl || null,
            goal_type: mRow?.goal_type || 'race',
            goalType: mRow?.goal_type || 'race',
            target_mode: mRow?.target_mode || 'finish',
            targetMode: mRow?.target_mode || 'finish',
            target_value: mRow?.target_value || '',
            targetValue: mRow?.target_value || '',
            target_weight: mRow?.target_weight || null,
            targetWeight: mRow?.target_weight || null,
            target_vo2max: mRow?.target_vo2max || null,
            targetVo2max: mRow?.target_vo2max || null,
            current_streak: currentStreak,
            streak_days: currentStreak,
            streakDays: currentStreak,
          });
        }
      );
    },
  );
});

// --- TRAINING ZONES -------------------------------------------------------

// Every table the athlete has, plus what the defaults were derived from.
router.get("/api/user/zones", authenticateToken, async (req, res) => {
  try {
    const sport = req.query.sport || "default";
    const resolved = await athleteZones.resolveZonesForUser(req.user.id, sport);
    db.all(
      `SELECT sport, kind, zones_json, source, updated_at FROM athlete_zones WHERE user_id = ?`,
      [req.user.id],
      (err, rows) => {
        const tables = (rows || []).map((r) => ({
          sport: r.sport,
          kind: r.kind,
          source: r.source,
          updatedAt: r.updated_at,
          zones: (() => {
            try { return JSON.parse(r.zones_json); } catch (_) { return []; }
          })(),
        }));
        res.json({
          sport,
          hrZones: resolved.hrZones,
          powerZones: resolved.powerZones,
          maxHr: resolved.maxHr,
          ftp: resolved.ftp,
          hrBasis: resolved.hrBasis,
          powerBasis: resolved.powerBasis,
          paceZones: resolved.paceZones,
          paceBasis: resolved.paceBasis,
          tables,
        });
      }
    );
  } catch (e) {
    console.error("Failed to load zones:", e);
    res.status(500).json({ error: "Failed to load training zones" });
  }
});

// Save one table. `sport` may be 'default' or any sport name, which is how a
// separate Swim or Bike table gets added without a schema change.
router.put("/api/user/zones", authenticateToken, async (req, res) => {
  const { sport = "default", kind, zones, maxHr, ftp } = req.body || {};

  // If structured threshold baselines (maxHr, ftp) were provided, persist them in athlete_metrics
  if (typeof maxHr === 'number' && maxHr > 0) {
    await athleteFacts.setMetric(req.user.id, "max_hr", String(Math.round(maxHr)), "athlete").catch(() => {});
  }
  if (typeof ftp === 'number' && ftp > 0) {
    await athleteFacts.setMetric(req.user.id, "ftp", String(Math.round(ftp)), "athlete").catch(() => {});
  }

  if (kind !== "hr" && kind !== "power") {
    // If only thresholds were updated without a specific zones table
    if (typeof maxHr === 'number' || typeof ftp === 'number') {
      return res.json({ success: true, maxHr, ftp });
    }
    return res.status(400).json({ error: "kind must be 'hr' or 'power'" });
  }
  if (!Array.isArray(zones) || zones.length === 0) {
    return res.status(400).json({ error: "zones must be a non-empty array" });
  }
  const clean = zones
    .map((z) => ({
      zone: Number(z.zone),
      min: Number(z.min),
      max: z.max == null || z.max === "" ? null : Number(z.max),
    }))
    .filter((z) => z.zone > 0 && !isNaN(z.min));

  if (clean.length === 0) {
    return res.status(400).json({ error: "No valid zone rows supplied" });
  }
  // Boundaries must climb, otherwise zoneOf() would resolve unpredictably.
  clean.sort((a, b) => a.zone - b.zone);
  for (let i = 1; i < clean.length; i++) {
    if (clean[i].min < clean[i - 1].min) {
      return res.status(400).json({ error: "Zone lower bounds must increase" });
    }
  }

  try {
    await athleteZones.saveZones(req.user.id, sport, kind, clean, "manual");
    res.json({ success: true, sport, kind, zones: clean, maxHr, ftp });
  } catch (e) {
    console.error("Failed to save zones:", e);
    res.status(500).json({ error: "Failed to save training zones" });
  }
});

// Drop a sport-specific table and fall back to the default one.
router.delete("/api/user/zones/:sport", authenticateToken, async (req, res) => {
  if (req.params.sport === "default") {
    return res.status(400).json({ error: "The default table cannot be removed" });
  }
  await athleteZones.deleteZones(req.user.id, req.params.sport);
  res.json({ success: true });
});

// Rebuild a table from max HR / FTP, discarding manual edits.
router.post("/api/user/zones/reset", authenticateToken, async (req, res) => {
  const { sport = "default" } = req.body || {};
  try {
    const { maxHr, ftp } = await athleteZones.resolveZonesForUser(req.user.id, sport);
    const hr = zoneModel.buildHrZones(maxHr);
    const power = zoneModel.buildPowerZones(ftp);
    if (hr) await athleteZones.saveZones(req.user.id, sport, "hr", hr, "derived");
    if (power) await athleteZones.saveZones(req.user.id, sport, "power", power, "derived");
    res.json({ success: true, hrZones: hr, powerZones: power, maxHr, ftp });
  } catch (e) {
    console.error("Failed to reset training zones:", e);
    res.status(500).json({ error: "Failed to reset training zones" });
  }
});


router.post("/api/user/settings/account", authenticateToken, async (req, res) => {
  if (req.body.email === undefined) return res.status(400).json({ error: "No fields to update." });
  const cleanEmail = normalizeEmail(req.body.email) || null;
  if (cleanEmail && !isEmail(cleanEmail)) {
    return res.status(400).json({ error: "That doesn't look like an email address." });
  }
  try {
    if (cleanEmail && (await emailOwner(db, cleanEmail, req.user.id))) {
      return res.status(400).json({ error: "Email is already in use by another account." });
    }
    // Codes went to the old address, and the new one still has to be confirmed.
    await voidCodes(req.user.id);
    await dbRun(
      `UPDATE users
          SET email_unverified = CASE WHEN LOWER(TRIM(COALESCE(email, ''))) = ? THEN email_unverified ELSE 1 END,
              email = ?
        WHERE id = ?`,
      [cleanEmail || "", cleanEmail, req.user.id],
    );
    res.json({ success: true, message: "Account updated successfully" });
  } catch (err) {
    if (/UNIQUE constraint failed/.test(err.message)) {
      return res.status(400).json({ error: "Email is already in use by another account." });
    }
    console.error(`[Account] Changing the email of user ${req.user.id} failed:`, err.message);
    res.status(500).json({ error: "Failed to update account details." });
  }
});

// Confirming the address on the account with a code sent to it (ROO-45).
const EMAIL_CODE_PURPOSE = "verify_email";

router.post("/api/user/email/code", authenticateToken, userLimits.emailCode, async (req, res) => {
  try {
    const user = await dbGet(`SELECT id, username, email, email_unverified, language FROM users WHERE id = ?`, [req.user.id]);
    const toEmail = normalizeEmail(user && user.email);
    if (!isEmail(toEmail)) return res.status(400).json({ error: "That doesn't look like an email address." });
    if (!user.email_unverified) return res.json({ success: true, verified: true });
    await sendPasswordResetEmail({
      toEmail,
      username: user.username,
      resetCode: await issueCode(user.id, EMAIL_CODE_PURPOSE),
      language: req.headers["x-app-language"] || user.language,
      purpose: "verify",
    });
    res.json({ success: true, message: "Code sent." });
  } catch (e) {
    console.error(`[Account] Email code for user ${req.user.id} failed:`, e.message);
    res.status(500).json({ error: "Failed to send email. Please check your email configuration or try again later." });
  }
});

router.post("/api/user/email/confirm", authenticateToken, userLimits.emailConfirm, async (req, res) => {
  try {
    const result = await redeemCode(req.user.id, EMAIL_CODE_PURPOSE, req.body && req.body.code);
    if (result === "ok") {
      await dbRun(`UPDATE users SET email_unverified = 0 WHERE id = ?`, [req.user.id]);
      return res.json({ success: true });
    }
    res.status(400).json({
      error:
        result === "wrong"
          ? "Incorrect verification code."
          : result === "locked"
            ? "Too many failed attempts with this code. Please request a new code."
            : "Verification code has expired or is invalid. Please request a new code.",
    });
  } catch (e) {
    console.error(`[Account] Confirming the email of user ${req.user.id} failed:`, e.message);
    res.status(500).json({ error: "Database error." });
  }
});

router.post("/api/user/settings/coach", authenticateToken, (req, res) => {
  db.get(`SELECT * FROM users WHERE id = ?`, [req.user.id], async (err, row) => {
    if (err || !row) return res.status(500).json({ error: "Database error." });

    const reqTone = req.body.coachTone !== undefined ? req.body.coachTone : row.coach_tone;
    const reqName = req.body.coachName !== undefined ? req.body.coachName : row.coach_name;
    const reqContext = req.body.coachContext !== undefined ? req.body.coachContext : row.coach_context;
    // A "[Metrics: ...]" block in the text is moved to the metrics table (older app versions still send one).
    const athleteContext = req.body.athleteContext !== undefined
      ? await athleteFacts.cleanAthleteContext(req.user.id, req.body.athleteContext, "athlete").catch(() => req.body.athleteContext)
      : row.athlete_context;
    const gender = req.body.gender !== undefined ? req.body.gender : row.gender;
    const lastCycleStart = req.body.lastCycleStart !== undefined ? req.body.lastCycleStart : row.last_cycle_start;
    const availabilityStr = req.body.trainingAvailability !== undefined
      ? JSON.stringify(req.body.trainingAvailability)
      : row.training_availability;

    const targetEvent = req.body.targetEvent !== undefined ? req.body.targetEvent : req.body.target_event;
    const eventDate = req.body.eventDate !== undefined ? req.body.eventDate : req.body.event_date;
    const targetCtl = req.body.targetCtl !== undefined ? req.body.targetCtl : req.body.target_ctl;
    const reqGoalType = req.body.goalType !== undefined ? req.body.goalType : req.body.goal_type;
    const reqTargetMode = req.body.targetMode !== undefined ? req.body.targetMode : req.body.target_mode;
    const reqTargetValue = req.body.targetValue !== undefined ? req.body.targetValue : req.body.target_value;
    const reqTargetWeight = req.body.targetWeight !== undefined ? req.body.targetWeight : req.body.target_weight;
    const reqTargetVo2max = req.body.targetVo2max !== undefined ? req.body.targetVo2max : req.body.target_vo2max;
    const reqEventType = req.body.eventType !== undefined ? req.body.eventType : req.body.event_type;

    if (targetEvent !== undefined || eventDate !== undefined || reqGoalType !== undefined) {
      const finalGoalType = reqGoalType || 'race';
      const cleanEventName = (targetEvent && typeof targetEvent === 'string') ? targetEvent.trim() : '';
      const finalWeight = (reqTargetWeight !== undefined && reqTargetWeight !== null && reqTargetWeight !== '') ? parseFloat(reqTargetWeight) : null;
      const finalVo2 = (reqTargetVo2max !== undefined && reqTargetVo2max !== null && reqTargetVo2max !== '') ? parseFloat(reqTargetVo2max) : null;
      const hasRealGoal = Boolean(cleanEventName.length > 0 || (finalWeight && finalWeight > 0) || (finalVo2 && finalVo2 > 0));

      // A race moved close by: the rest of this week is planned again (services/raceMoveReplan.js).
      await require("../services/raceMoveReplan").goalsAboutToChange(req.user.id).catch(() => {});

      if (hasRealGoal) {
        const finalName = cleanEventName || (finalGoalType === 'physiological' ? 'Physiological Goal' : 'Target Goal');
        const finalDate = eventDate || '';
        const finalCtl = targetCtl ? parseFloat(targetCtl) : 70;
        const finalMode = reqTargetMode || (finalGoalType === 'physiological' ? 'weight' : 'finish');
        const finalValue = reqTargetValue || '';
        const resolvedEventType =
          finalGoalType === 'race'
            ? (seasonPlan.EVENT_TYPES[reqEventType] ? reqEventType : seasonPlan.detectEventType(finalName))
            : null;

        await new Promise((resolve) => {
          db.run(
            `DELETE FROM milestones WHERE user_id = ? AND is_main = 1`,
            [req.user.id],
            () => {
              db.run(
                `INSERT INTO milestones (user_id, name, date, target_ctl, is_main, goal_type, target_mode, target_value, target_weight, target_vo2max, event_type) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
                [req.user.id, finalName, finalDate, finalCtl, finalGoalType, finalMode, finalValue, finalWeight, finalVo2, resolvedEventType],
                () => {
                  require("../services/goals").afterGoalsChanged(req.user.id);
                  resolve();
                },
              );
            },
          );
        });
      } else {
        await new Promise((resolve) => {
          db.run(`DELETE FROM milestones WHERE user_id = ? AND is_main = 1`, [req.user.id], () => {
            require("../services/athleteFacts").syncGoalMilestones(req.user.id).catch(() => {});
            resolve();
          });
        });
      }
    }

    let finalTone = reqTone;
    let finalName = reqName;
    let finalContext = reqContext;

    // Check premium/admin status
    const isPremium = row.subscription_tier === 'admin' || row.subscription_tier === 'premium' || row.subscription_tier === 'rooka_plus';

    if (!isPremium && finalTone === 'custom') {
      // Revert to defaults if non-premium tries to set custom coach
      finalTone = "Empathetic but demanding elite endurance coach.";
      finalName = "Rooka";
      finalContext = "";
    }

    db.run(
      `UPDATE users SET coach_tone = ?, coach_name = ?, coach_context = ?, athlete_context = ?, gender = ?, last_cycle_start = ?, training_availability = ?, detail_level = ? WHERE id = ?`,
      [
        finalTone,
        finalName || "Spark",
        finalContext || "",
        athleteContext,
        gender || "Prefer not to say",
        lastCycleStart || null,
        availabilityStr,
        ['short', 'normal', 'deep'].includes(req.body.detailLevel) ? req.body.detailLevel : (row.detail_level || 'short'),
        req.user.id,
      ],
      function (err) {
        if (err)
          return res
            .status(500)
            .json({ error: "Failed to update coach settings." });
        res.json({ message: "Coach updated successfully!" });
      },
    );
  });
});

router.post("/api/user/settings/language", authenticateToken, (req, res) => {
  const { language } = req.body;
  if (!["en", "nl", "de", "es", "fr", "pt"].includes(language)) return res.status(400).json({ error: "Language required" });
  db.run(
    `UPDATE users SET language = ? WHERE id = ?`,
    [language, req.user.id],
    function (err) {
      if (err) return res.status(500).json({ error: "Failed to update language setting." });
      res.json({ success: true, language });
    }
  );
});

router.post('/api/track-spark-plus-click', authenticateToken, (req, res) => {
    db.run(
        `UPDATE users SET rooka_plus_clicks = COALESCE(rooka_plus_clicks, 0) + 1 WHERE id = ?`,
        [req.user.id],
        function(err) {
            if (err) return res.status(500).json({ error: 'Database error' });
            res.json({ success: true });
        }
    );
});

/**
 * "Export data" in the app: a GDPR request for a copy of the athlete's data. Records when, then
 * builds the export and emails it to rutger@rooka.io to forward to the athlete. A repeat tap
 * within a day doesn't email again. The app tells the athlete which address it will go to.
 */
const DATA_REQUEST_REPEAT_MS = 24 * 3600 * 1000;
router.post('/api/request-account-data', authenticateToken, (req, res) => {
    const userId = req.user.id;
    db.get(`SELECT id, username, email, email_unverified, language, data_requested_at FROM users WHERE id = ?`, [userId], (getErr, athlete) => {
        if (getErr || !athlete) return res.status(500).json({ error: 'Database error' });
        const last = athlete.data_requested_at ? Date.parse(athlete.data_requested_at) : NaN;
        const isRepeat = !isNaN(last) && Date.now() - last < DATA_REQUEST_REPEAT_MS;
        db.run(
            `UPDATE users SET data_request_clicks = COALESCE(data_request_clicks, 0) + 1${isRepeat ? '' : ', data_requested_at = ?'} WHERE id = ?`,
            isRepeat ? [userId] : [new Date().toISOString(), userId],
            function(err) {
                if (err) return res.status(500).json({ error: 'Database error' });
                res.json({ success: true, email: athlete.email || null, message: 'Account data request recorded.' });
                if (isRepeat) return;

                (async () => {
                    const { exportUserData } = require('../services/dataExport');
                    const { sendDataRequestEmail } = require('../services/emailService');
                    let result = null;
                    try {
                        result = await exportUserData(userId);
                    } catch (e) {
                        console.error(`[DataRequest] Export for user ${userId} failed:`, e.message);
                    }
                    try {
                        await sendDataRequestEmail({ athlete, ...(result || {}) });
                        console.log(`[DataRequest] User ${userId} asked for their data; export emailed to rutger@rooka.io.`);
                        // Sent: the copy on the server isn't needed any more (attached ones only).
                        if (result && result.sizeBytes <= 18 * 1024 * 1024) require('fs').rm(result.zipPath, { force: true }, () => {});
                    } catch (e) {
                        console.error(`[DataRequest] User ${userId} asked for their data, but the email failed (${e.message}).` +
                            (result ? ` The export is on the server: ${result.zipPath}` : ''));
                    }
                })();
            }
        );
    });
});

// Deleting the account needs the password or a code emailed to the account's address, not
// just a login token (ROO-46). Apple and Google accounts have a random password, so they use the code.
const DELETE_CODE_PURPOSE = "delete_account";

// "Log out on all devices": every token issued so far stops working, this phone's included.
router.post('/api/user/logout-all', authenticateToken, async (req, res) => {
    try {
        await revokeTokens(req.user.id);
        res.json({ success: true, message: "Logged out on all devices." });
    } catch (e) {
        console.error(`[Account] Logout everywhere for user ${req.user.id} failed:`, e.message);
        res.status(500).json({ error: "Database error." });
    }
});

router.post('/api/user/account/delete-code', authenticateToken, userLimits.deleteCode, (req, res) => {
    db.get(`SELECT id, username, email, language FROM users WHERE id = ?`, [req.user.id], async (err, user) => {
        if (err || !user) return res.status(404).json({ error: "User not found" });
        const toEmail = String(user.email || "").trim();
        if (!toEmail) {
            return res.status(400).json({ error: "This account has no email address. Confirm with your password." });
        }
        try {
            await sendPasswordResetEmail({
                toEmail,
                username: user.username,
                resetCode: await issueCode(user.id, DELETE_CODE_PURPOSE),
                language: req.headers["x-app-language"] || user.language,
                purpose: "delete",
            });
            res.json({ success: true, message: "Code sent." });
        } catch (e) {
            console.error(`[Account] Delete code for user ${user.id} failed:`, e.message);
            res.status(500).json({ error: "Failed to send email. Please check your email configuration or try again later." });
        }
    });
});

function dbRun(sql, params) {
    return new Promise((resolve, reject) => db.run(sql, params, function (err) { err ? reject(err) : resolve(this); }));
}

function dbGet(sql, params) {
    return new Promise((resolve, reject) => db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));
}

// True when `password` is the account's password, or `code` the latest unused delete code.
async function confirmsDeletion(user, password, code) {
    if (typeof password === "string" && password && user.password_hash) {
        if (await bcrypt.compare(password, user.password_hash)) return true;
    }
    const cleanCode = String(code || "").trim();
    if (!/^\d{6}$/.test(cleanCode)) return false;
    return (await redeemCode(user.id, DELETE_CODE_PURPOSE, cleanCode)) === "ok";
}

router.delete('/api/user/account', authenticateToken, userLimits.deleteAttempt, async (req, res) => {
    const userId = req.user.id;
    if (!userId) return res.status(400).json({ error: "Missing user ID" });
    const { password, code } = req.body || {};

    try {
        const user = await dbGet(`SELECT id, password_hash FROM users WHERE id = ?`, [userId]);
        if (!user) return res.status(404).json({ error: "User not found" });

        if (req.user.role === "admin") {
            return res.status(403).json({ error: "Admin accounts cannot be deleted directly." });
        }
        if (!password && !code) {
            return res.status(400).json({ error: "Confirm with your password or the code we emailed you.", code: "REAUTH_REQUIRED" });
        }
        if (!(await confirmsDeletion(user, password, code))) {
            return res.status(403).json({ error: "That password or code isn't right.", code: "REAUTH_FAILED" });
        }

        await eraseAccount(userId);
    } catch (e) {
        console.error(`[Account] Deleting user ${userId} failed:`, e.message);
        return res.status(500).json({ error: "Failed to delete account" });
    }
    res.json({ success: true, message: "Account deleted successfully." });
});

// Sync RevenueCat subscription entitlement status with the backend database.
// The app only asks for the sync; the upgrade happens when RevenueCat itself
// confirms the entitlement. Without REVENUECAT_SECRET_KEY nobody is upgraded here
// (the webhook still is) and the route only reports the current tier.
router.post("/api/user/sync-subscription", authenticateToken, async (req, res) => {
  const { hasActiveEntitlement, entitlementId } = req.body;
  const userId = req.user.id;

  const reportCurrentTier = () => {
    db.get(
      `SELECT subscription_tier FROM users WHERE id = ?`,
      [userId],
      (err, row) => {
        if (err || !row) return res.status(500).json({ error: "DB_ERROR" });
        const tier = row.subscription_tier || "free";
        if (tier === "free") {
          db.run(
            `UPDATE user_quests SET status = 'closed' WHERE user_id = ? AND status = 'active'`,
            [userId]
          );
        }
        return res.json({ success: true, tier });
      }
    );
  };

  const wantsUpgrade = hasActiveEntitlement && (entitlementId === revenuecat.ROOKA_ENTITLEMENT || !entitlementId);
  if (!wantsUpgrade) return reportCurrentTier();

  if (!revenuecat.isConfigured()) {
    console.warn(`[Subscription Sync] REVENUECAT_SECRET_KEY is not set; not upgrading user ${userId}.`);
    return reportCurrentTier();
  }

  let confirmed = false;
  try {
    confirmed = await revenuecat.hasActiveRookaEntitlement(userId);
  } catch (e) {
    console.error(`[Subscription Sync] RevenueCat lookup for user ${userId} failed:`, e.message);
    return reportCurrentTier();
  }
  if (!confirmed) {
    console.warn(`[Subscription Sync] User ${userId} claimed an entitlement RevenueCat does not confirm.`);
    return reportCurrentTier();
  }

  db.run(
    `UPDATE users SET subscription_tier = 'rooka_plus', daily_token_limit = MAX(COALESCE(daily_token_limit, 0), 50000) WHERE id = ? AND subscription_tier != 'admin'`,
    [userId],
    function (err) {
      if (err) {
        console.error("Error syncing subscription to rooka_plus:", err);
        return res.status(500).json({ error: "DB_ERROR" });
      }
      console.log(`[Subscription Sync] User ${userId} confirmed by RevenueCat and synced to rooka_plus.`);
      return res.json({ success: true, tier: "rooka_plus" });
    }
  );
});

// Recurring Trainings (Non-Rooka Activities) Endpoints
router.get("/api/user/recurring-trainings", authenticateToken, (req, res) => {
  db.all(
    `SELECT * FROM recurring_trainings 
     WHERE user_id = ? 
     ORDER BY CASE day_of_week 
       WHEN 'Mon' THEN 1 
       WHEN 'Tue' THEN 2 
       WHEN 'Wed' THEN 3 
       WHEN 'Thu' THEN 4 
       WHEN 'Fri' THEN 5 
       WHEN 'Sat' THEN 6 
       WHEN 'Sun' THEN 7 
       ELSE 8 
     END, start_time ASC`,
    [req.user.id],
    (err, rows) => {
      if (err) {
        console.error("Error fetching recurring trainings:", err);
        return res.status(500).json({ error: "DB_ERROR" });
      }
      res.json(rows || []);
    }
  );
});

router.post("/api/user/recurring-trainings", authenticateToken, (req, res) => {
  const { id, title, day_of_week, dayOfWeek, start_time, startTime, duration_minutes, durationMinutes, sport, intensity, is_active, isActive } = req.body;

  const finalTitle = (title || "").trim();
  const finalDay = day_of_week || dayOfWeek || "Mon";
  const finalStartTime = start_time !== undefined ? start_time : (startTime !== undefined ? startTime : "");
  const finalDuration = duration_minutes !== undefined ? parseInt(duration_minutes, 10) : (durationMinutes !== undefined ? parseInt(durationMinutes, 10) : 60);
  const finalSport = (sport || "Other").trim();
  const finalIntensity = (intensity || "moderate").trim();
  const finalIsActive = is_active !== undefined ? (is_active ? 1 : 0) : (isActive !== undefined ? (isActive ? 1 : 0) : 1);

  if (!finalTitle) {
    return res.status(400).json({ error: "Title is required" });
  }

  if (id) {
    db.run(
      `UPDATE recurring_trainings 
       SET title = ?, day_of_week = ?, start_time = ?, duration_minutes = ?, sport = ?, intensity = ?, is_active = ? 
       WHERE id = ? AND user_id = ?`,
      [finalTitle, finalDay, finalStartTime, finalDuration, finalSport, finalIntensity, finalIsActive, id, req.user.id],
      function (err) {
        if (err) {
          console.error("Error updating recurring training:", err);
          return res.status(500).json({ error: "DB_ERROR" });
        }
        res.json({ success: true, id, message: "Recurring training updated" });
      }
    );
  } else {
    db.run(
      `INSERT INTO recurring_trainings (user_id, title, day_of_week, start_time, duration_minutes, sport, intensity, is_active) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, finalTitle, finalDay, finalStartTime, finalDuration, finalSport, finalIntensity, finalIsActive],
      function (err) {
        if (err) {
          console.error("Error creating recurring training:", err);
          return res.status(500).json({ error: "DB_ERROR" });
        }
        res.json({ success: true, id: this.lastID, message: "Recurring training created" });
      }
    );
  }
});

router.delete("/api/user/recurring-trainings/:id", authenticateToken, (req, res) => {
  db.run(
    `DELETE FROM recurring_trainings WHERE id = ? AND user_id = ?`,
    [req.params.id, req.user.id],
    function (err) {
      if (err) {
        console.error("Error deleting recurring training:", err);
        return res.status(500).json({ error: "DB_ERROR" });
      }
      res.json({ success: true, message: "Recurring training deleted" });
    }
  );
});

module.exports = router;
