const express = require('express');
// Loaded up front: it also adds users.detail_level, which these prompts read.
const coachingTopics = require("../services/coachingTopics");
const { resolveCoachName, PLAIN_LANGUAGE_RULE } = require("../services/coachPersona");
const router = express.Router();
const db = require('../services/db');
const { readStravaJson } = require('../services/stravaJson');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { authenticateToken } = require('../services/auth');
const { requireAiConsent } = require("../services/aiConsent");
const { sseClients, sendSSEEvent } = require('../services/sse');
const { generateWithFallback } = require('../services/ai');
const { encrypt, decrypt } = require('../services/crypto');
const { sendPushToUser } = require('../services/pushNotificationService');
const { getUserGoalPromptContext } = require('../services/goalPromptContext');
const { formatHrZonesForPrompt, formatPaceZonesForPrompt } = require('../services/athleteZones');
const constraintsService = require('../services/athleteConstraints');
const i18n = require('../services/i18n');
const {
  matchGarminExercise,
  getAMSDateString,
  getAMSWeekday,
  getUserGamificationContext,
  getUserLeaderboardString,
  getWeatherContext,
  getUserMacroPhase,
  generatePublicProfile,
  processTokenRefresh,
  getStravaTokenForUser,
  getRookaLevelInfo,
  calculateRookaScore,
  calculateRookaScoreZoned,
  mapStravaSportToRooka,
  formatStepsForStrava,
  extractStravaPolyline,
  stravaLapsJson,
  stravaBestEfforts,
  tagStravaActivity,
  getStravaActivity,
  triggerBackgroundSummary,
  updateUserRookaAndCheckLevel,
  triggerLevelUpCoachPrompt,
  generateQuestForUser,
  evaluateQuestsAgainstActivity,
  normalizeShareSettings,
  readStoredShareSettings,
  canAccessQuests,
  canEditWorkouts,
  getEffectiveTokenLimit,
  STRAVA_SHARE_SPORTS,
  STRAVA_SHARE_FLAGS
} = require('../services/utils');
const { userLimits } = require('../services/rateLimit');
const muscleLoad = require('../services/muscleLoad');
const { garminAttribution } = require('../services/garminIngest');
const { wahooAttribution } = require('../services/wahooIngest');
const { stravaIdSql, othersMaySeeSql, stravaUrl } = require('../services/stravaData');
const { stravaEnabled } = require('../services/stravaRemoval');
const { reconcilePendingBenchmarks } = require('../services/benchmarks');
const { STRENGTH_RULE, STRENGTH_EXAMPLE_STEPS, STRENGTH_EXAMPLE_DETAILS } = require('../services/strengthTraining');
const { SWIM_STEP_RULE } = require('../services/swimTerms');

router.get("/api/micro-plan", authenticateToken, (req, res) => {
  db.all(
    `SELECT rowid AS _rowid, * FROM micro_plan WHERE user_id = ? ORDER BY date ASC`,
    [req.user.id],
    (err, rows) => {
      const safeRows = (rows || []).map((r, idx) => {
        const { _rowid, ...rest } = r;
        const validId =
          rest.id !== null &&
          rest.id !== undefined &&
          rest.id !== "" &&
          rest.id !== "null" &&
          rest.id !== "undefined"
            ? rest.id
            : _rowid !== null && _rowid !== undefined
            ? _rowid
            : `${req.user.id}-${rest.date || "date"}-${rest.sport || "sport"}-${idx}`;
        return { ...rest, id: validId };
      });
      res.json(safeRows);
    },
  );
});

// --- BENCHMARK ASSESSMENTS ENDPOINTS ---
router.get("/api/benchmarks", authenticateToken, async (req, res) => {
  await reconcilePendingBenchmarks(req.user.id).catch((e) => console.warn("[Benchmarks] reconcile failed:", e.message));
  db.all(
    `SELECT * FROM benchmark_tests WHERE user_id = ? ORDER BY created_at DESC`,
    [req.user.id],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ error: "Failed to fetch benchmark tests" });
      }
      res.json(rows || []);
    }
  );
});

