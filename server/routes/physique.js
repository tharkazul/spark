const express = require('express');
const { resolveCoachName } = require("../services/coachPersona");
const {
  normalizeNigglePart,
  nigglePartsMatch,
  isMoreSpecificPart,
} = require("../services/niggleParts");
const i18n = require("../services/i18n");
const router = express.Router();
const db = require('../services/db');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { imageUploadOptions } = require("../services/imageUpload");


const profileStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, "../public/uploads/profiles");
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `profile_${req.user.id}_${Date.now()}${ext}`);
  },
});
const uploadProfile = multer({ storage: profileStorage, ...imageUploadOptions });
const { authenticateToken } = require('../services/auth');
const { requireAiConsent, hasAiConsent } = require("../services/aiConsent");
const { sseClients, sendSSEEvent } = require('../services/sse');
const { generateWithFallback } = require('../services/ai');
const { encrypt, decrypt } = require('../services/crypto');
const { localDateString } = require('../services/timezone');
const {
  matchGarminExercise,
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
  syncAllStravaUsersOnStartup,
  triggerBackgroundSummary,
  updateUserRookaAndCheckLevel,
  triggerLevelUpCoachPrompt,
  generateQuestForUser,
  evaluateQuestsAgainstActivity
} = require('../services/utils');

router.post("/api/user/cycle/log", authenticateToken, (req, res) => {
  const { cycleStartDate } = req.body;
  db.run(
    `UPDATE users SET last_cycle_start = ? WHERE id = ?`,
    [cycleStartDate, req.user.id],
    function (err) {
      if (err)
        return res.status(500).json({ error: "Failed to log cycle start." });
      res.json({ message: "Cycle logged successfully!" });
    },
  );
});

router.post("/api/weight", authenticateToken, (req, res) => {
  const { date, weight_kg, body_fat_percent, bmi, lean_mass_kg } = req.body;

  if (!weight_kg) return res.status(400).json({ error: "Weight is required." });

  db.run(
    `INSERT INTO biometrics (user_id, date, weight_kg, body_fat_percent, bmi, lean_mass_kg) 
         VALUES (?, ?, ?, ?, ?, ?) 
         ON CONFLICT(user_id, date) 
         DO UPDATE SET weight_kg=excluded.weight_kg, body_fat_percent=excluded.body_fat_percent, bmi=excluded.bmi, lean_mass_kg=excluded.lean_mass_kg`,
    [
      req.user.id,
      date,
      weight_kg,
      body_fat_percent || null,
      bmi || null,
      lean_mass_kg || null,
    ],
    (err) => {
      if (err) return res.status(500).json({ error: "Failed to log weight." });
      res.json({ success: true });
    },
  );
});

router.get("/api/niggles/active", authenticateToken, (req, res) => {
  db.all(
    `SELECT * FROM athlete_niggles WHERE user_id = ? AND status = 'active'`,
    [req.user.id],
    (err, rows) => {
      if (err)
        return res
          .status(500)
          .json({ error: "Failed to fetch active niggles." });
      res.json(rows);
    },
  );
});

router.post("/api/niggles", authenticateToken, (req, res) => {
  const { body_part, severity, notes } = req.body;
  const canonicalPart = normalizeNigglePart(body_part);
  if (!canonicalPart || !severity)
    return res
      .status(400)
      .json({ error: "Body part and severity are required." });

  db.all(
    `SELECT id, body_part FROM athlete_niggles WHERE user_id = ? AND status = 'active'`,
    [req.user.id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: "Database error." });

      const row =
        (rows || []).find((r) => normalizeNigglePart(r.body_part) === canonicalPart) ||
        (rows || []).find((r) => nigglePartsMatch(r.body_part, canonicalPart));

      if (row) {
        const updatedPart = isMoreSpecificPart(row.body_part, canonicalPart)
          ? canonicalPart
          : normalizeNigglePart(row.body_part) || row.body_part;
        // Update existing active niggle
        db.run(
          `UPDATE athlete_niggles SET body_part = ?, severity = ?, notes = ? WHERE id = ?`,
          [updatedPart, severity, notes || "", row.id],
          (updateErr) => {
            if (updateErr)
              return res
                .status(500)
                .json({ error: "Failed to update niggle." });
            triggerBackgroundSummary(req.user.id);
            res.json({ success: true });
          },
        );
      } else {
        // Insert new niggle
        db.run(
          `INSERT INTO athlete_niggles (user_id, body_part, severity, notes, status) VALUES (?, ?, ?, ?, 'active')`,
          [req.user.id, canonicalPart, severity, notes || ""],
          (insertErr) => {
            if (insertErr)
              return res.status(500).json({ error: "Failed to log niggle." });
            triggerBackgroundSummary(req.user.id);
            res.json({ success: true });
          },
        );
      }
    },
  );
});

