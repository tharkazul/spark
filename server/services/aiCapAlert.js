// Emails Rutger when Google refuses AI requests because the monthly spending cap is reached,
// so an outage of the coach doesn't have to be found in the server log.
// At most one email a day, plus one if it gets worse (first a backup answered, now nothing does).
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 15 * 60 * 1000;

// When the next email of each kind may go out
const nextAt = { backup: 0, down: 0 };

/** Google sends the cap as a 429, like a momentary overload; only the text tells them apart. */
const isSpendingCapError = (error) => /spend(ing)? cap/i.test(String(error?.message || ""));

/**
 * @param {string[]} keys  names of the refused configurations
 * @param {string|null} answeredBy  the backup that did answer, or null when nothing did
 * Never throws and isn't worth waiting for: the athlete's request goes first.
 */
async function reportSpendingCap({ keys, answeredBy }, now = Date.now()) {
  const kind = answeredBy ? "backup" : "down";
  if (now < nextAt[kind]) return false;
  const before = { ...nextAt };
  nextAt[kind] = now + DAY_MS;
  // Once it's known to be down, "a backup answered" adds nothing that day.
  if (kind === "down") nextAt.backup = now + DAY_MS;
  try {
    await require("./emailService").sendAiCapEmail({ keys, answeredBy });
    console.log(`[AI] Spending cap email sent (${kind})`);
    return true;
  } catch (err) {
    console.error("[AI] Spending cap email failed:", err.message);
    nextAt.backup = before.backup;
    nextAt.down = before.down;
    nextAt[kind] = now + RETRY_MS;
    return false;
  }
}

module.exports = { isSpendingCapError, reportSpendingCap };
