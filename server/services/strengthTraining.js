// How rooka coaches the gym (STRENGTH_RULE), and the athlete's recent gym sessions, for the weekly planner, the chat and the plan generator:
// each recent Strength plan as "exercise sets x reps @ kg", with whether a strength session was
// recorded that day. The coach progresses loads from here.
//
// Until 3 Dec 2026 these prompts got "recent strength/PB history" from activities.sets_json,
// which in practice holds Strava's best efforts for runs. The coach never saw a single load, so
// every gym day started from the prompt's light example (Tharaka: "gym sessions are timid").
const db = require("./db");

/**
 * How hard a gym day should be, for every prompt that writes Strength workouts. Tharaka, 3 Dec
 * 2026: the gym sessions were "quite timid, easy gym days mostly". The only example the coach had
 * was 3x10 squats at 60 kg with 90 s rests, and it never saw what the athlete lifted before.
 */
const STRENGTH_RULE = `STRENGTH SESSIONS MUST TRAIN (CRITICAL): a gym day is real strength training, not a light core-and-stretch day. Unless the athlete is new to lifting, injured, ill, away from a gym, or in a recovery, taper or race week:
   - Build it around 2-3 compound lifts (squat, deadlift or another hinge, split squat or lunge, step-up, press, row or pull-up), then 1-3 accessory or core moves. Core or mobility alone is not a gym session.
   - Main lifts: 3-5 sets of 3-8 reps, heavy enough that only 1-3 more reps would be possible (RPE 7-9), with 2-3 min rest. Accessories: 2-4 sets of 8-12 reps, 60-90 s rest. The last set of every lift should feel like real work.
   - Progress from RECENT STRENGTH SESSIONS: repeat a lift with +2.5-5 kg on lower-body lifts, +1-2.5 kg on upper-body lifts, or one more rep per set; at the top of the rep range, add load and go back to the bottom. Never repeat a session unchanged week after week, and never go lighter without a reason (fatigue, a recovery week, a niggle, poor sleep). A session that wasn't recorded keeps its loads.
   - No loads known: estimate from body weight and training history (a trained athlete typically back squats or deadlifts 0.75-1.25x body weight for 5-6 reps), and tell the athlete in 'details' to pick a weight where 2 more reps would be hard and to tell you what they used.
   - Hybrid and Hyrox athletes: once a week, end a gym day with a short, hard conditioning finisher (sled, wall balls, carries, burpee broad jumps).
   - Around the endurance plan: no heavy leg session on the day before the long session or the key interval session. PEAK: keep the loads, cut the sets. TAPER and race week: one short session, fewer sets, nothing close to failure.
   - New to lifting: 2-3 weeks of moderate loads (RPE 6-7) to learn the moves, then progress as above.
   - Loads in the examples are placeholders: always use the athlete's own.`;

/** The example gym day in the planner prompts: heavy legs, about 45 minutes in the app's timing. */
const STRENGTH_EXAMPLE_STEPS = [
  { type: "warmup", exerciseName: "Cossack Squats & Inchworms", condition_type: "time", condition_value: 10, target_type: "no.target" },
  { type: "repeat", iterations: 4, steps: [
    { type: "interval", exerciseName: "Barbell Back Squat", condition_type: "reps", condition_value: 6, weight: 80, target_type: "weight" },
    { type: "rest", condition_type: "time_sec", condition_value: 150, target_type: "no.target" },
  ] },
  { type: "repeat", iterations: 3, steps: [
    { type: "interval", exerciseName: "Romanian Deadlift", condition_type: "reps", condition_value: 8, weight: 70, target_type: "weight" },
    { type: "rest", condition_type: "time_sec", condition_value: 120, target_type: "no.target" },
  ] },
  { type: "repeat", iterations: 3, steps: [
    { type: "interval", exerciseName: "Bulgarian Split Squat", condition_type: "reps", condition_value: 16, weight: 16, target_type: "weight" },
    { type: "rest", condition_type: "time_sec", condition_value: 90, target_type: "no.target" },
  ] },
  { type: "repeat", iterations: 3, steps: [
    { type: "interval", exerciseName: "Pallof Press", condition_type: "reps", condition_value: 12, target_type: "no.target" },
    { type: "rest", condition_type: "time_sec", condition_value: 45, target_type: "no.target" },
  ] },
  { type: "cooldown", exerciseName: "Couch Stretch & Pigeon Pose", condition_type: "time", condition_value: 5, target_type: "no.target" },
];
const STRENGTH_EXAMPLE_DETAILS =
  "Heavy legs for a stronger, more durable stride: Back Squat 4x6, Romanian Deadlift 3x8, Bulgarian Split Squat 3x8 per side, Pallof Press 3x12. The last reps of every set should be hard, with 1-2 left in the tank. Hit every rep cleanly? Add 2.5 kg next time.";

