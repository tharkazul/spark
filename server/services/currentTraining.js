/**
 * What a new athlete says they train now (ROO-67). It sets the start of the season and the size
 * of the first week until there are two weeks of real workouts.
 *
 * Stored in users.current_training as "km:15-30" (running goals) or "h:3-5" (everything else).
 * The starting values sit in the lower half of each range, because people tend to overestimate.
 * Approved by Rutger on 30 December 2026 from a table with the first 8 weeks per answer: show a
 * new table before changing them.
 */
const RANGES = {
  km: { "0-5": 8, "5-15": 12, "15-30": 22, "30-50": 38, "50-70": 58, "70+": 75 }, // km a week
  h: { "0-1": 60, "1-3": 110, "3-5": 220, "5-8": 360, "8-12": 560, "12+": 720 }, // minutes a week
};
const EASY_PACE = 6.5; // min per km, as in seasonPlan.js
// Hours can hold other sports too, so only part of them becomes running km.
const RUN_SHARE_OF_HOURS = 0.75;
// The long sessions together stay under this part of a week.
const MAX_LONG_SHARE = 0.55;

/** { unit: "km"|"h", range, value } for a stored or sent answer, else null. */
function parseAnswer(raw) {
  const [unit, range] = String(raw ?? "").split(":");
  if (!Object.hasOwn(RANGES, unit) || !Object.hasOwn(RANGES[unit], range)) return null;
  return { unit, range, value: RANGES[unit][range] };
}

/** Weekly start in the season's own unit ("km" or "min"); the goal can change after the answer. */
function weeklyVolume(answer, unit) {
  if (unit === "km") return answer.unit === "km" ? answer.value : (answer.value * RUN_SHARE_OF_HOURS) / EASY_PACE;
  return answer.unit === "h" ? answer.value : answer.value * EASY_PACE;
}

/** Season start for an event of seasonPlan.EVENT_TYPES: { volume, long }. */
function seasonStart(answer, cfg) {
  const volume = weeklyVolume(answer, cfg.unit);
  const long = cfg.long.map((l) => {
    if (cfg.unit === "km") return Math.min(l.peak, Math.max(3, volume * 0.35));
    if (l.sport === "Run") return Math.min(l.peak, (volume * (cfg.long.length > 1 ? 0.18 : 0.2)) / EASY_PACE);
    return Math.min(l.peak, volume * 0.3);
  });
  return { volume, long };
}

/** The highest week the season may build to: what the event asks, or a bit above today's level. */
const volumeCeiling = (answer, cfg) => Math.max(cfg.recommendedPeak, weeklyVolume(answer, cfg.unit) * 1.2);

/** At least two weeks of workouts: from then on they say more than the answer does. */
function hasTwoWeeks(activities, today) {
  const days = [...new Set(activities.map((a) => String(a.start_date).slice(0, 10)))].sort();
  if (days.length < 2) return false;
  const age = (day) => Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86400000);
  return age(days[0]) >= 13 && days.some((day) => age(day) < 13);
}

const isBeginner = (answer) => answer.range === "0-5" || answer.range === "0-1";
const hours = (minutes) => `${Math.floor(minutes / 60)}:${String(Math.round(minutes) % 60).padStart(2, "0")} h`;
const describe = (answer) => (answer.unit === "km" ? `${answer.range} km of running` : `${answer.range} hours of training`);

/**
 * Minutes of the athlete's fixed weekly sessions that are already part of the answer: hours are asked
 * for all sports together, km only for running.
 */
function minutesInAnswer(answer, sessions) {
  return sessions
    .filter((rt) => answer.unit === "h" || String(rt.sport || "").toLowerCase() === "run")
    .reduce((sum, rt) => sum + (Number(rt.duration_minutes) || 60), 0);
}

