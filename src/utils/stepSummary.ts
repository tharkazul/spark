import { WorkoutStep } from '../types/dashboard';
import { REP_SECONDS, SET_SETUP_SECONDS } from './format';
import { timeStepSeconds } from '../domain/stepUnits';

type T = (key: string, params?: any) => string;

const isRestStep = (s: WorkoutStep) => s.type === 'recovery' || s.type === 'rest';

/**
 * How long a time step lasts, in seconds. `time` is minutes, unless it clearly holds
 * seconds (domain/stepUnits.ts, the same rule as the Watch and the server's exports).
 */
function stepSeconds(step: WorkoutStep): number | null {
  const v = Number(step.condition_value);
  if (!v) return null;
  if (step.condition_type === 'time_sec') return v;
  if (step.condition_type === 'time' || !step.condition_type) return timeStepSeconds({ ...step, condition_type: 'time' });
  return null;
}

/** Seconds per km (or per 100 m for a swim) from a pace target such as "4:24" or "4:24/km". */
function paceSeconds(step: WorkoutStep): number | null {
  if (step.target_type !== 'pace.exact' || !step.target_value) return null;
  const m = String(step.target_value).match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * How long a step takes, in seconds, whatever unit it is written in. Distance
 * steps use their pace target when they have one, otherwise the same default
 * paces as calculateWorkoutDurationMinutes (run 5:00/km, ride 2:00/km, swim
 * 1:48/100 m), so the workout bar is drawn in time, like the watch shows it.
 */
export function estimateStepSeconds(step: WorkoutStep, sport?: string): number {
  const kind = String(sport || '').toUpperCase();
  const v = Number(step.condition_value) || 0;
  if (v <= 0) return 0;
  switch (step.condition_type) {
    case 'reps':
      return v * REP_SECONDS + SET_SETUP_SECONDS;
    case 'distance':
    case 'distance_km': {
      const metres = step.condition_type === 'distance_km' ? v * 1000 : v;
      const pace = paceSeconds(step);
      if (kind === 'SWIM') return (metres / 100) * (pace ?? 108);
      if (kind === 'BIKE' || kind === 'RIDE') return (metres / 1000) * 120;
      return (metres / 1000) * (pace ?? 300);
    }
    default:
      return stepSeconds(step) ?? 0;
  }
}

/** 45 -> 45″, 90 -> 90″ (as athletes say a short rest), 150 -> 2′30″, 480 -> 8′, 5400 -> 1h30. */
function clock(sec: number): string {
  if (sec < 120 && sec % 60 !== 0) return `${Math.round(sec)}″`;
  const t = Math.round(sec); // whole first, so 599.6 is 10′, not 9′60″
  const m = Math.floor(t / 60);
  const s = t % 60;
  if (m >= 60 && s === 0) {
    const h = Math.floor(m / 60);
    const mm = m % 60;
    return mm ? `${h}h${String(mm).padStart(2, '0')}` : `${h}h`;
  }
  return s ? `${m}′${String(s).padStart(2, '0')}″` : `${m}′`;
}

/** "8′", "90″", "400 m", "2 km". Swims stay in metres ("1500 m"), as swimmers count them. */
function amount(step: WorkoutStep, swim = false): string {
  const v = Number(step.condition_value);
  if (!v) return '';
  switch (step.condition_type) {
    case 'distance':
      return !swim && v >= 1000 && v % 100 === 0 ? `${+(v / 1000).toFixed(1)} km` : `${v} m`;
    case 'distance_km':
      return `${v} km`;
    case 'reps':
      return `${v}×`;
    default: {
      const sec = stepSeconds(step);
      return sec ? clock(sec) : '';
    }
  }
}

/** "@ 4:24", "@ 250 W", "Z2". Nothing for an open target. */
function target(step: WorkoutStep): string {
  switch (step.target_type) {
    case 'pace.exact':
    case 'speed.exact':
      return step.target_value ? `@ ${step.target_value}` : '';
    case 'power.exact':
      return step.target_value ? `@ ${step.target_value} W` : '';
    case 'heart.rate.zone':
    case 'power.zone':
    case 'pace.zone':
    case 'speed.zone':
      return step.zone ? `Z${step.zone}` : '';
    default:
      return '';
  }
}

const join = (...parts: string[]) => parts.filter(Boolean).join(' ');

/** One step: "8′ warm-up", "400 m @ 4:24", "90″ easy". */
function stepText(step: WorkoutStep, t: T, swim: boolean): string {
  const a = amount(step, swim);
  if (step.type === 'warmup') return a ? join(a, t('stepLine.warmup')) : t('stepLine.warmup');
  if (step.type === 'cooldown') return a ? join(a, t('stepLine.cooldown')) : t('stepLine.cooldown');
  if (isRestStep(step)) return a ? join(a, t('stepLine.easy')) : '';
  return join(a, target(step));
}

/** A repeat block: "4 × 400 m @ 4:24 / 90″ easy". */
function repeatText(step: WorkoutStep, t: T, swim: boolean): string {
  const inner = step.steps || [];
  const work = inner.filter((s) => !isRestStep(s)).map((s) => stepText(s, t, swim)).filter(Boolean).join(' + ');
  if (!work) return '';
  const rest = inner.filter(isRestStep).map((s) => amount(s, swim)).find(Boolean);
  return `${step.iterations || 1} × ${work}${rest ? ` / ${join(rest, t('stepLine.easy'))}` : ''}`;
}

/**
 * Plans sometimes write a set out step by step (A, B, A, B, A, B). Fold those
 * back into "3 × A / B", also when the last rest is left off (A, B, A, B, A),
 * and a run of the same step into "3 × A".
 */
function foldRepeats(parts: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < parts.length) {
    let pairs = 1;
    if (parts[i] !== parts[i + 1]) {
      while (
        i + pairs * 2 + 1 < parts.length &&
        parts[i + pairs * 2] === parts[i] &&
        parts[i + pairs * 2 + 1] === parts[i + 1]
      ) {
        pairs++;
      }
    }
    if (pairs > 1) {
      const trailing = parts[i + pairs * 2] === parts[i];
      out.push(`${pairs + (trailing ? 1 : 0)} × ${parts[i]} / ${parts[i + 1]}`);
      i += pairs * 2 + (trailing ? 1 : 0);
      continue;
    }
    let same = 1;
    while (i + same < parts.length && parts[i + same] === parts[i]) same++;
    out.push(same > 1 ? `${same} × ${parts[i]}` : parts[i]);
    i += same;
  }
  return out;
}