const handleResolveNiggle = (req, res) => {
  const niggleId = req.params.id;
  db.run(
    `UPDATE athlete_niggles SET status = 'resolved', resolved_date = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?`,
    [niggleId, req.user.id],
    (err) => {
      if (err)
        return res.status(500).json({ error: "Failed to resolve niggle." });
      triggerBackgroundSummary(req.user.id);
      res.json({ success: true });
    },
  );
};

router.put("/api/niggles/:id/resolve", authenticateToken, handleResolveNiggle);
router.post("/api/niggles/:id/resolve", authenticateToken, handleResolveNiggle);

router.get("/api/fatigue", authenticateToken, (req, res) => {
  db.all(
    `SELECT body_part, fatigue_score, development_score, last_updated FROM athlete_muscle_status WHERE user_id = ?`,
    [req.user.id],
    (err, rows) => {
      if (err) {
        console.error("DB Error in /api/fatigue:", err);
        return res.status(500).json({ error: "Failed to fetch muscle status.", details: err.message });
      }
      
      const enhancedRows = (rows || []).map(row => {
          let status = 'fresh';
          if (row.fatigue_score > 30) {
              status = 'fatigued';
          } else if (row.development_score > 20) {
              status = 'prime_development';
          }
          return { ...row, status };
      });
      
      res.json(enhancedRows);
    }
  );
});

const { userLimits } = require("../services/rateLimit");

router.get("/api/fatigue/insight", authenticateToken, userLimits.heavyRead, requireAiConsent, (req, res) => {
  db.get(
    `SELECT daily_token_usage, daily_token_limit, token_bonus, token_bonus_until, subscription_tier, rooka_start_date, created_at FROM users WHERE id = ?`,
    [req.user.id],
    (uErr, userRow) => {
      const { getEffectiveTokenLimit } = require("../services/utils");
      if (userRow && (userRow.daily_token_usage || 0) >= getEffectiveTokenLimit(userRow)) {
        return res.json({ insight: i18n.t(req.user.language, "physique.insightFallback") });
      }
      db.all(
        `SELECT body_part, fatigue_score, development_score FROM athlete_muscle_status WHERE user_id = ?`,
        [req.user.id],
        async (err, rows) => {
          if (err) return res.status(500).json({ error: "Failed to fetch muscle status." });
          
          db.all(
            `SELECT body_part, severity, notes FROM athlete_niggles WHERE user_id = ? AND status = 'active'`,
            [req.user.id],
            async (niggleErr, niggles) => {
              if (niggleErr) return res.status(500).json({ error: "Failed to fetch niggles." });

              const prompt = `
              You are the athlete's AI athletic coach. Analyze the user's current muscle fatigue, development scores, and active injuries.
              Write exactly 1-2 short, encouraging sentences summarizing their current physical state and giving a brief recommendation for today's training focus.
              Keep it very concise, empathetic, and conversational.
              
              Muscle Data: ${JSON.stringify(rows || [])}
              Active Injuries: ${JSON.stringify(niggles || [])}
              `;

              try {
                const aiResponse = await generateWithFallback(prompt, null, null, null, req.user.id, "personal", false, { language: req.user.language });
                res.json({ insight: aiResponse || i18n.t(req.user.language, "physique.insightLoading") });
              } catch (e) {
                console.error("AI Insight Error:", e);
                res.json({ insight: i18n.t(req.user.language, "physique.insightFallback") });
              }
            }
          );
        }
      );
    }
  );
});

