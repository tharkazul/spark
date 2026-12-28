import { gearIn, SwimGear } from '../domain/swimTerms';
import type { ZonesResponse } from '../services/apiServices';
import type { WorkoutStep } from '../types/plan';
import { isRestStep, paceClock, ZoneRanges } from './stepText';
import { buildChartBlocks, drawnZone, isExerciseSport, OwnZones } from './workoutChart';

export type SectionKind = 'warmup' | 'main' | 'cooldown';

export interface StepSection {
  kind: SectionKind;
  steps: WorkoutStep[];
  /** The zone its heading is coloured in: that of its hardest step. */
  zone: number;
}

const inner = (s: WorkoutStep) => (Array.isArray(s.steps) && s.steps.length > 0 ? s.steps : null);

/** Every step once, repeats opened up. */
function flat(steps: WorkoutStep[]): WorkoutStep[] {
  return steps.flatMap((s) => (inner(s) ? flat(s.steps!) : [s]));
}

/** The warm-up at the start, the cool-down at the end, and everything between as the main set. */
export function groupSteps(steps: WorkoutStep[], own?: OwnZones | null): StepSection[] {
  let from = 0;
  while (from < steps.length && steps[from].type === 'warmup') from++;
  let to = steps.length;
  while (to > from && steps[to - 1].type === 'cooldown') to--;
  const parts: [SectionKind, WorkoutStep[]][] = [
    ['warmup', steps.slice(0, from)],
    ['main', steps.slice(from, to)],
    ['cooldown', steps.slice(to)],
  ];
  return parts
    .filter(([, list]) => list.length > 0)
    .map(([kind, list]) => ({ kind, steps: list, zone: Math.max(...list.map((s) => drawnZone(s, own))) }));
}

/** Metres one step covers, or null when it isn't written as a distance. */
function metresOf(s: WorkoutStep): number | null {
  const v = Number(s.condition_value);
  if (!v) return null;
  return s.condition_type === 'distance' ? v : s.condition_type === 'distance_km' ? v * 1000 : null;
}

/**
 * The session's distance in metres, only when it is written in the steps. A swim counts every
 * length, warm-up included, as swimmers do; it has none when a moving part is timed. Elsewhere
 * a timed warm-up or cool-down is left out: a 5k race of five 1 km steps is 5 km.
 */
export function plannedMetres(steps: WorkoutStep[], sport?: string): number | null {
  if (isExerciseSport(sport)) return null;
  const swim = String(sport || '').toUpperCase() === 'SWIM';
  let metres = 0;
  const walk = (list: WorkoutStep[], times: number): boolean =>
    list.every((s) => {
      if (inner(s)) return walk(s.steps!, times * (Number(s.iterations) || 1));
      const m = metresOf(s);
      if (m) metres += m * times;
      else return swim ? isRestStep(s) : isRestStep(s) || s.type === 'warmup' || s.type === 'cooldown';
      return true;
    });
  return steps.length > 0 && walk(steps, 1) && metres > 0 ? metres : null;
}

/** True when the length is worked out from distances, reps or an open step instead of written as time. */
export function isTimeEstimated(steps: WorkoutStep[]): boolean {
  return flat(steps).some((s) => {
    const kind = s.condition_type || 'time';
    return (kind !== 'time' && kind !== 'time_sec') || !Number(s.condition_value);
  });
}

export type Intensity = 'easy' | 'moderate' | 'hard';

/**
 * How hard the session is, from the time its own targets put in each zone: hard with three
 * minutes or more in Z4–Z5, moderate with five in Z3, else easy. Null when most of the work has
 * no zone to go by, so a guess never reads as a fact.
 */
export function sessionIntensity(steps: WorkoutStep[], sport?: string, own?: OwnZones | null): Intensity | null {
  if (isExerciseSport(sport)) return null;
  let known = 0;
  let work = 0;
  let hard = 0;
  let moderate = 0;
  buildChartBlocks(steps, sport, own).forEach((b) => {
    if (b.step.type === 'interval') {
      work += b.seconds;
      if (!b.estimated) known += b.seconds;
    }
    if (b.estimated) return;
    if (b.zone >= 4) hard += b.seconds;
    else if (b.zone === 3) moderate += b.seconds;
  });
  if (work === 0 || known < work / 2) return null;
  if (hard >= 180) return 'hard';
  return hard + moderate >= 300 ? 'moderate' : 'easy';
}

/** What to pack for a swim: gear named in the steps, or only in the coach's note. */
export function swimGear(steps: WorkoutStep[], note: string | undefined, sport?: string): SwimGear[] {
  if (String(sport || '').toUpperCase() !== 'SWIM') return [];
  return gearIn([...flat(steps).map((s) => s.exerciseName || ''), note || ''].join('\n'));
}

const uses = (steps: WorkoutStep[], type: string) => flat(steps).some((s) => s.target_type === type);

const ZONED = ['heart.rate.zone', 'power.zone', 'power.exact', 'pace.zone', 'pace.exact'];

/** True when the athlete's zones add something to these steps: a range, or an exact target's zone. */
export function needsZones(steps: WorkoutStep[] | undefined): boolean {
  return Boolean(steps && ZONED.some((type) => uses(steps, type)));
}

/**
 * The tables to quote ranges from. The server says what each rests on; without that (an older
 * server, or nothing known about the athlete) it may be a stand-in, so there is no range.
 */
export function ownRanges(zones: ZonesResponse | null): ZoneRanges {
  return {
    hr: zones?.hrBasis ? zones.hrZones : null,
    power: zones?.powerBasis ? zones.powerZones : null,
    pace: zones?.paceBasis ? zones.paceZones : null,
    paceUnit: zones?.paceBasis?.kind === 'css' ? '/100 m' : '/km',
  };
}

/** The locale keys of the "Based on ..." lines, for the kinds of zones these steps use. */
export function basisLines(steps: WorkoutStep[], zones: ZonesResponse | null): { key: string; value?: number | string }[] {
  const out: { key: string; value?: number | string }[] = [];
  const hr = zones?.hrBasis;
  if (hr && uses(steps, 'heart.rate.zone')) {
    out.push(hr.kind === 'own' ? { key: 'basisHrOwn' } : { key: hr.kind === 'age' ? 'basisHrAge' : 'basisHrMax', value: hr.value });
  }
  const power = zones?.powerBasis;
  if (power && uses(steps, 'power.zone')) {
    out.push(power.kind === 'own' ? { key: 'basisPowerOwn' } : { key: 'basisFtp', value: power.value });
  }
  const pace = zones?.paceBasis;
  if (pace && (uses(steps, 'pace.zone') || uses(steps, 'pace.exact'))) {
    out.push({ key: pace.kind === 'css' ? 'basisCss' : 'basisThresholdPace', value: paceClock(pace.value) });
  }
  return out;
}
