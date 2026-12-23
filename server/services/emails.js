// The email address of an account: what counts as one, and that no two accounts share one (ROO-45).

const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Stored and compared like this everywhere. The iOS keyboard's suggestion adds a trailing space. */
const normalizeEmail = (value) => String(value || "").trim().toLowerCase();

const isEmail = (value) => value.length <= 254 && EMAIL_FORMAT.test(value);

/** The id of another account that answers to this address when logging in, or null. */
function emailOwner(db, email, exceptUserId = 0) {
  return new Promise((resolve, reject) =>
    db.get(
      `SELECT id FROM users
        WHERE id != ? AND deleted_at IS NULL AND (LOWER(TRIM(email)) = ? OR LOWER(TRIM(username)) = ?) LIMIT 1`,
      [exceptUserId, email, email],
      (err, row) => (err ? reject(err) : resolve(row ? row.id : null)),
    ),
  );
}

/**
 * Lets the database refuse a second account with the same address, also when two sign-ups arrive
 * at once. Not possible while old accounts still share one: admin lists those under Needs
 * Attention, and the first start after they are sorted out creates the index.
 */
function ensureUniqueEmails(db) {
  return new Promise((resolve) => {
    db.run(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_unique_email ON users (LOWER(TRIM(email)))
        WHERE email IS NOT NULL AND TRIM(email) != '' AND deleted_at IS NULL`,
      (err) => {
        if (err) console.warn("[Emails] Some accounts share an email address (see Needs Attention in admin):", err.message);
        resolve(!err);
      },
    );
  });
}

module.exports = { normalizeEmail, isEmail, emailOwner, ensureUniqueEmails };
