import { Activity } from '../types/activity';
import { formatDuration } from './format';
import { formatPaceOrSpeed } from './paceFormat';

/**
 * Normalizes a sport string from a plan or synced provider (Strava, Apple Health,
 * Garmin, Suunto) into a common sport family so planned workouts and logged
 * activities can be matched reliably.
 */
export function normalizeSportFamily(type?: string | null): string {
  if (!type) return 'REST';
  const clean = String(type).trim().toUpperCase();
  if (!clean || clean === 'REST' || clean === 'RECOVERY') return 'REST';
  if (clean.includes('RUN') || clean.includes('TREADMILL') || clean.includes('JOG')) return 'RUN';
  if (
    clean.includes('BIKE') ||
    clean.includes('RIDE') ||
    clean.includes('CYCLE') ||
    clean.includes('CYCLING') ||
    clean.includes('SPIN') ||
    clean.includes('GRAVEL') ||
    clean.includes('MOUNTAIN')
  ) {
    return 'BIKE';
  }
  if (clean.includes('SWIM') || clean.includes('POOL') || clean.includes('WATER')) return 'SWIM';
  if (
    clean.includes('WEIGHT') ||
    clean.includes('STRENGTH') ||
    clean.includes('GYM') ||
    clean.includes('LIFT') ||
    clean.includes('CROSSFIT') ||
    clean.includes('HYROX') ||
    clean.includes('FUNCTIONAL') ||
    clean.includes('BODYWEIGHT') ||
    clean === 'WORKOUT'
  ) {
    return 'STRENGTH';
  }
  if (clean.includes('YOGA') || clean.includes('PILATES') || clean.includes('MOBILITY') || clean.includes('STRETCH')) {
    return 'MOBILITY';
  }
  if (clean.includes('WALK') || clean.includes('HIKE')) return 'WALK';
  return clean;
}

/**
 * Extracts the athlete's local calendar date (YYYY-MM-DD) for an activity.
 */
