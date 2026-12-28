import type { WorkoutStep } from '../types/plan';

type T = (key: string, params?: any) => string;

export interface ZoneBand {
  zone: number;
  min: number;
  max: number | null;
}

/** The athlete's tables, only filled in when they are really theirs (see `ownRanges`). */
export interface ZoneRanges {
  hr?: ZoneBand[] | null;
  power?: ZoneBand[] | null;
}

export const isRestStep = (s: WorkoutStep) => s.type === 'recovery' || s.type === 'rest';

/** "20 reps", "5 min", "45 s", "1000 m". */
export function amountText(step: WorkoutStep, isStrength: boolean, t: T): string {
  const v = step.condition_value;
  if (v === undefined || v === null || (v as any) === '') return '';
  switch (step.condition_type || (isStrength ? 'reps' : 'time')) {
    case 'reps':
      return t('stepRead.reps', { count: v });
    case 'time_sec':
      return t('stepRead.sec', { count: v });
    case 'distance':
      return t('stepRead.metres', { count: v });
    case 'distance_km':
      return t('stepRead.km', { count: v });
    default:
      return t('stepRead.min', { count: v });
  }
}

/** "110–129 bpm", or "> 375 W" for a zone without a top. Null when the zone isn't in the table. */
export function rangeText(bands: ZoneBand[] | null | undefined, zone: number, unit: string): string | null {
  const band = bands?.find((b) => Number(b.zone) === zone);
  if (!band) return null;
  const min = Math.round(Number(band.min) || 0);
  const max = band.max == null ? null : Math.round(Number(band.max));
  if (max === null) return min > 0 ? `> ${min} ${unit}` : null;
  if (max <= min) return null;
  return min > 0 ? `${min}–${max} ${unit}` : `< ${max} ${unit}`;
}

/** What to aim for: "20 kg", "Z2 · 110–129 bpm", "HR Zone 2", "Pace: 1:55". Nothing for an open target. */
export function targetText(step: WorkoutStep, t: T, ranges?: ZoneRanges): string {
  const zone = Number(step.zone) || 2;
  switch (step.target_type) {
    case 'weight':
      return step.weight ? `${step.weight} kg` : '';
    case 'heart.rate.zone': {
      const range = rangeText(ranges?.hr, zone, 'bpm');
      return range ? `Z${zone} · ${range}` : t('stepCard.hrZone', { zone });
    }
    case 'power.zone': {
      const range = rangeText(ranges?.power, zone, 'W');
      return range ? `Z${zone} · ${range}` : t('stepCard.powerZone', { zone });
    }
    case 'pace.zone':
      return t('stepCard.paceZone', { zone });
    case 'speed.zone':
      return t('stepCard.speedZone', { zone });
    case 'pace.exact':
      return step.target_value ? t('stepCard.paceValue', { value: step.target_value }) : '';
    case 'power.exact':
      return step.target_value ? t('stepCard.powerValue', { value: step.target_value }) : '';
    default:
      return '';
  }
}
