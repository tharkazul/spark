import type { WorkoutStep } from '../types/plan';
import { estimateStepSeconds } from './stepSummary';

/** How high a block stands, as a share of the chart. For drawing only: the rooka score has its own multipliers. */
export const ZONE_HEIGHT: Record<number, number> = { 1: 0.24, 2: 0.42, 3: 0.6, 4: 0.8, 5: 1 };

/**
 * Without a target a step is drawn in the zone its kind of step usually has, the same as in
 * rooka's own backup sessions: warm-up in Z2, recovery and cool-down in Z1, work in Z3.
 */
const USUAL_ZONE: Record<string, number> = { warmup: 2, interval: 3, recovery: 1, rest: 1, cooldown: 1 };

/** Standing still at the wall: Z1, but lower than moving in Z1. */
const REST_HEIGHT = 0.1;

/** An open step (ended with the lap button) gets a nominal minute so it still shows. */
const OPEN_STEP_SECONDS = 60;

export interface PowerZone {
  zone: number;
  min: number;
  max: number | null;
}

export interface ChartBlock {
  step: WorkoutStep;
  /** Where the block starts, in seconds from the start of the workout. */
  start: number;
  seconds: number;
  /** 0..1 of the chart's height. */
  height: number;
  /** 1..5 (power zones 6 and 7 are drawn as 5). */
  zone: number;
  /** True when the step itself has no zone, and `zone` is the usual one for its type. */
  estimated: boolean;
  /** Which round of a repeat this is: 2 of 4. */
  round?: { n: number; of: number };
}

/** "250", "250 W", "240-260" -> watts, a range as its middle. Null for anything else, such as "90%". */
function wattsOf(value: unknown): number | null {
  const text = String(value ?? '').trim();
  const m = text.match(/^(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?\s*w?(?:atts?)?$/i);
  if (!m) return null;
  const lo = Number(m[1]);
  const watts = m[2] ? (lo + Number(m[2])) / 2 : lo;
  return watts > 0 ? watts : null;
}

/**
 * The zone a step is in: its own zone, or the athlete's power zone its exact power falls in.
 * An exact pace has none, because rooka has no pace zones yet (ROO-73).
 */
export function stepZone(step: WorkoutStep, powerZones?: PowerZone[] | null): number | null {
  switch (step.target_type) {
    case 'heart.rate.zone':
    case 'power.zone':
    case 'pace.zone':
    case 'speed.zone': {
      const zone = Math.round(Number(step.zone) || 0);
      return zone >= 1 ? Math.min(5, zone) : null;
    }
    case 'power.exact': {
      const watts = wattsOf(step.target_value);
      if (watts === null || !powerZones?.length) return null;
      // The highest zone that starts at or below it: whole-watt tables leave gaps between zones.
      const hit = powerZones.filter((z) => watts >= z.min).sort((a, b) => b.min - a.min)[0];
      return hit ? Math.min(5, Math.max(1, hit.zone)) : null;
    }
    default:
      return null;
  }
}

/** The zone a step is drawn in, in the chart and on its card. A repeat takes that of its hardest step. */
export function drawnZone(step: WorkoutStep, powerZones?: PowerZone[] | null): number {
  if (Array.isArray(step.steps) && step.steps.length > 0) {
    return Math.max(...step.steps.map((s) => drawnZone(s, powerZones)));
  }
  return stepZone(step, powerZones) ?? USUAL_ZONE[String(step.type || '').toLowerCase()] ?? USUAL_ZONE.interval;
}

/** True when a step's zone depends on the athlete's own power zones. */
export function needsPowerZones(steps: WorkoutStep[] | undefined): boolean {
  return Boolean(steps?.some((s) => s.target_type === 'power.exact' || needsPowerZones(s.steps)));
}

/** The workout as blocks in time order, every round of a repeat written out. */
export function buildChartBlocks(steps: WorkoutStep[] | undefined, sport?: string, powerZones?: PowerZone[] | null): ChartBlock[] {
  const out: ChartBlock[] = [];
  let start = 0;
  const walk = (list: WorkoutStep[], round?: ChartBlock['round']) =>
    list.forEach((step) => {
      if (!step) return;
      if (Array.isArray(step.steps) && step.steps.length > 0) {
        const of = Math.max(1, Math.round(Number(step.iterations) || 1));
        for (let n = 1; n <= of; n++) walk(step.steps, of > 1 ? { n, of } : round);
        return;
      }
      const seconds = estimateStepSeconds(step as any, sport) || OPEN_STEP_SECONDS;
      const estimated = stepZone(step, powerZones) === null;
      const zone = drawnZone(step, powerZones);
      const height = estimated && step.type === 'rest' ? REST_HEIGHT : ZONE_HEIGHT[zone];
      out.push({ step, start, seconds, height, zone, estimated, round });
      start += seconds;
    });
  walk(steps || []);
  return out;
}

/** Zones say nothing about these; they get one equal block per exercise. */
export function isExerciseSport(sport?: string): boolean {
  const kind = String(sport || '').toUpperCase();
  return kind === 'STRENGTH' || kind === 'MOBILITY' || kind === 'YOGA';
}

/** How many exercises a strength session has: each name once, unnamed work steps one by one. */
export function countExercises(steps: WorkoutStep[] | undefined): number {
  const names = new Set<string>();
  let unnamed = 0;
  const walk = (list: WorkoutStep[]) =>
    list.forEach((s) => {
      if (!s) return;
      if (Array.isArray(s.steps) && s.steps.length > 0) return walk(s.steps);
      if (s.type === 'rest' || s.type === 'recovery') return;
      const name = (s.exerciseName || '').trim().toLowerCase();
      if (name) names.add(name);
      else unnamed++;
    });
  walk(steps || []);
  return names.size + unnamed;
}

/** Minutes on the axis: at most six, always whole, starting at 0. */
export function axisMinutes(totalSeconds: number): number[] {
  const total = totalSeconds / 60;
  const every = [1, 2, 5, 10, 15, 20, 30, 60, 120].find((m) => total / m <= 5) ?? 240;
  const out: number[] = [];
  for (let m = 0; m <= total; m += every) out.push(m);
  return out;
}

/** The block at a point in time; the edges belong to the first and last block. */
export function blockIndexAt(blocks: ChartBlock[], seconds: number): number {
  const i = blocks.findIndex((b) => seconds < b.start + b.seconds);
  return i === -1 ? blocks.length - 1 : i;
}
