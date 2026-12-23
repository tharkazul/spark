const express = require("express");
const router = express.Router();
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const db = require("../services/db");
const { verifyAppleIdentityToken } = require("../services/appleAuth");
const { authLimits } = require("../services/rateLimit");
const { signToken, revokeTokens } = require("../services/auth");

const { usernameError, generateHandle } = require("../services/usernames");
const { normalizeEmail, isEmail, emailOwner } = require("../services/emails");
const { issueCode, redeemCode } = require("../services/oneTimeCodes");

const MIN_PASSWORD = 8;
const passwordTooShort = (password) => typeof password !== "string" || password.length < MIN_PASSWORD;

// Every failed login gets this answer, so it doesn't tell which addresses have an account.
const WRONG_LOGIN = { error: "Wrong email or password.", code: "LOGIN_FAILED" };
const NO_ACCOUNT_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString("hex"), 10);

const EMAIL_TAKEN = {
  // Older app versions look for "already exist" and then try to log in with what was typed.
  error: "An account with this email address already exists. Log in, or reset your password.",
  code: "EMAIL_TAKEN",
};

// Register a new friend
router.post("/register", ...authLimits.register, async (req, res) => {
  const { username, email, password, context } = req.body;

  const typedUsername = String(username || "").trim();
  // Older app versions put the email in the username field when it was left empty.
  const typedEmail = normalizeEmail(email) || (typedUsername.includes("@") ? typedUsername.toLowerCase() : "");
  const chosenUsername = typedUsername && typedUsername.toLowerCase() !== typedEmail ? typedUsername : "";
  if (!typedEmail) {
    return res.status(400).json({ error: "Please enter your email address." });
  }
  if (!isEmail(typedEmail)) {
    return res.status(400).json({ error: "That doesn't look like an email address." });
  }
  if (chosenUsername) {
    const nameError = usernameError(chosenUsername);
    if (nameError) return res.status(400).json({ error: nameError });
  }
  if (passwordTooShort(password) || password.length > 200) {
    return res.status(400).json({ error: "Password must be at least 8 characters long." });
  }

  try {
    if (await emailOwner(db, typedEmail)) return res.status(409).json(EMAIL_TAKEN);
    const hashedPassword = await bcrypt.hash(password, 10);
    const nowIso = new Date().toISOString();
    // Without a chosen username the athlete gets a handle like "sam-4821", never the email:
    // usernames are shown to other athletes.
    const cleanUsername = chosenUsername || (await generateHandle(db, typedEmail));

    db.run(
      // coach_name is set explicitly: older databases still default this column
      // to the pre-rename value 'Spark'.
      // email_unverified: nobody has shown yet that this address is theirs.
      `INSERT INTO users (username, email, email_unverified, password_hash, athlete_context, rooka_start_date, coach_name) VALUES (?, ?, 1, ?, ?, ?, ?)`,
      [cleanUsername, typedEmail, hashedPassword, context || "", nowIso, "Rooka"],
      function (err) {
        if (err) {
          if (/unique_email/.test(err.message)) return res.status(409).json(EMAIL_TAKEN);
          if (/users\.username/.test(err.message)) {
            return res.status(409).json({ error: "That username is taken. Please choose another one.", code: "USERNAME_TAKEN" });
          }
          console.error("[Auth] Registration failed:", err.message);
          return res.status(500).json({ error: "Registration failed." });
        }
        res
          .status(201)
          .json({
            message: "Athlete registered successfully!",
            userId: this.lastID,
          });
      },
    );
  } catch (error) {
    res.status(500).json({ error: "Registration failed." });
  }
});