const WINDOW_DAYS = 42;
const MAX_SESSIONS = 6;

const dbAll = (sql, params) => new Promise((resolve) => db.all(sql, params, (err, rows) => resolve(err || !rows ? [] : rows)));

function parseSteps(raw) {
  if (Array.isArray(raw)) return raw;
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v : [];
  } catch (e) {
    return [];
  }
}

function amountOf(step) {
  const v = Number(step.condition_value);
  if (!Number.isFinite(v) || v <= 0) return null;
  switch (step.condition_type) {
    case "reps":
      return `${v}`;
    case "distance":
      return `${v} m`;
    case "time_sec":
      return `${v} s`;
    case "time":
      return `${v} min`;
    default:
      return null;
  }
}

/**
 * One line per exercise in the order done: "Barbell Back Squat 4x6 @ 80 kg". Warm-up,
 * cool-down and rest steps are left out; sets of the same exercise are counted together.
 */
function describeStrengthSteps(steps) {
  const byName = new Map();
  const walk = (list, times) => {
    for (const s of list || []) {
      if (!s || typeof s !== "object") continue;
      if (s.type === "repeat" && Array.isArray(s.steps)) {
        walk(s.steps, times * Math.max(1, Number(s.iterations) || 1));
        continue;
      }
      if (s.type === "warmup" || s.type === "cooldown" || s.type === "rest" || s.type === "recovery") continue;
      const name = String(s.exerciseName || "").trim();
      const amount = amountOf(s);
      if (!name || !amount) continue;
      const e = byName.get(name) || { name, sets: 0, amount, weights: [] };
      e.sets += times;
      const w = Number(s.weight);
      if (Number.isFinite(w) && w > 0) e.weights.push(w);
      byName.set(name, e);
    }
  };
  walk(parseSteps(steps), 1);
  return Array.from(byName.values()).map((e) => {
    const lo = e.weights.length ? Math.min(...e.weights) : null;
    const hi = e.weights.length ? Math.max(...e.weights) : null;
    const load = lo === null ? "" : lo === hi ? ` @ ${lo} kg` : ` @ ${lo}-${hi} kg`;
    return `${e.name} ${e.sets}x${e.amount}${load}`;
  });
}

/** The prompt text: newest first, or a line saying there is nothing yet. */
async function getStrengthHistoryText(userId, todayStr) {
  const plans = await dbAll(
    `SELECT date, description, steps_json FROM micro_plan
     WHERE user_id = ? AND sport = 'Strength' AND date < ? AND date >= date(?, '-${WINDOW_DAYS} days')
     ORDER BY date DESC LIMIT ${MAX_SESSIONS}`,
    [userId, todayStr, todayStr]
  );
  const acts = await dbAll(
    `SELECT sport_type, substr(start_date, 1, 10) AS day, moving_time_min FROM activities
     WHERE user_id = ? AND start_date >= date(?, '-${WINDOW_DAYS} days')`,
    [userId, todayStr]
  );
  // Required here: utils loads half the services, and some of them load this one.
  const { mapStravaSportToRooka } = require("./utils");
  const gymDays = new Map();
  for (const a of acts) {
    if (mapStravaSportToRooka(a.sport_type) !== "Strength") continue;
    gymDays.set(a.day, (gymDays.get(a.day) || 0) + (Number(a.moving_time_min) || 0));
  }

  const lines = [];
  for (const p of plans) {
    const exercises = describeStrengthSteps(p.steps_json);
    if (!exercises.length) continue;
    const mins = gymDays.get(p.date);
    const status = mins !== undefined ? `done, ${Math.round(mins)} min recorded` : "no strength session recorded that day";
    lines.push(`- ${p.date} (${status}): ${exercises.join("; ")}`);
  }
  const unplanned = Array.from(gymDays.keys()).filter((d) => !plans.some((p) => p.date === d)).sort().reverse();
  if (unplanned.length) lines.push(`- Strength sessions recorded without a plan (loads unknown): ${unplanned.slice(0, 4).join(", ")}`);

  return lines.length
    ? `Planned gym sessions of the last ${WINDOW_DAYS / 7} weeks, newest first (planned loads; the athlete may have adjusted them):\n${lines.join("\n")}`
    : "No gym sessions with loads in the last 6 weeks: estimate starting loads (see the strength rules) and ask the athlete what they lift.";
}

module.exports = { STRENGTH_RULE, STRENGTH_EXAMPLE_STEPS, STRENGTH_EXAMPLE_DETAILS, describeStrengthSteps, getStrengthHistoryText };
