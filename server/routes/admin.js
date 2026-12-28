const express = require("express");
const { resolveCoachName } = require("../services/coachPersona");
const router = express.Router();
const db = require("../services/db");
const { authenticateToken } = require("../services/auth");
const { getUserLeaderboardString } = require("../services/utils");
const { generateWithFallback } = require("../services/ai");
const { sendSSEEvent } = require("../services/sse");
const { eraseAccount } = require("../services/accountDeletion");

// Admin access comes only from users.role = 'admin' (re-read from the database by
// authenticateToken). Grant it with scripts/grant-admin.js.
const adminAuthMiddleware = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (req.user.role !== "admin") {
    return res.status(403).json({ error: "Unauthorized: Admin access required" });
  }
  next();
};

router.use("/api/admin", authenticateToken, adminAuthMiddleware);

router.post("/api/admin/simulate-24h", authenticateToken, async (req, res) => {
  const user = req.user;
  console.log(`🤖 Simulating 24h inactivity for user ${user.id}...`);

  db.get(
    `SELECT coach_tone, coach_name FROM users WHERE id = ?`,
    [user.id],
    async (err, row) => {
      const lbString = await getUserLeaderboardString(user.id);
      const prompt = `The user has not logged any activities or sent any messages in over 24 hours. Write a short, proactive message checking in on them and asking how their training is going. Use the tone: ${row ? row.coach_tone : "Friendly and motivating"}. Keep it under 2 sentences. If applicable, playfully use their standing on the leaderboard to motivate them: ${lbString}`;
      try {
        const systemPrompt = `You are ${resolveCoachName(row)}, an elite endurance coach. Your tone is: ${row ? row.coach_tone : "Friendly and motivating"}. Act like a real human in a continuous text message thread.`;
        const aiReply = await generateWithFallback(prompt, systemPrompt);
        db.run(
          `INSERT INTO chat_history (user_id, role, content, mood) VALUES (?, 'coach', ?, 'curious')`,
          [user.id, aiReply],
          (err) => {
             if (err) { console.error(err); return; }
             sendSSEEvent(user.id, "unread_message", {
               message: aiReply,
               mood: "curious",
             });
          }
        );
        res.json({ success: true, message: "Trigger fired." });
      } catch (e) {
        console.error("Simulated AI generation failed:", e);
        res.status(500).json({ error: "Failed" });
      }
    },
  );
});

router.post("/api/admin/trigger-morning", authenticateToken, async (req, res) => {
  const { sendMorningMessage } = require("../services/utils");
  console.log(`🤖 Admin triggering morning message job...`);
  try {
    await sendMorningMessage();
    res.json({ success: true, message: "Morning message job triggered!" });
  } catch (e) {
    console.error("Admin trigger morning failed:", e);
    res.status(500).json({ error: "Failed" });
  }
});

router.get("/api/admin/usage", authenticateToken, (req, res) => {
  const query = `
        SELECT 
            u.id,
            u.username, 
            u.login_count, 
            u.chat_count,
            u.daily_token_usage,
            u.common_token_usage,
            u.daily_token_limit,
            u.rooka_start_date,
            u.created_at,
            u.subscription_tier,
            u.language,
            -- created_at is only back-filled at server start; rooka_start_date is set at sign-up.
            COALESCE(NULLIF(u.created_at, ''), u.rooka_start_date) as created_at,
            u.last_active_at,
            COALESCE(u.is_test_account, 0) as is_test_account,
            u.last_token_reset_date,
            u.timezone,
            MAX(COALESCE(u.rooka_plus_clicks, 0), (SELECT COUNT(*) FROM app_events e WHERE e.user_id = u.id AND e.name = 'paywall_shown')) as rooka_plus_clicks,
            u.data_request_clicks,
            u.data_requested_at,
            u.data_request_handled_at,
            u.token_bonus,
            u.token_bonus_until,
            CASE WHEN u.strava_refresh_token IS NOT NULL AND u.strava_refresh_token != '' THEN 1 ELSE 0 END as strava_connected,
            CASE WHEN EXISTS (SELECT 1 FROM garmin_tokens WHERE user_id = u.id) THEN 1 ELSE 0 END as garmin_connected,
            CASE WHEN EXISTS (SELECT 1 FROM suunto_tokens WHERE user_id = u.id) THEN 1 ELSE 0 END as suunto_connected,
            CASE WHEN EXISTS (SELECT 1 FROM trainerday_tokens WHERE user_id = u.id) THEN 1 ELSE 0 END as trainerday_connected,
            CASE WHEN EXISTS (SELECT 1 FROM wahoo_tokens WHERE user_id = u.id AND lost_at IS NULL) THEN 1 ELSE 0 END as wahoo_connected,
            CASE WHEN EXISTS (SELECT 1 FROM discount_redemptions dr WHERE dr.user_id = u.id AND dr.granted_until IS NOT NULL AND dr.grant_closed_at IS NULL)
                   AND NOT EXISTS (SELECT 1 FROM revenuecat_events re WHERE re.app_user_id = CAST(u.id AS TEXT) AND re.type IN ('INITIAL_PURCHASE', 'RENEWAL', 'UNCANCELLATION') AND COALESCE(re.store, '') != 'PROMOTIONAL' AND COALESCE(re.environment, 'PRODUCTION') = 'PRODUCTION')
                 THEN 1 ELSE 0 END as is_free_promo,
            CASE WHEN COALESCE(u.apple_health_connected, 0) = 1
                   OR EXISTS (SELECT 1 FROM activities WHERE user_id = u.id AND healthkit_workout_id IS NOT NULL)
                   OR EXISTS (SELECT 1 FROM biometrics WHERE user_id = u.id AND COALESCE(from_garmin, 0) = 0 AND (sleep_minutes > 0 OR hrv_sdnn > 0 OR steps > 0 OR resting_hr > 0 OR active_calories > 0 OR vo2_max > 0))
                 THEN 1 ELSE 0 END as apple_health_connected,
            CASE WHEN COALESCE(u.apple_watch_connected, 0) = 1
                   OR EXISTS (SELECT 1 FROM activities WHERE user_id = u.id AND (LOWER(name) LIKE '%apple watch%' OR LOWER(linked_activity_name) LIKE '%apple watch%'))
                   OR EXISTS (SELECT 1 FROM biometrics WHERE user_id = u.id AND COALESCE(from_garmin, 0) = 0 AND (hrv_sdnn > 0 OR sleep_deep_minutes > 0 OR sleep_rem_minutes > 0 OR sleep_core_minutes > 0))
                 THEN 1 ELSE 0 END as apple_watch_connected,
            -- Phone platform: from X-App-Platform header, push-notification registration (Platform.OS), or usage-analytics events (last 90 days).
            CASE WHEN u.app_platform = 'ios'
                   OR EXISTS (SELECT 1 FROM push_tokens WHERE user_id = u.id AND device_type = 'ios')
                   OR EXISTS (SELECT 1 FROM app_events WHERE user_id = u.id AND platform = 'ios')
                 THEN 1 ELSE 0 END as ios_device,
            CASE WHEN u.app_platform = 'android'
                   OR EXISTS (SELECT 1 FROM push_tokens WHERE user_id = u.id AND device_type = 'android')
                   OR EXISTS (SELECT 1 FROM app_events WHERE user_id = u.id AND platform = 'android')
                 THEN 1 ELSE 0 END as android_device,
            COALESCE(
                NULLIF(u.app_version, ''),
                (
                    SELECT CASE
                             WHEN e.update_id IS NOT NULL AND e.update_id != ''
                             THEN e.app_version || ' · ' || substr(e.update_id, 1, 7)
                             ELSE e.app_version
                           END
                      FROM app_events e
                     WHERE e.user_id = u.id
                       AND e.app_version IS NOT NULL
                       AND e.app_version != ''
                       AND e.app_version != '?'
                     ORDER BY e.id DESC
                     LIMIT 1
                )
            ) as app_version,
            (SELECT COUNT(*) FROM activities WHERE user_id = u.id) as activities_count
        FROM users u
        WHERE u.deleted_at IS NULL
        ORDER BY u.login_count DESC
    `;
  db.all(query, [], (err, rows) => {
    if (err) return res.status(500).json({ error: "Database error" });
    const { getEffectiveTokenLimit, activeTokenBonus } = require('../services/utils');
    const { localDateString } = require('../services/timezone');
    const now = new Date();
    const enrichedRows = rows.map(r => {
      // Each athlete's budget day is their own (users.timezone, ROO-10).
      if (r.last_token_reset_date !== localDateString(now, r.timezone)) {
        r.daily_token_usage = 0;
        r.common_token_usage = 0;
      }
      r.effective_limit = getEffectiveTokenLimit(r);
      r.active_bonus = activeTokenBonus(r);
      return r;
    });
    res.json(enrichedRows);
  });
});

