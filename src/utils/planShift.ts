import type { PlannedWorkout } from '../types/plan';

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Adds `days` calendar days to a `YYYY-MM-DD` date string using pure UTC math
 * so DST transitions never drop or duplicate a calendar day.
 */
export function addDaysYYYYMMDD(ymd: string, days: number): string {
  const match = YMD_RE.exec(ymd.trim());
  if (!match) return ymd;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

/**
 * Optimistic mirror of `POST /api/micro-plan/push-forward`:
 * shifts every workout with `date` in `[fromDate, fromDate + 6 days]` forward by +1 day,
 * leaving past workouts and workouts beyond the 7-day window untouched.
 */
export function shiftPlanWindowForwardOneDay(
  plan: PlannedWorkout[],
  fromDate: string
): PlannedWorkout[] {
  if (!YMD_RE.test(fromDate.trim())) return plan;
  const start = fromDate.trim();
  const end = addDaysYYYYMMDD(start, 6);

  return plan.map((workout) => {
    const d = (workout.date || '').trim();
    if (!YMD_RE.test(d) || d < start || d > end) {
      return workout;
    }
    return {
      ...workout,
      date: addDaysYYYYMMDD(d, 1),
    };
  });
}
