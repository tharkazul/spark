const express = require('express');
const router = express.Router();
const db = require('../services/db');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { authenticateToken } = require('../services/auth');
const { hasAiConsent } = require("../services/aiConsent");
const { sseClients, sendSSEEvent } = require('../services/sse');
const { generateWithFallback } = require('../services/ai');
const { encrypt, decrypt } = require('../services/crypto');
const { sendPushToUser } = require('../services/pushNotificationService');
const i18n = require('../services/i18n');
const { garminAttribution } = require('../services/garminIngest');
const { stravaIdSql, wahooIdSql, othersMaySeeSql } = require('../services/stravaData');
const { wahooAttribution } = require('../services/wahooIngest');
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
  mapStravaSportToRooka,
  formatStepsForStrava,
  tagStravaActivity,
  getStravaActivity,
  triggerBackgroundSummary,
  updateUserRookaAndCheckLevel,
  triggerLevelUpCoachPrompt,
  generateQuestForUser,
  evaluateQuestsAgainstActivity,
  evaluateAndProgressQuests
} = require('../services/utils');

router.get("/api/my-profile", authenticateToken, async (req, res) => {
  try {
    const profileData = await generatePublicProfile(req.user.id, req.user.id);
    if (profileData) res.json(profileData);
    else res.status(404).json({ error: "Profile not found" });
  } catch (e) {
    console.error("Failed to generate profile for user", req.user.id, e);
    res.status(500).json({ error: "Failed to generate profile" });
  }
});

// Who may open an athlete's profile: themselves, anyone they share a connection or request
// with, and otherwise only athletes who can be found in search.
function canViewProfile(viewerId, target) {
  return new Promise((resolve) => {
    db.get(
      `SELECT u.id, u.search_privacy,
              (SELECT COUNT(*) FROM connections
                WHERE (user_id = ? AND friend_id = u.id) OR (user_id = u.id AND friend_id = ?)) AS links
         FROM users u
        WHERE (u.id = ? OR u.username = ?) AND u.deleted_at IS NULL`,
      [viewerId, viewerId, target, target],
      (err, row) => {
        if (err || !row) return resolve(false);
        resolve(String(row.id) === String(viewerId) || row.links > 0 || !row.search_privacy);
      },
    );
  });
}

router.get("/api/social/profile/:id", authenticateToken, async (req, res) => {
  const targetUserId = req.params.id;
  try {
    if (!(await canViewProfile(req.user.id, targetUserId))) {
      return res.status(404).json({ error: "User not found" });
    }
    const profileData = await generatePublicProfile(targetUserId, req.user.id);
    if (profileData) res.json(profileData);
    else res.status(404).json({ error: "User not found" });
  } catch (e) {
    console.error("Failed to generate profile for user", targetUserId, e);
    res.status(500).json({ error: "Failed to generate profile" });
  }
});