router.get("/api/admin/token-stats", authenticateToken, (req, res) => {
  const { getAMSDateString } = require("../services/utils");
  const requestedDays = parseInt(req.query.days, 10);
  const numDays = [7, 30, 90].includes(requestedDays) ? requestedDays : 30;
  const todayStr = getAMSDateString();

  const dateList = [];
  const baseDate = new Date(`${todayStr}T12:00:00Z`);
  for (let i = numDays - 1; i >= 0; i--) {
    const d = new Date(baseDate.getTime() - i * 86400000);
    dateList.push(d.toISOString().slice(0, 10));
  }
  const startDate = dateList[0];

  db.all(
    `SELECT date, total_tokens, paid_tokens, free_tokens, cached_tokens,
            uncached_input_tokens, output_tokens, request_count, cache_hit_count
       FROM token_usage_daily
      WHERE date >= ? AND date <= ?
      ORDER BY date ASC`,
    [startDate, todayStr],
    (err, rows) => {
      if (err) return res.status(500).json({ error: "Database error" });

      db.get(
        `SELECT COALESCE(SUM(COALESCE(daily_token_usage, 0) + COALESCE(common_token_usage, 0)), 0) AS live_paid_today
           FROM users
          WHERE last_token_reset_date = ? AND deleted_at IS NULL`,
        [todayStr],
        (uErr, uRow) => {
          const livePaidToday = !uErr && uRow ? Number(uRow.live_paid_today) || 0 : 0;
          const byDate = new Map((rows || []).map((r) => [r.date, r]));

          const days = dateList.map((date) => {
            const r = byDate.get(date) || {};
            let paid = Number(r.paid_tokens) || 0;
            const free = Number(r.free_tokens) || 0;
            if (date === todayStr && livePaidToday > paid) {
              paid = livePaidToday;
            }
            const total = Math.max(Number(r.total_tokens) || 0, paid + free);
            return {
              date,
              total_tokens: total,
              paid_tokens: paid,
              free_tokens: free,
              cached_tokens: Number(r.cached_tokens) || 0,
              uncached_input_tokens: Number(r.uncached_input_tokens) || 0,
              output_tokens: Number(r.output_tokens) || 0,
              request_count: Number(r.request_count) || 0,
              cache_hit_count: Number(r.cache_hit_count) || 0,
            };
          });

          const todayEntry = days[days.length - 1] || {
            date: todayStr,
            total_tokens: 0,
            paid_tokens: 0,
            free_tokens: 0,
            cached_tokens: 0,
            request_count: 0,
            cache_hit_count: 0,
          };

          const totals = days.reduce(
            (acc, d) => {
              acc.total_tokens += d.total_tokens;
              acc.paid_tokens += d.paid_tokens;
              acc.free_tokens += d.free_tokens;
              acc.cached_tokens += d.cached_tokens;
              acc.request_count += d.request_count;
              acc.cache_hit_count += d.cache_hit_count;
              return acc;
            },
            {
              total_tokens: 0,
              paid_tokens: 0,
              free_tokens: 0,
              cached_tokens: 0,
              request_count: 0,
              cache_hit_count: 0,
            },
          );

          res.json({
            rangeDays: numDays,
            today: {
              ...todayEntry,
              savings_pct:
                todayEntry.total_tokens > 0
                  ? Math.round((todayEntry.free_tokens / todayEntry.total_tokens) * 1000) / 10
                  : 0,
            },
            totals: {
              ...totals,
              savings_pct:
                totals.total_tokens > 0
                  ? Math.round((totals.free_tokens / totals.total_tokens) * 1000) / 10
                  : 0,
            },
            days,
          });
        },
      );
    },
  );
});

// Extra coach tokens on top of the athlete's daily limit, for `days` days counting today
// (Amsterdam). Kept in token_bonus / token_bonus_until, apart from daily_token_limit, which
// the midnight reset and every subscription sync overwrite. A new grant replaces the old one;
// amount 0 removes it.
router.post("/api/admin/grant-tokens", authenticateToken, (req, res) => {
  const userId = Number(req.body?.userId);
  const amount = Math.round(Number(req.body?.amount));
  const days = Math.round(Number(req.body?.days));
  if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: "Missing userId" });
  if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) return res.status(400).json({ error: "Amount must be 0 to 1,000,000" });
  if (amount > 0 && (!Number.isFinite(days) || days < 1 || days > 365)) return res.status(400).json({ error: "Days must be 1 to 365" });

  const { getAMSDateString } = require("../services/utils");
  const today = getAMSDateString();
  const until = amount > 0 ? addDays(today, days - 1) : null;

  db.get(`SELECT username FROM users WHERE id = ? AND deleted_at IS NULL`, [userId], (err, user) => {
    if (err) return res.status(500).json({ error: "Database error" });
    if (!user) return res.status(404).json({ error: "User not found or deleted" });
    db.run(
      `UPDATE users SET token_bonus = ?, token_bonus_until = ? WHERE id = ?`,
      [amount, until, userId],
      (uErr) => {
        if (uErr) return res.status(500).json({ error: "Database error" });
        audit(req, amount > 0 ? "grant_tokens" : "remove_token_grant", user.username,
          amount > 0 ? `+${amount} tokens a day through ${until}` : "Grant removed");
        res.json({ success: true, token_bonus: amount, token_bonus_until: until });
      },
    );
  });
});

router.delete("/api/admin/delete-user/:targetUsername", authenticateToken, (req, res) => {
  const { targetUsername } = req.params;
  if (!targetUsername) return res.status(400).json({ error: "Missing username" });
  
  // Removed hardcoded admin deletion block to allow resetting accounts

  // A full erase, the same as the athlete's own "Delete account". Accounts that were
  // soft-deleted before this match on their renamed username, so they can be erased too.
  db.get(`SELECT id FROM users WHERE username = ?`, [targetUsername], async (err, user) => {
    if (err) return res.status(500).json({ error: "Database error" });
    if (!user) return res.status(404).json({ error: "User not found" });

    try {
      await eraseAccount(user.id);
    } catch (e) {
      return res.status(500).json({ error: "Failed to delete account" });
    }

    db.run(
      `INSERT INTO audit_logs (admin_username, action, target_username, details) VALUES (?, 'delete_user', ?, ?)`,
      [req.user.username, targetUsername, `Account erased (user id ${user.id})`]
    );

    res.json({ success: true, message: "Account deleted." });
  });
});

// Marks an account as a test account (or back). Test accounts stay usable but are left out
// of the admin charts and the usage statistics; the summaries are recomputed afterwards.
router.post("/api/admin/set-test-account", authenticateToken, (req, res) => {
    const userId = Number(req.body?.userId);
    if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: "Missing userId" });
    const isTest = req.body?.isTest ? 1 : 0;
    db.run(`UPDATE users SET is_test_account = ? WHERE id = ?`, [isTest, userId], function (err) {
        if (err) return res.status(500).json({ error: "Database error" });
        if (this.changes === 0) return res.status(404).json({ error: "User not found" });
        res.json({ success: true, userId, isTest: !!isTest });
        auditById(req, isTest ? "mark_test_account" : "unmark_test_account", userId, null);
        const usageAnalytics = require("../services/usageAnalytics");
        usageAnalytics.runRollup({ days: 2 }).catch((e) => console.error("[Usage] quick rollup after test-account change failed:", e));
        setTimeout(() => {
            usageAnalytics.runRollup().catch((e) => console.error("[Usage] full rollup after test-account change failed:", e));
        }, 250);
    });
});

