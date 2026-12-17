import { AppleHealthDailyBiometrics, assessHrv } from '../services/appleHealthService';

/**
 * The daily readiness score (10-100), shared by Progress (TrainingReadinessWidget) and the
 * Today screen's Recovery ring so both show the same number. Moved here unchanged from
 * TrainingReadinessWidget; changing a constant changes what athletes see in both places.
 */
export function computeReadinessScore({
  biometrics,
  recentBiometrics = [],
  niggles = [],
  activities = [],
  now = new Date(),
}: {
  biometrics?: AppleHealthDailyBiometrics | null;
  /** The last days' biometrics: Garmin HRV is judged against the athlete's own nights. */
  recentBiometrics?: AppleHealthDailyBiometrics[];
  niggles?: { severity?: number | string | null }[];
  activities?: { start_date?: string | null }[];
  now?: Date;
}): number {
  // 1. Base readiness
  let score = 85;

  // 2. Physiological Biometrics Contribution (if available)
  if (biometrics) {
    // Sleep: Target 8 hours (480 mins)
    if (biometrics.sleep_minutes && biometrics.sleep_minutes > 0) {
      const sleepHours = biometrics.sleep_minutes / 60;
      if (sleepHours >= 8) {
        score += 8;
      } else if (sleepHours >= 7) {
        score += 4;
      } else if (sleepHours < 5.5) {
        score -= 18;
      } else if (sleepHours < 6.5) {
        score -= 8;
      }
    }

    // HRV: Apple's fixed SDNN cut-offs, or Garmin's change against the athlete's own nights
    score += assessHrv(biometrics, recentBiometrics)?.readinessPoints ?? 0;

    // Resting HR:
    if (biometrics.resting_hr && biometrics.resting_hr > 0) {
      if (biometrics.resting_hr < 52) {
        score += 4;
      } else if (biometrics.resting_hr > 75) {
        score -= 10;
      }
    }
  }

  // 3. Active Injury/Soreness deduction
  const nigglePenalty = niggles.reduce((acc, curr) => acc + Number(curr.severity) * 12, 0);
  score -= nigglePenalty;

  // 4. Workload Fatigue deduction (last 7 days)
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const recentActs = activities.filter((act) => new Date(act.start_date || Date.now()) >= sevenDaysAgo);
  if (recentActs.length >= 5) {
    score -= 12;
  } else if (recentActs.length >= 3) {
    score -= 6;
  }

  // Clamp score between 10 and 100
  return Math.max(10, Math.min(100, Math.round(score)));
}

export type ReadinessBandKey = 'prime' | 'high' | 'moderate' | 'low';

/**
 * The four readiness bands, as a monotonic ramp (see TrainingReadinessWidget for why the
 * colours run one direction, deepening through green, with amber for Moderate).
 */
export const READINESS_BANDS: readonly { key: ReadinessBandKey; min: number; color: string }[] = [
  { key: 'prime', min: 80, color: '#059669' },
  { key: 'high', min: 60, color: '#10B981' },
  { key: 'moderate', min: 35, color: '#F5A623' },
  { key: 'low', min: -Infinity, color: '#F87171' },
];

export function readinessBand(score: number) {
  return READINESS_BANDS.find((b) => score >= b.min) ?? READINESS_BANDS[READINESS_BANDS.length - 1];
}