export function getActivityLocalDate(act: Pick<Activity, 'start_date' | 'start_date_local'> & { date?: string }): string | null {
  if (act.start_date_local && act.start_date_local.length >= 10) {
    return act.start_date_local.slice(0, 10);
  }
  if (act.start_date) {
    const d = new Date(act.start_date);
    if (!isNaN(d.getTime())) {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
    if (act.start_date.length >= 10) return act.start_date.slice(0, 10);
  }
  if (act.date && act.date.length >= 10) {
    return act.date.slice(0, 10);
  }
  return null;
}

/**
 * Returns visible (non-hidden) activities logged on a given YYYY-MM-DD date.
 */
export function getVisibleDayActivities(activities: Activity[] | undefined, dateYYYYMMDD: string): Activity[] {
  if (!Array.isArray(activities) || !dateYYYYMMDD) return [];
  return activities.filter((a) => {
    if (!a) return false;
    if (a.is_hidden === 1 || a.is_hidden === true) return false;
    return getActivityLocalDate(a) === dateYYYYMMDD;
  });
}

export function getActivityDurationMins(act: Activity): number {
  if (typeof act.moving_time_min === 'number' && Number.isFinite(act.moving_time_min) && act.moving_time_min > 0) {
    return act.moving_time_min;
  }
  if (typeof act.moving_time === 'number' && Number.isFinite(act.moving_time) && act.moving_time > 0) {
    return act.moving_time / 60;
  }
  if (typeof act.moving_time_s === 'number' && Number.isFinite(act.moving_time_s) && act.moving_time_s > 0) {
    return act.moving_time_s / 60;
  }
  if (typeof act.elapsed_time === 'number' && Number.isFinite(act.elapsed_time) && act.elapsed_time > 0) {
    return act.elapsed_time / 60;
  }
  return 0;
}

export function getActivityDistanceKm(act: Activity): number {
  if (typeof act.distance_km === 'number' && Number.isFinite(act.distance_km) && act.distance_km > 0) {
    return act.distance_km;
  }
  if (typeof act.distance === 'number' && Number.isFinite(act.distance) && act.distance > 0) {
    return act.distance / 1000;
  }
  return 0;
}

/**
 * Pairs a day's planned active workouts 1-to-1 with logged activities of the same
 * sport family (preferring the longest activity first when multiples exist).
 *
 * Any activity that does not match a planned workout — including ANY activity done
 * on a planned Rest day, or an extra session on a training day — is returned in
 * `unplannedActivities`.
 */
export function matchDayActivities<T extends { id: string; type?: string; sport?: string }>(
  workouts: T[],
  dayActivities: Activity[],
): {
  matchedByWorkoutId: Record<string, Activity>;
  unplannedActivities: Activity[];
} {
  const matchedByWorkoutId: Record<string, Activity> = {};
  if (!dayActivities || dayActivities.length === 0) {
    return { matchedByWorkoutId, unplannedActivities: [] };
  }

  // Sort copies by duration descending so a main session beats a short warm-up clip.
  const indexed = dayActivities
    .map((act, index) => ({ act, index, mins: getActivityDurationMins(act) }))
    .sort((a, b) => b.mins - a.mins || a.index - b.index);

  const usedIndices = new Set<number>();

  for (const w of workouts || []) {
    const planSport = normalizeSportFamily(w.sport || w.type);
    if (planSport === 'REST') continue;

    const match = indexed.find(
      (cand) => !usedIndices.has(cand.index) && normalizeSportFamily(cand.act.sport_type || cand.act.type) === planSport,
    );
    if (match) {
      matchedByWorkoutId[w.id] = match.act;
      usedIndices.add(match.index);
    }
  }

  // Preserve original chronological/list order for unplanned activities.
  const unplannedActivities = dayActivities.filter((_, idx) => !usedIndices.has(idx));

  return { matchedByWorkoutId, unplannedActivities };
}

export interface ActualSummary {
  items: string[];
  durationText: string | null;
  distanceText: string | null;
  paceText: string | null;
  hrText: string | null;
  powerText: string | null;
  rookaScore: number;
}

/**
 * Formats a concise, sport-appropriate summary of an activity's actual metrics
 * for inline display on Today and Planning cards.
 */
export function formatActualSummary(act: Activity): ActualSummary {
  const mins = getActivityDurationMins(act);
  const distKm = getActivityDistanceKm(act);
  const sport = String(act.sport_type || act.type || '');
  const family = normalizeSportFamily(sport);

  const durationText = mins > 0 ? formatDuration(mins) : null;

  let distanceText: string | null = null;
  if (distKm > 0.01) {
    if (family === 'SWIM' && distKm < 10) {
      distanceText = `${Math.round(distKm * 1000)} m`;
    } else {
      distanceText = `${distKm >= 10 ? distKm.toFixed(1) : distKm.toFixed(2).replace(/\.?0+$/, '')} km`;
    }
  }

  const paceText = distKm > 0.05 && mins > 0 ? formatPaceOrSpeed(distKm, mins, sport, act.name) : null;

  const avgHr = Number(act.average_heartrate);
  const hrText = Number.isFinite(avgHr) && avgHr > 0 ? `${Math.round(avgHr)} bpm` : null;

  const avgWatts = Number(act.average_power_w ?? (act as any).average_watts);
  const powerText = family === 'BIKE' && Number.isFinite(avgWatts) && avgWatts > 0 ? `${Math.round(avgWatts)} W` : null;

  const rookaScore = Math.round(Number(act.rooka_score) || 0);

  const items = [durationText, distanceText, paceText, powerText || hrText].filter((v): v is string => Boolean(v));

  return {
    items,
    durationText,
    distanceText,
    paceText,
    hrText,
    powerText,
    rookaScore,
  };
}

/**
 * True only when a day was planned as a Rest day, is already over (past and not today),
 * has no planned active workouts, AND has zero logged activities.
 */
/**
 * "Tennis skipped: race week": the title of a rest day on which the coach skipped the athlete's
 * weekly club session, or null. The server stores such a day as rest with source 'recurring'.
 */
export function skippedSessionTitle(workouts?: { type?: string; sport?: string; source?: string; title?: string }[]): string | null {
  const skipped = (workouts || []).find(
    (w) => w.source === 'recurring' && normalizeSportFamily(w.sport || w.type) === 'REST'
  );
  return skipped?.title || null;
}

export function isRestDayHonored(day: {
  isPast?: boolean;
  isToday?: boolean;
  workouts?: { type?: string; sport?: string }[];
  loggedActivities?: Activity[];
}): boolean {
  const workouts = day.workouts || [];
  const hasActiveWorkouts = workouts.some((w) => normalizeSportFamily(w.sport || w.type) !== 'REST');
  const hasPlannedRest = workouts.some((w) => normalizeSportFamily(w.sport || w.type) === 'REST');
  const hasLoggedActivities = (day.loggedActivities || []).length > 0;
  return !hasActiveWorkouts && hasPlannedRest && !hasLoggedActivities && Boolean(day.isPast) && !day.isToday;
}