router.post("/api/admin/set-tier", authenticateToken, (req, res) => {

    const { targetUsername, tier } = req.body;
    if (!targetUsername || !tier) return res.status(400).json({ error: "Missing parameters" });
    if (!['free', 'rooka_plus', 'premium', 'admin'].includes(tier)) {
        return res.status(400).json({ error: "Invalid tier" });
    }

    // Set tier, and automatically adjust daily_token_limit so it takes effect immediately
    let limit = 5000; // Free
    if (tier === 'rooka_plus') limit = 50000;
    else if (tier === 'premium') limit = 100000;
    else if (tier === 'admin') limit = 500000;

    db.get(`SELECT id, subscription_tier FROM users WHERE username = ?`, [targetUsername], (errUser, userRow) => {
        if (errUser || !userRow) return res.status(404).json({ error: "User not found" });

        const previousTier = userRow.subscription_tier || 'free';

        db.run(
            `UPDATE users SET subscription_tier = ?, daily_token_limit = ? WHERE username = ?`,
            [tier, limit, targetUsername],
            function (err) {
                if (err) return res.status(500).json({ error: "Database error" });
                if (this.changes === 0) return res.status(404).json({ error: "User not found" });
                audit(req, "set_tier", targetUsername, `${previousTier} → ${tier}`);

                // If upgraded from free to subscriber tier (and quests are enabled), assign first quest
                const { QUESTS_ENABLED } = require("../services/utils");
                if (QUESTS_ENABLED && previousTier === 'free' && tier !== 'free') {
                    db.run(`UPDATE user_quests SET status = 'closed' WHERE user_id = ? AND status = 'active'`, [userRow.id], () => {
                        const nowIso = new Date().toISOString().replace("T", " ").substring(0, 19);
                        db.run(
                            `INSERT INTO user_quests (user_id, description, target_metric, target_value, target_sport, is_accumulative, reward_points, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '+7 days'))`,
                            [userRow.id, "Log a single activity", "activity_count", 1, "Any", 0, 50, nowIso]
                        );
                    });
                }

                res.json({ success: true, message: `Set ${targetUsername} tier to ${tier}` });
            }
        );
    });
});

router.post("/api/admin/trigger-weekly-onboarding", authenticateToken, async (req, res) => {
  const { runWeeklyFeatureOnboardingJob } = require("../services/onboarding");
  console.log(`🤖 Admin triggering weekly onboarding job...`);
  try {
    await runWeeklyFeatureOnboardingJob();
    res.json({ success: true, message: "Weekly feature onboarding job triggered!" });
  } catch (e) {
    console.error("Admin trigger onboarding failed:", e);
    res.status(500).json({ error: "Failed to trigger onboarding job" });
  }
});

router.post("/api/admin/trigger-weekly-planning", authenticateToken, async (req, res) => {
  const { runWeeklyWorkoutPlanningJob } = require("../services/workoutPlanning");
  console.log(`🤖 Admin triggering weekly workout planning job (Common token budget)...`, req.body);
  try {
    const summary = await runWeeklyWorkoutPlanningJob(req.body || {});
    res.json({
      success: true,
      message: "Weekly workout planning job triggered successfully!",
      summary,
    });
  } catch (e) {
    console.error("Admin trigger weekly planning failed:", e);
    res.status(500).json({ error: "Failed to trigger weekly planning job" });
  }
});

// Plans the days after today again for one athlete, as when they move a race close by
// (services/raceMoveReplan.js). For a race that was moved before that existed.
router.post("/api/admin/replan-rest-of-week", authenticateToken, async (req, res) => {
  const userId = Number(req.body?.userId);
  if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: "userId required" });
  try {
    const result = await require("../services/raceMoveReplan").replanRestOfWeek(userId, []);
    res.json(result || { skipped: true });
  } catch (e) {
    console.error("Admin replan failed:", e);
    res.status(500).json({ error: e.message });
  }
});

router.post("/api/admin/repair-availability", authenticateToken, async (req, res) => {
  const { repairAvailabilityInMicroPlan } = require("../services/workoutPlanning");
  console.log(`🤖 Admin triggering availability repair on micro_plan...`, req.body);
  try {
    const result = await repairAvailabilityInMicroPlan(req.body.userId || null, req.body.fromDate || null);
    res.json({
      success: true,
      message: `Repaired ${result.repairedCount} rest day workout violation(s).`,
      ...result,
    });
  } catch (e) {
    console.error("Admin repair availability failed:", e);
    res.status(500).json({ error: "Failed to repair availability" });
  }
});

router.get("/api/admin/onboarding-status/:userId", authenticateToken, async (req, res) => {
  const { evaluateUserFeatureUsage, FEATURES_REGISTRY } = require("../services/onboarding");
  const userId = parseInt(req.params.userId, 10);
  if (isNaN(userId)) return res.status(400).json({ error: "Invalid userId" });

  await evaluateUserFeatureUsage(userId);

  db.all(
    `SELECT feature_key, status, introduced_at, first_used_at FROM user_feature_onboarding WHERE user_id = ?`,
    [userId],
    (err, rows) => {
      if (err) return res.status(500).json({ error: "Database error" });

      const statusMap = new Map();
      if (rows) {
        rows.forEach((r) => statusMap.set(r.feature_key, r));
      }

      const featureStatusList = FEATURES_REGISTRY.map((f) => {
        const record = statusMap.get(f.key);
        return {
          key: f.key,
          name: f.name,
          description: f.description,
          status: record ? record.status : "not_introduced",
          introduced_at: record ? record.introduced_at : null,
          first_used_at: record ? record.first_used_at : null
        };
      });

      res.json({ userId, features: featureStatusList });
    }
  );
});

/* ---------------------------------------------------------------------------
 * Discount codes
 *
 * The list is the admin's Discount page: every code with live counts of how
 * many athletes redeemed it, how many hold it right now, and how many of its
 * redeemers went on to start a paid subscription (from the RevenueCat webhook,
 * production only, free-access grants excluded). Counts are queried rather
 * than kept in a column so they cannot drift from the tables they come from.
 * ------------------------------------------------------------------------- */

const pricing = require("../services/pricing");

const DISCOUNT_COUNTS = `
           (SELECT COUNT(*) FROM discount_redemptions r WHERE r.code_id = c.id) AS redemption_count,
           (SELECT COUNT(*) FROM user_discounts u WHERE u.code_id = c.id) AS active_holders,
           (SELECT COUNT(DISTINCT r.user_id)
              FROM discount_redemptions r
              JOIN revenuecat_events e ON e.app_user_id = CAST(r.user_id AS TEXT)
             WHERE r.code_id = c.id
               AND e.type = 'INITIAL_PURCHASE'
               AND COALESCE(e.store, '') != 'PROMOTIONAL'
               AND COALESCE(e.environment, '') != 'SANDBOX'
               AND e.received_at >= r.first_redeemed_at) AS subscribed_count`;

const DISCOUNT_LIST_QUERY = `
    SELECT c.*, ${DISCOUNT_COUNTS}
      FROM discount_codes c
     ORDER BY c.active DESC, c.created_at DESC
`;

function serializeDiscount(row) {
  const cap = pricing.redemptionCap(row);
  return {
    id: row.id,
    code: row.code,
    description: row.description || null,
    discountType: row.discount_type,
    // Codes from before codes were tied to what the stores charge. They do
    // nothing any more; the page shows them so their counts stay visible.
    retired: pricing.isRetiredType(row.discount_type),
    durationMonths: row.duration_months != null ? Number(row.duration_months) : null,
    durationDays: row.duration_days != null ? Number(row.duration_days) : null,
    offeringId: row.offering_id || null,
    redemptionType: row.redemption_type,
    maxRedemptions: row.max_redemptions != null ? Number(row.max_redemptions) : null,
    validFrom: row.valid_from || null,
    validUntil: row.valid_until || null,
    active: !!row.active,
    createdBy: row.created_by || null,
    createdAt: row.created_at || null,
    redemptionCount: row.redemption_count || 0,
    activeHolders: row.active_holders || 0,
    subscribedCount: row.subscribed_count || 0,
    remainingUses: cap === Infinity ? null : Math.max(0, cap - (row.redemption_count || 0)),
  };
}

router.get("/api/admin/discounts", authenticateToken, (req, res) => {
  db.all(DISCOUNT_LIST_QUERY, [], (err, rows) => {
    if (err) {
      console.error("Failed to list discount codes:", err.message);
      return res.status(500).json({ error: "Database error" });
    }
    res.json({
      basePricing: pricing.BASE_PRICING,
      codes: (rows || []).map(serializeDiscount),
    });
  });
});

function respondWithSingleDiscount(res, id, extra = {}) {
  db.get(
    `SELECT c.*, ${DISCOUNT_COUNTS} FROM discount_codes c WHERE c.id = ?`,
    [id],
    (err, row) => {
      if (err || !row) {
        return res.status(500).json({ error: "Failed to load saved code" });
      }
      res.json({ success: true, code: serializeDiscount(row), ...extra });
    },
  );
}