// Login and get a token
router.post("/login", ...authLimits.login, (req, res) => {
  const { username, password } = req.body;
  const identifier = normalizeEmail(username);

  if (!identifier || typeof password !== "string" || !password) {
    return res.status(400).json({ error: "Please enter your username/email and password." });
  }

  // TRIM: emails saved from the settings screen used to keep the trailing space the iOS
  // keyboard's email suggestion adds, so "name@live.nl" never matched.
  db.all(
    `SELECT * FROM users
     WHERE (LOWER(TRIM(username)) = ? OR (email IS NOT NULL AND LOWER(TRIM(email)) = ?))
       AND deleted_at IS NULL
     ORDER BY (LOWER(TRIM(username)) = ?) DESC, id ASC`,
    [identifier, identifier, identifier],
    async (err, candidates) => {
      if (err) {
        console.error("[Auth] Login lookup failed:", err.message);
        return res.status(500).json({ error: "Unable to process request right now." });
      }
      if (candidates.length === 0) {
        // Takes as long as a wrong password, so the timing doesn't tell either.
        await bcrypt.compare(password, NO_ACCOUNT_HASH);
        return res.status(401).json(WRONG_LOGIN);
      }

      // Email isn't unique and a username may itself be an email address, so one address can
      // answer for several accounts. Taking the first one meant "Incorrect password" whenever
      // the other account came first; sign in to the account the password belongs to.
      let user = null;
      for (const candidate of candidates) {
        if (candidate.password_hash && (await bcrypt.compare(password, candidate.password_hash))) {
          user = candidate;
          break;
        }
      }
      if (candidates.length > 1) {
        console.warn(`[Auth] Login identifier matches ${candidates.length} accounts (${candidates.map((c) => c.id).join(", ")}); signed in to ${user ? user.id : "none"}.`);
      }

      if (user) {
        const token = signToken(user);
        db.run(`UPDATE users SET login_count = login_count + 1, last_active_at = CURRENT_TIMESTAMP WHERE id = ?`, [
          user.id,
        ]);
        res.json({ token, message: "Welcome to Rooka HQ" });
      } else {
        res.status(401).json(WRONG_LOGIN);
      }
    },
  );
});

/**
 * Apple or Google proved the address of an account that had only been typed in. When that account
 * wasn't linked to this Apple or Google login, someone else may have made it: their password and
 * sessions stop working. Resolves with the account to sign in to.
 */
async function claimProvenEmail(user, provenEmail, alreadyLinked) {
  if (!user.email_unverified || !provenEmail || provenEmail !== normalizeEmail(user.email)) return user;
  const run = (sql, params) => new Promise((resolve, reject) => db.run(sql, params, (e) => (e ? reject(e) : resolve())));
  if (alreadyLinked) {
    await run(`UPDATE users SET email_unverified = 0 WHERE id = ?`, [user.id]);
    return user;
  }
  const randomHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);
  await run(`UPDATE users SET email_unverified = 0, password_hash = ? WHERE id = ?`, [randomHash, user.id]);
  return { ...user, token_version: await revokeTokens(user.id) };
}

/** Fills in the address of an account without one, unless another account has it. */
function adoptEmail(userId, email) {
  db.run(
    `UPDATE users SET email = ? WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM users WHERE LOWER(TRIM(email)) = ? AND deleted_at IS NULL)`,
    [email, userId, email],
    (err) => err && console.error(`[Auth] Saving the email of user ${userId} failed:`, err.message),
  );
}

