/**
 * Feedback for the rooka team.
 *
 * When an athlete's chat message mentions feedback, the app asks whether it is
 * meant for the team. On yes it comes here instead of going to the AI coach: it
 * is stored and emailed to rutger@rooka.io with any attached images. No AI is
 * involved, so this route does not need AI consent.
 */
const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const router = express.Router();
const db = require("../services/db");
const { authenticateToken } = require("../services/auth");
const { userLimits } = require("../services/rateLimit");
const { sendFeedbackEmail } = require("../services/emailService");
const { isValidImageBuffer } = require("../services/imageUpload");

const MAX_MESSAGE_LENGTH = 5000;
const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_DATA_URL = /^data:image\/(jpeg|jpg|png|webp|heic|gif);base64,(.+)$/;
const SAFE_FEEDBACK_IMAGE_RE = /^fb_\d+_[A-Za-z0-9_-]+\.(?:jpeg|jpg|png|webp|heic|gif)$/i;
const VALID_FEEDBACK_STATUSES = new Set(["open", "resolved", "archived"]);

function getUploadDir() {
  return process.env.FEEDBACK_UPLOAD_DIR || path.join(__dirname, "../secure_uploads/feedback");
}

function sanitizeFeedbackFilename(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed !== path.basename(trimmed)) return null;
  if (!SAFE_FEEDBACK_IMAGE_RE.test(trimmed)) return null;
  return trimmed;
}

const dbAll = (sql, params = []) =>
  new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));
const dbGet = (sql, params) => new Promise((resolve, reject) => db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));
const dbRun = (sql, params) =>
  new Promise((resolve, reject) =>
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    }),
  );

const shortString = (v, max = 40) => (typeof v === "string" ? v.slice(0, max) : undefined);

const adminOnly = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: "Unauthorized" });
  if (req.user.role !== "admin") return res.status(403).json({ error: "Unauthorized: Admin access required" });
  return next();
};

router.post("/api/feedback", authenticateToken, userLimits.feedback, async (req, res) => {
  const message = typeof req.body.message === "string" ? req.body.message.trim().slice(0, MAX_MESSAGE_LENGTH) : "";
  const images = Array.isArray(req.body.imagesBase64) ? req.body.imagesBase64 : [];
  if (!message && images.length === 0) return res.status(400).json({ error: "Feedback is empty." });
  if (images.length > MAX_IMAGES) return res.status(400).json({ error: `At most ${MAX_IMAGES} images per feedback.` });

  const decoded = [];
  for (const dataUrl of images) {
    const match = typeof dataUrl === "string" && dataUrl.match(IMAGE_DATA_URL);
    if (!match) return res.status(400).json({ error: "Unsupported image." });
    const buffer = Buffer.from(match[2], "base64");
    if (buffer.length > MAX_IMAGE_BYTES) return res.status(400).json({ error: "Image too large." });
    if (!isValidImageBuffer(buffer)) return res.status(400).json({ error: "Uploaded file is not a valid image." });
    decoded.push({ ext: match[1] === "jpg" ? "jpeg" : match[1], buffer });
  }

  const meta = {
    platform: shortString(req.body.platform, 20),
    osVersion: shortString(req.body.osVersion, 20),
    appVersion: shortString(req.body.appVersion, 20),
  };

  try {
    const athlete = await dbGet(`SELECT id, username, email, language, subscription_tier FROM users WHERE id = ?`, [req.user.id]);
    if (!athlete) return res.status(404).json({ error: "User not found." });

    const uploadDir = getUploadDir();
    const imagePaths = [];
    if (decoded.length > 0) {
      fs.mkdirSync(uploadDir, { recursive: true });
      for (const { ext, buffer } of decoded) {
        const filePath = path.join(uploadDir, `fb_${req.user.id}_${crypto.randomUUID()}.${ext}`);
        fs.writeFileSync(filePath, buffer);
        imagePaths.push(filePath);
      }
    }

    const { lastID: feedbackId } = await dbRun(
      `INSERT INTO feedback (user_id, message, image_paths, meta_json, status) VALUES (?, ?, ?, ?, 'open')`,
      [req.user.id, message, imagePaths.length ? JSON.stringify(imagePaths.map((p) => path.basename(p))) : null, JSON.stringify(meta)],
    );

    // Stored, so the athlete's feedback is safe even if the email fails.
    try {
      await sendFeedbackEmail({ feedbackId, athlete, message, imagePaths, meta });
      await dbRun(`UPDATE feedback SET emailed = 1 WHERE id = ?`, [feedbackId]);
    } catch (mailErr) {
      console.error(`Feedback #${feedbackId} stored but email failed:`, mailErr.message);
    }

    res.json({ success: true });
  } catch (err) {
    console.error("Feedback error:", err);
    res.status(500).json({ error: "Could not send feedback." });
  }
});

// --- Admin Feedback Inbox (ROO-4) --------------------------------------------------------

function normalizeStatus(raw) {
  return VALID_FEEDBACK_STATUSES.has(raw) ? raw : "open";
}

