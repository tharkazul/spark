/**
 * Fits a first training week to the days and minutes the athlete picked in onboarding (ROO-66).
 * Used for both the template week and the AI week that replaces it (routes/onboarding.js).
 */
const planning = require("./workoutPlanning");
const { timeStepIsSeconds, normalizePlanDay } = require("./stepUnits");

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekday = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** { available, maxMinutes|null } for a date; a day the athlete never set is open. */
function dayLimit(date, availMap) {
  return availMap[DAY_KEYS[weekday(date)]] || { available: true, maxMinutes: null };
}

/** One prompt line per date: "- Monday (2027-01-04): REST DAY ..." or "... available, at most 45 minutes". */
function describeAvailability(dates, availMap) {
  return dates
    .map((date) => {
      const { available, maxMinutes } = dayLimit(date, availMap);
      const rule = !available
        ? `REST DAY, no training possible. Must be "sport": "Rest"`
        : maxMinutes
          ? `available, at most ${maxMinutes} minutes in total`
          : "available";
      return `- ${DAY_NAMES[weekday(date)]} (${date}): ${rule}`;
    })
    .join("\n");
}

/** The first training day with room for the baseline test, otherwise the one with the most time. */
function benchmarkDate(dates, availMap, neededMinutes = 45) {
  const room = (date) => dayLimit(date, availMap).maxMinutes ?? Infinity;
  const open = dates.filter((date) => dayLimit(date, availMap).available);
  if (open.length === 0) return null;
  return open.find((date) => room(date) >= neededMinutes) || open.reduce((a, b) => (room(b) > room(a) ? b : a));
}

const isWarmOrCool = (step) => step.type === "warmup" || step.type === "cooldown";

/** Minutes the steps take, the way the app counts them. */
function minutesOf(steps, sport) {
  if (steps.length === 0) return 0;
  // Steps without a readable length would otherwise fall back to 45 minutes.
  const marker = { type: "interval", condition_type: "time", condition_value: 100 };
  return planning.calculateWorkoutDurationMinutes({ sport, steps_json: [...steps, marker] }) - 100;
}

const floorTo = (value, unit) => Math.max(unit, Math.floor(value / unit) * unit);

function shrinkStep(step, factor, sport, keepDistance) {
  if (step.type === "repeat" && Array.isArray(step.steps)) {
    const wanted = (Number(step.iterations) || 1) * factor;
    if (wanted >= 1) return { ...step, iterations: Math.floor(wanted) };
    return { ...step, iterations: 1, steps: step.steps.map((sub) => shrinkStep(sub, wanted, sport, keepDistance)) };
  }
  const value = Number(step.condition_value) || 0;
  if (value <= 0) return step;
  const next = value * factor;
  switch (step.condition_type) {
    case "time":
      if (timeStepIsSeconds(step)) return { ...step, condition_type: "time_sec", condition_value: floorTo(next, 5) };
      return { ...step, condition_value: floorTo(next, next >= 5 ? 5 : 1) };
    case "time_sec":
      return { ...step, condition_value: floorTo(next, 5) };
    case "distance":
      return keepDistance ? step : { ...step, condition_value: floorTo(next, String(sport).toLowerCase() === "swim" ? 50 : 100) };
    case "distance_km":
      return keepDistance ? step : { ...step, condition_value: floorTo(next, 0.5) };
    default:
      return step;
  }
}

/**
 * Shortens the main part until the session fits; warm-up and cool-down stay unless they leave
 * less than 10 minutes. `keepDistance` leaves distances alone: a baseline test over 5 km has to
 * stay 5 km to mean anything.
 */
function capSteps(steps, sport, limit, keepDistance = false) {
  if (!limit || minutesOf(steps, sport) <= limit) return steps;
  const edges = steps.filter(isWarmOrCool);
  let out = steps;
  const edgeMinutes = minutesOf(edges, sport);
  if (edgeMinutes > 0 && limit - edgeMinutes < 10) {
    const factor = (limit * 0.3) / edgeMinutes;
    out = out.map((step) => (isWarmOrCool(step) ? shrinkStep(step, factor, sport, keepDistance) : step));
  }
  const fixed = minutesOf(out.filter(isWarmOrCool), sport);
  const main = minutesOf(out.filter((step) => !isWarmOrCool(step)), sport);
  if (main > 0) {
    const factor = Math.min(1, Math.max(0, limit - fixed) / main);
    out = out.map((step) => (isWarmOrCool(step) ? step : shrinkStep(step, factor, sport, keepDistance)));
  }
  // Sets counted in reps can't be made shorter: drop exercises from the end, keeping at least one.
  while (!keepDistance && minutesOf(out, sport) > limit && out.filter((step) => !isWarmOrCool(step)).length > 1) {
    const last = out.map((step) => !isWarmOrCool(step)).lastIndexOf(true);
    out = out.filter((_, i) => i !== last);
  }
  return out;
}

/** "60 min" or "60-minute" in a text becomes `minutes` when it is more than the day allows. */
function capStatedMinutes(text, limit, minutes) {
  return String(text || "").replace(
    /(\d+\s*[x×*]\s*)?\b(\d+)(\s*[-–]?\s*(?:minutes|minute|mins|min)\b)/gi,
    (match, reps, value, unit) => (!reps && Number(value) > limit ? `${minutes}${unit}` : match),
  );
}

function readSteps(day) {
  const raw = Array.isArray(day.steps) ? day.steps : day.steps_json;
  try {
    const steps = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(steps) ? steps.filter((step) => step && typeof step === "object") : [];
  } catch (_) {
    return [];
  }
}

/**
 * The week as it may be saved: only the given dates, one session a day, nothing on a day off
 * (moved to a free training day, or dropped when there is none) and nothing over the day's limit.
 * Days come back with `steps` as an array.
 */
function fitWeekToAvailability(plan, availMap, dates, { lang = "en", isBenchmark = (day) => Boolean(day.is_benchmark) } = {}) {
  const byDate = new Map();
  plan.forEach((day) => {
    if (day && dates.includes(day.date) && !byDate.has(day.date)) byDate.set(day.date, day);
  });
  const week = planning.repairAvailabilityViolations([...byDate.values()], availMap, dates, lang);
  return week.map((original) => {
    const { steps_json: _stepsJson, ...rest } = original;
    const day = normalizePlanDay({ ...rest, steps: readSteps(original) });
    const limit = dayLimit(day.date, availMap).maxMinutes;
    if (!limit || String(day.sport || "").toLowerCase() === "rest") return day;
    day.steps = capSteps(day.steps, day.sport, limit, isBenchmark(day));
    // The baseline test's own text stays as written.
    if (isBenchmark(day)) return day;
    const minutes = Math.min(limit, minutesOf(day.steps, day.sport) || limit);
    day.description = capStatedMinutes(day.description, limit, minutes);
    day.details = capStatedMinutes(day.details, limit, minutes);
    return day;
  });
}

module.exports = { dayLimit, describeAvailability, benchmarkDate, capSteps, minutesOf, fitWeekToAvailability };