router.post("/api/admin/discounts", authenticateToken, (req, res) => {
  const parsed = pricing.validateCodeDefinition(req.body || {});
  if (parsed.errors) return res.status(400).json({ error: parsed.errors.join(" ") });
  const v = parsed.value;

  db.run(
    `INSERT INTO discount_codes
       (code, description, discount_type, duration_months, duration_days, offering_id,
        redemption_type, max_redemptions, valid_from, valid_until, active, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      v.code, v.description, v.discountType, v.durationMonths, v.durationDays, v.offeringId,
      v.redemptionType, v.maxRedemptions, v.validFrom, v.validUntil, v.active, req.user.username,
    ],
    function (err) {
      if (err) {
        if (/UNIQUE/i.test(err.message)) {
          return res.status(409).json({ error: `Code ${v.code} already exists.` });
        }
        console.error("Failed to create discount code:", err.message);
        return res.status(500).json({ error: "Database error" });
      }
      db.run(
        `INSERT INTO audit_logs (admin_username, action, target_username, details) VALUES (?, 'discount_create', NULL, ?)`,
        [req.user.username, `Created code ${v.code} (${v.discountType})`],
      );
      respondWithSingleDiscount(res, this.lastID);
    },
  );
});

router.put("/api/admin/discounts/:id", authenticateToken, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });

  const parsed = pricing.validateCodeDefinition(req.body || {});
  if (parsed.errors) return res.status(400).json({ error: parsed.errors.join(" ") });
  const v = parsed.value;

  // The retired price columns are cleared so an edited code carries nothing
  // from its old type.
  db.run(
    `UPDATE discount_codes SET
        code = ?, description = ?, discount_type = ?, duration_months = ?, duration_days = ?,
        offering_id = ?, percent_off = NULL, fixed_monthly_price = NULL, fixed_yearly_price = NULL,
        redemption_type = ?, max_redemptions = ?, valid_from = ?, valid_until = ?, active = ?
      WHERE id = ?`,
    [
      v.code, v.description, v.discountType, v.durationMonths, v.durationDays, v.offeringId,
      v.redemptionType, v.maxRedemptions, v.validFrom, v.validUntil, v.active, id,
    ],
    function (err) {
      if (err) {
        if (/UNIQUE/i.test(err.message)) {
          return res.status(409).json({ error: `Code ${v.code} already exists.` });
        }
        console.error("Failed to update discount code:", err.message);
        return res.status(500).json({ error: "Database error" });
      }
      if (this.changes === 0) return res.status(404).json({ error: "Code not found" });
      db.run(
        `INSERT INTO audit_logs (admin_username, action, target_username, details) VALUES (?, 'discount_update', NULL, ?)`,
        [req.user.username, `Updated code ${v.code}`],
      );
      respondWithSingleDiscount(res, id);
    },
  );
});

// PATCH /api/admin/discounts/:id/active { active } — the list's on/off switch.
// Separate from PUT so a retired code can still be switched off without first
// being converted to a current type.
router.patch("/api/admin/discounts/:id/active", authenticateToken, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });
  const active = req.body && req.body.active ? 1 : 0;

  db.run(`UPDATE discount_codes SET active = ? WHERE id = ?`, [active, id], function (err) {
    if (err) {
      console.error("Failed to switch discount code:", err.message);
      return res.status(500).json({ error: "Database error" });
    }
    if (this.changes === 0) return res.status(404).json({ error: "Code not found" });
    db.run(
      `INSERT INTO audit_logs (admin_username, action, target_username, details) VALUES (?, 'discount_update', NULL, ?)`,
      [req.user.username, `Switched code ${id} ${active ? "on" : "off"}`],
    );
    respondWithSingleDiscount(res, id);
  });
});

/**
 * Deleting a code that athletes are already on would leave user_discounts
 * pointing at nothing, so a redeemed code is deactivated instead — it stops
 * working for everyone, including its current holders, and stays visible in the
 * list. Only never-redeemed codes are actually removed.
 */
router.delete("/api/admin/discounts/:id", authenticateToken, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: "Invalid id" });

  db.get(
    `SELECT c.code,
            (SELECT COUNT(*) FROM discount_redemptions r WHERE r.code_id = c.id) AS redemption_count
       FROM discount_codes c WHERE c.id = ?`,
    [id],
    (err, row) => {
      if (err) return res.status(500).json({ error: "Database error" });
      if (!row) return res.status(404).json({ error: "Code not found" });

      const finish = (action, message) => {
        db.run(
          `INSERT INTO audit_logs (admin_username, action, target_username, details) VALUES (?, ?, NULL, ?)`,
          [req.user.username, action, `${message} (${row.code})`],
        );
        res.json({ success: true, deleted: action === "discount_delete", message });
      };

      if (row.redemption_count > 0) {
        return db.run(
          `UPDATE discount_codes SET active = 0 WHERE id = ?`,
          [id],
          (deactErr) => {
            if (deactErr) return res.status(500).json({ error: "Database error" });
            finish(
              "discount_deactivate",
              `Code has ${row.redemption_count} redemption(s) — deactivated instead of deleted`,
            );
          },
        );
      }

      db.run(`DELETE FROM discount_codes WHERE id = ?`, [id], (delErr) => {
        if (delErr) return res.status(500).json({ error: "Database error" });
        finish("discount_delete", "Code deleted");
      });
    },
  );
});

// Snapshot & Database Backup Endpoints
const backupService = require("../services/backup");

router.get("/api/admin/snapshots", authenticateToken, (req, res) => {
  try {
    const snapshots = backupService.listSnapshots();
    res.json({ snapshots });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post("/api/admin/snapshots", authenticateToken, async (req, res) => {
  const { tag } = req.body;
  try {
    const result = await backupService.createSnapshot(tag || "admin_manual");
    db.run(
      `INSERT INTO audit_logs (admin_username, action, target_username, details) VALUES (?, 'create_snapshot', NULL, ?)`,
      [req.user.username, `Created snapshot: ${result.filename}`]
    );
    res.json({ success: true, snapshot: result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post("/api/admin/snapshots/restore", authenticateToken, async (req, res) => {
  const { filename } = req.body;
  if (!filename) return res.status(400).json({ error: "Missing filename parameter" });
  try {
    const result = await backupService.restoreSnapshot(filename);
    db.run(
      `INSERT INTO audit_logs (admin_username, action, target_username, details) VALUES (?, 'restore_snapshot', NULL, ?)`,
      [req.user.username, `Restored snapshot: ${filename}`]
    );
    res.json({ success: true, ...result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Live coaching: paste a LiveTrack link for a user to test without email, watch running sessions.
router.get("/api/admin/live-sessions", async (req, res) => {
  try {
    res.json(await require("../services/liveSessionWorker").listLiveSessions());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post("/api/admin/live-sessions", async (req, res) => {
  const userId = Number(req.body && req.body.userId);
  if (!userId) return res.status(400).json({ error: "userId is required" });
  try {
    const row = await require("../services/liveSessionWorker").startLiveSession({ userId, url: req.body.url, source: "admin" });
    res.json({ id: row.id, status: row.status });
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message });
  }
});

router.post("/api/admin/live-sessions/:id/stop", async (req, res) => {
  try {
    await require("../services/liveSessionWorker").stopLiveSession(Number(req.params.id));
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get("/api/admin/live-coach/address/:userId", async (req, res) => {
  try {
    const address = await require("./liveCoach").getInboxAddress(Number(req.params.userId));
    if (!address) return res.status(404).json({ error: "User not found" });
    res.json({ address });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- Helpers for the admin tools below ---------------------------------------------

const dbAll = (sql, params = []) =>
  new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));
const dbGet = (sql, params = []) =>
  new Promise((resolve, reject) => db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));
// For tables another module creates (revenuecat_events): a missing table reads as empty.
const dbAllOrEmpty = (sql, params = []) => dbAll(sql, params).catch(() => []);

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function audit(req, action, targetUsername, details) {
  db.run(
    `INSERT INTO audit_logs (admin_username, action, target_username, details) VALUES (?, ?, ?, ?)`,
    [req.user && req.user.username, action, targetUsername, details],
    () => {},
  );
}

function auditById(req, action, userId, details) {
  db.get(`SELECT username FROM users WHERE id = ?`, [userId], (err, row) => {
    audit(req, action, row ? row.username : `user ${userId}`, details);
  });
}

// Where each connection's data shows up, for "last data" in the user panel and the
// connection health list. TrainerDay only receives workouts, so its last push counts.
const CONNECTION_SOURCES = [
  {
    key: "strava", label: "Strava",
    connected: `u.strava_refresh_token IS NOT NULL AND u.strava_refresh_token != ''`,
    lastData: `(SELECT MAX(start_date) FROM activities WHERE user_id = u.id AND strava_activity_id IS NOT NULL)`,
  },
  {
    key: "garmin", label: "Garmin",
    connected: `EXISTS (SELECT 1 FROM garmin_tokens WHERE user_id = u.id)`,
    lastData: `(SELECT MAX(start_date) FROM activities WHERE user_id = u.id AND garmin_activity_id IS NOT NULL)`,
    since: `(SELECT connected_at FROM garmin_tokens WHERE user_id = u.id)`,
  },
  {
    key: "suunto", label: "Suunto",
    connected: `EXISTS (SELECT 1 FROM suunto_tokens WHERE user_id = u.id)`,
    lastData: `(SELECT MAX(start_date) FROM activities WHERE user_id = u.id AND suunto_workout_id IS NOT NULL)`,
  },
  {
    key: "wahoo", label: "Wahoo",
    connected: `EXISTS (SELECT 1 FROM wahoo_tokens WHERE user_id = u.id AND lost_at IS NULL)`,
    lastData: `(SELECT MAX(start_date) FROM activities WHERE user_id = u.id AND wahoo_workout_id IS NOT NULL)`,
    since: `(SELECT connected_at FROM wahoo_tokens WHERE user_id = u.id)`,
  },
  {
    key: "apple_health", label: "Apple Health",
    connected: `COALESCE(u.apple_health_connected, 0) = 1 OR EXISTS (SELECT 1 FROM activities WHERE user_id = u.id AND healthkit_workout_id IS NOT NULL)`,
    lastData: `(SELECT MAX(d) FROM (
                  SELECT MAX(start_date) AS d FROM activities WHERE user_id = u.id AND healthkit_workout_id IS NOT NULL
                  UNION ALL
                  SELECT MAX(date) FROM biometrics WHERE user_id = u.id AND COALESCE(from_garmin, 0) = 0))`,
  },
  {
    key: "trainerday", label: "TrainerDay",
    connected: `EXISTS (SELECT 1 FROM trainerday_tokens WHERE user_id = u.id)`,
    lastData: `(SELECT MAX(updated_at) FROM trainerday_events WHERE user_id = u.id)`,
  },
];

function connectionColumns() {
  return CONNECTION_SOURCES.map((c) =>
    `CASE WHEN ${c.connected} THEN 1 ELSE 0 END AS ${c.key}_connected,
     CASE WHEN ${c.connected} THEN ${c.lastData} END AS ${c.key}_last_data` +
    (c.since ? `, ${c.since} AS ${c.key}_since` : ""),
  ).join(",\n");
}

function connectionsFromRow(row) {
  return CONNECTION_SOURCES.filter((c) => row[`${c.key}_connected`]).map((c) => ({
    key: c.key,
    label: c.label,
    last_data: row[`${c.key}_last_data`] || null,
    since: row[`${c.key}_since`] || null,
  }));
}

// --- One athlete, everything the support panel shows ---------------------------------

router.get("/api/admin/user/:id/detail", authenticateToken, async (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: "Bad user id" });
  const { getEffectiveTokenLimit, baseTokenLimit, activeTokenBonus, getAMSDateString } = require("../services/utils");
  const today = getAMSDateString();
  const since = addDays(today, -89);

  try {
    const user = await dbGet(
      `SELECT u.id, u.username, u.email, u.language, u.subscription_tier, u.role,
              COALESCE(NULLIF(u.created_at, ''), u.rooka_start_date) AS created_at,
              u.rooka_start_date, u.last_active_at, u.login_count, u.chat_count,
              COALESCE(u.is_test_account, 0) AS is_test_account, COALESCE(u.ai_consent, 0) AS ai_consent,
              u.daily_token_usage, u.common_token_usage, u.daily_token_limit, u.last_token_reset_date,
              u.token_bonus, u.token_bonus_until, u.timezone,
              u.rooka_plus_clicks, u.data_request_clicks, u.data_requested_at, u.data_request_handled_at,
              u.onboarding_completed, u.deleted_at, u.app_platform, u.app_version,
              (SELECT COUNT(*) FROM activities WHERE user_id = u.id) AS activities_count,
              (SELECT MAX(start_date) FROM activities WHERE user_id = u.id) AS last_activity_at,
              ${connectionColumns()}
         FROM users u WHERE u.id = ?`,
      [userId],
    );
    if (!user) return res.status(404).json({ error: "User not found" });

    if (user.last_token_reset_date !== require("../services/timezone").localDateString(new Date(), user.timezone)) {
      user.daily_token_usage = 0;
      user.common_token_usage = 0;
    }
    user.effective_limit = getEffectiveTokenLimit(user);
    user.base_limit = baseTokenLimit(user);
    user.active_bonus = activeTokenBonus(user);
    const connections = connectionsFromRow(user);

    const [appDays, chatDays, tokenDays, devices, recentEvents, failures, subscription, auditRows, notes] = await Promise.all([
      dbAll(
        `SELECT day, COUNT(*) AS events, COUNT(DISTINCT session_id) AS sessions
           FROM app_events WHERE user_id = ? AND day >= ? GROUP BY day`,
        [userId, since],
      ),
      dbAll(
        `SELECT date(timestamp) AS day, COUNT(*) AS messages
           FROM chat_history WHERE user_id = ? AND role = 'user' AND date(timestamp) >= ? GROUP BY day`,
        [userId, since],
      ),
      dbAll(
        `SELECT date AS day, request_count, charged_tokens, uncached_input_tokens, cached_tokens, output_tokens
           FROM token_usage_user_daily WHERE user_id = ? AND date >= ?`,
        [userId, since],
      ),
      dbAll(
        `SELECT platform, MAX(app_version) AS app_version, MAX(created_at) AS last_seen
           FROM app_events WHERE user_id = ? AND platform IS NOT NULL GROUP BY platform`,
        [userId],
      ),
      dbAll(
        `SELECT name, props_json, platform, app_version, created_at
           FROM app_events WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 40`,
        [userId],
      ),
      dbAll(
        `SELECT json_extract(props_json, '$.service') AS service, COUNT(*) AS failures, MAX(created_at) AS last_failure
           FROM app_events WHERE user_id = ? AND name = 'integration_failed' GROUP BY service`,
        [userId],
      ),
      dbAllOrEmpty(
        `SELECT type, store, environment, product_id, period_type, presented_offering_id, received_at
           FROM revenuecat_events WHERE app_user_id = ? ORDER BY received_at DESC LIMIT 50`,
        [String(userId)],
      ),
      dbAll(
        `SELECT id, admin_username, action, details, timestamp
           FROM audit_logs WHERE target_username = ? ORDER BY id DESC LIMIT 100`,
        [user.username],
      ),
      dbAll(`SELECT id, admin_username, note, created_at FROM admin_notes WHERE user_id = ? ORDER BY id DESC`, [userId]),
    ]);

    // One row per day for the last 90 days, oldest first.
    const byDay = (rows) => new Map(rows.map((r) => [r.day, r]));
    const app = byDay(appDays), chats = byDay(chatDays), tokens = byDay(tokenDays);
    const days = [];
    for (let i = 89; i >= 0; i--) {
      const day = addDays(today, -i);
      const a = app.get(day) || {}, c = chats.get(day) || {}, t = tokens.get(day) || {};
      days.push({
        day,
        sessions: a.sessions || 0,
        events: a.events || 0,
        messages: c.messages || 0,
        requests: t.request_count || 0,
        charged_tokens: t.charged_tokens || 0,
        uncached_input_tokens: t.uncached_input_tokens || 0,
        cached_tokens: t.cached_tokens || 0,
        output_tokens: t.output_tokens || 0,
      });
    }

    if (user.app_platform && user.app_version) {
      const existingDevice = devices.find((d) => d.platform === user.app_platform);
      if (existingDevice) {
        existingDevice.app_version = user.app_version;
        if (user.last_active_at && (!existingDevice.last_seen || user.last_active_at > existingDevice.last_seen)) {
          existingDevice.last_seen = user.last_active_at;
        }
      } else {
        devices.push({
          platform: user.app_platform,
          app_version: user.app_version,
          last_seen: user.last_active_at || null,
        });
      }
    }

    res.json({ user, connections, days, devices, recentEvents, failures, subscription, audit: auditRows, notes, today });
  } catch (e) {
    console.error("[Admin] user detail failed:", e);
    res.status(500).json({ error: "Database error" });
  }
});

router.post("/api/admin/user/:id/notes", authenticateToken, (req, res) => {
  const userId = Number(req.params.id);
  const note = String(req.body?.note || "").trim();
  if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: "Bad user id" });
  if (!note) return res.status(400).json({ error: "Empty note" });
  if (note.length > 4000) return res.status(400).json({ error: "Note is too long (4000 characters at most)" });
  db.run(
    `INSERT INTO admin_notes (user_id, admin_username, note) VALUES (?, ?, ?)`,
    [userId, req.user.username, note],
    function (err) {
      if (err) return res.status(500).json({ error: "Database error" });
      res.json({ success: true, id: this.lastID });
    },
  );
});

router.delete("/api/admin/notes/:noteId", authenticateToken, (req, res) => {
  const noteId = Number(req.params.noteId);
  if (!Number.isInteger(noteId) || noteId <= 0) return res.status(400).json({ error: "Bad note id" });
  db.run(`DELETE FROM admin_notes WHERE id = ?`, [noteId], function (err) {
    if (err) return res.status(500).json({ error: "Database error" });
    if (this.changes === 0) return res.status(404).json({ error: "Note not found" });
    res.json({ success: true });
  });
});

// --- AI cost per athlete ---------------------------------------------------------------
// Token counts only; the page turns them into money with the prices the admin sets.

router.get("/api/admin/ai-cost", authenticateToken, async (req, res) => {
  const { getAMSDateString } = require("../services/utils");
  const requested = parseInt(req.query.days, 10);
  const days = [7, 30, 90].includes(requested) ? requested : 30;
  const today = getAMSDateString();
  const from = addDays(today, -(days - 1));
  try {
    // Per-athlete tracking began with this release; before that only the all-calls ledger exists,
    // so the "not tied to an athlete" share is only measured from the first tracked day.
    const tracking = await dbGet(`SELECT MIN(date) AS first_day FROM token_usage_user_daily`);
    const trackedFrom = tracking && tracking.first_day && tracking.first_day > from ? tracking.first_day : from;
    const [users, totals, daily] = await Promise.all([
      dbAll(
        `SELECT t.user_id, u.username, COALESCE(u.subscription_tier, 'free') AS subscription_tier,
                COALESCE(u.is_test_account, 0) AS is_test_account, u.deleted_at IS NOT NULL AS deleted,
                COUNT(*) AS active_days,
                SUM(t.request_count) AS requests, SUM(t.charged_tokens) AS charged_tokens,
                SUM(t.uncached_input_tokens) AS uncached_input_tokens, SUM(t.cached_tokens) AS cached_tokens,
                SUM(t.output_tokens) AS output_tokens
           FROM token_usage_user_daily t LEFT JOIN users u ON u.id = t.user_id
          WHERE t.date BETWEEN ? AND ?
          GROUP BY t.user_id`,
        [from, today],
      ),
      dbGet(
        `SELECT COALESCE(SUM(request_count), 0) AS requests, COALESCE(SUM(uncached_input_tokens), 0) AS uncached_input_tokens,
                COALESCE(SUM(cached_tokens), 0) AS cached_tokens, COALESCE(SUM(output_tokens), 0) AS output_tokens
           FROM token_usage_daily WHERE date BETWEEN ? AND ?`,
        [trackedFrom, today],
      ),
      dbAll(
        `SELECT t.date AS day, COALESCE(u.subscription_tier, 'free') AS tier,
                SUM(t.uncached_input_tokens) AS uncached_input_tokens, SUM(t.cached_tokens) AS cached_tokens,
                SUM(t.output_tokens) AS output_tokens
           FROM token_usage_user_daily t LEFT JOIN users u ON u.id = t.user_id
          WHERE t.date BETWEEN ? AND ? AND COALESCE(u.is_test_account, 0) = 0
          GROUP BY t.date, tier`,
        [from, today],
      ),
    ]);
    const tierCounts = await dbAll(
      `SELECT COALESCE(subscription_tier, 'free') AS tier, COUNT(*) AS users
         FROM users WHERE deleted_at IS NULL AND COALESCE(is_test_account, 0) = 0 GROUP BY tier`,
    );
    const paidRow = await dbGet(
      `SELECT COUNT(*) AS n
         FROM users u
        WHERE u.deleted_at IS NULL
          AND COALESCE(u.is_test_account, 0) = 0
          AND u.subscription_tier IN ('rooka_plus', 'premium')
          AND NOT (
            EXISTS (SELECT 1 FROM discount_redemptions dr WHERE dr.user_id = u.id AND dr.granted_until IS NOT NULL AND dr.grant_closed_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM revenuecat_events re WHERE re.app_user_id = CAST(u.id AS TEXT) AND re.type IN ('INITIAL_PURCHASE', 'RENEWAL', 'UNCANCELLATION') AND COALESCE(re.store, '') != 'PROMOTIONAL' AND COALESCE(re.environment, 'PRODUCTION') = 'PRODUCTION')
          )`,
    );
    res.json({
      days,
      from,
      to: today,
      trackedFrom,
      trackingSince: tracking && tracking.first_day,
      users,
      totals,
      daily,
      tierCounts,
      paidSubscriberCount: paidRow ? paidRow.n : undefined,
    });
  } catch (e) {
    console.error("[Admin] ai-cost failed:", e);
    res.status(500).json({ error: "Database error" });
  }
});

// --- Connection health -----------------------------------------------------------------

router.get("/api/admin/connection-health", authenticateToken, async (req, res) => {
  try {
    const rows = await dbAll(
      `SELECT u.id, u.username, COALESCE(u.is_test_account, 0) AS is_test_account, u.last_active_at,
              ${connectionColumns()}
         FROM users u WHERE u.deleted_at IS NULL`,
    );
    const failures = await dbAll(
      `SELECT user_id, json_extract(props_json, '$.service') AS service, COUNT(*) AS failures, MAX(created_at) AS last_failure
         FROM app_events WHERE name = 'integration_failed' AND user_id IS NOT NULL GROUP BY user_id, service`,
    );
    const failMap = new Map(failures.map((f) => [`${f.user_id}:${f.service}`, f]));
    const out = [];
    for (const row of rows) {
      for (const c of connectionsFromRow(row)) {
        const f = failMap.get(`${row.id}:${c.key}`);
        out.push({
          user_id: row.id, username: row.username, is_test_account: row.is_test_account, last_active_at: row.last_active_at,
          ...c, failures: f ? f.failures : 0, last_failure: f ? f.last_failure : null,
        });
      }
    }
    // Failed connect attempts by athletes who are not connected (yet).
    const connected = new Set(out.map((c) => `${c.user_id}:${c.key}`));
    const names = new Map(rows.map((r) => [r.id, r]));
    const unconnectedFailures = failures
      .filter((f) => !connected.has(`${f.user_id}:${f.service}`) && names.has(f.user_id))
      .map((f) => ({ ...f, username: names.get(f.user_id).username, is_test_account: names.get(f.user_id).is_test_account }));
    res.json({ connections: out, unconnectedFailures });
  } catch (e) {
    console.error("[Admin] connection-health failed:", e);
    res.status(500).json({ error: "Database error" });
  }
});

// --- Upgrade funnel: who saw the paywall, who bought -------------------------------------

router.get("/api/admin/upgrade-funnel", authenticateToken, async (req, res) => {
  try {
    const [paywall, purchases] = await Promise.all([
      dbAll(
        `SELECT user_id, COUNT(*) AS shown, MIN(created_at) AS first_shown
           FROM app_events WHERE name = 'paywall_shown' AND user_id IS NOT NULL GROUP BY user_id`,
      ),
      // A real sale: the first purchase, in production, not a free-access (PROMOTIONAL) grant.
      dbAllOrEmpty(
        `SELECT app_user_id, MIN(received_at) AS purchased_at, MAX(period_type) AS period_type
           FROM revenuecat_events
          WHERE type = 'INITIAL_PURCHASE' AND COALESCE(store, '') != 'PROMOTIONAL'
            AND COALESCE(environment, 'PRODUCTION') = 'PRODUCTION'
          GROUP BY app_user_id`,
      ),
    ]);
    res.json({ paywall, purchases });
  } catch (e) {
    console.error("[Admin] upgrade-funnel failed:", e);
    res.status(500).json({ error: "Database error" });
  }
});

// --- Data requests (GDPR: answer within a month) -----------------------------------------

router.get("/api/admin/data-requests", authenticateToken, async (req, res) => {
  try {
    const rows = await dbAll(
      `SELECT id, username, email, COALESCE(is_test_account, 0) AS is_test_account,
              data_request_clicks, data_requested_at, data_request_handled_at, deleted_at IS NOT NULL AS deleted
         FROM users
        WHERE data_requested_at IS NOT NULL OR COALESCE(data_request_clicks, 0) > 0
        ORDER BY data_requested_at DESC`,
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: "Database error" });
  }
});

router.post("/api/admin/data-request-handled", authenticateToken, (req, res) => {
  const userId = Number(req.body?.userId);
  if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: "Missing userId" });
  const handled = !!req.body?.handled;
  const at = handled ? new Date().toISOString() : null;
  db.run(`UPDATE users SET data_request_handled_at = ? WHERE id = ?`, [at, userId], function (err) {
    if (err) return res.status(500).json({ error: "Database error" });
    if (this.changes === 0) return res.status(404).json({ error: "User not found" });
    auditById(req, handled ? "data_request_handled" : "data_request_reopened", userId, null);
    res.json({ success: true, data_request_handled_at: at });
  });
});

// --- Needs Attention athlete triage (ROO-3) ----------------------------------------------

function parseAdminTimestamp(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const t = Date.parse(`${s}T00:00:00Z`);
    return Number.isFinite(t) ? t : null;
  }
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(" ", "T")}Z`;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

function datePrefixOf(value) {
  if (!value) return null;
  const m = String(value).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

const TRIAGE_CONNECTIONS = [
  ["strava_connected", "Strava"],
  ["garmin_connected", "Garmin"],
  ["suunto_connected", "Suunto"],
  ["trainerday_connected", "TrainerDay"],
  ["wahoo_connected", "Wahoo"],
  ["apple_health_connected", "Apple Health"],
  ["apple_watch_connected", "Apple Watch"],
];

/** Accounts that share an email address (possible until ROO-45): log in and reset can't tell them apart. */
function sharedEmails(userRows) {
  const byEmail = new Map();
  for (const u of userRows || []) {
    const email = String(u.email || "").trim().toLowerCase();
    if (!email || u.deleted_at) continue;
    byEmail.set(email, [...(byEmail.get(email) || []), u]);
  }
  return [...byEmail]
    .filter(([, users]) => users.length > 1)
    .map(([email, users]) => ({
      email,
      accounts: users.map((u) => ({
        id: Number(u.id),
        username: u.username,
        activities_count: Number(u.activities_count) || 0,
        last_active_at: u.last_active_at || null,
      })),
    }));
}

function computeNeedsAttention(userRows = [], outOfMessageEvents = [], options = {}) {
  const now = typeof options.now === "number" ? options.now : Date.now();
  const includeTest = !!options.includeTest;
  const HOUR_MS = 3600 * 1000;
  const DAY_MS = 86400 * 1000;
  const RECENT_OOM_WINDOW_MS = 14 * DAY_MS;

  const eligibleUsers = (userRows || []).filter((u) => {
    if (!u || u.deleted_at) return false;
    if (u.role === "admin" || u.subscription_tier === "admin") return false;
    if (!includeTest && Number(u.is_test_account) === 1) return false;
    return true;
  });

  const stuckSignups = [];
  const silentAthletes = [];
  const userById = new Map();

  for (const u of eligibleUsers) {
    userById.set(Number(u.id), u);
    const signupRaw = u.created_at || u.rooka_start_date || null;
    const signupMs = parseAdminTimestamp(signupRaw);
    const ageHours = signupMs !== null ? (now - signupMs) / HOUR_MS : null;

    const hasWatch = Boolean(u.garmin_connected || u.suunto_connected || u.wahoo_connected || u.apple_watch_connected);
    const connections = TRIAGE_CONNECTIONS.filter(([col]) => Number(u[col]) === 1).map(([, label]) => label);
    const activitiesCount = Number(u.activities_count) || 0;
    const chatCount = Number(u.chat_count) || 0;

    const baseInfo = {
      id: Number(u.id),
      username: u.username,
      email: u.email || null,
      subscription_tier: u.subscription_tier || "free",
      language: u.language || "en",
      is_test_account: Number(u.is_test_account) ? 1 : 0,
      app_platform: u.app_platform || (u.ios_device ? "ios" : u.android_device ? "android" : null),
      app_version: u.app_version || null,
      created_at: signupRaw,
      signup_age_hours: ageHours !== null ? Math.max(0, Math.floor(ageHours)) : null,
      signup_age_days: ageHours !== null ? Math.max(0, Math.floor(ageHours / 24)) : null,
      activities_count: activitiesCount,
      chat_count: chatCount,
      rooka_plus_clicks: Number(u.rooka_plus_clicks) || 0,
      has_watch: hasWatch,
      connections,
    };

    // 1. Stuck signups: >48h old with 0 watch connections OR 0 workouts logged
    if (ageHours !== null && ageHours >= 48 && (!hasWatch || activitiesCount === 0)) {
      const reason =
        !hasWatch && activitiesCount === 0
          ? "no_watch_no_workouts"
          : !hasWatch
            ? "no_watch"
            : "no_workouts";
      stuckSignups.push({
        ...baseInfo,
        last_active_at: u.last_active_at || null,
        reason,
      });
    }

    // 2. Silent active athletes: previously active (logged workout or sent coach chat), inactive in app >7d
    const previouslyActive = activitiesCount > 0 || chatCount > 0;
    if (previouslyActive) {
      const candidates = [
        { raw: u.last_active_at, ms: parseAdminTimestamp(u.last_active_at) },
        { raw: u.last_event_at, ms: parseAdminTimestamp(u.last_event_at) },
        { raw: u.last_chat_at, ms: parseAdminTimestamp(u.last_chat_at) },
      ].filter((c) => c.ms !== null);
      candidates.sort((a, b) => b.ms - a.ms);
      const latestSeen = candidates[0] || (signupMs !== null ? { raw: signupRaw, ms: signupMs } : null);
      if (latestSeen && now - latestSeen.ms > 7 * DAY_MS) {
        silentAthletes.push({
          ...baseInfo,
          last_active_at: latestSeen.raw,
          last_activity_at: u.last_activity_at || null,
          silent_days: Math.floor((now - latestSeen.ms) / DAY_MS),
        });
      }
    }
  }

  stuckSignups.sort((a, b) => (a.signup_age_hours ?? 1e9) - (b.signup_age_hours ?? 1e9) || a.id - b.id);
  silentAthletes.sort((a, b) => a.silent_days - b.silent_days || a.id - b.id);

  // 3. Free users hitting out_of_messages_shown on Day 2+ within the last 14 days
  const oomByUser = new Map();
  for (const ev of outOfMessageEvents || []) {
    const uid = Number(ev.user_id);
    const u = userById.get(uid);
    if (!u) continue;
    if ((u.subscription_tier || "free") !== "free") continue;

    const evMs = parseAdminTimestamp(ev.created_at) ?? parseAdminTimestamp(ev.day);
    if (evMs === null) continue;
    if (now - evMs > RECENT_OOM_WINDOW_MS || evMs > now + DAY_MS) continue;

    const signupRaw = u.created_at || u.rooka_start_date || null;
    const signupDay = datePrefixOf(u.rooka_start_date) || datePrefixOf(u.created_at);
    const evDay = datePrefixOf(ev.day) || datePrefixOf(ev.created_at);
    const signupMs = parseAdminTimestamp(signupRaw);

    let isDay2Plus = true;
    if (signupDay && evDay) {
      isDay2Plus = evDay > signupDay;
    } else if (signupMs !== null) {
      isDay2Plus = evMs - signupMs >= 24 * HOUR_MS;
    }
    if (!isDay2Plus) continue;

    const existing = oomByUser.get(uid);
    const dayNumber =
      signupDay && evDay
        ? Math.max(2, Math.round((Date.parse(`${evDay}T12:00:00Z`) - Date.parse(`${signupDay}T12:00:00Z`)) / DAY_MS) + 1)
        : signupMs !== null
          ? Math.max(2, Math.floor((evMs - signupMs) / DAY_MS) + 1)
          : null;

    if (!existing) {
      const connections = TRIAGE_CONNECTIONS.filter(([col]) => Number(u[col]) === 1).map(([, label]) => label);
      oomByUser.set(uid, {
        id: uid,
        username: u.username,
        email: u.email || null,
        subscription_tier: "free",
        language: u.language || "en",
        is_test_account: Number(u.is_test_account) ? 1 : 0,
        app_platform: u.app_platform || (u.ios_device ? "ios" : u.android_device ? "android" : null),
        app_version: u.app_version || null,
        created_at: signupRaw,
        activities_count: Number(u.activities_count) || 0,
        chat_count: Number(u.chat_count) || 0,
        rooka_plus_clicks: Number(u.rooka_plus_clicks) || 0,
        connections,
        hits: 1,
        last_hit_at: ev.created_at || ev.day,
        last_hit_ms: evMs,
        day_number: dayNumber,
      });
    } else {
      existing.hits += 1;
      if (evMs > existing.last_hit_ms) {
        existing.last_hit_ms = evMs;
        existing.last_hit_at = ev.created_at || ev.day;
        existing.day_number = dayNumber;
      }
    }
  }

  const outOfMessages = Array.from(oomByUser.values())
    .sort((a, b) => b.last_hit_ms - a.last_hit_ms || b.hits - a.hits || a.id - b.id)
    .map(({ last_hit_ms, ...rest }) => rest);

  const uniqueIds = new Set([
    ...stuckSignups.map((x) => x.id),
    ...silentAthletes.map((x) => x.id),
    ...outOfMessages.map((x) => x.id),
  ]);

  return {
    counts: {
      stuckSignups: stuckSignups.length,
      silentAthletes: silentAthletes.length,
      outOfMessages: outOfMessages.length,
      uniqueAthletes: uniqueIds.size,
    },
    stuckSignups,
    silentAthletes,
    outOfMessages,
  };
}

router.get("/api/admin/needs-attention", authenticateToken, async (req, res) => {
  const includeTest = req.query.includeTest === "1" || req.query.includeTest === "true";
  try {
    const [users, oomEvents] = await Promise.all([
      dbAll(
        `SELECT u.id, u.username, u.email, u.role, u.subscription_tier, u.language,
                u.rooka_start_date, COALESCE(NULLIF(u.created_at, ''), u.rooka_start_date) AS created_at,
                u.last_active_at, u.chat_count, COALESCE(u.is_test_account, 0) AS is_test_account,
                u.app_platform, u.app_version,
                MAX(COALESCE(u.rooka_plus_clicks, 0), (SELECT COUNT(*) FROM app_events e WHERE e.user_id = u.id AND e.name = 'paywall_shown')) AS rooka_plus_clicks,
                (SELECT COUNT(*) FROM activities WHERE user_id = u.id) AS activities_count,
                (SELECT MAX(start_date) FROM activities WHERE user_id = u.id) AS last_activity_at,
                (SELECT MAX(created_at) FROM app_events WHERE user_id = u.id) AS last_event_at,
                (SELECT MAX(timestamp) FROM chat_history WHERE user_id = u.id AND role = 'user') AS last_chat_at,
                CASE WHEN u.strava_refresh_token IS NOT NULL AND u.strava_refresh_token != '' THEN 1 ELSE 0 END AS strava_connected,
                CASE WHEN EXISTS (SELECT 1 FROM garmin_tokens WHERE user_id = u.id) THEN 1 ELSE 0 END AS garmin_connected,
                CASE WHEN EXISTS (SELECT 1 FROM suunto_tokens WHERE user_id = u.id) THEN 1 ELSE 0 END AS suunto_connected,
                CASE WHEN EXISTS (SELECT 1 FROM trainerday_tokens WHERE user_id = u.id) THEN 1 ELSE 0 END AS trainerday_connected,
                CASE WHEN EXISTS (SELECT 1 FROM wahoo_tokens WHERE user_id = u.id AND lost_at IS NULL) THEN 1 ELSE 0 END AS wahoo_connected,
                CASE WHEN COALESCE(u.apple_health_connected, 0) = 1
                       OR EXISTS (SELECT 1 FROM activities WHERE user_id = u.id AND healthkit_workout_id IS NOT NULL)
                       OR EXISTS (SELECT 1 FROM biometrics WHERE user_id = u.id AND COALESCE(from_garmin, 0) = 0 AND (sleep_minutes > 0 OR hrv_sdnn > 0 OR steps > 0 OR resting_hr > 0 OR active_calories > 0 OR vo2_max > 0))
                     THEN 1 ELSE 0 END AS apple_health_connected,
                CASE WHEN COALESCE(u.apple_watch_connected, 0) = 1
                       OR EXISTS (SELECT 1 FROM activities WHERE user_id = u.id AND (LOWER(name) LIKE '%apple watch%' OR LOWER(linked_activity_name) LIKE '%apple watch%'))
                       OR EXISTS (SELECT 1 FROM biometrics WHERE user_id = u.id AND COALESCE(from_garmin, 0) = 0 AND (hrv_sdnn > 0 OR sleep_deep_minutes > 0 OR sleep_rem_minutes > 0 OR sleep_core_minutes > 0))
                     THEN 1 ELSE 0 END AS apple_watch_connected,
                CASE WHEN u.app_platform = 'ios'
                       OR EXISTS (SELECT 1 FROM push_tokens WHERE user_id = u.id AND device_type = 'ios')
                       OR EXISTS (SELECT 1 FROM app_events WHERE user_id = u.id AND platform = 'ios')
                     THEN 1 ELSE 0 END AS ios_device,
                CASE WHEN u.app_platform = 'android'
                       OR EXISTS (SELECT 1 FROM push_tokens WHERE user_id = u.id AND device_type = 'android')
                       OR EXISTS (SELECT 1 FROM app_events WHERE user_id = u.id AND platform = 'android')
                     THEN 1 ELSE 0 END AS android_device
           FROM users u
          WHERE u.deleted_at IS NULL`,
      ),
      dbAll(
        `SELECT user_id, day, created_at
           FROM app_events
          WHERE name = 'out_of_messages_shown'
            AND user_id IS NOT NULL
            AND created_at >= datetime('now', '-15 days')
          ORDER BY created_at DESC`,
      ),
    ]);
    res.json({ ...computeNeedsAttention(users, oomEvents, { includeTest }), sharedEmails: sharedEmails(users) });
  } catch (e) {
    console.error("[Admin] needs-attention failed:", e);
    res.status(500).json({ error: "Database error" });
  }
});

// --- Waitlist leads & attribution (ROO-6) -----------------------------------------------

router.get("/api/admin/waitlist", authenticateToken, async (req, res) => {
  try {
    const rawRows = await dbAll(
      `SELECT w.id, w.email, w.notes, w.created_at,
              u.id AS converted_user_id,
              u.username AS converted_username,
              u.subscription_tier AS converted_tier,
              COALESCE(NULLIF(u.created_at, ''), u.rooka_start_date) AS converted_at,
              COALESCE(u.is_test_account, 0) AS converted_is_test
         FROM waitlist w
         LEFT JOIN users u
           ON u.deleted_at IS NULL
          AND u.email IS NOT NULL
          AND LOWER(TRIM(u.email)) = LOWER(TRIM(w.email))
        ORDER BY w.created_at DESC, w.id DESC, COALESCE(u.is_test_account, 0) ASC, u.id ASC`,
    );

    const seenIds = new Set();
    const leads = [];
    let converted = 0;
    let convertedPaid = 0;

    for (const r of rawRows) {
      if (seenIds.has(r.id)) continue;
      seenIds.add(r.id);

      const hasRealConversion = Boolean(r.converted_user_id && !Number(r.converted_is_test));
      if (hasRealConversion) {
        converted += 1;
        if (["rooka_plus", "premium"].includes(r.converted_tier)) {
          convertedPaid += 1;
        }
      }

      leads.push({
        id: r.id,
        email: r.email,
        notes: r.notes || "",
        created_at: r.created_at || null,
        converted_user_id: r.converted_user_id || null,
        converted_username: r.converted_username || null,
        converted_tier: r.converted_tier || null,
        converted_at: r.converted_at || null,
        converted_is_test: Number(r.converted_is_test) ? 1 : 0,
      });
    }

    res.json({
      counts: {
        total: leads.length,
        converted,
        convertedPaid,
      },
      leads,
    });
  } catch (e) {
    console.error("[Admin] waitlist fetch failed:", e);
    res.status(500).json({ error: "Database error" });
  }
});

// --- Audit log ---------------------------------------------------------------------------

router.get("/api/admin/audit-log", authenticateToken, async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 300, 1), 2000);
  try {
    const rows = await dbAll(
      `SELECT id, admin_username, action, target_username, details, timestamp FROM audit_logs ORDER BY timestamp DESC, id DESC LIMIT ?`,
      [limit],
    );
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: "Database error" });
  }
});

router.computeNeedsAttention = computeNeedsAttention;
module.exports = router;