router.get("/api/niggles/history", authenticateToken, (req, res) => {
  db.all(
    `SELECT id, body_part, severity, notes, status, reported_date, resolved_date FROM athlete_niggles WHERE user_id = ? ORDER BY reported_date DESC`,
    [req.user.id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: "Failed to fetch niggles history." });
      res.json(rows || []);
    }
  );
});

router.get("/api/physique", authenticateToken, (req, res) => {
  db.all(
    `SELECT * FROM physique_logs WHERE user_id = ? ORDER BY date DESC, created_at DESC LIMIT 50`,
    [req.user.id],
    (err, rows) => {
      if (err)
        return res
          .status(500)
          .json({ error: "Failed to fetch physique logs." });
      res.json(rows);
    },
  );
});

const SAFE_CHAT_IMAGE_RE = /^img_\d+_[A-Za-z0-9_-]+\.(?:jpe?g|png|webp|heic|gif)$/i;

router.get("/api/images/chat/:filename", authenticateToken, (req, res) => {
  const filename = path.basename(String(req.params.filename || ""));
  if (!SAFE_CHAT_IMAGE_RE.test(filename) || !filename.startsWith(`img_${req.user.id}_`)) {
    return res
      .status(403)
      .json({ error: "Forbidden: You do not have access to this image." });
  }
  let filePath = path.join(__dirname, "../secure_uploads/chat_images", filename);
  if (!fs.existsSync(filePath)) {
    filePath = path.join(__dirname, "secure_uploads/chat_images", filename);
  }
  if (!fs.existsSync(filePath)) return res.status(404).send("Not found");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; sandbox");
  res.sendFile(filePath);
});

