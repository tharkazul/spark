import type { AppleHealthDailyBiometrics, HrvSource } from '../services/appleHealthService';

/**
 * One recovery metric (HRV, resting heart rate or sleep) over the last weeks, for the detail
 * sheet that opens from the recovery tiles on Home and Progress. Tester feedback, 3 Dec 2026:
 * "I don't even know what HRV is", and no way to see more than the small tile.
 *
 * "Your normal" is the average of the 7 days before the latest reading: the same comparison
 * the tiles' +/− badge makes, so the sheet never contradicts the tile it opened from.
 */
export type RecoveryMetricKey = 'hrv' | 'rhr' | 'sleep';
export type RecoveryVerdict = 'above' | 'normal' | 'below';

export interface RecoveryMetricSummary {
  metric: RecoveryMetricKey;
  /** Oldest to newest, one point per day that has a reading. */
  points: { date: string; val: number }[];
  latest: number | null;
  latestDate: string | null;
  /** Average of the 7 readings before the latest one. */
  normal: number | null;
  delta: number | null;
  /** Average over every reading shown (up to 30 days). */
  longAvg: number | null;
  verdict: RecoveryVerdict | null;
}

/** The nap on the day of the night shown, as "47m" or "1h 05m"; null without one. */
export function napLabel(days: AppleHealthDailyBiometrics[], date: string | null): string | null {
  const nap = Math.round(days.find((d) => d.date === date)?.nap_minutes ?? 0);
  if (!(nap > 0)) return null;
  return nap < 60 ? `${nap}m` : `${Math.floor(nap / 60)}h ${String(nap % 60).padStart(2, '0')}m`;
}

/** Merges recent days and today by date; today's non-empty values win. Oldest to newest. */
export function mergeBiometrics(
  history: AppleHealthDailyBiometrics[],
  today?: AppleHealthDailyBiometrics | null
): AppleHealthDailyBiometrics[] {
  const byDate = new Map<string, AppleHealthDailyBiometrics>();
  for (const r of history) if (r?.date) byDate.set(r.date, { ...r });
  if (today?.date) {
    const merged: AppleHealthDailyBiometrics = { ...(byDate.get(today.date) || ({ date: today.date } as AppleHealthDailyBiometrics)) };
    (Object.keys(today) as (keyof AppleHealthDailyBiometrics)[]).forEach((k) => {
      const v = today[k];
      if (v !== null && v !== undefined && v !== 0) (merged as any)[k] = v;
    });
    byDate.set(today.date, merged);
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function valueOf(day: AppleHealthDailyBiometrics, metric: RecoveryMetricKey, hrvSource: HrvSource | null): number | null {
  const v =
    metric === 'sleep'
      ? day.sleep_minutes
      : metric === 'rhr'
        ? day.resting_hr
        : hrvSource === 'apple'
          ? day.hrv_sdnn
          : day.hrv_rmssd;
  return typeof v === 'number' && v > 0 ? v : null;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * When a reading counts as above or below normal. HRV: the strain model's Garmin bands
 * (12% down is "suppressed", 10% up is "prime"). Resting HR: the tile's band (+3 / −2 bpm).
 * Sleep: 45 minutes either way.
 */
function verdictOf(metric: RecoveryMetricKey, latest: number, normal: number): RecoveryVerdict {
  if (metric === 'hrv') {
    const change = (latest - normal) / normal;
    return change <= -0.12 ? 'below' : change >= 0.1 ? 'above' : 'normal';
  }
  if (metric === 'rhr') {
    const d = latest - normal;
    return d >= 3 ? 'above' : d <= -2 ? 'below' : 'normal';
  }
  const d = latest - normal;
  return d <= -45 ? 'below' : d >= 45 ? 'above' : 'normal';
}

export function summarizeRecoveryMetric(
  days: AppleHealthDailyBiometrics[],
  metric: RecoveryMetricKey,
  hrvSource: HrvSource | null,
  maxDays = 30
): RecoveryMetricSummary {
  const points = days
    .map((d) => ({ date: d.date, val: valueOf(d, metric, hrvSource) }))
    .filter((p): p is { date: string; val: number } => p.val !== null)
    .slice(-maxDays);
  const last = points[points.length - 1] ?? null;
  const normal = mean(points.slice(-8, -1).map((p) => p.val));
  const latest = last ? last.val : null;
  return {
    metric,
    points,
    latest,
    latestDate: last ? last.date : null,
    normal,
    delta: latest !== null && normal !== null ? latest - normal : null,
    longAvg: mean(points.map((p) => p.val)),
    verdict: latest !== null && normal !== null && normal > 0 ? verdictOf(metric, latest, normal) : null,
  };
}