/**
 * A workout's structure as one short line, so the day card doesn't need the
 * coach's paragraph to say it: "8′ warm-up · 4 × 400 m @ 4:24 / 90″ easy ·
 * 8′ cool-down". A strength session lists its exercises instead. Empty when
 * the workout has no steps.
 */
export function summarizeSteps(steps: WorkoutStep[] | undefined, sport: string | undefined, t: T): string {
  if (!steps || steps.length === 0) return '';
  const kind = String(sport || '').toUpperCase();

  if (kind === 'STRENGTH' || kind === 'MOBILITY') {
    const names: string[] = [];
    const walk = (list: WorkoutStep[]) =>
      list.forEach((s) => {
        if (Array.isArray(s.steps)) walk(s.steps);
        const name = (s.exerciseName || '').trim();
        if (name && !isRestStep(s) && !names.includes(name)) names.push(name);
      });
    walk(steps);
    return names.join(' · ');
  }

  const swim = kind === 'SWIM';
  const parts = steps
    .map((s) => (s.type === 'repeat' && Array.isArray(s.steps) ? repeatText(s, t, swim) : stepText(s, t, swim)))
    .filter(Boolean);
  // Wrap only between parts, never inside one ("cool-" / "down").
  return foldRepeats(parts)
    .map((p) => p.replace(/ /g, ' ').replace(/-/g, '‑'))
    .join(' · ');
}

/** The first sentence of a coach note, for a one-line preview. */
export function firstSentence(text: string | undefined): string {
  const s = (text || '').trim();
  const match = s.match(/^[\s\S]*?[.!?](?=\s|$)/);
  return (match ? match[0] : s).trim();
}
