/**
 * Units of timed workout steps (ROO-30). MUST stay identical to server/services/stepUnits.js:
 * __tests__/stepUnits.test.ts runs both over the same cases.
 *
 * condition_type "time" is minutes and "time_sec" is seconds. The planner sometimes writes
 * seconds into "time" (a 10-minute warm-up as 600), and the Watch then ran it for 10 hours.
 *
 * Reading (timeStepSeconds): "time" is seconds when
 *   - a warm-up, cool-down, rest or recovery step is 60 or more: none lasts an hour, or
 *   - the value is over 180 and a multiple of 30: the rule the step summaries and the
 *     server's Garmin export already used, kept as it was.
 * Saving (normalizeStepUnits): only the cases that cannot be minutes are rewritten to
 * "time_sec": short steps of 60 or more, and steps inside a repeat of 2 or more that are
 * over 180 and a multiple of 30. A single long step (a 240-minute ride) is left as written.
 */

export interface UnitStep {
  type?: string | null;
  condition_type?: string | null;
  condition_value?: number | string | null;
  iterations?: number | string | null;
  steps?: UnitStep[] | null;
}

const SHORT_STEP_TYPES = new Set(['warmup', 'cooldown', 'rest', 'recovery']);

const valueOf = (step: UnitStep | null | undefined) => Number(step?.condition_value) || 0;
const isShortStep = (step: UnitStep | null | undefined) => SHORT_STEP_TYPES.has(String(step?.type || '').toLowerCase());
const looksLikeSeconds = (v: number) => v > 180 && v % 30 === 0;

/** Whether a "time" step's value is really seconds. */
export function timeStepIsSeconds(step: UnitStep | null | undefined): boolean {
  if (!step || step.condition_type !== 'time') return false;
  const v = valueOf(step);
  if (v <= 0) return false;
  return (isShortStep(step) && v >= 60) || looksLikeSeconds(v);
}

/** Seconds of a "time" or "time_sec" step; null for other steps. */
export function timeStepSeconds(step: UnitStep | null | undefined): number | null {
  if (!step) return null;
  const v = valueOf(step);
  if (step.condition_type === 'time_sec') return Math.round(v);
  if (step.condition_type === 'time') return Math.round(timeStepIsSeconds(step) ? v : v * 60);
  return null;
}

function certainlySeconds(step: UnitStep | null | undefined, inRepeat: boolean): boolean {
  if (!step || step.condition_type !== 'time') return false;
  const v = valueOf(step);
  if (v <= 0) return false;
  return (isShortStep(step) && v >= 60) || (inRepeat && looksLikeSeconds(v));
}

/**
 * The steps with every "time" step that cannot be minutes rewritten as "time_sec".
 * The input is not modified.
 */
export function normalizeStepUnits<T extends UnitStep>(steps: T[]): { steps: T[]; changed: number } {
  let changed = 0;
  const walk = (list: UnitStep[], inRepeat: boolean): UnitStep[] =>
    list.map((step) => {
      if (!step || typeof step !== 'object') return step;
      if (step.type === 'repeat' && Array.isArray(step.steps)) {
        const repeated = (Number(step.iterations) || 1) >= 2;
        return { ...step, steps: walk(step.steps, repeated) };
      }
      if (certainlySeconds(step, inRepeat)) {
        changed++;
        return { ...step, condition_type: 'time_sec' };
      }
      return step;
    });
  if (!Array.isArray(steps)) return { steps, changed: 0 };
  const out = walk(steps, false) as T[];
  return { steps: changed ? out : steps, changed };
}