// Sign In with Apple
router.post("/apple", ...authLimits.oauth, async (req, res) => {
  const { identityToken, user: appleUserId, fullName } = req.body;

  if (!identityToken) {
    return res.status(400).json({ error: "Apple identity token is required." });
  }

  try {
    // Accounts are matched by email below, so the token must be proven to come
    // from Apple for this app: signature (Apple JWKS), iss, aud and exp.
    let payload;
    try {
      payload = await verifyAppleIdentityToken(identityToken);
    } catch (verifyErr) {
      console.warn("Apple identity token rejected:", verifyErr.code || verifyErr.message);
      if (verifyErr.code === "ERR_JWT_EXPIRED") {
        return res.status(401).json({ error: "Apple session has expired. Please sign in again." });
      }
      return res.status(401).json({ error: "Invalid Apple identity token." });
    }

    const sub = payload.sub;
    if (appleUserId && appleUserId !== sub) {
      return res.status(401).json({ error: "Invalid Apple identity token." });
    }

    // Only trust an email Apple signed and verified; the request body's email is unverified.
    const appleEmailVerified = payload.email_verified === undefined || String(payload.email_verified) === "true";
    const cleanEmail = appleEmailVerified ? (payload.email || "").trim().toLowerCase() || null : null;

    // Check if user already exists by apple_id or verified email
    db.get(
      `SELECT * FROM users 
       WHERE (apple_id = ? OR (? IS NOT NULL AND email IS NOT NULL AND LOWER(TRIM(email)) = ?)) 
         AND deleted_at IS NULL 
       ORDER BY (apple_id = ?) DESC, COALESCE(email_unverified, 0) ASC, id ASC
       LIMIT 1`,
      [sub, cleanEmail, cleanEmail, sub],
      async (err, foundUser) => {
        if (err) {
          console.error("Apple auth lookup error:", err);
          return res.status(500).json({ error: "Database error during Apple authentication." });
        }

        let existingUser = foundUser;
        try {
          if (foundUser) existingUser = await claimProvenEmail(foundUser, cleanEmail, foundUser.apple_id === sub);
        } catch (claimErr) {
          console.error("Apple auth: claiming the account failed:", claimErr.message);
          return res.status(500).json({ error: "Apple authentication failed." });
        }

        if (existingUser) {
          // Link apple_id or email if not previously populated. If matching an unverified
          // pre-onboarding password account by email alone, rotate password_hash to block pre-account takeover.
          if (!existingUser.apple_id) {
            if (!existingUser.google_id && !existingUser.onboarding_completed && (existingUser.login_count || 0) <= 1) {
              const rotatedHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);
              db.run(`UPDATE users SET apple_id = ?, password_hash = ? WHERE id = ?`, [sub, rotatedHash, existingUser.id]);
            } else {
              db.run(`UPDATE users SET apple_id = ? WHERE id = ?`, [sub, existingUser.id]);
            }
          }
          if (!existingUser.email && cleanEmail) {
            adoptEmail(existingUser.id, cleanEmail);
          }

          db.run(`UPDATE users SET login_count = login_count + 1, last_active_at = CURRENT_TIMESTAMP WHERE id = ?`, [
            existingUser.id,
          ]);

          const token = signToken(existingUser);

          console.log(`🍏 Apple login successful for user: ${existingUser.username} (ID: ${existingUser.id})`);
          return res.json({
            token,
            isNewUser: false,
            message: "Welcome back to Rooka HQ",
          });
        }

        // New User: Create account
        let preferredName = "";
        if (fullName) {
          const given = (fullName.givenName || "").trim();
          const family = (fullName.familyName || "").trim();
          preferredName = [given, family].filter(Boolean).join(" ");
        }

        if (!preferredName && cleanEmail) {
          preferredName = cleanEmail.split("@")[0];
        }

        if (!preferredName) {
          preferredName = "Athlete";
        }

        // Sanitize username
        preferredName = preferredName.replace(/[^a-zA-Z0-9 _-]/g, "").trim() || "Athlete";

        // Check if username is already taken, if so, append random suffix
        db.get(
          `SELECT id FROM users WHERE LOWER(username) = ?`,
          [preferredName.toLowerCase()],
          async (nameErr, nameRow) => {
            let finalUsername = preferredName;
            if (nameRow) {
              const suffix = Math.floor(100 + Math.random() * 900);
              finalUsername = `${preferredName}${suffix}`;
            }

            try {
              // Generate secure random unguessable password hash for oauth account
              const randomPass = crypto.randomBytes(32).toString("hex");
              const hashedPassword = await bcrypt.hash(randomPass, 10);
              const nowIso = new Date().toISOString();

              db.run(
                `INSERT INTO users (username, email, apple_id, password_hash, athlete_context, rooka_start_date, coach_name, onboarding_completed)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
                [
                  finalUsername,
                  cleanEmail,
                  sub,
                  hashedPassword,
                  "",
                  nowIso,
                  "Rooka",
                ],
                function (insertErr) {
                  if (insertErr) {
                    console.error("Apple registration error:", insertErr);
                    return res.status(500).json({ error: "Failed to create account with Apple." });
                  }

                  const newUserId = this.lastID;
                  const token = signToken({ id: newUserId, username: finalUsername, token_version: 0 });

                  console.log(`🍏 New athlete registered via Apple: ${finalUsername} (ID: ${newUserId}, Email: ${cleanEmail})`);
                  res.status(201).json({
                    token,
                    isNewUser: true,
                    message: "Account created with Apple successfully!",
                  });
                }
              );
            } catch (createErr) {
              console.error("Error creating Apple user:", createErr);
              res.status(500).json({ error: "Failed to finalize Apple registration." });
            }
          }
        );
      }
    );
  } catch (error) {
    console.error("Apple authentication error:", error);
    res.status(500).json({ error: "Apple authentication failed." });
  }
});

const DEFAULT_GOOGLE_CLIENT_IDS = [
  "226225996905-91f8dpuh4hn6rvpqgkfo36mcdc9n22rd.apps.googleusercontent.com",
  "226225996905-cmhh8e7hdon643oliukl5bl7vta26hf6.apps.googleusercontent.com",
];

// Sign In with Google
router.post("/google", ...authLimits.oauth, async (req, res) => {
  const { idToken } = req.body;

  if (!idToken) {
    return res.status(400).json({ error: "Google ID token is required." });
  }

  try {
    // Verify token with Google TokenInfo API
    const googleRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
      { signal: AbortSignal.timeout(15000) },
    );
    const payload = await googleRes.json();

    if (payload.error || !payload.sub) {
      console.warn("Invalid Google ID token:", payload.error_description || payload.error);
      return res.status(400).json({ error: "Invalid or expired Google identity token." });
    }

    // Always verify token audience against configured or built-in Rooka Google OAuth client IDs
    const configuredIds = (process.env.GOOGLE_CLIENT_IDS || process.env.GOOGLE_CLIENT_ID || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const allowedClientIds = configuredIds.length > 0 ? configuredIds : DEFAULT_GOOGLE_CLIENT_IDS;

    if (!allowedClientIds.includes(payload.aud)) {
      console.warn(`Google token audience mismatch. Received: ${payload.aud}`);
      return res.status(400).json({ error: "Untrusted Google token audience." });
    }

    const sub = payload.sub;
    const googleEmailVerified = String(payload.email_verified) === "true";
    const cleanEmail = googleEmailVerified ? (payload.email || "").trim().toLowerCase() || null : null;
    const googleName = (payload.name || payload.given_name || "").trim();
    const pictureUrl = payload.picture || null;

    // Check if user already exists by google_id or verified email
    db.get(
      `SELECT * FROM users 
       WHERE (google_id = ? OR (? IS NOT NULL AND email IS NOT NULL AND LOWER(TRIM(email)) = ?)) 
         AND deleted_at IS NULL 
       ORDER BY (google_id = ?) DESC, COALESCE(email_unverified, 0) ASC, id ASC
       LIMIT 1`,
      [sub, cleanEmail, cleanEmail, sub],
      async (err, foundUser) => {
        if (err) {
          console.error("Google auth lookup error:", err);
          return res.status(500).json({ error: "Database error during Google authentication." });
        }

        let existingUser = foundUser;
        try {
          if (foundUser) existingUser = await claimProvenEmail(foundUser, cleanEmail, foundUser.google_id === sub);
        } catch (claimErr) {
          console.error("Google auth: claiming the account failed:", claimErr.message);
          return res.status(500).json({ error: "Google authentication failed." });
        }

        if (existingUser) {
          // Link google_id or profile picture if not previously populated
          if (!existingUser.google_id) {
            if (!existingUser.apple_id && !existingUser.onboarding_completed && (existingUser.login_count || 0) <= 1) {
              const rotatedHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);
              db.run(`UPDATE users SET google_id = ?, password_hash = ? WHERE id = ?`, [sub, rotatedHash, existingUser.id]);
            } else {
              db.run(`UPDATE users SET google_id = ? WHERE id = ?`, [sub, existingUser.id]);
            }
          }
          if (!existingUser.email && cleanEmail) {
            adoptEmail(existingUser.id, cleanEmail);
          }
          if (!existingUser.profile_picture_url && pictureUrl) {
            db.run(`UPDATE users SET profile_picture_url = ? WHERE id = ?`, [pictureUrl, existingUser.id]);
          }

          db.run(`UPDATE users SET login_count = login_count + 1, last_active_at = CURRENT_TIMESTAMP WHERE id = ?`, [
            existingUser.id,
          ]);

          const token = signToken(existingUser);

          console.log(`🌐 Google login successful for user: ${existingUser.username} (ID: ${existingUser.id})`);
          return res.json({
            token,
            isNewUser: false,
            message: "Welcome back to Rooka HQ",
          });
        }

        // New User: Create account
        let preferredName = googleName;
        if (!preferredName && cleanEmail) {
          preferredName = cleanEmail.split("@")[0];
        }
        if (!preferredName) {
          preferredName = "Athlete";
        }

        // Sanitize username
        preferredName = preferredName.replace(/[^a-zA-Z0-9 _-]/g, "").trim() || "Athlete";

        // Check if username is already taken, if so, append random suffix
        db.get(
          `SELECT id FROM users WHERE LOWER(username) = ?`,
          [preferredName.toLowerCase()],
          async (nameErr, nameRow) => {
            let finalUsername = preferredName;
            if (nameRow) {
              const suffix = Math.floor(100 + Math.random() * 900);
              finalUsername = `${preferredName}${suffix}`;
            }

            try {
              // Generate secure random unguessable password hash for oauth account
              const randomPass = crypto.randomBytes(32).toString("hex");
              const hashedPassword = await bcrypt.hash(randomPass, 10);
              const nowIso = new Date().toISOString();

              db.run(
                `INSERT INTO users (username, email, google_id, profile_picture_url, password_hash, athlete_context, rooka_start_date, coach_name, onboarding_completed)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
                [
                  finalUsername,
                  cleanEmail,
                  sub,
                  pictureUrl,
                  hashedPassword,
                  "",
                  nowIso,
                  "Rooka",
                ],
                function (insertErr) {
                  if (insertErr) {
                    console.error("Google registration error:", insertErr);
                    return res.status(500).json({ error: "Failed to create account with Google." });
                  }

                  const newUserId = this.lastID;
                  const token = signToken({ id: newUserId, username: finalUsername, token_version: 0 });

                  console.log(`🌐 New athlete registered via Google: ${finalUsername} (ID: ${newUserId}, Email: ${cleanEmail})`);
                  res.status(201).json({
                    token,
                    isNewUser: true,
                    message: "Account created with Google successfully!",
                  });
                }
              );
            } catch (createErr) {
              console.error("Error creating Google user:", createErr);
              res.status(500).json({ error: "Failed to finalize Google registration." });
            }
          }
        );
      }
    );
  } catch (error) {
    console.error("Google authentication error:", error);
    res.status(500).json({ error: "Google authentication failed." });
  }
});