router.get("/api/admin/feedback", authenticateToken, adminOnly, async (req, res) => {
  try {
    const rows = await dbAll(
      `SELECT f.id, f.user_id, f.message, f.image_paths, f.meta_json, f.emailed,
              COALESCE(NULLIF(f.status, ''), 'open') AS status,
              f.resolved_at, f.resolved_by, f.created_at,
              u.username, u.email, COALESCE(u.subscription_tier, 'free') AS subscription_tier,
              COALESCE(u.language, 'en') AS language, COALESCE(u.is_test_account, 0) AS is_test_account,
              u.app_platform, u.app_version, u.deleted_at IS NOT NULL AS user_deleted
         FROM feedback f
         LEFT JOIN users u ON u.id = f.user_id
        ORDER BY CASE COALESCE(NULLIF(f.status, ''), 'open')
                   WHEN 'open' THEN 0
                   WHEN 'resolved' THEN 1
                   ELSE 2
                 END ASC,
                 f.created_at DESC,
                 f.id DESC`,
    );

    const counts = { open: 0, resolved: 0, archived: 0, total: 0, allOpen: 0, allTotal: 0 };
    const items = rows.map((r) => {
      const status = normalizeStatus(r.status);
      const isTest = Number(r.is_test_account) === 1 ? 1 : 0;

      counts.allTotal += 1;
      if (status === "open") counts.allOpen += 1;
      if (!isTest) {
        counts.total += 1;
        counts[status] += 1;
      }

      let images = [];
      if (r.image_paths) {
        try {
          const parsed = JSON.parse(r.image_paths);
          if (Array.isArray(parsed)) {
            images = parsed.map(sanitizeFeedbackFilename).filter(Boolean);
          }
        } catch (_) {}
      }

      let meta = {};
      if (r.meta_json) {
        try {
          const parsed = JSON.parse(r.meta_json);
          if (parsed && typeof parsed === "object") meta = parsed;
        } catch (_) {}
      }

      return {
        id: r.id,
        user_id: r.user_id,
        username: r.username || `user #${r.user_id}`,
        email: r.email || null,
        subscription_tier: r.subscription_tier || "free",
        language: r.language || "en",
        is_test_account: isTest,
        user_deleted: !!r.user_deleted,
        app_platform: meta.platform || r.app_platform || null,
        os_version: meta.osVersion || null,
        app_version: meta.appVersion || r.app_version || null,
        message: r.message || "",
        images,
        emailed: !!r.emailed,
        status,
        resolved_at: r.resolved_at || null,
        resolved_by: r.resolved_by || null,
        created_at: r.created_at,
      };
    });

    res.json({ counts, items });
  } catch (err) {
    console.error("[Feedback] Admin list failed:", err);
    res.status(500).json({ error: "Could not load feedback inbox." });
  }
});

router.patch("/api/admin/feedback/:id", authenticateToken, adminOnly, async (req, res) => {
  const feedbackId = Number(req.params.id);
  const status = typeof req.body?.status === "string" ? req.body.status.trim().toLowerCase() : "";
  if (!Number.isInteger(feedbackId) || feedbackId <= 0) {
    return res.status(400).json({ error: "Invalid feedback id." });
  }
  if (!VALID_FEEDBACK_STATUSES.has(status)) {
    return res.status(400).json({ error: "Status must be open, resolved, or archived." });
  }

  try {
    const existing = await dbGet(
      `SELECT f.id, f.user_id, u.username
         FROM feedback f
         LEFT JOIN users u ON u.id = f.user_id
        WHERE f.id = ?`,
      [feedbackId],
    );
    if (!existing) return res.status(404).json({ error: "Feedback entry not found." });

    const resolvedAt = status === "open" ? null : new Date().toISOString();
    const resolvedBy = status === "open" ? null : req.user.username || "admin";

    await dbRun(
      `UPDATE feedback SET status = ?, resolved_at = ?, resolved_by = ? WHERE id = ?`,
      [status, resolvedAt, resolvedBy, feedbackId],
    );

    const auditAction =
      status === "resolved"
        ? "feedback_resolved"
        : status === "archived"
          ? "feedback_archived"
          : "feedback_reopened";
    db.run(
      `INSERT INTO audit_logs (admin_username, action, target_username, details) VALUES (?, ?, ?, ?)`,
      [req.user.username || "admin", auditAction, existing.username || `user ${existing.user_id}`, `Feedback #${feedbackId}`],
      () => {},
    );

    res.json({
      success: true,
      id: feedbackId,
      status,
      resolved_at: resolvedAt,
      resolved_by: resolvedBy,
    });
  } catch (err) {
    console.error("[Feedback] Admin status update failed:", err);
    res.status(500).json({ error: "Could not update feedback status." });
  }
});

router.get("/api/admin/feedback/images/:filename", authenticateToken, adminOnly, (req, res) => {
  const filename = sanitizeFeedbackFilename(req.params.filename);
  if (!filename) {
    return res.status(400).json({ error: "Invalid image filename." });
  }
  const resolvedDir = path.resolve(getUploadDir());
  const filePath = path.resolve(resolvedDir, filename);
  if (!filePath.startsWith(resolvedDir + path.sep)) {
    return res.status(403).json({ error: "Forbidden." });
  }
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: "Screenshot not found." });
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; sandbox");
  res.setHeader("Cache-Control", "private, max-age=300");
  return res.sendFile(filePath);
});

router.sanitizeFeedbackFilename = sanitizeFeedbackFilename;
module.exports = router;
