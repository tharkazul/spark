/**
 * What the body-part sheet says about one part (ROO-31): how fatigued it is, in words, and
 * which recent sessions put that load there.
 *
 * Reads the muscle load model in muscleLoad.ts; it does not change it. The sessions are that
 * model's own sum split per activity, so they always add up to the percentage on the map.
 */
import {
  MuscleGroup,
  MuscleLoadActivity,
  SPORT_LOAD_WEIGHT,
  SPORT_MUSCLE_SHARES,
  WINDOW_DAYS,
  ageInDays,
  loadOf,
  retentionAt,
  sportKeyFor,
} from './muscleLoad';
import { PART_TO_MUSCLE_GROUP } from './bodyMapLogic';

export type FatigueBand = 'fresh' | 'building' | 'moderate' | 'high' | 'veryHigh';

/**
 * Lower bound of each band: the colour stops of getFatigueColor (0 / 25 / 45 / 65 / 80), so
 * the word always matches the colour on the map.
 */
export const FATIGUE_BANDS: readonly { min: number; band: FatigueBand }[] = [
  { min: 0, band: 'fresh' },
  { min: 25, band: 'building' },
  { min: 45, band: 'moderate' },
  { min: 65, band: 'high' },
  { min: 80, band: 'veryHigh' },
];

export function fatigueBand(pct: number): FatigueBand {
  const value = Number.isFinite(pct) ? pct : 0;
  let band: FatigueBand = 'fresh';
  for (const b of FATIGUE_BANDS) if (value >= b.min) band = b.band;
  return band;
}

/** The muscle group a body part reads its fatigue from, or null (legacy ids, unknown parts). */
export function muscleGroupForPart(partId: string): MuscleGroup | null {
  return PART_TO_MUSCLE_GROUP[partId] ?? null;
}

/** The fatigue percentage the map colours this part with, or null when the part has none. */
export function partFatigue(partId: string, scores: Partial<Record<MuscleGroup, number>> | null | undefined): number | null {
  const group = muscleGroupForPart(partId);
  if (!group || !scores) return null;
  return scores[group] ?? 0;
}

export interface FatigueSource<A extends MuscleLoadActivity = MuscleLoadActivity> {
  activity: A;
  /** Decayed load this session still puts on the muscle group, in rooka (same unit as decayedMuscleLoad). */
  load: number;
  /** Calendar days ago in local time: 0 today, 1 yesterday. */
  daysAgo: number;
}

/** Calendar days between a session's start and `now`, in local time (last night's run is "yesterday"). */
export function calendarDaysAgo(startDate: string | null | undefined, now: Date): number {
  if (!startDate) return 0;
  const start = new Date(startDate);
  if (isNaN(start.getTime())) return 0;
  const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.max(0, Math.round((today - startDay) / (24 * 60 * 60 * 1000)));
}

/**
 * The sessions behind one muscle group's load, biggest first. Each `load` is that session's
 * term in decayedMuscleLoad, so together they add up to it exactly.
 */
export function fatigueSources<A extends MuscleLoadActivity>(
  activities: A[],
  group: MuscleGroup,
  now: Date = new Date()
): FatigueSource<A>[] {
  const sources: FatigueSource<A>[] = [];
  for (const activity of activities || []) {
    const age = ageInDays(activity.start_date, now);
    if (age > WINDOW_DAYS) continue;
    const base = loadOf(activity);
    if (base <= 0) continue;
    const sport = sportKeyFor(activity);
    const load = base * (SPORT_LOAD_WEIGHT[sport] ?? 1) * retentionAt(age) * (SPORT_MUSCLE_SHARES[sport][group] ?? 0);
    if (load > 0) sources.push({ activity, load, daysAgo: calendarDaysAgo(activity.start_date, now) });
  }
  return sources.sort((a, b) => b.load - a.load);
}