const { sendPasswordResetEmail, sendWaitlistNotificationEmail } = require("../services/emailService");

// Waitlist / Beta Signup endpoint
router.post("/waitlist", ...authLimits.waitlist, (req, res) => {
  const { email, notes } = req.body;
  if (!email || !email.includes("@")) {
    return res.status(400).json({ error: "A valid email address is required." });
  }

  const cleanEmail = email.trim().toLowerCase();
  db.run(
    `INSERT INTO waitlist (email, notes) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET notes = excluded.notes`,
    [cleanEmail, notes || "Web TestFlight signup"],
    function (err) {
      if (err) {
        console.error("Waitlist DB error:", err);
        return res.status(500).json({ error: "Failed to record waitlist entry." });
      }
      console.log(`✉️ New TestFlight waitlist signup: ${cleanEmail}`);
      sendWaitlistNotificationEmail({ email: cleanEmail, notes }).catch((e) =>
        console.warn("Waitlist email notification error:", e.message)
      );
      res.json({ success: true, message: "Added to TestFlight waitlist successfully." });
    }
  );
});

/** The accounts an email address or username stands for. Old accounts can share an address. */
function accountsFor(identifier) {
  return new Promise((resolve, reject) =>
    db.all(
      `SELECT * FROM users
        WHERE (LOWER(TRIM(email)) = ? OR LOWER(TRIM(username)) = ?) AND deleted_at IS NULL
        ORDER BY id LIMIT 5`,
      [identifier, identifier],
      (err, rows) => (err ? reject(err) : resolve(rows)),
    ),
  );
}

