import { EVENT_TYPES, EventType } from '../types/season';

/** A race from rooka's own list, as GET /api/races returns it. */
export interface RaceSuggestion {
  name: string;
  city: string | null;
  country: string | null;
  sport: string | null;
  distances: EventType[];
  /** YYYY-MM-DD, or null when the date isn't announced yet. */
  date: string | null;
  /** Only for events of several days: the athlete picks their own day. */
  lastDay: string | null;
}

/** The distance to fill in: only when the race has just one. */
export const pickedDistance = (race: RaceSuggestion): EventType | '' =>
  race.distances.length === 1 ? race.distances[0] : '';

/** Every distance, with those of the picked race first. */
export const distanceChoices = (race: RaceSuggestion | null): EventType[] =>
  race ? [...race.distances, ...EVENT_TYPES.filter((d) => !race.distances.includes(d))] : EVENT_TYPES;

export type RaceHint = 'days' | 'noDate' | 'distance';

/** What the athlete still has to check after picking a race. */
export function raceHints(race: RaceSuggestion | null, date: string, distance: EventType | ''): RaceHint[] {
  if (!race) return [];
  const hints: RaceHint[] = [];
  if (!race.date && !date) hints.push('noDate');
  if (race.date && race.lastDay && race.lastDay !== race.date) hints.push('days');
  if (race.distances.length > 1 && !distance) hints.push('distance');
  return hints;
}