router.post("/api/social/search", authenticateToken, (req, res) => {
  const { username, query } = req.body;
  const searchTerm = String(username || query || "").trim();
  // Two characters at least, so one letter can't page through every athlete.
  if (searchTerm.length < 2) return res.json({ found: false, users: [] });
  // LIKE wildcards are matched literally.
  const likeTerm = `%${searchTerm.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

  // Name and picture only.
  db.all(
    `SELECT u.id, u.username, u.profile_picture_url,
            (SELECT status FROM connections WHERE user_id = ? AND friend_id = u.id) as status
     FROM users u
     WHERE LOWER(u.username) LIKE LOWER(?) ESCAPE '\\'
       AND (u.search_privacy = 0 OR u.search_privacy IS NULL)
       AND u.deleted_at IS NULL
     ORDER BY u.username ASC
     LIMIT 10`,
    [req.user.id, likeTerm],
    (err, rows) => {
      if (err || !rows || rows.length === 0) {
        return res.json({ found: false, users: [], user: null });
      }
      const mapped = rows.map((u) => ({
        id: u.id,
        username: u.username,
        profile_picture_url: u.profile_picture_url,
        status: u.id === req.user.id ? 'self' : (u.status || null),
      }));
      res.json({
        found: true,
        users: mapped,
        user: mapped[0],
      });
    },
  );
});

router.post("/api/social/connect", authenticateToken, (req, res) => {
  const { friendId } = req.body;
  db.run(
    `INSERT OR IGNORE INTO connections (user_id, friend_id, status) VALUES (?, ?, 'pending')`,
    [req.user.id, friendId],
    function (err) {
      db.run(
        `INSERT OR IGNORE INTO connections (user_id, friend_id, status) VALUES (?, ?, 'pending_received')`,
        [friendId, req.user.id],
        async function (err2) {
          const friendLang = await i18n.getUserLanguage(friendId);
          sendSSEEvent(friendId, "connection_request", {
            fromUserId: req.user.id,
            username: req.user.username,
          });

          // Insert chat notification message for recipient (friendId) with interactive payload
          const payloadObj = {
            type: "connection_request",
            friend_id: req.user.id,
            username: req.user.username,
            status: "pending",
          };
          const payloadJson = JSON.stringify(payloadObj);
          const chatMsg = i18n.t(friendLang, 'chat.connectionRequest', { name: req.user.username });

          db.run(
            `INSERT INTO chat_history (user_id, role, content, mood, payload_json) VALUES (?, 'coach', ?, 'support', ?)`,
            [friendId, chatMsg, payloadJson],
            (chatErr) => {
              sendSSEEvent(friendId, "unread_message", {
                message: chatMsg,
                mood: "support",
                payload_json: payloadObj,
              });
              sendPushToUser(friendId, {
                title: i18n.t(friendLang, 'push.connectionRequest.title'),
                body: i18n.t(friendLang, 'push.connectionRequest.body', { name: req.user.username }),
                data: { url: "/(tabs)/coach", type: "connection" },
                badge: 1,
              });
            }
          );

          res.json({ success: true });
        },
      );
    },
  );
});

router.post("/api/social/accept", authenticateToken, (req, res) => {
  const friendId = parseInt(req.body.friendId, 10) || req.body.friendId;
  db.run(
    `UPDATE connections SET status = 'accepted' WHERE user_id = ? AND friend_id = ?`,
    [req.user.id, friendId],
    function (err) {
      db.run(
        `UPDATE connections SET status = 'accepted' WHERE user_id = ? AND friend_id = ?`,
        [friendId, req.user.id],
        async function (err2) {
          const friendLang = await i18n.getUserLanguage(friendId);
          sendSSEEvent(friendId, "connection_accepted", {
            fromUserId: req.user.id,
            username: req.user.username,
          });
          sendPushToUser(friendId, {
            title: i18n.t(friendLang, 'push.connectionAccepted.title'),
            body: i18n.t(friendLang, 'push.connectionAccepted.body', { name: req.user.username }),
            data: { url: "/(tabs)/social", type: "connection" },
          });

          // Update recipient's existing chat history payload for this friend request to 'accepted'
          db.all(
            `SELECT id, payload_json FROM chat_history WHERE user_id = ? AND role = 'coach' AND payload_json LIKE '%connection_request%'`,
            [req.user.id],
            (err, rows) => {
              if (rows) {
                rows.forEach((row) => {
                  try {
                    const parsed = JSON.parse(row.payload_json);
                    if (parsed && (parsed.friend_id == friendId || parsed.fromUserId == friendId)) {
                      parsed.status = "accepted";
                      db.run(
                        `UPDATE chat_history SET payload_json = ? WHERE id = ?`,
                        [JSON.stringify(parsed), row.id]
                      );
                    }
                  } catch (e) {}
                });
              }
            }
          );

          // Send Coach confirmation message to the original requester (friendId)
          db.get(
            `SELECT coach_tone FROM users WHERE id = ?`,
            [friendId],
            async (err, friendUser) => {
              const confirmPayloadObj = {
                type: "connection_accepted",
                friend_id: req.user.id,
                username: req.user.username,
              };
              const confirmPayload = JSON.stringify(confirmPayloadObj);
              let confirmMsg = i18n.t(friendLang, 'chat.connectionAccepted', { name: req.user.username });

              // The requester's coach writes this, and it names the accepting athlete,
              // so both must have agreed to AI processing; otherwise the static text is used.
              const aiAllowed = (await hasAiConsent(friendId)) && (await hasAiConsent(req.user.id));
              if (friendUser && aiAllowed) {
                const prompt = `The athlete just connected with their friend ${req.user.username} on the app. Send a short 1-2 sentence message to the athlete welcoming the new connection and telling them to use the friendly competition as motivation!`;
                const sysPrompt = `You are an elite endurance coach. Your tone is: ${friendUser.coach_tone || "Friendly and motivating"}.`;
                try {
                  const aiMsg = await generateWithFallback(prompt, sysPrompt, null, null, null, "personal", false, { language: friendLang });
                  if (aiMsg) confirmMsg = aiMsg;
                } catch (e) {
                  console.error(e);
                }
              }

              db.run(
                `INSERT INTO chat_history (user_id, role, content, mood, payload_json) VALUES (?, 'coach', ?, 'hype', ?)`,
                [friendId, confirmMsg, confirmPayload],
                (err) => {
                  sendSSEEvent(friendId, "unread_message", {
                    message: confirmMsg,
                    mood: "hype",
                    payload_json: confirmPayloadObj,
                  });
                }
              );
            },
          );

          res.json({ success: true });
        },
      );
    },
  );
});

router.post(["/api/social/decline", "/api/social/reject"], authenticateToken, (req, res) => {
  const friendId = parseInt(req.body.friendId, 10) || req.body.friendId;
  db.run(
    `UPDATE connections SET status = 'declined' WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)`,
    [req.user.id, friendId, friendId, req.user.id],
    function (err) {
      // Update recipient's existing chat history payload for this friend request to 'declined'
      db.all(
        `SELECT id, payload_json FROM chat_history WHERE user_id = ? AND role = 'coach' AND payload_json LIKE '%connection_request%'`,
        [req.user.id],
        (err, rows) => {
          if (rows) {
            rows.forEach((row) => {
              try {
                const parsed = JSON.parse(row.payload_json);
                if (parsed && (parsed.friend_id == friendId || parsed.fromUserId == friendId)) {
                  parsed.status = "declined";
                  db.run(
                    `UPDATE chat_history SET payload_json = ? WHERE id = ?`,
                    [JSON.stringify(parsed), row.id]
                  );
                }
              } catch (e) {}
            });
          }
        }
      );
      res.json({ success: true });
    }
  );
});

// Ends a connection from either side. Both rows go, so the two athletes stop
// seeing each other's activities and either can send a fresh request later.
// The other athlete isn't notified.
router.post("/api/social/remove", authenticateToken, (req, res) => {
  const friendId = parseInt(req.body.friendId, 10);
  if (!friendId) return res.status(400).json({ error: "friendId is required." });
  db.run(
    `DELETE FROM connections WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)`,
    [req.user.id, friendId, friendId, req.user.id],
    (err) => {
      if (err) return res.status(500).json({ error: "Failed to remove connection." });
      sendSSEEvent(req.user.id, "feed_updated", {});
      sendSSEEvent(friendId, "feed_updated", {});
      res.json({ success: true });
    },
  );
});

router.get("/api/social/connections", authenticateToken, (req, res) => {
  db.all(
    `
        SELECT c.friend_id, c.status, u.username, u.profile_picture_url, u.subscription_tier
        FROM connections c
        JOIN users u ON c.friend_id = u.id
        WHERE c.user_id = ?
    `,
    [req.user.id],
    (err, rows) => {
      res.json({ connections: rows || [] });
    },
  );
});

router.get("/api/social/feed", authenticateToken, (req, res) => {
  db.all(
    `
        SELECT a.*, u.username, u.profile_picture_url, u.total_rooka,
               (SELECT title FROM user_titles WHERE user_id = u.id AND is_active = 1 LIMIT 1) as equipped_title,
               (SELECT COUNT(*) FROM kudos k WHERE k.activity_id = a.id) as kudos_count,
               (SELECT COUNT(*) FROM kudos k WHERE k.activity_id = a.id AND k.user_id = ?) as has_kudosed
        FROM activities a
        JOIN users u ON a.user_id = u.id
        WHERE (a.user_id = ? OR (a.user_id IN (SELECT friend_id FROM connections WHERE user_id = ? AND status = 'accepted')
                                 AND ${othersMaySeeSql("a")}))
          AND (a.is_hidden IS NULL OR a.is_hidden = 0)
        ORDER BY a.start_date DESC
        LIMIT 20
    `,
    [req.user.id, req.user.id, req.user.id],
    (err, rows) => {
      if (rows) {
        rows.forEach((r) => {
          r.user_id = r.user_id || r.id;
          r.rooka_level = getRookaLevelInfo(r.total_rooka).level;
          r.garmin_attribution = garminAttribution(r);
          r.wahoo_attribution = wahooAttribution(r);
          delete r.wahoo_values;
          if (typeof r.rooka_score === "number") {
            r.rooka_score = Math.round(r.rooka_score);
          }
          if (r.moving_time_min !== undefined && r.moving_time_min !== null) {
            r.moving_time_s = Math.round(r.moving_time_min * 60);
            r.elapsed_time_s = Math.round(r.moving_time_min * 60);
            if (r.moving_time === undefined) {
              r.moving_time = r.moving_time_s;
            }
          }
        });
      }
      res.json({ activities: rows || [] });
    },
  );
});

router.get("/api/social/leaderboard", authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;

    // Evaluate active quests for the current user and their friends before generating leaderboard
    try {
      const friends = await new Promise((resolve) => {
        db.all(
          `SELECT friend_id FROM connections WHERE user_id = ? AND status = 'accepted'`,
          [userId],
          (err, rows) => resolve(rows || []),
        );
      });
      const userIdsToEvaluate = [userId, ...friends.map((f) => f.friend_id)];
      await Promise.all(userIdsToEvaluate.map((id) => evaluateAndProgressQuests(id)));
    } catch (e) {
      console.error("Error evaluating leaderboard user quests:", e);
    }

    // Workouts with Strava data count for no one: Strava lets only the athlete see them or
    // anything worked out from them, and everyone should see the same ranking. The app tells
    // the athlete when some of their own were left out.
    const mainLeaderboard = await new Promise((resolve, reject) => {
      db.all(
        `
        SELECT u.id, u.id as user_id, u.username, u.profile_picture_url, u.total_rooka, 
               (COALESCE(SUM(a.rooka_score), 0) + COALESCE((SELECT SUM(amount) FROM bonus_points WHERE user_id = u.id AND created_at >= datetime('now', '-7 days')), 0)) as total_rooka_score, 
               SUM(a.moving_time_min) as total_minutes, COUNT(a.id) as total_activities,
               COALESCE((SELECT COUNT(*) FROM user_quests WHERE user_id = u.id AND status = 'completed' AND (completed_at >= datetime('now', '-7 days') OR (completed_at IS NULL AND created_at >= datetime('now', '-7 days')))), 0) as quests_completed_7d,
               COALESCE((SELECT SUM(amount) FROM bonus_points WHERE user_id = u.id AND reason LIKE 'Quest Completed%' AND created_at >= datetime('now', '-7 days')), (SELECT SUM(reward_points) FROM user_quests WHERE user_id = u.id AND status = 'completed' AND (completed_at >= datetime('now', '-7 days') OR (completed_at IS NULL AND created_at >= datetime('now', '-7 days')))), 0) as quest_rooka_7d
        FROM users u
        LEFT JOIN activities a ON a.user_id = u.id AND a.start_date >= datetime('now', '-7 days') AND (u.rooka_start_date IS NULL OR substr(a.start_date, 1, 10) >= substr(u.rooka_start_date, 1, 10))
             AND ${othersMaySeeSql("a")}
        WHERE (u.id = ? OR u.id IN (SELECT friend_id FROM connections WHERE user_id = ? AND status = 'accepted'))
          AND u.deleted_at IS NULL
        GROUP BY u.id
        ORDER BY total_rooka_score DESC
    `,
        [userId, userId],
        (err, rows) => {
          if (err) return reject(err);
          if (rows) {
            rows.forEach((r) => {
              r.user_id = r.id;
              r.rooka_level = getRookaLevelInfo(r.total_rooka).level;
              if (typeof r.total_rooka_score === "number") {
                r.total_rooka_score = Math.round(r.total_rooka_score);
              }
            });
          }
          resolve(rows || []);
        },
      );
    });

    const completedQuests = await new Promise((resolve) => {
      db.all(
        `
            SELECT id, user_id, description, reward_points, completed_at, created_at
            FROM user_quests
            WHERE status = 'completed'
              AND (completed_at >= datetime('now', '-7 days') OR (completed_at IS NULL AND created_at >= datetime('now', '-7 days')))
              AND (user_id = ? OR user_id IN (SELECT friend_id FROM connections WHERE user_id = ? AND status = 'accepted'))
        `,
        [userId, userId],
        (err, rows) => {
          if (err) return resolve([]);
          resolve(rows || []);
        },
      );
    });

    const questLeaderboard = mainLeaderboard.map((user) => {
      const userQuests = completedQuests.filter((q) => q.user_id === user.id);
      const total_quest_rooka = userQuests.reduce((sum, q) => sum + (q.reward_points || 0), 0);
      return {
        id: user.id,
        user_id: user.id,
        username: user.username,
        profile_picture_url: user.profile_picture_url,
        rooka_level: user.rooka_level,
        quests_completed_7d: userQuests.length,
        completed_quests_count: userQuests.length,
        total_quest_rooka: Math.round(total_quest_rooka),
        quests: userQuests.map((q) => ({ description: q.description, points: Math.round(q.reward_points || 0) })),
      };
    });

    questLeaderboard.sort((a, b) => {
      if (b.completed_quests_count !== a.completed_quests_count) {
        return b.completed_quests_count - a.completed_quests_count;
      }
      if (b.total_quest_rooka !== a.total_quest_rooka) {
        return b.total_quest_rooka - a.total_quest_rooka;
      }
      return a.username.localeCompare(b.username);
    });

    const topActivities = await new Promise((resolve) => {
      db.all(
        `
            SELECT a.id, a.user_id, a.name, a.sport_type, a.distance_km, a.moving_time_min, a.rooka_score, a.start_date,
                   u.username, u.profile_picture_url, u.total_rooka
            FROM activities a
            JOIN users u ON a.user_id = u.id
            WHERE (u.id = ? OR u.id IN (SELECT friend_id FROM connections WHERE user_id = ? AND status = 'accepted'))
              AND ${othersMaySeeSql("a")}
              AND (a.is_hidden IS NULL OR a.is_hidden = 0)
              AND a.start_date >= datetime('now', '-7 days') AND (u.rooka_start_date IS NULL OR substr(a.start_date, 1, 10) >= substr(u.rooka_start_date, 1, 10))
            ORDER BY a.rooka_score DESC, a.start_date DESC
            LIMIT 3
        `,
        [userId, userId],
        (err, rows) => {
          if (err) return resolve([]);
          if (rows) {
            rows.forEach((r) => {
              r.rooka_level = getRookaLevelInfo(r.total_rooka).level;
              if (typeof r.rooka_score === "number") {
                r.rooka_score = Math.round(r.rooka_score);
              }
            });
          }
          resolve(rows || []);
        },
      );
    });

    const leftOut = await new Promise((resolve) => {
      db.get(
        `SELECT MAX(${stravaIdSql("a")} IS NOT NULL) AS strava, MAX(${wahooIdSql("a")} IS NOT NULL) AS wahoo
           FROM activities a
          WHERE a.user_id = ? AND a.start_date >= datetime('now', '-7 days')
            AND (a.is_hidden IS NULL OR a.is_hidden = 0)`,
        [userId],
        (err, row) => resolve((!err && row) || {}),
      );
    });

    res.json({
      leaderboard: mainLeaderboard,
      questLeaderboard,
      topActivities,
      // The athlete's own Strava and Wahoo workouts of this week are not in the ranking.
      strava_excluded: Boolean(leftOut.strava),
      wahoo_excluded: Boolean(leftOut.wahoo),
    });
  } catch (e) {
    console.error("Error loading full leaderboard data:", e);
    res.status(500).json({ error: "Failed to load leaderboard data." });
  }
});

router.post("/api/social/kudos", authenticateToken, (req, res) => {
  const { activityId } = req.body;
  db.get(
    `SELECT user_id FROM kudos WHERE activity_id = ? AND user_id = ?`,
    [activityId, req.user.id],
    (err, row) => {
      if (row) {
        db.run(
          `DELETE FROM kudos WHERE activity_id = ? AND user_id = ?`,
          [activityId, req.user.id],
          () => res.json({ success: true, added: false }),
        );
        return;
      }

      // Sparks are encouragement from friends: only activities of accepted connections,
      // never your own (that only inflated the count). Taking one back (above) still works.
      // A workout with Strava or Wahoo data is only the athlete's own to see, so it can't be sparked.
      db.get(
        `SELECT a.user_id, a.name FROM activities a
          WHERE a.id = ? AND a.user_id IN (SELECT friend_id FROM connections WHERE user_id = ? AND status = 'accepted')
            AND ${othersMaySeeSql("a")}`,
        [activityId, req.user.id],
        (permErr, act) => {
          if (permErr || !act || String(act.user_id) === String(req.user.id)) {
            return res.status(403).json({ error: "You can only spark activities of your connections." });
          }
          db.run(
            `INSERT INTO kudos (activity_id, user_id) VALUES (?, ?)`,
            [activityId, req.user.id],
            () => {
              res.json({ success: true, added: true });

              sendSSEEvent(act.user_id, "kudos_received", {
                activityName: act.name,
                fromUsername: req.user.username || "Someone",
              });

              db.get(
                `SELECT coach_tone, language FROM users WHERE id = ?`,
                [act.user_id],
                async (err, coachUser) => {
                  const ownerLang = i18n.normalizeLang(coachUser && coachUser.language);
                  sendPushToUser(act.user_id, {
                    title: i18n.t(ownerLang, 'push.spark.title'),
                    body: i18n.t(ownerLang, 'push.spark.body', { name: req.user.username || i18n.t(ownerLang, 'common.aFriend'), activity: act.name || i18n.t(ownerLang, 'common.activity') }),
                    data: { url: "/(tabs)/social", type: "spark" },
                  });

                  // The coach message names the sender, so both athletes must have agreed to AI processing.
                  const aiAllowed = (await hasAiConsent(act.user_id)) && (await hasAiConsent(req.user.id));
                  if (!coachUser || !aiAllowed) return;

                  const prompt = `The athlete just received a Spark (a like/kudos) from their friend ${req.user.username || "Someone"} on their activity "${act.name}". Send a very short 1-sentence message to the athlete acknowledging this and hyping them up.`;
                  const sysPrompt = `You are an elite endurance coach. Your tone is: ${coachUser.coach_tone || "Friendly and motivating"}.`;
                  try {
                    const msg = await generateWithFallback(prompt, sysPrompt, null, null, null, "personal", false, { language: ownerLang });
                    db.run(
                      `INSERT INTO chat_history (user_id, role, content, mood) VALUES (?, 'coach', ?, 'hype')`,
                      [act.user_id, msg],
                      (err) => {
                        if (!err) sendSSEEvent(act.user_id, "unread_message", { message: msg, mood: "hype" });
                      },
                    );
                  } catch (e) {
                    console.error(e);
                  }
                },
              );
            },
          );
        },
      );
    },
  );
});

router.post("/api/social/invite", authenticateToken, (req, res) => {
  const { micro_plan_id, invitee_ids, location, time } = req.body;
  if (!micro_plan_id || !invitee_ids || !Array.isArray(invitee_ids) || !invitee_ids.length) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  // Look up the micro_plan item
  db.get(
    `SELECT * FROM micro_plan WHERE id = ? AND user_id = ?`,
    [micro_plan_id, req.user.id],
    (err, plan) => {
      if (err || !plan) {
        console.error("Workout not found in DB for invite. ID:", micro_plan_id, "user:", req.user.id);
        return res.status(404).json({ error: "Workout not found" });
      }

      db.get(
        `SELECT username, profile_picture_url FROM users WHERE id = ?`,
        [req.user.id],
        (err, inviterUser) => {
          const inviterName = inviterUser?.username || req.user.username || "Friend";
          const inviterAvatar = inviterUser?.profile_picture_url || null;

          [...new Set(invitee_ids)].forEach(async (inviteeId) => {
            // Already invited to this workout and not declined (a double tap on Send,
            // or the invite sheet opened twice): don't send a second invitation.
            const already = await new Promise((resolve) =>
              db.get(
                `SELECT id FROM event_invitations WHERE inviter_id = ? AND invitee_id = ? AND micro_plan_id = ? AND status IN ('pending', 'accepted')`,
                [req.user.id, inviteeId, micro_plan_id],
                (e, row) => resolve(e ? null : row)
              )
            );
            if (already) return;
            const inviteeLang = await i18n.getUserLanguage(inviteeId);
            db.run(
              `INSERT INTO event_invitations (inviter_id, invitee_id, micro_plan_id, location, time) VALUES (?, ?, ?, ?, ?)`,
              [req.user.id, inviteeId, micro_plan_id, location || '', time || ''],
              function (err) {
                if (err) {
                  console.error("Error creating event_invitations:", err);
                  return;
                }
                const inviteId = this.lastID;

                const payloadObj = {
                  type: 'event_invite',
                  invite_id: inviteId,
                  micro_plan_id: micro_plan_id,
                  sport: plan.sport,
                  date: plan.date,
                  description: plan.description || 'Workout',
                  inviter_name: inviterName,
                  inviter_avatar: inviterAvatar,
                  location: location || '',
                  time: time || '',
                  status: 'pending',
                };

                const locStr = location ? `\n${i18n.t(inviteeLang, 'common.location')}: ${location}` : '';
                const timeStr = time ? `\n${i18n.t(inviteeLang, 'common.time')}: ${time}` : '';
                const inviteeMsg = i18n.t(inviteeLang, 'chat.eventInvite', {
                  inviter: inviterName,
                  sport: i18n.sportLabel(inviteeLang, plan.sport),
                  description: plan.description || i18n.t(inviteeLang, 'common.workout'),
                  dateLabel: i18n.t(inviteeLang, 'common.date'),
                  date: plan.date,
                  extra: `${locStr}${timeStr}`,
                });

                db.run(
                  `INSERT INTO chat_history (user_id, role, content, mood, payload_json) VALUES (?, 'coach', ?, 'support', ?)`,
                  [inviteeId, inviteeMsg, JSON.stringify(payloadObj)],
                  (err) => {
                    if (!err) {
                      sendSSEEvent(inviteeId, "unread_message", {
                        message: inviteeMsg,
                        mood: "support",
                        payload_json: payloadObj,
                      });
                      sendPushToUser(inviteeId, {
                        title: i18n.t(inviteeLang, 'push.eventInvite.title'),
                        body: i18n.t(inviteeLang, 'push.eventInvite.body', { name: inviterName, sport: i18n.sportLabel(inviteeLang, plan.sport), date: plan.date }),
                        data: { url: "/(tabs)/coach", type: "event_invite" },
                      });
                    }
                  }
                );
              }
            );
          });

          res.json({ success: true });
        }
      );
    }
  );
});

router.get("/api/social/invite/:plan_id", authenticateToken, (req, res) => {
  db.all(
    `SELECT invitee_id, status FROM event_invitations WHERE micro_plan_id = ? AND inviter_id = ?`,
    [req.params.plan_id, req.user.id],
    (err, invites) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ invites: invites || [] });
    }
  );
});

router.post("/api/social/invite/:id/accept", authenticateToken, (req, res) => {
  const inviteId = req.params.id;
  db.get(
    `SELECT * FROM event_invitations WHERE id = ? AND invitee_id = ?`,
    [inviteId, req.user.id],
    (err, invite) => {
      if (err || !invite) return res.status(404).json({ error: "Invite not found" });
      if (invite.status !== 'pending') return res.status(400).json({ error: "Invite already processed" });

      db.run(`UPDATE event_invitations SET status = 'accepted' WHERE id = ?`, [inviteId]);

      // Update invitee's chat history payload to 'accepted'
      db.all(
        `SELECT id, payload_json FROM chat_history WHERE user_id = ? AND role = 'coach' AND payload_json LIKE '%event_invite%'`,
        [req.user.id],
        (err, rows) => {
          if (rows) {
            rows.forEach((row) => {
              try {
                const parsed = JSON.parse(row.payload_json);
                if (parsed && (String(parsed.invite_id) === String(inviteId) || String(parsed.id) === String(inviteId))) {
                  parsed.status = 'accepted';
                  db.run(
                    `UPDATE chat_history SET payload_json = ? WHERE id = ?`,
                    [JSON.stringify(parsed), row.id]
                  );
                }
              } catch (e) {}
            });
          }
        }
      );

      // Copy workout to invitee's micro_plan
      db.get(`SELECT * FROM micro_plan WHERE id = ?`, [invite.micro_plan_id], (err, plan) => {
        if (plan) {
          db.run(
            `INSERT INTO micro_plan (user_id, date, sport, description, target_rooka, details, steps_json, source) VALUES (?, ?, ?, ?, ?, ?, ?, 'user')`,
            [
              req.user.id,
              plan.date,
              plan.sport,
              plan.description,
              plan.target_rooka || 0,
              plan.details || '',
              require("../services/stepUnits").normalizeStepsJson(plan.steps_json || '[]'),
            ],
            (err) => {
              if (!err) {
                sendSSEEvent(req.user.id, "plan_updated", {});
              }
            }
          );

          // Notify inviter
          db.get(`SELECT username FROM users WHERE id = ?`, [req.user.id], async (err, acceptor) => {
            const inviterLang = await i18n.getUserLanguage(invite.inviter_id);
            const acceptorName = acceptor ? acceptor.username : i18n.t(inviterLang, 'common.someone');
            const inviterMsg = i18n.t(inviterLang, 'chat.inviteAccepted', { name: acceptorName, sport: i18n.sportLabel(inviterLang, plan.sport), date: plan.date });
            db.run(
              `INSERT INTO chat_history (user_id, role, content, mood) VALUES (?, 'coach', ?, 'hype')`,
              [invite.inviter_id, inviterMsg],
              () => {
                sendSSEEvent(invite.inviter_id, "unread_message", { message: inviterMsg, mood: "hype" });
                sendPushToUser(invite.inviter_id, {
                  title: i18n.t(inviterLang, 'push.inviteAccepted.title'),
                  body: i18n.t(inviterLang, 'push.inviteAccepted.body', { name: acceptorName, sport: i18n.sportLabel(inviterLang, plan.sport), date: plan.date }),
                  data: { url: "/(tabs)/coach", type: "invite_accepted" },
                });
              }
            );
          });
        }
      });

      res.json({ success: true });
    }
  );
});

router.post("/api/social/invite/:id/decline", authenticateToken, (req, res) => {
  const inviteId = req.params.id;
  db.get(
    `SELECT * FROM event_invitations WHERE id = ? AND invitee_id = ?`,
    [inviteId, req.user.id],
    (err, invite) => {
      if (err || !invite) return res.status(404).json({ error: "Invite not found" });
      if (invite.status !== 'pending') return res.status(400).json({ error: "Invite already processed" });

      db.run(`UPDATE event_invitations SET status = 'declined' WHERE id = ?`, [inviteId]);

      // Update invitee's chat history payload to 'declined'
      db.all(
        `SELECT id, payload_json FROM chat_history WHERE user_id = ? AND role = 'coach' AND payload_json LIKE '%event_invite%'`,
        [req.user.id],
        (err, rows) => {
          if (rows) {
            rows.forEach((row) => {
              try {
                const parsed = JSON.parse(row.payload_json);
                if (parsed && (String(parsed.invite_id) === String(inviteId) || String(parsed.id) === String(inviteId))) {
                  parsed.status = 'declined';
                  db.run(
                    `UPDATE chat_history SET payload_json = ? WHERE id = ?`,
                    [JSON.stringify(parsed), row.id]
                  );
                }
              } catch (e) {}
            });
          }
        }
      );

      res.json({ success: true });
    }
  );
});

module.exports = router;