// Forgot Password: emails a 6-digit code. When several accounts share the address, one email
// carries a code for each, and /reset-password opens the account the code belongs to.
router.post("/forgot-password", ...authLimits.forgotPassword, async (req, res) => {
  const { email, username } = req.body;
  const identifier = normalizeEmail(email || username);
  if (!identifier) {
    return res.status(400).json({ error: "Please enter your email address or username." });
  }

  // The same answer whether or not there is an account.
  const genericSuccess = {
    success: true,
    message: "If an account exists with that email address, a verification code has been sent.",
  };

  let users;
  try {
    users = await accountsFor(identifier);
  } catch (err) {
    console.error("Forgot-password lookup error:", err.message);
    return res.status(500).json({ error: "Unable to process request right now." });
  }

  const byAddress = new Map();
  for (const user of users) {
    const address = normalizeEmail(user.email) || identifier;
    if (!isEmail(address)) {
      console.warn(`[Auth] User ${user.id} has no working email address for a password reset.`);
      continue;
    }
    byAddress.set(address, [...(byAddress.get(address) || []), user]);
  }

  try {
    for (const [toEmail, accounts] of byAddress) {
      const codes = [];
      for (const account of accounts) codes.push({ username: account.username, code: await issueCode(account.id) });
      await sendPasswordResetEmail({
        toEmail,
        username: accounts[0].username,
        resetCode: codes[0].code,
        accounts: codes,
        language: req.headers["x-app-language"] || accounts[0].language,
      });
      console.log(`✉️ Password reset code sent for user(s) ${accounts.map((a) => a.id).join(", ")}`);
    }
    res.json(genericSuccess);
  } catch (err) {
    console.error("Failed to send password reset email:", err);
    res.status(500).json({
      error: "Failed to send email. Please check your email configuration or try again later.",
    });
  }
});

