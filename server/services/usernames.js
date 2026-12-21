// Usernames are shown to other athletes (search, connections, leaderboard, feed), so they
// are never an email address: athletes who don't pick one get a handle like "sam-4821".
const crypto = require("crypto");

// Letters in any script, digits, space and _ . - ; no @ or +.
const USERNAME_CHARS = /^[\p{L}\p{N} _.-]+$/u;

function usernameError(name) {
  if (String(name).includes("@")) {
    return "Your username is shown to other athletes, so it can't be an email address.";
  }
  if (!USERNAME_CHARS.test(name)) {
    return "Usernames can only contain letters, numbers, spaces and _ . -";
  }
  if (name.length < 3 || name.length > 40) {
    return "Usernames must be 3 to 40 characters long.";
  }
  return null;
}

// "sam.tester@example.com" -> "sam". Only the first run of letters, and at most 10 of them,
// so the handle doesn't spell out the address.
function handleStem(email) {
  const local = String(email || "").split("@")[0];
  const match = local.match(/\p{L}+/u);
  const stem = match ? match[0].slice(0, 10).toLowerCase() : "";
  return stem.length >= 2 ? stem : "athlete";
}

function randomDigits() {
  return String(crypto.randomInt(1000, 10000));
}

/** A free username like "sam-4821" for an athlete who didn't pick one. */
function generateHandle(db, email) {
  const stem = handleStem(email);
  return new Promise((resolve, reject) => {
    const attempt = (triesLeft) => {
      const candidate = `${stem}-${randomDigits()}`;
      db.get(`SELECT id FROM users WHERE LOWER(username) = ?`, [candidate], (err, row) => {
        if (err) return reject(err);
        if (!row) return resolve(candidate);
        if (triesLeft <= 0) return resolve(`${stem}-${crypto.randomBytes(4).toString("hex")}`);
        attempt(triesLeft - 1);
      });
    };
    attempt(20);
  });
}

/**
 * One-off, safe to run on every start: give each account whose username is an email address
 * a generated handle. Logging in keeps working, because login also matches the email column;
 * where that column was empty, the old username (the address) is copied into it first.
 */
function renameEmailUsernames(db) {
  return new Promise((resolve) => {
    db.all(`SELECT id, username, email FROM users WHERE username LIKE '%@%'`, async (err, rows) => {
      if (err || !rows || rows.length === 0) return resolve(0);
      let renamed = 0;
      for (const row of rows) {
        try {
          const handle = await generateHandle(db, row.email || row.username);
          const email = row.email && String(row.email).trim() ? row.email : String(row.username).trim().toLowerCase();
          await new Promise((done, fail) =>
            db.run(`UPDATE users SET username = ?, email = ? WHERE id = ?`, [handle, email, row.id], (e) =>
              e ? fail(e) : done(),
            ),
          );
          renamed++;
        } catch (e) {
          console.error(`[Usernames] Could not rename user ${row.id}:`, e.message);
        }
      }
      console.log(`[Usernames] Replaced ${renamed} email-address username(s) with a handle.`);
      resolve(renamed);
    });
  });
}

module.exports = { usernameError, handleStem, generateHandle, renameEmailUsernames };
