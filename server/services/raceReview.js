/**
 * The post-workout review on a race day.
 *
 * Tester feedback, 1 Dec 2026: a 5K PB attempt that fell short got "great run", because the
 * review compared the activity with the planned session and was told to celebrate completing
 * it. Only when the athlete said it had failed did the coach look at it, and the next day the
 * generic debrief asked "how did the 5K go?" anyway.
 *
 * So on a race day the review gets the race, the goal, the race plan and the actual result,
 * and is told to compare them honestly. Its chat message carries a race_review marker, and the
 * next-day debrief (racePlan.js) is skipped when that marker exists.
 */
const db = require("./db");
const { RUN_DISTANCE_KM, raceSegments, raceTiming } = require("./raceDayWorkout");

const dbGet = (sql, params = []) => new Promise((resolve) => db.get(sql, params, (err, row) => resolve(err ? null : row || null)));

const fmtPace = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
function fmtTime(sec) {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** The chat marker of a race review, also read by the debrief job. */
const raceReviewMarker = (raceDate) => JSON.stringify({ type: "race_review", race_date: raceDate });

/**
 * The race on this date, or null: { name, date, distanceKm, goalText, planText }.
 * Races are the athlete's race goals (milestones); the event type gives the distance.
 */
async function raceOnDate(userId, date) {
  const ms = await dbGet(
    `SELECT name, date, target_mode, target_value, event_type FROM milestones
      WHERE user_id = ? AND substr(date, 1, 10) = ? AND COALESCE(goal_type, 'race') = 'race'
      ORDER BY is_main DESC LIMIT 1`,
    [userId, date],
  );
  if (!ms) return null;
  const meta = await dbGet(`SELECT event_type FROM season_meta WHERE user_id = ? AND race_date = ?`, [userId, date]);
  const eventType = (meta && meta.event_type) || ms.event_type || null;
  const distanceKm = RUN_DISTANCE_KM[eventType] || null;

  const goalText =
    ms.target_mode === "time" && ms.target_value ? `a finish time of ${ms.target_value}` : "to finish it (no time goal)";

  let planText = null;
  const row = await dbGet(`SELECT plan_json FROM race_plans WHERE user_id = ? AND race_date = ?`, [userId, date]);
  if (row) {
    try {
      const plan = JSON.parse(row.plan_json);
      const segments = distanceKm ? raceSegments(plan, distanceKm) : null;
      if (segments) {
        const { timeSec, avgPaceSec } = raceTiming(segments);
        planText = `The agreed race plan aimed for about ${fmtTime(timeSec)} (${fmtPace(avgPaceSec)}/km on average).`;
      } else if (plan.summary) {
        planText = `The agreed race plan: ${plan.summary}`;
      }
    } catch (_) {}
  }
  return { name: ms.name, date, distanceKm, goalText, planText };
}

/** The review instructions for a race-day activity. */
function racePrompt(race, { distanceKm, movingTimeMin, tone }) {
  const result =
    distanceKm > 0 && movingTimeMin > 0
      ? `Recorded result: ${distanceKm.toFixed(2)} km in ${fmtTime(movingTimeMin * 60)} moving time (${fmtPace((movingTimeMin * 60) / distanceKm)}/km).`
      : "";
  const short =
    race.distanceKm && distanceKm > 0 && distanceKm < race.distanceKm * 0.9
      ? ` The recording is clearly shorter than the ${race.distanceKm} km race: they may have stopped early, or the watch was paused or stopped; say so carefully and ask.`
      : "";
  return (
    `THIS WAS RACE DAY: "${race.name}"${race.distanceKm ? ` (${race.distanceKm} km)` : ""}. The athlete's goal was ${race.goalText}. ${race.planText || ""}\n` +
    `${result}${short}\n` +
    `Review it as the race it was, not as a training session, in your persona tone (${tone}): 3-4 sentences.\n` +
    `- First compare the result with the goal and the race plan, honestly and with the numbers: did they hit it, come close, or miss it?\n` +
    `- If they missed it, say so directly and kindly: this was a real attempt, so never call it a "great run" or praise it as a good training session. Use the laps to show where it slipped (a start that was too fast, a fade in the second half, heart rate at its ceiling).\n` +
    `- If they hit it, celebrate it properly.\n` +
    `- End with one concrete takeaway for the next attempt, and ask how it felt.\n`
  );
}

module.exports = { raceOnDate, racePrompt, raceReviewMarker };
