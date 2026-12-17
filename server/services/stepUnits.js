/**
 * Units of timed workout steps (ROO-30). MUST stay identical to src/domain/stepUnits.ts:
 * src/domain/__tests__/stepUnits.test.ts runs both over the same cases.
 *
 * condition_type "time" is minutes and "time_sec" is seconds. The planner sometimes writes
 * seconds into "time" (a 10-minute warm-up as 600), and a watch then runs it for 10 hours.
 *
 * Reading (timeStepSeconds): "time" is seconds when
 *   - a warm-up, cool-down, rest or recovery step is 60 or more: none lasts an hour, or
 *   - the value is over 180 and a multiple of 30: the rule Garmin, TrainerDay and the live
 *     coach already used, kept as it was.
 * Saving (normalizeStepUnits): only the cases that cannot be minutes are rewritten to
 * "time_sec", so the stored steps say what they mean and every reader (load score, plan
 * history, displays) gets them right:
 *   - a warm-up, cool-down, rest or recovery step of 60 or more, and
 *   - a step inside a repeat of 2 or more that is over 180 and a multiple of 30 (several
 *     blocks of 3+ hours each do not exist).
 * A single long step (a 240-minute ride) is left as written: it can be either.
 */

const SHORT_STEP_TYPES = new Set(["warmup", "cooldown", "rest", "recovery"]);

const valueOf = (step) => Number(step && step.condition_value) || 0;
const isShortStep = (step) => SHORT_STEP_TYPES.has(String((step && step.type) || "").toLowerCase());
const looksLikeSeconds = (v) => v > 180 && v % 30 === 0;

/** Whether a "time" step's value is really seconds. */
function timeStepIsSeconds(step) {
  if (!step || step.condition_type !== "time") return false;
  const v = valueOf(step);
  if (v <= 0) return false;
  return (isShortStep(step) && v >= 60) || looksLikeSeconds(v);
}

/** Seconds of a "time" or "time_sec" step; null for other steps. */
function timeStepSeconds(step) {
  if (!step) return null;
  const v = valueOf(step);
  if (step.condition_type === "time_sec") return Math.round(v);
  if (step.condition_type === "time") return Math.round(timeStepIsSeconds(step) ? v : v * 60);
  return null;
}

function certainlySeconds(step, inRepeat) {
  if (!step || step.condition_type !== "time") return false;
  const v = valueOf(step);
  if (v <= 0) return false;
  return (isShortStep(step) && v >= 60) || (inRepeat && looksLikeSeconds(v));
}

/**
 * The steps with every "time" step that cannot be minutes rewritten as "time_sec".
 * Returns { steps, changed }; the input is not modified.
 */
function normalizeStepUnits(steps) {
  let changed = 0;
  const walk = (list, inRepeat) =>
    list.map((step) => {
      if (!step || typeof step !== "object") return step;
      if (step.type === "repeat" && Array.isArray(step.steps)) {
        const repeated = (Number(step.iterations) || 1) >= 2;
        return { ...step, steps: walk(step.steps, repeated) };
      }
      if (certainlySeconds(step, inRepeat)) {
        changed++;
        return { ...step, condition_type: "time_sec" };
      }
      return step;
    });
  if (!Array.isArray(steps)) return { steps, changed: 0 };
  const out = walk(steps, false);
  return { steps: changed ? out : steps, changed };
}

/** The same for a stored steps_json string; returns the input unchanged when it can't be read or nothing changed. */
function normalizeStepsJson(stepsJson) {
  if (typeof stepsJson !== "string" || !stepsJson.trim()) return stepsJson;
  let parsed;
  try {
    parsed = JSON.parse(stepsJson);
  } catch (_) {
    return stepsJson;
  }
  const { steps, changed } = normalizeStepUnits(parsed);
  return changed ? JSON.stringify(steps) : stepsJson;
}

/**
 * Normalizes a plan day in place before it is saved and scored: `steps` (array) and
 * `steps_json` (string or array), whichever it carries. Returns the day.
 */
function normalizePlanDay(day) {
  if (!day || typeof day !== "object") return day;
  if (Array.isArray(day.steps)) day.steps = normalizeStepUnits(day.steps).steps;
  if (Array.isArray(day.steps_json)) day.steps_json = normalizeStepUnits(day.steps_json).steps;
  else if (typeof day.steps_json === "string") day.steps_json = normalizeStepsJson(day.steps_json);
  return day;
}

module.exports = { timeStepIsSeconds, timeStepSeconds, normalizeStepUnits, normalizeStepsJson, normalizePlanDay };
