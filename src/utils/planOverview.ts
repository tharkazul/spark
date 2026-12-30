import type { PlannedWorkout } from '../types/plan';
import type { Season, SeasonWeek } from '../types/season';

/** What the coach shows at the end of onboarding: the season, or just the first week without a race. */
export interface PlanOverview {
  season: Season | null;
  firstWeek: PlannedWorkout[];
}

const day = (w: PlannedWorkout) => String(w.date || '').slice(0, 10);

/** The training days of the seven days from today, in order. */
export function firstWeekWorkouts(plan: PlannedWorkout[] | null | undefined, today: string): PlannedWorkout[] {
  const end = new Date(`${today}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 6);
  const last = end.toISOString().slice(0, 10);
  return (plan || [])
    .filter((w) => day(w) >= today && day(w) <= last && String(w.sport || '').toLowerCase() !== 'rest')
    .sort((a, b) => day(a).localeCompare(day(b)));
}

/** The week the athlete starts in and the biggest one, as the server planned them. */
export function seasonHighlights(season: Season): { first: SeasonWeek; biggest: SeasonWeek } {
  const first = season.weeks.find((w) => w.isCurrent) ?? season.weeks[0];
  return { first, biggest: season.weeks.reduce((a, b) => (b.volume > a.volume ? b : a), first) };
}

/** Null when there is nothing worth showing: onboarding then goes on without the card. */
export function planOverview(season: Season | null | undefined, plan: PlannedWorkout[] | null | undefined, today: string): PlanOverview | null {
  const firstWeek = firstWeekWorkouts(plan, today);
  if (season?.weeks?.length) return { season, firstWeek };
  return firstWeek.length ? { season: null, firstWeek } : null;
}
