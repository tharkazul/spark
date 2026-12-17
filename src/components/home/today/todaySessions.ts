import type { WorkoutItem } from '../../../types/dashboard';
import { normalizeSportType } from '../../../utils/disciplineConfig';

const isRest = (type?: string) => String(type || '').toUpperCase() === 'REST';
const sportOf = (w: WorkoutItem) => normalizeSportType(w.type || w.sport);

/**
 * A day's sessions in plan order, rest entries left out. The planner writes a brick as
 * two workouts on one date, the bike then the run (trainingMethods "bricks"), so a bike
 * followed straight away by a run is one session here with two legs. Every other
 * session is one with a single leg.
 */
export function groupTodaySessions(workouts: WorkoutItem[]): WorkoutItem[][] {
  const sessions: WorkoutItem[][] = [];
  for (const w of workouts) {
    if (isRest(w.type)) continue;
    const prev = sessions[sessions.length - 1];
    if (prev && prev.length === 1 && sportOf(prev[0]) === 'BIKE' && sportOf(w) === 'RUN') {
      prev.push(w);
    } else {
      sessions.push([w]);
    }
  }
  return sessions;
}