// Reset Password: checks the code and sets the new password.
router.post("/reset-password", ...authLimits.resetPassword, async (req, res) => {
  const { email, username, code, newPassword } = req.body;
  const identifier = normalizeEmail(email || username);
  const cleanCode = String(code || "").trim();

  if (!identifier || !cleanCode || !newPassword) {
    return res.status(400).json({ error: "Email, reset code, and new password are required." });
  }
  if (passwordTooShort(newPassword) || newPassword.length > 200) {
    return res.status(400).json({ error: "New password must be at least 8 characters." });
  }

  try {
    let user = null;
    const results = [];
    for (const account of await accountsFor(identifier)) {
      const result = await redeemCode(account.id, null, cleanCode);
      results.push(result);
      if (result === "ok") {
        user = account;
        break;
      }
    }
    if (!user) {
      return res.status(400).json({
        error: results.includes("wrong")
          ? "Incorrect verification code."
          : results.includes("locked")
            ? "Too many failed attempts with this code. Please request a new code."
            : "Verification code has expired or is invalid. Please request a new code.",
      });
    }

    // The code came by email, so the address is theirs too.
    const newPasswordHash = await bcrypt.hash(newPassword, 10);
    await new Promise((resolve, reject) =>
      db.run(`UPDATE users SET password_hash = ?, email_unverified = 0 WHERE id = ?`, [newPasswordHash, user.id], (err) =>
        err ? reject(err) : resolve(),
      ),
    );

    // A new password ends every other session (a stolen token stops working), and
    // this device gets a fresh token for the new version.
    const tokenVersion = await revokeTokens(user.id);
    const token = signToken({ ...user, token_version: tokenVersion });

    console.log(`🔑 Password reset for user ${user.id}`);
    res.json({ success: true, token, message: "Password reset successfully!" });
  } catch (err) {
    console.error("Password reset error:", err);
    res.status(500).json({ error: "Failed to reset password." });
  }
});

module.exports = router;
