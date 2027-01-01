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

/**
 * The athlete's days without those taken by a fixed weekly session (club hockey, run club): rooka
 * plans nothing else there. `fixedByDate` comes from workoutPlanning.getRecurringByDate.
 */
function withoutFixedDays(availMap, fixedByDate) {
  const out = { ...availMap };
  for (const date of Object.keys(fixedByDate)) out[DAY_KEYS[weekday(date)]] = { available: false, maxMinutes: 0 };
  return out;
}

/** Dates right after a hard fixed session: no day for a fitness test. The week repeats, so its first day can be one. */
function tiredDates(dates, fixedByDate) {
  const hardDays = Object.keys(fixedByDate)
    .filter((date) => fixedByDate[date].some((rt) => rt.intensity === "hard"))
    .map(weekday);
  return dates.filter((date) => hardDays.includes((weekday(date) + 6) % 7));
}

/** One prompt line per date: "- Monday (2027-01-04): REST DAY ..." or "... available, at most 45 minutes". */
function describeAvailability(dates, availMap, fixedByDate = {}) {
  return dates
    .map((date) => {
      const fixed = fixedByDate[date];
      if (fixed) {
        const names = fixed.map((rt) => `"${rt.title}" (${rt.duration_minutes || 60} min, ${rt.intensity || "moderate"})`).join(" and ");
        const around = fixed.some((rt) => rt.intensity === "hard") ? " It is hard, so no hard session the day before or after." : "";
        return `- ${DAY_NAMES[weekday(date)]} (${date}): TAKEN by the athlete's own weekly session ${names}. rooka adds it to the plan: use "sport": "Rest" for this date.${around}`;
      }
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
function benchmarkDate(dates, availMap, neededMinutes = 45, tired = []) {
  const room = (date) => dayLimit(date, availMap).maxMinutes ?? Infinity;
  const training = dates.filter((date) => dayLimit(date, availMap).available);
  if (training.length === 0) return null;
  const rested = training.filter((date) => !tired.includes(date));
  const open = rested.length ? rested : training;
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

/** Swaps the baseline test to another day when a fixed session is on it or was hard the day before. */
function moveTest(days, dates, open, fixedByDate, isBenchmark) {
  const test = days.find(isBenchmark);
  const tired = tiredDates(dates, fixedByDate);
  if (!test || (dayLimit(test.date, open).available && !tired.includes(test.date))) return days;
  const to = benchmarkDate(dates, open, 45, tired);
  if (!to || to === test.date) return days;
  return days.map((day) => (day === test ? { ...day, date: to } : day.date === to ? { ...day, date: test.date } : day));
}

/**
 * Their own sessions can fill the last free day. Then the shortest session rooka planned makes room
 * for a rest day, the one after a hard fixed session first. The baseline test stays.
 */
function keepRestDay(days, tired, lang, isBenchmark) {
  const isRest = (day) => String(day.sport || "").toLowerCase() === "rest";
  const options = days.filter((day) => !isBenchmark(day));
  if (days.some(isRest) || options.length === 0) return days;
  const cost = (day) => minutesOf(day.steps, day.sport) - (tired.includes(day.date) ? 0.5 : 0);
  const out = options.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  const rest = planning.getDedicatedRestContent(lang);
  return days.map((day) =>
    day === out ? { date: day.date, sport: "Rest", description: rest.title, target_rooka: 0, details: rest.details, steps: [] } : day,
  );
}

/**
 * The week as it may be saved: only the given dates, one session a day, nothing on a day off
 * (moved to a free training day, or dropped when there is none) and nothing over the day's limit.
 * Days come back with `steps` as an array.
 * A day in `fixedByDate` holds the athlete's own sessions and nothing else (ROO-70); what was planned
 * there moves like on a day off.
 */
function fitWeekToAvailability(plan, availMap, dates, { lang = "en", isBenchmark = (day) => Boolean(day.is_benchmark), fixedByDate = {} } = {}) {
  const fixedDates = dates.filter((date) => fixedByDate[date]);
  const open = withoutFixedDays(availMap, fixedByDate);
  const byDate = new Map();
  plan.forEach((day) => {
    if (day && dates.includes(day.date) && !byDate.has(day.date)) byDate.set(day.date, day);
  });
  const placed = fixedDates.length ? moveTest([...byDate.values()], dates, open, fixedByDate, isBenchmark) : [...byDate.values()];
  const week = planning.repairAvailabilityViolations(placed, open, dates, lang).filter((day) => !fixedDates.includes(day.date));
  const fitted = week.map((original) => {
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
  const own = fixedDates.flatMap((date) =>
    fixedByDate[date].map((rt) => {
      const { steps_json: _stepsJson, ...row } = planning.recurringPlanRow(rt, date, lang);
      return { ...row, steps: [] };
    }),
  );
  return own.length
    ? [...keepRestDay(fitted, tiredDates(dates, fixedByDate), lang, isBenchmark), ...own].sort((a, b) => a.date.localeCompare(b.date))
    : fitted;
}

module.exports = { dayLimit, withoutFixedDays, tiredDates, describeAvailability, benchmarkDate, capSteps, minutesOf, fitWeekToAvailability };