router.post("/api/benchmarks", authenticateToken, (req, res) => {
  const { sport_type, test_name, metrics_json, coach_notes, completed_at } = req.body;
  if (!sport_type || !test_name) {
    return res.status(400).json({ error: "sport_type and test_name are required" });
  }

  const completedDate = completed_at || new Date().toISOString();
  db.run(
    `INSERT INTO benchmark_tests (user_id, sport_type, test_name, metrics_json, coach_notes, completed_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      req.user.id,
      sport_type,
      test_name,
      typeof metrics_json === 'object' ? JSON.stringify(metrics_json) : (metrics_json || '{}'),
      coach_notes || '',
      completedDate
    ],
    function (err) {
      if (err) {
        return res.status(500).json({ error: "Failed to record benchmark test" });
      }
      res.json({ success: true, id: this.lastID });
    }
  );
});

router.put("/api/benchmarks/:id", authenticateToken, (req, res) => {
  const { id } = req.params;
  const { sport_type, test_name, metrics_json, coach_notes, completed_at } = req.body;

  db.run(
    `UPDATE benchmark_tests 
     SET sport_type = COALESCE(?, sport_type),
         test_name = COALESCE(?, test_name),
         metrics_json = COALESCE(?, metrics_json),
         coach_notes = COALESCE(?, coach_notes),
         completed_at = COALESCE(?, completed_at)
     WHERE id = ? AND user_id = ?`,
    [
      sport_type || null,
      test_name || null,
      metrics_json !== undefined ? (typeof metrics_json === 'object' ? JSON.stringify(metrics_json) : metrics_json) : null,
      coach_notes !== undefined ? coach_notes : null,
      completed_at || null,
      id,
      req.user.id
    ],
    function (err) {
      if (err) {
        return res.status(500).json({ error: "Failed to update benchmark test" });
      }
      if (this.changes === 0) {
        return res.status(404).json({ error: "Benchmark test not found or unauthorized" });
      }
      res.json({ success: true, message: "Benchmark test updated" });
    }
  );
});

router.delete("/api/benchmarks/:id", authenticateToken, (req, res) => {
  const { id } = req.params;
  db.run(
    `DELETE FROM benchmark_tests WHERE id = ? AND user_id = ?`,
    [id, req.user.id],
    function (err) {
      if (err) {
        return res.status(500).json({ error: "Failed to delete benchmark test" });
      }
      if (this.changes === 0) {
        return res.status(404).json({ error: "Benchmark test not found or unauthorized" });
      }
      res.json({ success: true, message: "Benchmark test deleted" });
    }
  );
});

router.get("/api/user/metrics", authenticateToken, (req, res) => {
  db.all(
    `SELECT id, metric, value FROM athlete_metrics WHERE user_id = ? ORDER BY metric ASC`,
    [req.user.id],
    (err, rows) => {
      if (err)
        return res.status(500).json({ error: "Failed to load metrics." });
      res.json(rows || []);
    },
  );
});

router.post("/api/user/metrics", authenticateToken, (req, res) => {
  const { metrics } = req.body;
  if (!metrics || !Array.isArray(metrics)) {
    return res.status(400).json({ error: "Invalid metrics array format." });
  }

  db.serialize(() => {
    // We will just clear all custom metrics and re-insert what the user passed, or update them.
    // But some might have been auto-added by the AI, and we MUST preserve system metrics like strava_opt_out_activities and strava_share_settings.
    db.run(
      `DELETE FROM athlete_metrics WHERE user_id = ? AND metric NOT IN ('strava_opt_out_activities', 'strava_share_settings')`,
      [req.user.id],
    );
    const stmt = db.prepare(
      `INSERT INTO athlete_metrics (user_id, metric, value) VALUES (?, ?, ?)`,
    );
    metrics.forEach((m) => {
      if (
        m.metric !== "strava_opt_out_activities" &&
        m.metric !== "strava_share_settings"
      ) {
        stmt.run(req.user.id, m.metric, m.value);
      }
    });
    stmt.finalize();
    res.json({ message: "Metrics updated successfully!" });
  });
});

router.get("/api/user/activities/types", authenticateToken, (req, res) => {
  db.all(
    `SELECT DISTINCT sport_type FROM activities WHERE user_id = ? ORDER BY sport_type ASC`,
    [req.user.id],
    (err, rows) => {
      if (err)
        return res
          .status(500)
          .json({ error: "Failed to load activity types." });
      res.json(rows.map((r) => r.sport_type));
    },
  );
});

router.post("/api/user/strava-opt-out", authenticateToken, (req, res) => {
  const { optOutActivities } = req.body;
  if (!Array.isArray(optOutActivities)) {
    return res.status(400).json({ error: "optOutActivities must be an array" });
  }
  const val = JSON.stringify(optOutActivities);

  db.run(
    `INSERT INTO athlete_metrics (user_id, metric, value) VALUES (?, 'strava_opt_out_activities', ?) 
            ON CONFLICT(user_id, metric) DO UPDATE SET value=excluded.value`,
    [req.user.id, val],
    (err) => {
      if (err)
        return res.status(500).json({ error: "Failed to update preferences." });
      res.json({ success: true });
    },
  );
});

// What the app shows on the Connections tab. Everything is off until the athlete
// turns it on. `linkIsOptional` is always true now: app builds from before
// 21 Dec 2026 lock the rooka.io toggle on for free accounts without it.
router.get("/api/user/strava-share-settings", authenticateToken, (req, res) => {
  db.get(
    `SELECT subscription_tier FROM users WHERE id = ?`,
    [req.user.id],
    (tierErr, userRow) => {
      db.get(
        `SELECT value FROM athlete_metrics WHERE user_id = ? AND metric = 'strava_share_settings'`,
        [req.user.id],
        (err, row) => {
          const stored = readStoredShareSettings(row && row.value, userRow && userRow.subscription_tier);
          const shareSettings = {};
          for (const sport of STRAVA_SHARE_SPORTS) {
            shareSettings[sport] = normalizeShareSettings(stored[sport]);
          }

          res.json({ shareSettings, linkIsOptional: true });
        },
      );
    },
  );
});

router.post("/api/user/strava-share-settings", authenticateToken, (req, res) => {
  const { shareSettings } = req.body;
  if (!shareSettings || typeof shareSettings !== "object" || Array.isArray(shareSettings)) {
    return res.status(400).json({ error: "shareSettings must be an object" });
  }

  db.get(
    `SELECT subscription_tier FROM users WHERE id = ?`,
    [req.user.id],
    (tierErr, userRow) => {
      // Store only sports and flags we recognise, as real booleans. The value
      // goes straight back out to Strava captions, so it is not a free-form
      // blob to be written back verbatim.
      const clean = {};
      for (const sport of STRAVA_SHARE_SPORTS) {
        const incoming = shareSettings[sport];
        if (!incoming || typeof incoming !== "object") continue;

        const entry = {};
        for (const flag of STRAVA_SHARE_FLAGS) {
          if (flag in incoming) entry[flag] = !!incoming[flag];
        }
        if (Object.keys(entry).length > 0) clean[sport] = entry;
      }

      if (Object.keys(clean).length === 0) {
        return res
          .status(400)
          .json({ error: "No recognised sport settings in payload." });
      }

      // Merge over what is stored rather than replacing it: app builds from
      // before the "Other" tab only send four sports, and a save from one of
      // them must not reset what the athlete chose for "Other".
      db.get(
        `SELECT value FROM athlete_metrics WHERE user_id = ? AND metric = 'strava_share_settings'`,
        [req.user.id],
        (readErr, row) => {
          const stored = readStoredShareSettings(row && row.value, userRow && userRow.subscription_tier);
          const merged = {};
          for (const sport of STRAVA_SHARE_SPORTS) {
            const entry = clean[sport] || stored[sport];
            if (entry) merged[sport] = entry;
          }

          db.run(
            `INSERT INTO athlete_metrics (user_id, metric, value) VALUES (?, 'strava_share_settings', ?) 
                ON CONFLICT(user_id, metric) DO UPDATE SET value=excluded.value`,
            [req.user.id, JSON.stringify({ ...merged, optIn: true })],
            (err) => {
              if (err)
                return res
                  .status(500)
                  .json({ error: "Failed to update Strava share settings." });
              res.json({ success: true, shareSettings: merged, linkIsOptional: true });
            },
          );
        },
      );
    },
  );
});

const parseJsonArray = (v) => {
  if (Array.isArray(v)) return v;
  if (typeof v !== "string" || !v) return null;
  try {
    const parsed = JSON.parse(v);
    return Array.isArray(parsed) ? parsed : null;
  } catch (e) {
    return null;
  }
};

/** A detailed Strava activity for the athlete's own token, or null. */
async function fetchStravaDetail(userId, stravaActivityId) {
  if (!stravaEnabled()) return null;
  const user = await new Promise((resolve) =>
    db.get("SELECT strava_refresh_token FROM users WHERE id = ?", [userId], (err, row) => resolve(err ? null : row)),
  );
  if (!user || !user.strava_refresh_token) return null;
  const tokenRes = await fetch("https://www.strava.com/oauth/token", {
    signal: AbortSignal.timeout(15000),
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: process.env.STRAVA_CLIENT_ID,
      client_secret: process.env.STRAVA_CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: user.strava_refresh_token,
    }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) return null;
  const actRes = await fetch(`https://www.strava.com/api/v3/activities/${stravaActivityId}`, {
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  return actRes.ok ? readStravaJson(actRes) : null;
}

// The app opens an activity by rooka's own row id. This used to be handed to
// Strava as if it were a Strava id, which never matched, so the response came
// from the row without its laps and the app made laps and best efforts up.
// Now the row is the answer, and Strava is asked once for what only its
// detailed activity has (the watch's laps, best efforts), which is then kept.
router.get("/api/activity/:id", authenticateToken, (req, res) => {
  const activityId = req.params.id;

  db.get(
    `SELECT a.*, (SELECT COUNT(*) FROM kudos k WHERE k.activity_id = a.id) as kudos_count,
            ${stravaIdSql("a")} AS strava_source_id
     FROM activities a 
     WHERE (a.id = ? OR a.strava_activity_id = ?)
       AND (a.user_id = ? OR (a.user_id IN (SELECT friend_id FROM connections WHERE user_id = ? AND status = 'accepted')
                              AND ${othersMaySeeSql("a")}))
     ORDER BY (a.id = ?) DESC LIMIT 1`,
    [activityId, String(activityId), req.user.id, req.user.id, activityId],
    async (dbErr, row) => {
      if (dbErr || !row) {
        return res.status(404).json({ error: "Activity not found." });
      }

      let laps = parseJsonArray(row.laps_json);
      let sets = parseJsonArray(row.sets_json);

      // Laps stored before elapsed time and max heart rate were kept are fetched
      // once more: a rest lap's moving time is close to nothing, and a benchmark
      // reads its max heart rate from the laps of the test itself.
      const lapsMissing = !laps || laps.some((l) => l && !("max_heartrate" in l));
      const effortsMissing = mapStravaSportToRooka(row.sport_type) === "Run" && !sets;
      if (row.strava_activity_id && row.user_id === req.user.id && (lapsMissing || effortsMissing)) {
        try {
          const detail = await fetchStravaDetail(req.user.id, row.strava_activity_id);
          if (detail) {
            if (lapsMissing) {
              const lapsJson = stravaLapsJson(detail);
              laps = JSON.parse(lapsJson);
              db.run(`UPDATE activities SET laps_json = ? WHERE id = ?`, [lapsJson, row.id]);
            }
            if (effortsMissing) {
              sets = stravaBestEfforts(detail);
              db.run(`UPDATE activities SET sets_json = ? WHERE id = ?`, [JSON.stringify(sets), row.id]);
            }
            const livePolyline = !row.polyline && extractStravaPolyline(detail);
            if (livePolyline) {
              row.polyline = livePolyline;
              db.run(`UPDATE activities SET polyline = ? WHERE id = ?`, [livePolyline, row.id]);
            }
          }
        } catch (err) {
          console.error("Strava activity detail fetch failed:", err.message);
        }
      }

      res.json({
        id: row.id,
        name: row.name || "Activity Details",
        type: row.sport_type || "Workout",
        sport_type: row.sport_type || "Workout",
        distance: (row.distance_km || 0) * 1000,
        distance_km: row.distance_km || 0,
        moving_time: Math.round((row.moving_time_min || 0) * 60),
        moving_time_s: Math.round((row.moving_time_min || 0) * 60),
        elapsed_time: Math.round((row.moving_time_min || 0) * 60),
        elapsed_time_s: Math.round((row.moving_time_min || 0) * 60),
        moving_time_min: row.moving_time_min || 0,
        total_elevation_gain: row.elevation_m || 0,
        elevation_m: row.elevation_m || 0,
        average_heartrate: row.average_heartrate || 0,
        has_heartrate: row.average_heartrate > 0,
        suffer_score: Math.round(row.rooka_score || row.tss || 0),
        rooka_score: Math.round(row.rooka_score || row.tss || 0),
        start_date: row.start_date,
        start_date_local: row.start_date,
        sets_json: sets || [],
        laps: laps || [],
        kudos_count: row.kudos_count || 0,
        // Without this the client had no route to decode and fell back to a
        // hardcoded square over Amsterdam.
        polyline: row.polyline || null,
        average_watts: row.average_watts || null,
        max_heartrate: row.max_heartrate || null,
        user_id: row.user_id,
        is_hidden: row.is_hidden || 0,
        linked_activity_id: row.linked_activity_id || null,
        linked_activity_name: row.linked_activity_name || null,
        garmin_attribution: garminAttribution(row),
        wahoo_attribution: wahooAttribution(row),
        // Only ever the athlete's own: rows with Strava data are not served to anyone else.
        strava_url: stravaUrl(row.strava_source_id),
        // Post to Strava: null when it doesn't apply, always null for anyone but the owner.
        strava_post: await require("../services/stravaPost").viewFor(req.user, row).catch(() => null),
      });
    },
  );
});

router.get("/api/dashboard-data", authenticateToken, (req, res) => {
  db.all(
    `SELECT substr(start_date, 1, 10) as date, sport_type, SUM(rooka_score) as daily_rooka FROM activities WHERE user_id = ? AND (is_hidden IS NULL OR is_hidden = 0) GROUP BY date, sport_type ORDER BY date ASC`,
    [req.user.id],
    (err, rows) => {
      if (!rows) return res.json([]);
      const aggregated = {};
      rows.forEach((r) => {
        const mappedSport = mapStravaSportToRooka(r.sport_type);
        const key = `${r.date}_${mappedSport}`;
        if (!aggregated[key])
          aggregated[key] = {
            date: r.date,
            sport_type: mappedSport,
            daily_rooka: 0,
          };
        aggregated[key].daily_rooka += r.daily_rooka;
      });
      res.json(Object.values(aggregated));
    },
  );
});

router.get("/api/history", authenticateToken, (req, res) => {
  db.all(
    `SELECT id, name, sport_type, start_date, rooka_score, distance_km, moving_time_min, average_heartrate, average_watts, max_heartrate, elevation_m, polyline, is_hidden, linked_activity_id, linked_activity_name, garmin_activity_id, garmin_device, wahoo_workout_id,
            ${stravaIdSql("activities")} AS strava_source_id
     FROM activities 
     WHERE user_id = ? AND (is_hidden IS NULL OR is_hidden = 0) 
     ORDER BY start_date DESC LIMIT 50`,
    [req.user.id],
    (err, rows) => {
      if (rows) {
        rows.forEach((r) => {
          if (r.moving_time_min !== undefined && r.moving_time_min !== null) {
            r.moving_time_s = Math.round(r.moving_time_min * 60);
            r.elapsed_time_s = Math.round(r.moving_time_min * 60);
            r.moving_time = r.moving_time_s;
          }
          r.garmin_attribution = garminAttribution(r);
          delete r.garmin_activity_id;
          r.wahoo_attribution = wahooAttribution(r);
          delete r.wahoo_workout_id;
          r.strava_url = stravaUrl(r.strava_source_id);
          delete r.strava_source_id;
        });
      }
      res.json(rows || []);
    },
  );
});

// --- ACTIVITY LINKING & DEDUPLICATION ENDPOINTS ---
router.get("/api/activities/:id/candidates-to-link", authenticateToken, (req, res) => {
  const activityId = req.params.id;
  db.get(
    `SELECT * FROM activities WHERE (id = ? OR strava_activity_id = ?) AND user_id = ?`,
    [activityId, String(activityId), req.user.id],
    (err, target) => {
      if (err || !target) {
        return res.status(404).json({ error: "Target activity not found." });
      }
      const targetDate = target.start_date ? target.start_date.substring(0, 10) : "";
      if (!targetDate) {
        return res.json({ candidates: [] });
      }
      db.all(
        `SELECT id, user_id, name, sport_type, distance_km, moving_time_min, average_heartrate, max_heartrate, average_watts, elevation_m, polyline, rooka_score, start_date 
         FROM activities 
         WHERE user_id = ? 
           AND id != ? 
           AND (strava_activity_id IS NULL OR strava_activity_id != ?)
           AND (is_hidden IS NULL OR is_hidden = 0)
           AND substr(start_date, 1, 10) = ?
         ORDER BY start_date DESC`,
        [req.user.id, target.id, String(target.id), targetDate],
        (cErr, candidates) => {
          if (cErr) {
            return res.status(500).json({ error: "Failed to fetch candidate activities." });
          }
          res.json({ candidates: candidates || [] });
        }
      );
    }
  );
});

router.post("/api/activities/:id/link", authenticateToken, async (req, res) => {
  const targetId = req.params.id;
  const { sourceActivityId } = req.body;

  if (!sourceActivityId) {
    return res.status(400).json({ error: "sourceActivityId is required." });
  }

  // Fetch target activity
  db.get(
    `SELECT * FROM activities WHERE (id = ? OR strava_activity_id = ?) AND user_id = ?`,
    [targetId, String(targetId), req.user.id],
    (tErr, target) => {
      if (tErr || !target) {
        return res.status(404).json({ error: "Target activity not found." });
      }

      // Fetch source activity
      db.get(
        `SELECT * FROM activities WHERE (id = ? OR strava_activity_id = ?) AND user_id = ?`,
        [sourceActivityId, String(sourceActivityId), req.user.id],
        (sErr, source) => {
          if (sErr || !source) {
            return res.status(404).json({ error: "Source activity not found." });
          }

          if (target.id === source.id) {
            return res.status(400).json({ error: "Cannot link an activity to itself." });
          }

          // Merge telemetry from source to target
          const newDistance = (source.distance_km && source.distance_km > 0) ? source.distance_km : target.distance_km;
          const newMovingTime = (source.moving_time_min && source.moving_time_min > 0) ? source.moving_time_min : target.moving_time_min;
          const newAvgHr = source.average_heartrate || target.average_heartrate || null;
          const newMaxHr = source.max_heartrate || target.max_heartrate || null;
          const newWatts = source.average_watts || target.average_watts || null;
          const newElevation = source.elevation_m || target.elevation_m || 0;
          const newPolyline = source.polyline || target.polyline || null;
          const newLaps = source.laps_json || target.laps_json || null;
          // NOTE: strava_activity_id deliberately stays on the (hidden) source row.
          // Copying it to the target violates UNIQUE(user_id, strava_activity_id),
          // and keeping it there means later Strava syncs update the hidden row
          // instead of re-creating a duplicate.

          db.run(
            `UPDATE activities SET 
               distance_km = ?,
               moving_time_min = ?,
               average_heartrate = ?,
               max_heartrate = ?,
               average_watts = ?,
               elevation_m = ?,
               polyline = ?,
               laps_json = ?,
               linked_activity_id = ?,
               linked_activity_name = ?
             WHERE id = ?`,
            [
              newDistance,
              newMovingTime,
              newAvgHr,
              newMaxHr,
              newWatts,
              newElevation,
              newPolyline,
              newLaps,
              source.id,
              source.name || "Synced Session",
              target.id
            ],
            (updateTargetErr) => {
              if (updateTargetErr) {
                console.error("Link: target update failed:", updateTargetErr.message);
                return res.status(500).json({ error: "Failed to update target activity with telemetry." });
              }

              // Hide source activity and set score to 0
              db.run(
                `UPDATE activities SET is_hidden = 1, rooka_score = 0, linked_activity_id = ? WHERE id = ?`,
                [target.id, source.id],
                (hideSourceErr) => {
                  if (hideSourceErr) {
                    return res.status(500).json({ error: "Failed to hide source activity." });
                  }

                  // Recalculate user total rooka points (deducts excess source points)
                  updateUserRookaAndCheckLevel(req.user.id, { isRealtime: true });

                  sendSSEEvent(req.user.id, "activity_updated", { activityId: target.id });
                  sendSSEEvent(req.user.id, "feed_updated", {});

                  res.json({
                    success: true,
                    message: "Activities successfully linked. Telemetry transferred and duplicate points removed.",
                    targetActivityId: target.id,
                    sourceActivityId: source.id
                  });
                }
              );
            }
          );
        }
      );
    }
  );
});

router.post("/api/activities/:id/unlink", authenticateToken, (req, res) => {
  const activityId = req.params.id;

  db.get(
    `SELECT * FROM activities WHERE (id = ? OR strava_activity_id = ?) AND user_id = ?`,
    [activityId, String(activityId), req.user.id],
    async (err, activity) => {
      if (err || !activity) {
        return res.status(404).json({ error: "Activity not found." });
      }

      // Check if this activity is target (has linked_activity_id) or source (is_hidden = 1)
      const linkedId = activity.linked_activity_id;
      if (!linkedId) {
        return res.status(400).json({ error: "This activity is not linked to another session." });
      }

      // Find the partner activity
      db.all(
        `SELECT * FROM activities WHERE user_id = ? AND (id = ? OR linked_activity_id = ?)`,
        [req.user.id, linkedId, activity.id],
        async (pErr, linkedRows) => {
          if (pErr || !linkedRows || linkedRows.length === 0) {
            db.run(`UPDATE activities SET linked_activity_id = NULL, linked_activity_name = NULL WHERE id = ?`, [activity.id]);
            return res.json({ success: true, message: "Link removed." });
          }

          // Unhide hidden partner activities and restore rooka_score
          for (const row of linkedRows) {
            if (row.is_hidden === 1) {
              const restoredScore = await calculateRookaScoreZoned({
                userId: req.user.id,
                movingTimeMin: row.moving_time_min,
                avgHr: row.average_heartrate,
                sport: row.sport_type
              });
              db.run(
                `UPDATE activities SET is_hidden = 0, rooka_score = ?, linked_activity_id = NULL, linked_activity_name = NULL WHERE id = ?`,
                [restoredScore, row.id]
              );
            } else {
              db.run(
                `UPDATE activities SET linked_activity_id = NULL, linked_activity_name = NULL WHERE id = ?`,
                [row.id]
              );
            }
          }

          updateUserRookaAndCheckLevel(req.user.id, { isRealtime: true });
          sendSSEEvent(req.user.id, "activity_updated", { activityId: activity.id });
          sendSSEEvent(req.user.id, "feed_updated", {});

          res.json({ success: true, message: "Activities unlinked successfully." });
        }
      );
    }
  );
});

router.delete("/api/activities/:id", authenticateToken, (req, res) => {
  const activityId = req.params.id;

  db.get(
    `SELECT * FROM activities WHERE (id = ? OR strava_activity_id = ?) AND user_id = ?`,
    [activityId, String(activityId), req.user.id],
    (err, activity) => {
      if (err || !activity) {
        return res.status(404).json({ error: "Activity not found or unauthorized." });
      }

      db.run(`DELETE FROM activities WHERE id = ? AND user_id = ?`, [activity.id, req.user.id], (delErr) => {
        if (delErr) {
          return res.status(500).json({ error: "Failed to delete activity." });
        }

        db.run(`DELETE FROM kudos WHERE activity_id = ?`, [activity.id]);
        db.run(`DELETE FROM activity_comments WHERE activity_id = ?`, [activity.id]);
        db.run(`DELETE FROM strava_posts WHERE activity_id = ?`, [activity.id]);

        updateUserRookaAndCheckLevel(req.user.id, { isRealtime: true });
        sendSSEEvent(req.user.id, "activity_deleted", { activityId: activity.id });
        sendSSEEvent(req.user.id, "feed_updated", {});

        res.json({ success: true, message: "Activity deleted successfully." });
      });
    }
  );
});

router.post("/api/activities", authenticateToken, async (req, res) => {
  try {
    const {
      name,
      sport_type,
      type,
      distance_km,
      distance,
      moving_time_min,
      moving_time,
      start_date,
      elevation_m,
      total_elevation_gain,
      average_heartrate,
      sets,
    } = req.body;

    const rawSport = sport_type || type || "Run";
    const finalSport = mapStravaSportToRooka(rawSport) || rawSport;
    const finalMovingTimeMin =
      moving_time_min !== undefined
        ? parseFloat(moving_time_min)
        : moving_time !== undefined
          ? parseFloat(moving_time) / 60
          : 30;
    const finalDistanceKm =
      distance_km !== undefined
        ? parseFloat(distance_km)
        : distance !== undefined
          ? parseFloat(distance) / 1000
          : 0;
    const finalElevation =
      elevation_m !== undefined
        ? parseInt(elevation_m, 10)
        : total_elevation_gain !== undefined
          ? parseInt(total_elevation_gain, 10)
          : 0;
    const finalAvgHr = average_heartrate ? parseFloat(average_heartrate) : 0;

    // Validate realistic physiological bounds so negative or absurdly huge values
    // cannot corrupt stats or inflate Rooka points / leaderboards.
    if (!Number.isFinite(finalMovingTimeMin) || finalMovingTimeMin < 1 || finalMovingTimeMin > 1440) {
      return res.status(400).json({ error: "Duration must be between 1 and 1440 minutes." });
    }
    if (!Number.isFinite(finalDistanceKm) || finalDistanceKm < 0 || finalDistanceKm > 500) {
      return res.status(400).json({ error: "Distance must be between 0 and 500 km." });
    }
    if (!Number.isFinite(finalElevation) || finalElevation < 0 || finalElevation > 15000) {
      return res.status(400).json({ error: "Elevation gain must be between 0 and 15000 m." });
    }
    if (!Number.isFinite(finalAvgHr) || finalAvgHr < 0 || finalAvgHr > 240) {
      return res.status(400).json({ error: "Average heart rate must be between 0 and 240 bpm." });
    }

    const finalStartDate = start_date || new Date().toISOString();
    const manualId = -Date.now();

    const rookaScore = await calculateRookaScoreZoned({
      userId: req.user.id,
      movingTimeMin: finalMovingTimeMin,
      avgHr: finalAvgHr,
      sport: finalSport,
    });

    await new Promise((resolve, reject) => {
      db.run(
        `INSERT INTO activities (id, user_id, name, sport_type, distance_km, elevation_m, moving_time_min, average_heartrate, start_date, rooka_score, sets_json, logged_via) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'form')`,
        [
          manualId,
          req.user.id,
          name || `Manual ${finalSport}`,
          finalSport,
          finalDistanceKm,
          finalElevation,
          finalMovingTimeMin,
          finalAvgHr,
          finalStartDate,
          rookaScore,
          JSON.stringify(sets || []),
        ],
        function (err) {
          if (err) return reject(err);
          resolve(this);
        }
      );
    });

    // Update user's total rooka & level
    updateUserRookaAndCheckLevel(req.user.id, { isRealtime: true });

    // Invalidate today's nutrition cache so it incorporates the new workout
    const todayStr = finalStartDate.split("T")[0];
    db.run(
      `DELETE FROM nutrition_protocols WHERE user_id = ? AND date = ?`,
      [req.user.id, todayStr],
    );

    // Evaluate active quests (paid tiers only)
    let completedQuests = [];
    if (canAccessQuests(req.user.subscription_tier, req.user.role)) {
      try {
        completedQuests = await evaluateQuestsAgainstActivity(req.user.id, {
          distance_km: finalDistanceKm,
          moving_time_min: finalMovingTimeMin,
          rooka_score: rookaScore,
          sport_type: finalSport,
        });
      } catch (questErr) {
        console.error("Error evaluating quests after manual activity log:", questErr);
      }
    }

    sendSSEEvent(req.user.id, "activity_logged", { activityId: manualId });
    sendSSEEvent(req.user.id, "activity_synced", { activityId: manualId });
    if (canAccessQuests(req.user.subscription_tier, req.user.role)) {
      sendSSEEvent(req.user.id, "quest_updated", {});
    }

    const activityObj = {
      id: manualId,
      user_id: req.user.id,
      name: name || `Manual ${finalSport}`,
      sport_type: finalSport,
      distance_km: finalDistanceKm,
      elevation_m: finalElevation,
      moving_time_min: finalMovingTimeMin,
      average_heartrate: finalAvgHr,
      start_date: finalStartDate,
      rooka_score: rookaScore,
    };

    res.json({
      success: true,
      activity: activityObj,
      completedQuests: completedQuests || [],
    });
  } catch (error) {
    console.error("POST /api/activities error:", error);
    res.status(500).json({ error: "Failed to log activity", details: error.message });
  }
});

router.post("/api/micro-plan", authenticateToken, (req, res) => {
  if (!canEditWorkouts(req.user.subscription_tier, req.user.role)) {
    return res.status(403).json({
      error: "Creating or editing workouts requires rooka+.",
      code: "UPGRADE_REQUIRED",
    });
  }
  const { date, sport, description, target_rooka, details, steps_json } =
    req.body;
  db.run(
    `INSERT INTO micro_plan (user_id, date, sport, description, target_rooka, details, steps_json, source) VALUES (?, ?, ?, ?, ?, ?, ?, 'user')`,
    [
      req.user.id,
      date,
      sport,
      description,
      target_rooka,
      details,
      require("../services/stepUnits").normalizeStepsJson(steps_json || "[]"),
    ],
    (err) => {
      if (err) {
        console.error("POST /api/micro-plan error:", err.message);
        return res
          .status(500)
          .json({ error: "Failed to create plan", details: err.message });
      }
      res.json({ success: true });
    },
  );
});

router.post("/api/micro-plan/push-forward", authenticateToken, (req, res) => {
  const { date } = req.body;
  if (!date) return res.status(400).json({ error: "date is required" });

  const userId = req.user.id;

  // Shift everything from `date` up to `date + 6 days` forward by 1 day
  db.run(
    `UPDATE micro_plan SET date = DATE(date, '+1 day') WHERE user_id = ? AND date >= ? AND date <= DATE(?, '+6 days')`,
    [userId, date, date],
    function (err) {
      if (err)
        return res.status(500).json({ error: "Failed to update micro plan." });

      const msg = i18n.t(req.user.language, 'chat.scheduleShifted', { date });
      db.run(
        `INSERT INTO chat_history (user_id, role, content, mood) VALUES (?, 'assistant', ?, 'empathetic')`,
        [userId, msg],
        (err2) => {
          res.json({ success: true, message: msg });
        },
      );
    },
  );
});

router.post("/api/micro-plan/day", authenticateToken, (req, res) => {
  if (!canEditWorkouts(req.user.subscription_tier, req.user.role)) {
    return res.status(403).json({
      error: "Creating or editing workouts requires rooka+.",
      code: "UPGRADE_REQUIRED",
    });
  }
  const { date, workouts } = req.body;
  if (!date || !Array.isArray(workouts))
    return res.status(400).json({ error: "Invalid data format" });

  // Archive existing workouts for this date if non-rest or has details
  db.run(
    `INSERT INTO deleted_micro_plan (original_id, user_id, date, sport, description, target_rooka, details, steps_json, source, deleted_at)
     SELECT id, user_id, date, sport, description, target_rooka, details, steps_json, source, datetime('now')
     FROM micro_plan WHERE user_id = ? AND date = ? AND (LOWER(sport) != 'rest' OR (details IS NOT NULL AND details != ''))`,
    [req.user.id, date],
    () => {
      db.run(
        `DELETE FROM micro_plan WHERE user_id = ? AND date = ?`,
        [req.user.id, date],
        (err) => {
          if (err) return res.status(500).json({ error: "Failed to update plan" });

          if (workouts.length === 0) return res.json({ success: true });

          const stmt = db.prepare(
            `INSERT INTO micro_plan (user_id, date, sport, description, target_rooka, details, steps_json, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          );
          workouts.forEach((w) => {
            stmt.run(
              req.user.id,
              date,
              w.sport,
              w.description,
              w.target_rooka,
              w.details,
              require("../services/stepUnits").normalizeStepsJson(w.steps_json || "[]"),
              // This route rewrites a whole day, so a caller replaying a
              // coach-written session has to say so or its provenance is lost.
              w.source === "coach" ? "coach" : "user",
            );
          });
          stmt.finalize();
          res.json({ success: true });
        },
      );
    },
  );
});

router.put("/api/micro-plan/:id", authenticateToken, (req, res) => {
  if (!canEditWorkouts(req.user.subscription_tier, req.user.role)) {
    return res.status(403).json({
      error: "Creating or editing workouts requires rooka+.",
      code: "UPGRADE_REQUIRED",
    });
  }
  const { date, sport, description, target_rooka, details, steps_json } =
    req.body;
  db.run(
    `UPDATE micro_plan SET date = ?, sport = ?, description = ?, target_rooka = ?, details = ?, steps_json = ? WHERE id = ? AND user_id = ?`,
    [
      date,
      sport,
      description,
      target_rooka,
      details,
      require("../services/stepUnits").normalizeStepsJson(steps_json),
      req.params.id,
      req.user.id,
    ],
    (err) => {
      if (err) {
        console.error("PUT /api/micro-plan error:", err.message);
        return res
          .status(500)
          .json({ error: "Failed to update plan", details: err.message });
      }
      res.json({ success: true });
    },
  );
});

router.delete("/api/micro-plan/:id", authenticateToken, (req, res) => {
  if (!canEditWorkouts(req.user.subscription_tier, req.user.role)) {
    return res.status(403).json({
      error: "Creating or editing workouts requires rooka+.",
      code: "UPGRADE_REQUIRED",
    });
  }
  const planId = req.params.id;
  const numId = parseInt(planId, 10);

  // Archive to deleted_micro_plan before deletion
  db.run(
    `INSERT INTO deleted_micro_plan (original_id, user_id, date, sport, description, target_rooka, details, steps_json, source, deleted_at)
     SELECT id, user_id, date, sport, description, target_rooka, details, steps_json, source, datetime('now')
     FROM micro_plan WHERE (id = ? OR id = ?) AND user_id = ?`,
    [planId, isNaN(numId) ? -1 : numId, req.user.id],
    () => {
      // Clean up any event invitations tied to this micro_plan workout
      db.run(
        `DELETE FROM event_invitations WHERE micro_plan_id = ? OR micro_plan_id = ?`,
        [planId, isNaN(numId) ? -1 : numId],
        () => {
          db.run(
            `DELETE FROM micro_plan WHERE (id = ? OR id = ?) AND user_id = ?`,
            [planId, isNaN(numId) ? -1 : numId, req.user.id],
            function (err) {
              if (err) {
                console.error("DELETE /api/micro-plan/:id error:", err.message);
                return res.status(500).json({ error: "Failed to delete plan" });
              }
              sendSSEEvent(req.user.id, "plan_updated", { deletedId: planId });
              res.json({ success: true, changes: this.changes });
            },
          );
        },
      );
    },
  );
});

router.get("/api/micro-plan/deleted", authenticateToken, (req, res) => {
  db.all(
    `SELECT * FROM deleted_micro_plan WHERE user_id = ? AND deleted_at >= datetime('now', '-30 days') ORDER BY id DESC LIMIT 20`,
    [req.user.id],
    (err, rows) => {
      if (err) {
        console.error("GET /api/micro-plan/deleted error:", err);
        return res.status(500).json({ error: "Failed to fetch deleted workouts" });
      }
      res.json({ deletedWorkouts: rows || [] });
    },
  );
});

router.post("/api/micro-plan/restore/:id", authenticateToken, (req, res) => {
  if (!canEditWorkouts(req.user.subscription_tier, req.user.role)) {
    return res.status(403).json({
      error: "Creating or editing workouts requires rooka+.",
      code: "UPGRADE_REQUIRED",
    });
  }
  const archiveId = req.params.id;
  db.get(
    `SELECT * FROM deleted_micro_plan WHERE id = ? AND user_id = ?`,
    [archiveId, req.user.id],
    (err, archived) => {
      if (err || !archived) {
        return res.status(404).json({ error: "Archived workout not found" });
      }
      db.run(
        `INSERT INTO micro_plan (user_id, date, sport, description, target_rooka, details, steps_json, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user.id,
          archived.date,
          archived.sport,
          archived.description,
          archived.target_rooka,
          archived.details,
          require("../services/stepUnits").normalizeStepsJson(archived.steps_json || "[]"),
          archived.source || "coach",
        ],
        function (insertErr) {
          if (insertErr) {
            console.error("Restore insert error:", insertErr);
            return res.status(500).json({ error: "Failed to restore workout" });
          }
          const restoredId = this.lastID;
          db.run(`DELETE FROM deleted_micro_plan WHERE id = ?`, [archiveId]);
          sendSSEEvent(req.user.id, "plan_updated", { restoredId });
          res.json({ success: true, restoredId });
        },
      );
    },
  );
});

router.post("/api/generate-plan", authenticateToken, requireAiConsent, userLimits.racePlan, async (req, res) => {
  const { targetDate } = req.body;

  db.get(
    `SELECT coach_tone, coach_name, coach_context, athlete_context, gender, training_availability, current_ctl, current_atl, training_phase, cycle_tracking_enabled, language, long_term_memory, detail_level, daily_token_usage, daily_token_limit, token_bonus, token_bonus_until, subscription_tier, rooka_start_date, created_at FROM users WHERE id = ?`,
    [req.user.id],
    async (err, user) => {
      if (err) {
        console.error(
          "DB Error fetching user context for plan generation:",
          err,
        );
        return res
          .status(500)
          .json({ error: "Failed to load athlete context." });
      }
      if (user && (user.daily_token_usage || 0) >= getEffectiveTokenLimit(user)) {
        return res.status(429).json({ error: "Daily coach allowance reached. Try again tomorrow." });
      }
      if (!user) {
        user = {
          coach_tone: 'hype',
          coach_name: 'Rooka',
          coach_context: 'Empathetic athletic performance coach',
          athlete_context: 'Active athlete',
          gender: 'prefer_not_to_say',
        };
      }

      const goalContext = await getUserGoalPromptContext(req.user.id, user);

      db.all(
        `SELECT metric, value FROM athlete_metrics WHERE user_id = ?`,
        [req.user.id],
        async (err, metricsRows) => {
          const metricsText =
            metricsRows && metricsRows.length > 0
              ? metricsRows.map((m) => `${m.metric}: ${m.value}`).join(", ")
              : "None explicitly recorded yet.";
          const zoneTexts = await Promise.all([formatHrZonesForPrompt(req.user.id), formatPaceZonesForPrompt(req.user.id)].map((p) => p.catch(() => "")));
          const hrZonesText = zoneTexts.filter(Boolean).join("\n");

          db.all(
            `SELECT sport_type, start_date, sets_json FROM activities WHERE user_id = ? AND sets_json IS NOT NULL AND sets_json != '[]' ORDER BY start_date DESC LIMIT 5`,
            [req.user.id],
            async (err, recentSetsRows) => {
              // Recent gym sessions with their loads (sets_json holds run best efforts, not lifts).
              const recentSetsText = await require("../services/strengthTraining")
                .getStrengthHistoryText(req.user.id, require("../services/utils").getAMSDateString())
                .catch(() => "No gym sessions with loads known.");
              // The training method block this week (services/trainingMethods.js).
              const methodBlock = await (async () => {
                const tm = require("../services/trainingMethods");
                const { ctl } = await require("../services/workoutPlanning").calculateUserFitnessMetrics(req.user.id);
                return tm.plannerBlock(await tm.ensureBlock(req.user.id, tm.mondayOf(require("../services/utils").getAMSDateString()), { ctl }));
              })().catch(() => "");

              let availabilityText = "No specific schedule boundaries or daily duration limits set.";
              if (user.training_availability) {
                try {
                  const availObj = typeof user.training_availability === 'string'
                    ? JSON.parse(user.training_availability)
                    : user.training_availability;
                  if (availObj && typeof availObj === 'object' && Object.keys(availObj).length > 0) {
                    const dayOrder = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
                    const dayNames = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
                    const formattedDays = [];

                    dayOrder.forEach((d) => {
                      const match = availObj[d] || availObj[d.toLowerCase()] || availObj[d.toUpperCase()] ||
                        availObj[dayNames[d]] || availObj[dayNames[d].toLowerCase()];
                      if (match) {
                        const isAvail = match.available !== false && match.status !== 'blocked';
                        const maxM = match.maxMinutes !== undefined ? match.maxMinutes : (match.max_minutes !== undefined ? match.max_minutes : 0);
                        formattedDays.push(`- ${dayNames[d]}: ${isAvail && maxM > 0 ? `Available (Max: ${maxM} min)` : 'Rest day / Blocked (0 min)'}`);
                      }
                    });

                    Object.entries(availObj).forEach(([day, data]) => {
                      const dNorm = day.slice(0, 3).toLowerCase();
                      const matchedOrder = dayOrder.some(d => d.toLowerCase() === dNorm);
                      if (!matchedOrder && data) {
                        const isAvail = data.available !== false && data.status !== 'blocked';
                        const maxM = data.maxMinutes ?? data.max_minutes ?? 0;
                        formattedDays.push(`- ${day.charAt(0).toUpperCase() + day.slice(1)}: ${isAvail && maxM > 0 ? `Available (Max: ${maxM} min)` : 'Rest day / Blocked (0 min)'}`);
                      }
                    });

                    if (formattedDays.length > 0) {
                      availabilityText = formattedDays.join("\n                ");
                    }
                  }
                } catch (e) {
                  console.error("Error parsing training_availability:", e);
                }
              }

              const recurringRows = await new Promise((resolve) => {
                db.all(
                  `SELECT title, day_of_week, start_time, duration_minutes, sport, intensity FROM recurring_trainings WHERE user_id = ? AND is_active = 1 ORDER BY id ASC`,
                  [req.user.id],
                  (err, rows) => resolve(err || !rows ? [] : rows)
                );
              });
              let recurringTrainingsText = "No recurring weekly sports configured.";
              if (recurringRows && recurringRows.length > 0) {
                recurringTrainingsText = recurringRows
                  .map(
                    (r) =>
                      `- ${r.day_of_week}: "${r.title}" (Sport: ${r.sport || 'Other'}, Duration: ${r.duration_minutes || 60}m, Intensity: ${r.intensity || 'moderate'}${r.start_time ? `, Start Time: ${r.start_time}` : ''})`
                  )
                  .join("\n                ");
              }

              db.all(
                `SELECT body_part, severity, notes FROM athlete_niggles WHERE user_id = ? AND status = 'active'`,
                [req.user.id],
                async (err, niggleRows) => {
                  let nigglesText = "No active injuries or niggles reported.";
                  if (niggleRows && niggleRows.length > 0) {
                    nigglesText = JSON.stringify(niggleRows);
                  }

                  // Plan generation saw active injuries but never muscle load, so
                  // nothing stopped it stacking a third quad-heavy day in a row.
                  let muscleStatusText = "All muscle groups fresh.";
                  try {
                    muscleStatusText = await muscleLoad.getMuscleStatusTextForUser(req.user.id);
                  } catch (e) {
                    console.error("Muscle load for plan generation failed:", e.message);
                  }

                  const userLanguage = (user.language || 'en').toLowerCase().trim();
                  const langMap = {
                    nl: 'Dutch (Nederlands)',
                    de: 'German (Deutsch)',
                    es: 'Spanish (Español)',
                    fr: 'French (Français)',
                    pt: 'European Portuguese (Português de Portugal)',
                    en: 'English'
                  };
                  const targetLanguageName = langMap[userLanguage] || (userLanguage.startsWith('nl') ? 'Dutch (Nederlands)' : 'English');

                  const coachName = resolveCoachName(user);
                  let coachToneText = user.coach_tone || 'Empathetic but demanding elite endurance coach.';
                  if (user.coach_tone === 'custom' || user.coach_tone === 'Configure own coach') {
                    coachToneText = user.coach_context ? `Custom tone: ${user.coach_context}` : 'Custom coach persona';
                  }

                  const planStart = /^\d{4}-\d{2}-\d{2}$/.test(targetDate || "") ? targetDate : new Date().toISOString().slice(0, 10);
                  const planEndDate = new Date(planStart + "T12:00:00Z");
                  planEndDate.setUTCDate(planEndDate.getUTCDate() + 6);
                  const promptConstraints = await constraintsService
                    .getConstraintsForRange(req.user.id, planStart, planEndDate.toISOString().slice(0, 10))
                    .catch(() => []);

                  const systemPrompt = `You are Coach ${coachName}, an elite endurance and athletic performance coach. ${PLAIN_LANGUAGE_RULE}
                Tone: ${coachToneText}
                ${user.coach_context ? `Coach Custom Context & Rules: ${user.coach_context}` : ''}
                Athlete Context: ${user.athlete_context || "General endurance athlete"}
                ATHLETE LIFE CONTEXT & LONG-TERM MEMORY:
                ${user.long_term_memory || "No long-term memory recorded."}
                Athlete Primary Goal: ${goalContext.goalName} (${goalContext.goalDate || 'Target Date TBD'})
                Gender: ${user.gender || "Prefer not to share"}
                ${(user.gender === "Female" || user.gender === "Prefer not to share" || user.gender === "Prefer not to say") && user.cycle_tracking_enabled !== 0 ? "IMPORTANT: Adjust training load taking the menstrual cycle into consideration. Distribute exercises carefully around the physically demanding days." : ""}
                Daily Exercise Limitations & Schedule Boundaries:
                ${availabilityText}
                Recurring Sports & Periodical Trainings (Non-Rooka Activities):
                ${recurringTrainingsText}
                Key Physiological Metrics: ${metricsText}
                HEART-RATE ZONES:
                ${hrZonesText}
                MUSCLE LOAD OVER THE LAST 7 DAYS (0-100% of a reference load, derived from completed activities):
                    ${muscleStatusText}
                RECENT STRENGTH SESSIONS:
                ${recentSetsText}
                ACTIVE INJURIES/NIGGLES:
                ${nigglesText}
                HARD TRAINING CONSTRAINTS (TRAVEL / ILLNESS / EQUIPMENT, AGREED WITH THE ATHLETE; every workout on a covered date MUST satisfy them):
                ${constraintsService.formatConstraintsForPrompt(promptConstraints)}

                ${goalContext.promptContext}

                ${methodBlock}
            
            CRITICAL RULES:
            0. LANGUAGE PERSISTENCE & UNIFORMITY MANDATE: The athlete's preferred language is ${targetLanguageName} (${user.language || 'en'}). You MUST write all workout descriptions, details, analysis, and commentary fluently and exclusively in ${targetLanguageName}. NEVER mix Dutch and English within a sentence or use Dutch activity names inside English sentences (or vice-versa).
            0b. ACTIVITY TYPE (SPORT): The 'sport' field is REQUIRED for every workout in the JSON and MUST be exactly one of: 'Run', 'Bike', 'Swim', 'Strength', 'Rest'. Never leave it blank. For Strength workouts, you MUST include an "exerciseName" in each step.
            1. You are generating a 7-day training plan starting exactly on ${targetDate}.
            1b. ${coachingTopics.titleRuleFor(user.detail_level)}
            2. DAILY EXERCISE LIMITATIONS & RECURRING SPORTS (CRITICAL):
               - Adhere strictly to the daily time constraints listed in "Daily Exercise Limitations & Schedule Boundaries". NEVER schedule a workout exceeding the stated max minutes for that day.
               - If a day is marked 'Rest day / Blocked' or max minutes is 0, you are strictly forbidden from scheduling any active training on that day (you may only schedule 'Rest').
               - Account for all sessions listed in "Recurring Sports & Periodical Trainings". Factor their fatigue and intensity into the athlete's weekly load and NEVER schedule conflicting high-intensity endurance workouts on the same day. Distribute endurance volume safely across available days without spiking ATL.
            2b. TRAVEL, VACATION, HOLIDAYS & SPECIAL CONSTRAINTS (CRITICAL): Check ATHLETE LIFE CONTEXT & LONG-TERM MEMORY above carefully. If the athlete is currently traveling, on holiday/vacation (e.g. in Italy, abroad, visiting family), lacks gym/equipment access, or has an ongoing illness/injury recovery, you MUST adapt the entire plan to fit those exact constraints:
               - Do NOT schedule gym/strength workouts with barbells, machines, or heavy weights if they do not have gym access while traveling (prescribe bodyweight mobility or omit strength).
               - Do NOT schedule indoor bike FTP sessions or road bike workouts if they do not have their bike on vacation.
               - Do NOT schedule punishing VO2max / Z4 intervals if the user agreed to flexible aerobic Zone 2 daylight running while traveling.
               - Respect their travel reality completely and maintain aerobic fitness without causing stress or guilt.
            3. MUSCLE LOAD: Read "MUSCLE LOAD OVER THE LAST 7 DAYS". Any group listed HIGH is already heavily loaded — do not schedule two consecutive sessions whose main driver is that group, and prefer a sport that spares it (a HIGH quadriceps or calf reading favours swimming over running or riding). Groups not listed are fresh and available.
            4. INJURY GUARDRAILS: The athlete has active injuries listed above. You MUST alter the training plan based on this data to prevent further injury.
               - If an injury is Lower Body (Severity 3+): Strictly avoid high-impact running. Substitute required aerobic load with swimming or indoor cycling.
               - If an injury affects Grip/Hands: Substitute swimming or heavy upper-body strength with running or indoor cycling.
               - If Severity is 5: Schedule complete rest for the affected area.
               - Whenever you modify a template due to an active injury, you must add a brief note in the 'description' explaining the substitution (e.g., 'Swapped today's run for a ride to protect your Achilles').
            5. You must append a JSON code block at the very end of your response containing the schedule.
            6. Use metric measurements exclusively (km, kg, km/h). IMPORTANT: For 'distance' condition_type in the JSON steps, the condition_value MUST be in pure METERS (e.g., use 5000 for a 5km interval, NOT 5). DO NOT repeat greetings, filler words, or preamble.
            7. BRICK WORKOUTS: If you prescribe a multi-sport Brick workout, create two separate objects in the JSON array (one for "Bike", one for "Run") for that same date.
            8. STRENGTH & FUNCTIONAL TRAINING PARITY (CRITICAL):
               - Only prescribe 'Strength' workouts if the Athlete Context explicitly mentions strength training, weightlifting, or being a hybrid athlete.
               - EXERCISE & STEP PARITY MANDATE: EVERY single exercise, station, carry, lift, or core movement described in 'details' MUST have its own corresponding repeat block or step in the 'steps_json' array! NEVER omit exercises or only output 1 exercise when multiple exercises were prescribed in 'details'.
               - For Strength workouts, put each exercise into 'steps_json' with "condition_type": "reps" (for reps), "distance" (in meters for carries/sled pushes, e.g. 100), or "time_sec" (for planks/timed holds, in seconds). Set "condition_value" to the number of reps, meters, or seconds. "time" is always MINUTES (a 10-minute warm-up is "time" 10); seconds always go in "time_sec". Add "weight": <kg_number> and "exerciseName": "<name>" to the step object. Use standard exercise names (e.g., "Barbell Back Squat", "Farmers Carry", "Pallof Press").
               - Between sets, use a "rest" step with "condition_type": "time_sec" and set "condition_value" to the number of SECONDS to rest (e.g., 90 for 90 seconds).
               - Moves done per side (dead bugs, lunges, single-leg bridges): "condition_value" is the TOTAL for both sides (3x12 per side is 24 per set); say "per side" in 'details'.
               - SESSION LENGTH: The app times a session from its steps: about 3 seconds per rep plus 15 seconds per set, plus every rest, warm-up and cool-down. The steps MUST add up to the length you state. If you say 30 minutes, add sets, exercises or rest until the steps reach about 30 minutes.
               - On Warmup and Cooldown steps, ALWAYS include "exerciseName" specifying the mobility drills or stretches (e.g., "Cossack Squats & Inchworms", "Couch Stretch & Pigeon Pose").
               - Base loads on RECENT STRENGTH SESSIONS and progress them.
            8b. ${STRENGTH_RULE}
            8c. ${SWIM_STEP_RULE}
            9. TARGETS & METRIC PARITY MANDATE (CRITICAL):
               - METRIC PARITY RULE: The structured metric you assign to each step MUST strictly match the coaching metric you prescribe in your conversational text and workout 'details'!
               - EXACT RUNNING PACE: Whenever you prescribe a specific running pace in text or details (e.g. "run at 4:15 pace", "5:00 min/km", "threshold pace 4:05"): you MUST set "target_type": "pace.exact" and "target_value": "4:15" (pure mm:ss string, NEVER include "min/km" in target_value!). NEVER substitute or default to "heart.rate.zone" when you gave the athlete a pace target!
               - PACE ZONES: For a pace zone instead of an exact pace: set "target_type": "pace.zone" and "zone": <1-5>.
               - EXACT CYCLING POWER: If you prescribe wattage/power (e.g. 250W): set "target_type": "power.exact" and set "target_value": "250" (do NOT include "W" in target_value!).
               - POWER ZONES: For a power zone instead of an exact wattage: set "target_type": "power.zone" and "zone": <1-7>.
               - HEART RATE ZONES: ONLY set "target_type": "heart.rate.zone" and "zone": <1-5> when you are explicitly prescribing heart rate training (e.g. Zone 2 aerobic base run, Zone 1 recovery, or HR cap).
               - OPEN / NO TARGET: For warmup, cooldown, mobility drills, or open efforts: set "target_type": "no.target".
            10. ROOKA TARGETS: Calculate "target_rooka" for your plan. 1 minute of endurance activity = 1.2 rooka. For high intensity (Zone 3/4+), use 1.3 or 1.4 rooka per min. For Zone 1/Rest, use 1.0 rooka per min. For Strength Training, allocate exactly 0.5 rooka per set (ignore rest time).
            11. BENCHMARK ASSESSMENT: If the athlete is new or setting up an onboarding plan, Day 1 or Day 2 MUST contain exactly ONE sport-tailored Benchmark Assessment workout to establish baseline capabilities:
                 - For RUNNING / MARATHON focus: Schedule a 5k Pace & HR Benchmark Run ("sport": "Run", "description": "Benchmark Assessment: 5k Pace & HR Test").
                 - For CYCLING focus: Schedule a 20-min FTP Baseline Test ("sport": "Bike", "description": "Benchmark Assessment: 20-Min FTP Baseline Test").
                 - For SWIMMING focus: Schedule a 400m CSS Swim Test ("sport": "Swim", "description": "Benchmark Assessment: 400m CSS Swim Test").
                 - For HYROX / FUNCTIONAL FITNESS focus: Schedule a Hyrox Benchmark Test ("sport": "Strength", "description": "Benchmark Assessment: Hyrox Functional Fitness Test").
                 - NEVER assign a running test to pure swimmers/cyclists or a cycling test to Hyrox athletes. Respect their specific sport/goal context strictly.
            12. IMPORTANT: Warmup and Cooldown steps should generally use "target_type": "no.target" or open intensity so the athlete can gradually ease in and elevate their heart rate without triggering out-of-zone alarms while cold. Rest and Recovery steps can be Zone 1.
            13. WORKOUT DETAILS & PRESCRIPTION GRANULARITY (CRITICAL):
                - Every workout's 'details' field is the primary athlete-facing coaching prescription and MUST NEVER be a basic, vague one-liner like "intervals" or "easy run".
                - You MUST prescribe concrete technique cues, drills, equipment (e.g. pull buoy & hand paddles, aero bars, SkiErg, sled push), specific movement focus (e.g. "focus on high heels / rapid heel recovery", "early vertical forearm EVF catch", "single-leg pedaling"), dynamic mobility warm-ups, and session fueling guidance.
                - Ensure 100% PARITY between all movements described in 'details' and all step blocks in 'steps_json'.

        WORKOUT PLANNING (CRITICAL):
        If you create, suggest, or modify a workout plan, you MUST append a JSON code block at the very end of your response. 
        The JSON must be a valid Array of objects. Format it EXACTLY JSON FORMAT REQUIRED AT THE END OF YOUR RESPONSE:
        \`\`\`json
        [
          {
            "date": "YYYY-MM-DD",
            "sport": "Run", 
            "description": "Intervals",
            "target_rooka": 80,
            "details": "Warm-up: 2x10 ankle rocks, 3x30m A-skips and butt kicks cueing rapid heel recovery (high heels). Main set: 8x1000m at threshold pace (4:05 min/km) with 1min active recoveries. Cool-down: 10 min easy jog + calf mobility.",
            "steps_json": "[{\\\"type\\\": \\"warmup\\\", \\"exerciseName\\\": \\"A-Skips & Ankle Rocks\\\", \\"condition_type\\\": \\"time\\\", \\"condition_value\\": 15, \\"target_type\\\": \\"no.target\\\"}, {\\\"type\\\": \\"repeat\\\", \\"iterations\\\": 8, \\"steps\\": [{\\\"type\\\": \\"interval\\\", \\"exerciseName\\\": \\"1000m Threshold Interval\\\", \\"condition_type\\\": \\"distance\\\", \\"condition_value\\": 1000, \\"target_type\\\": \\"pace.exact\\\", \\"target_value\\\": \\"4:05\\\"}, {\\\"type\\\": \\"recovery\\\", \\"condition_type\\\": \\"time\\\", \\"condition_value\\": 1, \\"target_type\\\": \\"heart.rate.zone\\\", \\"zone\\": 1}]}, {\\\"type\\\": \\"cooldown\\\", \\"exerciseName\\\": \\"Easy Jog & Mobility\\\", \\"condition_type\\\": \\"time\\\", \\"condition_value\\": 10, \\"target_type\\\": \\"no.target\\\"}]"
          },
          {
            "date": "YYYY-MM-DD",
            "sport": "Strength", 
            "description": "Strength: heavy legs",
            "target_rooka": 45,
            "details": "${STRENGTH_EXAMPLE_DETAILS}",
            "steps_json": ${JSON.stringify(JSON.stringify(STRENGTH_EXAMPLE_STEPS))}
          }
        ]
        \`\`\`
        *Note: Ensure "steps_json" is formatted as a stringified JSON array as shown in the examples. All exercises from details MUST be included in steps_json!*`;

                  const ctl = user.current_ctl || 0;
                  const atl = user.current_atl || 0;
                  const tsb = ctl - atl;
                  const phase = user.training_phase || "Base";

                  const userPrompt = `Please generate a 7-day training plan for me starting on ${targetDate}. 
        
        Here are my current physiological metrics to govern the volume and intensity of this block:
        - Training Phase: ${phase}
        - Fitness (CTL): ${ctl}
        - Fatigue (ATL): ${atl}
        - Form (TSB): ${tsb}

        Analyze my Form (TSB). If I am highly fatigued (negative TSB), prioritize recovery. If I am fresh (positive TSB), you can push the intensity. Give me a quick encouraging summary of the week's focus based on these metrics, and then provide the JSON block.`;

                  try {
                    let aiReply = await generateWithFallback(
                      userPrompt,
                      systemPrompt,
                      null,
                      null,
                      req.user.id,
                      "personal",
                      false,
                      { language: user.language },
                    );
                    let planUpdated = false;

                    const jsonMatch = aiReply.match(/```json([\s\S]*?)```/);
                    if (jsonMatch) {
                      try {
                        let planData = JSON.parse(jsonMatch[1]);
                        // Dated constraints (travel, illness) are enforced in code, not just prompted.
                        const planDates = planData.map((day) => day.date).filter(Boolean).sort();
                        if (planDates.length > 0) {
                          const planConstraints = await constraintsService
                            .getConstraintsForRange(req.user.id, planDates[0], planDates[planDates.length - 1])
                            .catch(() => []);
                          planData = constraintsService.repairPlan(planData, planConstraints, user.language).plan;
                        }
                        const affectedDates = [
                          ...new Set(planData.map((day) => day.date)),
                        ];

                        if (affectedDates.length > 0) {
                          const placeholders = affectedDates
                            .map(() => "?")
                            .join(",");

                          db.run(
                            `INSERT INTO deleted_micro_plan (user_id, date, sport, description, target_rooka, details, steps_json, source)
                             SELECT user_id, date, sport, description, target_rooka, details, steps_json, source
                             FROM micro_plan
                             WHERE user_id = ? AND date IN (${placeholders})
                               AND sport IS NOT NULL AND LOWER(sport) != 'rest'`,
                            [req.user.id, ...affectedDates],
                            (archiveErr) => {
                              if (archiveErr)
                                console.error(
                                  "Failed to archive old plan data before generate-plan overwrite:",
                                  archiveErr,
                                );
                            }
                          );

                          db.run(
                            `DELETE FROM micro_plan WHERE user_id = ? AND date IN (${placeholders})`,
                            [req.user.id, ...affectedDates],
                            (err) => {
                              if (err)
                                console.error(
                                  "Failed to clear old plan data:",
                                  err,
                                );

                              const stmt = db.prepare(`
                                INSERT INTO micro_plan (user_id, date, sport, description, target_rooka, details, steps_json, source, method) 
                                VALUES (?, ?, ?, ?, ?, ?, ?, 'coach', ?)
                            `);

                              planData.forEach((day) => {
                                // Seconds written into "time" become "time_sec" before the load is scored (ROO-30).
                                require('../services/stepUnits').normalizePlanDay(day);
                                stmt.run(
                                  req.user.id,
                                  day.date,
                                  day.sport,
                                  day.description,
                                  require('../services/zones').planDayTargetRooka(day),
                                  day.details,
                                  Array.isArray(day.steps)
                                    ? JSON.stringify(day.steps)
                                    : typeof day.steps_json === 'object'
                                    ? JSON.stringify(day.steps_json)
                                    : (day.steps_json || "[]"),
                                  require("../services/trainingMethods").cleanMethodKey(day.method),
                                );
                              });
                              stmt.finalize(() => {
                                planData.forEach((day) => {
                                  if (day.sport && day.sport.toLowerCase() !== "rest") {
                                    db.run(
                                      `DELETE FROM deleted_micro_plan WHERE user_id = ? AND date = ? AND LOWER(sport) = LOWER(?)`,
                                      [req.user.id, day.date, day.sport]
                                    );
                                  }
                                });
                              });
                            },
                          );
                        }

                        planUpdated = true;
                        aiReply = aiReply
                          .replace(/```json[\s\S]*?```/, "")
                          .trim();
                        aiReply = aiReply.replace(/[^.!?\n]*:\s*$/i, "").trim();
                      } catch (e) {
                        console.error("Failed to parse AI JSON block", e);
                      }
                    }

                    let mood = "default";
                    const lowerReply = aiReply.toLowerCase();
                    if (
                      lowerReply.includes("crush") ||
                      lowerReply.includes("!")
                    )
                      mood = "hype";
                    if (
                      lowerReply.includes("disappoint") ||
                      lowerReply.includes("skip")
                    )
                      mood = "disappointed";

                    const simulatedUserMessage = i18n.t(user.language, 'chat.planRequestUser');
                    const coachAcknowledgement = i18n.t(user.language, 'chat.planBuiltAck', { phase: i18n.phaseName(user.language, phase) });

                    db.run(
                      `INSERT INTO chat_history (user_id, role, content) VALUES (?, 'user', ?)`,
                      [req.user.id, simulatedUserMessage],
                    );
                    db.run(
                      `INSERT INTO chat_history (user_id, role, content, mood) VALUES (?, 'coach', ?, ?)`,
                      [req.user.id, coachAcknowledgement, mood],
                    );
                    res.json({
                      reply: aiReply,
                      mood: mood,
                      planUpdated: planUpdated,
                    });
                  } catch (e) {
                    console.error("AI Generation Error:", e);
                    res.status(500).json({ error: "AI failed to respond." });
                  }
                },
              ); // End niggles fetch
            },
          ); // End activities fetch
        },
      ); // End metrics fetch
    },
  ); // End users fetch
});
module.exports = router;