/** Rule for the AI that writes the first week. `weekly` is what the athlete's days have room for. */
function firstWeekRule(answer, cfg, weekly, sessions = []) {
  const { volume, long } = seasonStart(answer, cfg);
  const isKm = cfg.unit === "km";
  const room = weekly ? (isKm ? weekly / EASY_PACE : weekly) : Infinity;
  const target = Math.min(volume, room);
  const longest = cfg.long.map((l, i) => {
    const value = l.unit === "km" ? `${Math.max(1, Math.round(long[i]))} km` : hours(long[i]);
    return `${l.sport === "Any" ? "longest session" : `longest ${l.sport.toLowerCase()}`} about ${value}`;
  });
  const lines = [
    `CURRENT TRAINING: the athlete says they now do ${describe(answer)} a week. The seven days together add up to about ${isKm ? `${Math.round(target)} km of running` : hours(target)}, benchmark included; ${longest.join(", ")}. The schedule boundaries go first when they leave less room.`,
  ];
  const own = minutesInAnswer(answer, sessions);
  if (own > 0) {
    lines.push(`Their own weekly sessions (${hours(own)}) are already part of that total, so what you plan adds up to that much less.`);
  }
  if (isBeginner(answer)) {
    lines.push("They are just starting: two or three training days, everything short and easy apart from the benchmark, and walking breaks are fine.");
  }
  return lines.join(" ");
}

/** For the weekly planner when there is no race, so no season with weekly targets. */
function plannerRule(answer) {
  return `CURRENT TRAINING: there are no two weeks of recorded workouts yet. The athlete says they do ${describe(answer)} a week. Start there and build slowly, at most about 8% a week.`;
}

const roundTo5 = (minutes) => Math.max(20, Math.round(minutes / 5) * 5);

function withMinutes(day, minutes) {
  const edges = day.steps.filter((s) => s.type !== "interval");
  const edgeMinutes = edges.reduce((sum, s) => sum + s.condition_value, 0);
  const keepEdges = minutes - edgeMinutes >= 15;
  return {
    ...day,
    steps: day.steps
      .filter((s) => keepEdges || s.type === "interval")
      .map((s) => (s.type === "interval" ? { ...s, condition_value: keepEdges ? minutes - edgeMinutes : minutes } : s)),
  };
}

/**
 * Sizes the ready-made first week (routes/onboarding.js): day 1 test, 3 easy, 4 strength, 6 long,
 * the others rest. It is one sport, so it stays modest for athletes who train a lot in several
 * sports; the AI week and the season take it from there. `room` is the most minutes the athlete
 * has per day: the long session goes to the roomiest one, but not right after the test. `sessions`
 * are their own fixed ones, which take part of the total.
 */
function sizeTemplateWeek(week, answer, { unit, testMinutes, room, sessions = [] }) {
  const [, , easyDay, strengthDay, , longDay] = week;
  const restDay = week[4];
  const total = weeklyVolume(answer, unit) * (unit === "km" ? EASY_PACE : 1) - minutesInAnswer(answer, sessions);
  const strengthMinutes = unit === "km" ? 0 : 30;
  const keepStrength = unit === "km" || total >= 150;
  const left = total - testMinutes - (keepStrength ? strengthMinutes : 0);
  const mixed = unit !== "km" && easyDay.sport === "Run";
  const maxEasy = easyDay.sport === "Run" ? (mixed ? 45 : 60) : 90;
  const maxLong = easyDay.sport === "Run" ? (mixed ? 80 : 110) : 150;

  const out = [...week];
  const longOnRoomiestDay = () => {
    const best = [5, 4, 6, 3, 2].reduce((a, b) => (room[b] > room[a] ? b : a));
    if (best !== 5) [out[5], out[best]] = [{ ...out[best], date: week[5].date }, { ...out[5], date: week[best].date }];
    return out;
  };
  const asRest = (date) => ({ ...restDay, date });
  if (!keepStrength) out[3] = asRest(strengthDay.date);
  if (left < 45) {
    out[2] = asRest(easyDay.date);
    out[5] = { ...withMinutes(easyDay, roundTo5(left)), date: longDay.date };
    return longOnRoomiestDay();
  }
  const longMinutes = Math.min(maxLong, left * 0.6);
  const rest = left - longMinutes;
  const slots = [2, 4, 6].slice(0, Math.min(3, Math.max(1, Math.ceil(rest / maxEasy))));
  for (const i of slots) out[i] = { ...withMinutes(easyDay, roundTo5(Math.min(maxEasy, rest / slots.length))), date: week[i].date };
  out[5] = withMinutes(longDay, roundTo5(longMinutes));
  return longOnRoomiestDay();
}

module.exports = {
  RANGES,
  MAX_LONG_SHARE,
  parseAnswer,
  weeklyVolume,
  seasonStart,
  volumeCeiling,
  hasTwoWeeks,
  isBeginner,
  firstWeekRule,
  plannerRule,
  sizeTemplateWeek,
};