router.post(
  "/api/physique",
  authenticateToken,
  async (req, res) => {
    const { weight_kg, sleep_quality, fatigue_level, notes } = req.body;
    // One calendar day, on the athlete's clock (ROO-10). Older apps sent a UTC timestamp
    // or no date at all, so the plan lookup below found nothing and the coach called
    // a training day a rest day.
    const rawDate = req.body.date;
    let date = localDateString(new Date(), req.user.timezone);
    if (typeof rawDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) date = rawDate;
    else if (rawDate && !isNaN(new Date(rawDate).getTime())) date = localDateString(new Date(rawDate), req.user.timezone);

    db.run(
      `INSERT INTO physique_logs (user_id, date, weight_kg, sleep_quality, fatigue_level, notes) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        req.user.id,
        date,
        weight_kg || null,
        sleep_quality || null,
        fatigue_level || null,
        notes || null,
      ],
      async function (err) {
        if (err)
          return res
            .status(500)
            .json({ error: "Failed to save physique log." });

        // Also insert weight into biometrics for charting
        if (weight_kg) {
          db.run(
            `INSERT INTO biometrics (user_id, date, weight_kg) VALUES (?, ?, ?) ON CONFLICT(user_id, date) DO UPDATE SET weight_kg=excluded.weight_kg`,
            [req.user.id, date, weight_kg],
          );
        }

        res.json({ success: true });

        // Proactive AI Coach message
        if (!(await hasAiConsent(req.user.id))) return;
        try {
          let prompt = `The athlete just logged their daily physique and wellness data for ${date}.\\n`;
          if (weight_kg) prompt += `Weight: ${weight_kg}kg\\n`;
          if (sleep_quality)
            prompt += `Sleep Quality (1-5): ${sleep_quality}\\n`;
          if (fatigue_level)
            prompt += `Fatigue Level (1-5): ${fatigue_level}\\n`;
          if (notes) prompt += `Notes: ${notes}\\n`;

          db.all(
            `SELECT sport, description, target_rooka FROM micro_plan WHERE user_id = ? AND date = ?`,
            [req.user.id, date],
            (err, planRows) => {
              if (planRows && planRows.length > 0) {
                prompt +=
                  `Their planned workouts for today are: ` +
                  planRows
                    .map((r) => `${r.sport} (${r.description})`)
                    .join(", ") +
                  `.\\n`;
              } else {
                prompt += `They have a Rest day planned for today.\\n`;
              }

              prompt += `Review their status. Keep it under 2 sentences, act as their friendly elite endurance coach, and give them a short piece of advice or encouragement based on their numbers.`;

              db.get(
                "SELECT coach_tone, coach_name, language FROM users WHERE id = ?",
                [req.user.id],
                async (err, row) => {
                  const tone = row ? row.coach_tone : "Friendly";
                  const systemPrompt = `You are ${resolveCoachName(row)}, an elite endurance coach. Your tone is: ${tone}. Act like a real human in a continuous text message thread.`;
                  try {
                    const aiReply = await generateWithFallback(
                      prompt,
                      systemPrompt,
                      null,
                      null,
                      req.user.id,
                      "personal",
                      false,
                      { language: row ? row.language : req.user.language },
                    );
                    db.run(
                      `INSERT INTO chat_history (user_id, role, content, mood) VALUES (?, 'coach', ?, 'support')`,
                      [req.user.id, aiReply],
                    );
                    sendSSEEvent(req.user.id, "unread_message", {
                      message: aiReply,
                      mood: "support",
                    });
                  } catch (e) {
                    console.error(
                      "Proactive AI generation for physique failed:",
                      e,
                    );
                  }
                },
              );
            },
          );
        } catch (e) {
          console.error("Proactive AI generation for physique failed:", e);
        }
      },
    );
  },
);

router.delete("/api/physique/:id", authenticateToken, (req, res) => {
  // First find the date so we can optionally remove the biometric weight log for that day
  db.get(
    `SELECT date FROM physique_logs WHERE id = ? AND user_id = ?`,
    [req.params.id, req.user.id],
    (err, row) => {
      if (!row) return res.status(404).json({ error: "Log not found." });

      db.run(
        `DELETE FROM physique_logs WHERE id = ? AND user_id = ?`,
        [req.params.id, req.user.id],
        (err) => {
          if (err)
            return res.status(500).json({ error: "Failed to delete log." });

          // Clear only weight_kg on biometrics (or restore an earlier log's weight on that day)
          // so Garmin / Apple Health sleep, HRV, resting HR, steps, and VO2max are never wiped.
          db.run(
            `UPDATE biometrics
                SET weight_kg = (
                  SELECT p.weight_kg
                    FROM physique_logs p
                   WHERE p.user_id = ? AND p.date = ? AND p.weight_kg IS NOT NULL
                   ORDER BY p.created_at DESC, p.id DESC
                   LIMIT 1
                )
              WHERE user_id = ? AND date = ?`,
            [req.user.id, row.date, req.user.id, row.date],
          );

          res.json({ success: true });
        },
      );
    },
  );
});



// Bump when the nutrition prompt changes how the protocol reads, so today's cached
// protocols are written again under the new prompt. v2: short labels, no paragraphs.
const NUTRITION_PROMPT_VERSION = 2;

router.get("/api/physique/nutrition", authenticateToken, requireAiConsent, async (req, res) => {
  // The athlete's own day: the macros start over at their midnight, not Amsterdam's (ROO-10).
  const todayStr = localDateString(new Date(), req.user.timezone);

  const sendNutritionResponse = (protocol) => {
    db.get(
      `SELECT logged_carbs, logged_protein, logged_fat, items_summary FROM daily_diet_logs WHERE user_id = ? AND date = ?`,
      [req.user.id, todayStr],
      (err, dietRow) => {
        db.get(
          `SELECT carbs, protein, fat FROM nutrition_intake WHERE user_id = ? AND date = ?`,
          [req.user.id, todayStr],
          (err2, intakeRow) => {
            const loggedCarbs = Math.round((dietRow && dietRow.logged_carbs) || (intakeRow && intakeRow.carbs) || 0);
            const loggedProtein = Math.round((dietRow && dietRow.logged_protein) || (intakeRow && intakeRow.protein) || 0);
            const loggedFat = Math.round((dietRow && dietRow.logged_fat) || (intakeRow && intakeRow.fat) || 0);
            const itemsSummary = dietRow ? (dietRow.items_summary || "") : "";
            const loggedItems = itemsSummary ? itemsSummary.split(",").map((s) => s.trim()).filter(Boolean) : [];

            const protocolCarbs = Number(protocol.carbs || 300);
            const protocolProtein = Number(protocol.protein || 140);
            const protocolFat = Number(protocol.fat || 65);

            res.json({
              title: protocol.title || "Daily Nutrition Protocol",
              rationale: protocol.rationale || "",
              carbs: protocolCarbs,
              carbsTarget: protocolCarbs,
              protein: protocolProtein,
              proteinTarget: protocolProtein,
              fat: protocolFat,
              fatTarget: protocolFat,
              loggedCarbs,
              loggedProtein,
              loggedFat,
              loggedItems,
              timing: protocol.timing || [],
              suggested: protocol,
              intake: {
                carbs: loggedCarbs,
                protein: loggedProtein,
                fat: loggedFat,
              },
            });
          }
        );
      }
    );
  };

  db.get(
    `SELECT protocol_json FROM nutrition_protocols WHERE user_id = ? AND date = ?`,
    [req.user.id, todayStr],
    async (err, cachedRow) => {
      if (cachedRow && cachedRow.protocol_json) {
        try {
          const cached = JSON.parse(cachedRow.protocol_json);
          // Regenerate when the athlete switched language since this protocol was cached,
          // or when it was written under an older prompt (long paragraphs before v2).
          if (
            (cached._lang || "en") === i18n.normalizeLang(req.user.language) &&
            (cached._v || 1) >= NUTRITION_PROMPT_VERSION
          ) {
            return sendNutritionResponse(cached);
          }
        } catch (e) {
          // Parse error, ignore and regenerate
          console.error("Cache parse error", e);
        }
      }

      db.get(
        `SELECT weight_kg FROM biometrics WHERE user_id = ? ORDER BY date DESC LIMIT 1`,
        [req.user.id],
        async (err, weightRow) => {
          const weight = weightRow ? weightRow.weight_kg : 75; // Default to 75kg if unknown
          const phase = await getUserMacroPhase(req.user.id);

          db.get(
            `SELECT subscription_tier, athlete_context, long_term_memory FROM users WHERE id = ?`,
            [req.user.id],
            (err, userRow) => {
              if (userRow && userRow.subscription_tier === 'free') {
                return sendNutritionResponse({
                  title: i18n.t(req.user.language, "physique.nutritionLockedTitle"),
                  rationale: i18n.t(req.user.language, "physique.nutritionLockedRationale"),
                  carbs: 0,
                  protein: 0,
                  fat: 0
                });
              }

              const athleteContext = userRow ? userRow.athlete_context : "";
              const longTermMemory = userRow ? userRow.long_term_memory : "";

              // Fetch today's completed activities with details (if any)
              db.all(
                `SELECT name, sport_type, rooka_score, distance_km, moving_time_min FROM activities WHERE user_id = ? AND date(start_date) = ?`,
                [req.user.id, todayStr],
                (err, actualActs) => {
                  let actualRooka = 0;
                  let completedSummary = "";

                  if (actualActs && actualActs.length > 0) {
                    const actSummaries = actualActs.map((act) => {
                      actualRooka += act.rooka_score || 0;
                      const nameStr = act.name || "Workout";
                      const sportStr = act.sport_type || "Exercise";
                      const distStr = act.distance_km ? `${act.distance_km.toFixed(1)}km` : "";
                      const timeStr = act.moving_time_min ? `${Math.round(act.moving_time_min)}m` : "";
                      const detailsStr = [sportStr, distStr, timeStr, `${Math.round(act.rooka_score || 0)} rooka Points`]
                        .filter(Boolean)
                        .join(", ");
                      return `${nameStr} (${detailsStr})`;
                    });
                    completedSummary = actSummaries.join("; ");
                  }

                  db.all(
                    `SELECT sport, description, target_rooka FROM micro_plan WHERE user_id = ? AND date = ?`,
                    [req.user.id, todayStr],
                    async (err, plannedRows) => {
                      let plannedSummary = "";
                      if (plannedRows && plannedRows.length > 0) {
                        plannedSummary = plannedRows
                          .map((p) => {
                            const sportStr = p.sport ? `[${p.sport}] ` : "";
                            return `${sportStr}${p.description} (${Math.round(p.target_rooka || 0)} rooka Points)`;
                          })
                          .join("; ");
                      } else {
                        plannedSummary = "Rest day (0 rooka Points)";
                      }

                      let trainingContextPrompt = "";
                      if (completedSummary) {
                        trainingContextPrompt = `Completed Activities Today: ${completedSummary} (Total rooka Points: ${actualRooka.toFixed(1)})`;
                        if (plannedSummary && plannedSummary !== "Rest day (0 rooka Points)") {
                          trainingContextPrompt += `\nPlanned Training for Today: ${plannedSummary}`;
                        }
                      } else {
                        trainingContextPrompt = `Today's Planned Training: ${plannedSummary}`;
                      }

                      const systemPrompt = `You are an elite sports nutritionist. The user is an endurance athlete currently in their ${phase} phase.
Their latest weight is ${weight}kg.

${trainingContextPrompt}

Athlete Context:
${athleteContext}

Coach/Long Term Memory Notes (IMPORTANT for goals/injuries/deficits):
${longTermMemory}

Based on today's completed activities (if any), planned training load, macro phase, and athlete context/goals, recommend a daily macro nutrition target.
- For high rooka Points / intense days, prescribe higher carbohydrates.
- For rest / low rooka Points days, prescribe lower carbohydrates and higher protein/fat.
- Protein should always be kept very high (1.8g - 2.2g per kg of bodyweight, which is roughly ${Math.round(weight * 1.8)}g - ${Math.round(weight * 2.2)}g for this athlete) to preserve and build muscle mass.
- Ensure total calories make sense for an endurance athlete of their weight and align with any weight loss/gain goals mentioned in their notes.
- In "timing", give 2-3 moments that fit today's schedule (rest or race eve: e.g. breakfast, afternoon, dinner; training day: before, during if the session is long, after).

KEEP EVERY TEXT SHORT. The app shows the numbers; your words only label them. Plain words, no jargon (not glycogen, GI, leucine, protein synthesis, gastric emptying), no full sentences, no reasons.
- "title": 1-3 words naming the kind of day, e.g. "Light day", "Big ride day", "Rest day", "Race eve". If a session is already done, it may say so, e.g. "After your long run".
- "rationale": at most 6 words on the macro emphasis, e.g. "moderate carbs, high protein" or "extra carbs for the ride".
- "phase": 1-3 words, e.g. "Breakfast", "Before training", "During", "After training", "Dinner".
- "detail": the food itself in at most 8 words, e.g. "Oats + banana", "Skyr + berries", "500 ml sports drink per hour".

Please respond using this JSON schema:
{
  "title": "String (1-3 words)",
  "rationale": "String (at most 6 words)",
  "carbs": Number (grams),
  "protein": Number (grams),
  "fat": Number (grams),
  "timing": [
    {
      "phase": "String (1-3 words)",
      "detail": "String (the food, at most 8 words)",
      "type": "pre" | "intra" | "post" | "morning" | "midday" | "evening" | "meal" | "rest"
    }
  ]
}`;

                  try {
                    let aiReply = await generateWithFallback(
                      "Generate the macro protocol.",
                      systemPrompt,
                      [],
                      null,
                      req.user.id,
                      "common",
                      true,
                      { language: req.user.language }
                    );

                    const protocol = JSON.parse(aiReply);
                    protocol._lang = i18n.normalizeLang(req.user.language);
                    protocol._v = NUTRITION_PROMPT_VERSION;

                    // Cache the result
                    db.run(
                      `INSERT OR REPLACE INTO nutrition_protocols (user_id, date, protocol_json) VALUES (?, ?, ?)`,
                      [req.user.id, todayStr, JSON.stringify(protocol)],
                    );

                    sendNutritionResponse(protocol);
                  } catch (e) {
                    console.error("Nutrition AI failed:", e);
                    // Fallback to a safe baseline if AI fails to parse
                    sendNutritionResponse({
                      title: i18n.t(req.user.language, "physique.nutritionFallbackTitle"),
                      rationale: i18n.t(req.user.language, "physique.nutritionFallbackRationale"),
                      carbs: Math.round(weight * 4),
                      protein: Math.round(weight * 1.8),
                      fat: Math.round(weight * 1),
                    });
                  }
                },
              );
            },
          );
        },
      );
    },
  );
    },
  );
});

