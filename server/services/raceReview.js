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
const { testSegment } = require("./benchmarks");

const dbGet = (sql, params = []) => new Promise((resolve) => db.get(sql, params, (err, row) => resolve(err ? null : row || null)));

// Whole seconds first: 4:60 would otherwise show for 299.6 s (ROO-43).
const fmtPace = (sec) => `${Math.floor(Math.round(sec) / 60)}:${String(Math.round(sec) % 60).padStart(2, "0")}`;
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

function lapList(lapsJson) {
  if (Array.isArray(lapsJson)) return lapsJson;
  try {
    const laps = JSON.parse(lapsJson || "[]");
    return Array.isArray(laps) ? laps : [];
  } catch (_) {
    return [];
  }
}

const lapTotals = (laps) =>
  laps.reduce(
    (t, l) => ({
      metres: t.metres + (Number(l && l.distance) || 0),
      seconds: t.seconds + (Number(l && (l.elapsed_time ?? l.moving_time)) || 0),
    }),
    { metres: 0, seconds: 0 },
  );

/**
 * The race itself inside a race-day recording, or null.
 *
 * rooka's race-day watch workout runs an open warm-up, the race in pacing steps and an easy
 * cool-down, so the recording's totals mix all three. A tester's first race-day review judged
 * the whole recording's distance and average pace and called it a progressive session; the
 * race itself was much faster. The race is the fastest run of consecutive laps that covers
 * the race distance (within 2%, as for benchmark tests), timed by elapsed time like the race
 * clock.
 * `before` and `after` are what the recording holds around it (warm-up and cool-down).
 */
function raceSegment(race, lapsJson) {
  if (!race || !race.distanceKm) return null;
  const seg = testSegment(lapsJson, race.distanceKm);
  if (!seg) return null;
  const laps = lapList(lapsJson);
  return {
    ...seg,
    before: lapTotals(laps.slice(0, seg.first - 1)),
    after: lapTotals(laps.slice(seg.last)),
  };
}

/** "1.50 km in 9:00" for a warm-up or cool-down. */
const stretchText = ({ metres, seconds }) => `${(metres / 1000).toFixed(2)} km in ${fmtTime(seconds)}`;
// Below this it's the walk to the start or a few seconds before stopping the watch, not a warm-up.
const isStretch = ({ metres, seconds }) => metres >= 200 || seconds >= 90;

/** The result line: the race segment when the laps show it, else the whole recording. */
function resultText(race, { distanceKm, movingTimeMin, segment }) {
  if (segment) {
    const km = segment.metres / 1000;
    let text =
      `Race result (laps ${segment.first}-${segment.last} of ${segment.of}, the race itself): ${km.toFixed(2)} km in ${fmtTime(segment.seconds)} (${fmtPace(segment.seconds / km)}/km)` +
      `${segment.avgHr ? `, avg HR ${Math.round(segment.avgHr)} bpm` : ""}${segment.maxHr ? `, max HR ${Math.round(segment.maxHr)} bpm` : ""}.`;
    const extras = [];
    if (isStretch(segment.before)) extras.push(`a warm-up before it (${stretchText(segment.before)})`);
    if (isStretch(segment.after)) extras.push(`a cool-down after it (${stretchText(segment.after)})`);
    if (extras.length) {
      text +=
        ` The recording also holds ${extras.join(" and ")}. That is not part of the race: judge the race only by the race result,` +
        ` never by the recording's overall distance, time or average pace, and don't call the run progressive or uneven because of the warm-up or cool-down.`;
    }
    return text;
  }
  if (!(distanceKm > 0 && movingTimeMin > 0)) return "";
  const longer =
    race.distanceKm && distanceKm > race.distanceKm * 1.05
      ? ` The recording is longer than the ${race.distanceKm} km race, so it probably includes a warm-up or cool-down, and the laps don't show which part was the race: don't judge the race pace from the overall average; ask for their official time.`
      : "";
  return `Recorded result: ${distanceKm.toFixed(2)} km in ${fmtTime(movingTimeMin * 60)} moving time (${fmtPace((movingTimeMin * 60) / distanceKm)}/km).${longer}`;
}

/**
 * The review instructions for a race-day activity. `segment` is raceSegment's result: with it
 * the review judges the race, not the warm-up and cool-down around it.
 */
function racePrompt(race, { distanceKm, movingTimeMin, tone, segment = null }) {
  const result = resultText(race, { distanceKm, movingTimeMin, segment });
  const coveredKm = segment ? segment.metres / 1000 : distanceKm;
  const short =
    race.distanceKm && coveredKm > 0 && coveredKm < race.distanceKm * 0.9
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

module.exports = { raceOnDate, raceSegment, racePrompt, raceReviewMarker };
