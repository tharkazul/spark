/**
 * The coach's own message about a workout that came in through Apple Health.
 *
 * Garmin imports always got one (garminIngest.js afterImport); Apple Health workouts never did,
 * so a TrainerDay or Apple Watch session only got a reaction when the athlete asked for it.
 *
 * Per sync only the newest workout is reviewed, so the first sync of a week of history doesn't
 * fill the chat. Left out:
 *   - Strava's own recordings: nothing that comes from Strava goes to the AI.
 *   - Garmin, Suunto and Wahoo copies while that service is connected: the same workout arrives
 *     from there with laps, and Garmin's and Wahoo's get their review then.
 *   - anything older than two days, or shorter than ten minutes.
 */
const db = require("./db");
const { hasAiConsent } = require("./aiConsent");
const { userTimezone, zonedParts } = require("./timezone");

const REVIEW_WINDOW_MS = 48 * 3600 * 1000;
const MIN_MINUTES = 10;

const isFromStrava = (w) => /strava/i.test(`${w.source || ""} ${w.name || ""}`);
// Garmin Connect calls itself "Connect" in Apple Health.
const isFromGarmin = (w) => /garmin|^connect$/i.test(String(w.source || "").trim());
const isFromSuunto = (w) => /suunto/i.test(String(w.source || ""));
const isFromWahoo = (w) => /wahoo/i.test(String(w.source || ""));

/** The workout of this sync the coach should react to, or null. */
function pickWorkoutToReview(imported, { garmin = false, suunto = false, wahoo = false } = {}, now = Date.now()) {
  return (
    (imported || [])
      .filter((w) => {
        const age = now - Date.parse(w.start_date);
        if (!(age <= REVIEW_WINDOW_MS)) return false;
        if (!(Number(w.moving_time_min) >= MIN_MINUTES)) return false;
        if (isFromStrava(w)) return false;
        if (garmin && isFromGarmin(w)) return false;
        if (suunto && isFromSuunto(w)) return false;
        if (wahoo && isFromWahoo(w)) return false;
        return true;
      })
      .sort((a, b) => Date.parse(b.start_date) - Date.parse(a.start_date))[0] || null
  );
}

const connections = (userId) =>
  new Promise((resolve) =>
    db.get(
      `SELECT EXISTS (SELECT 1 FROM garmin_tokens WHERE user_id = ?) AS garmin,
              EXISTS (SELECT 1 FROM suunto_tokens WHERE user_id = ?) AS suunto,
              EXISTS (SELECT 1 FROM wahoo_tokens WHERE user_id = ? AND lost_at IS NULL) AS wahoo`,
      [userId, userId, userId],
      (err, row) => resolve({ garmin: Boolean(row && row.garmin), suunto: Boolean(row && row.suunto), wahoo: Boolean(row && row.wahoo) }),
    ),
  );

/** Called after a sync stored `imported` (new rows only, not merges into an existing workout). */
async function reviewNewestWorkout(user, imported, analyze) {
  if (!imported || imported.length === 0) return null;
  const workout = pickWorkoutToReview(imported, await connections(user.id));
  if (!workout || !(await hasAiConsent(user.id))) return null;
  // The plan is looked up by the athlete's own day, not the UTC one.
  const local = zonedParts(new Date(workout.start_date), userTimezone(user));
  return analyze(user.id, { ...workout, start_date_local: `${local.day}T${local.hm}:00` }, { isRealtime: true });
}

module.exports = { pickWorkoutToReview, reviewNewestWorkout };