router.get("/api/weight", authenticateToken, (req, res) => {
  db.all(
    `SELECT date, weight_kg, body_fat_percent, bmi, lean_mass_kg 
         FROM biometrics 
         WHERE user_id = ? 
         ORDER BY date ASC`,
    [req.user.id],
    (err, rows) => {
      if (err) {
        console.error("Database error fetching weight:", err);
        return res.status(500).json({ error: "Failed to fetch weight data." });
      }
      res.json(rows || []);
    },
  );
});

router.get("/api/physique/nutrition/summary", authenticateToken, async (req, res) => {
  const todayStr = localDateString(new Date(), req.user.timezone);
  const userId = req.user.id;

  db.get(
    `SELECT weight_kg FROM biometrics WHERE user_id = ? ORDER BY date DESC LIMIT 1`,
    [userId],
    (err, weightRow) => {
      const weight = weightRow ? weightRow.weight_kg : 75;
      const defaultTarget = {
        carbs: Math.round(weight * 3.5),
        protein: Math.round(weight * 1.8),
        fat: Math.round(weight * 0.9)
      };

      db.get(
        `SELECT protocol_json FROM nutrition_protocols WHERE user_id = ? AND date = ?`,
        [userId, todayStr],
        (err, cachedProtocol) => {
          let target = defaultTarget;
          if (cachedProtocol && cachedProtocol.protocol_json) {
            try {
              const parsed = JSON.parse(cachedProtocol.protocol_json);
              target = {
                carbs: parsed.carbs || defaultTarget.carbs,
                protein: parsed.protein || defaultTarget.protein,
                fat: parsed.fat || defaultTarget.fat
              };
            } catch (e) {
              console.error("Error parsing cached nutrition protocol:", e);
            }
          }

          db.get(
            `SELECT logged_carbs, logged_protein, logged_fat, items_summary FROM daily_diet_logs WHERE user_id = ? AND date = ?`,
            [userId, todayStr],
            (err, dietRow) => {
              db.get(
                `SELECT carbs, protein, fat FROM nutrition_intake WHERE user_id = ? AND date = ?`,
                [userId, todayStr],
                (err, intakeRow) => {
                  const logged = {
                    carbs: Math.round((dietRow ? dietRow.logged_carbs : 0) || (intakeRow ? intakeRow.carbs : 0) || 0),
                    protein: Math.round((dietRow ? dietRow.logged_protein : 0) || (intakeRow ? intakeRow.protein : 0) || 0),
                    fat: Math.round((dietRow ? dietRow.logged_fat : 0) || (intakeRow ? intakeRow.fat : 0) || 0)
                  };
                  const itemsSummary = dietRow ? (dietRow.items_summary || "") : "";

                  const hasData = logged.carbs > 0 || logged.protein > 0 || logged.fat > 0;
                  const percentages = {
                    carbs: target.carbs > 0 ? Math.round((logged.carbs / target.carbs) * 100) : 0,
                    protein: target.protein > 0 ? Math.round((logged.protein / target.protein) * 100) : 0,
                    fat: target.fat > 0 ? Math.round((logged.fat / target.fat) * 100) : 0
                  };

                  res.json({
                    has_data: hasData,
                    target,
                    logged,
                    percentages,
                    items_summary: itemsSummary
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

// The app calls /clear (physiqueApi.clearLoggedNutrition); /reset was the only path here,
// so its "clear logged food" button got a 404 and did nothing.
router.post(["/api/physique/nutrition/reset", "/api/physique/nutrition/clear"], authenticateToken, (req, res) => {
  const todayStr = localDateString(new Date(), req.user.timezone);
  db.run(
    `DELETE FROM daily_diet_logs WHERE user_id = ? AND date = ?`,
    [req.user.id, todayStr],
    (err) => {
      db.run(
        `DELETE FROM nutrition_intake WHERE user_id = ? AND date = ?`,
        [req.user.id, todayStr],
        () => {
          res.json({ success: true, message: "Diet log reset for today" });
        }
      );
    }
  );
});

module.exports = router;
