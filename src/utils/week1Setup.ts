import type { WorkoutItem } from '../types/dashboard';

export type Week1SetupStepId = 'connect' | 'availability' | 'workout';

export const WEEK1_SETUP_EVENT = 'week1SetupUpdated';

export const getWeek1DismissedKey = (userId: number | string) =>
  `@rooka:week1_setup_dismissed:${userId}`;

export const getWeek1AvailabilityConfirmedKey = (userId: number | string) =>
  `@rooka:week1_availability_confirmed:${userId}`;

export const getWeek1WorkoutDoneKey = (userId: number | string) =>
  `@rooka:week1_workout_done:${userId}`;

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const DEFAULT_ONBOARDING_MINUTES = 60;

/**
 * Returns true when the athlete's saved weekly availability differs from the
 * untouched 7 x 60m default written during the 4-step OnboardingWizard.
 */
export function isAvailabilityCustomized(rawAvailability: unknown): boolean {
  if (!rawAvailability) return false;

  let parsed: Record<string, any> | null = null;
  if (typeof rawAvailability === 'string') {
    try {
      const json = JSON.parse(rawAvailability);
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        parsed = json;
      }
    } catch {
      return false;
    }
  } else if (typeof rawAvailability === 'object' && !Array.isArray(rawAvailability)) {
    parsed = rawAvailability as Record<string, any>;
  }

  if (!parsed || Object.keys(parsed).length === 0) return false;

  for (const day of WEEK_DAYS) {
    const entry = parsed[day] ?? parsed[day.toLowerCase()] ?? parsed[day.toUpperCase()];
    if (!entry) continue;

    if (typeof entry === 'number') {
      if (entry !== DEFAULT_ONBOARDING_MINUTES) return true;
      continue;
    }

    if (typeof entry === 'object') {
      const available = entry.available !== false && entry.status !== 'blocked';
      const mins =
        typeof entry.maxMinutes === 'number'
          ? entry.maxMinutes
          : typeof entry.max_minutes === 'number'
          ? entry.max_minutes
          : DEFAULT_ONBOARDING_MINUTES;

      if (!available || mins !== DEFAULT_ONBOARDING_MINUTES) {
        return true;
      }
    }
  }

  return false;
}

export interface Week1SetupInput {
  /** Any source that brings workouts in (Garmin, Strava, Apple Health, Suunto). */
  hasActivitySource: boolean;
  /** Any target that takes structured workouts (Garmin, Apple Watch, Suunto, TrainerDay Pro). */
  hasAnyDevices: boolean;
  /** Raw `user.training_availability` or `user.trainingAvailability`. */
  rawAvailability: unknown;
  /** True once the athlete explicitly saved or confirmed their weekly schedule. */
  availabilityConfirmed: boolean;
  /** True once the athlete sent or opened their first planned workout from the setup flow (or watch sync). */
  workoutActionDone: boolean;
  /** Number of synced or logged workouts so far. */
  activityCount: number;
  /** True when the athlete tapped the × close button on the Week-1 Setup card. */
  dismissed: boolean;
}

export interface Week1SetupState {
  visible: boolean;
  hasGraduated: boolean;
  allDone: boolean;
  completedCount: number;
  totalCount: 3;
  /** Strictly one active step at a time (Hick's Law / Stage the Focus). */
  activeStep: Week1SetupStepId | null;
  steps: {
    connect: boolean;
    availability: boolean;
    workout: boolean;
  };
}

const GRADUATED_ACTIVITY_THRESHOLD = 3;

export function computeWeek1SetupState(input: Week1SetupInput): Week1SetupState {
  const connect = Boolean(input.hasActivitySource || input.hasAnyDevices);
  const availability = Boolean(
    input.availabilityConfirmed || isAvailabilityCustomized(input.rawAvailability)
  );
  const workout = Boolean(input.workoutActionDone || input.activityCount >= 1);

  const completedCount = Number(connect) + Number(availability) + Number(workout);
  const allDone = completedCount === 3;

  // Existing active athletes who already connected a watch/Strava and synced >=3
  // workouts are past Week-1 cold-start and should not see a setup card after an OTA.
  const hasGraduated = connect && input.activityCount >= GRADUATED_ACTIVITY_THRESHOLD;

  const activeStep: Week1SetupStepId | null = !connect
    ? 'connect'
    : !availability
    ? 'availability'
    : !workout
    ? 'workout'
    : null;

  const visible = !input.dismissed && !allDone && !hasGraduated;

  return {
    visible,
    hasGraduated,
    allDone,
    completedCount,
    totalCount: 3,
    activeStep,
    steps: {
      connect,
      availability,
      workout,
    },
  };
}

const isRestType = (type?: string) => String(type || '').toUpperCase() === 'REST';

/**
 * Picks today's first active planned session, or looks ahead to the next planned
 * non-rest session in the week when today is a rest day.
 */
export function pickFirstPlannedWorkout(
  todayWorkouts: WorkoutItem[] = [],
  upcomingWeekWorkouts: WorkoutItem[] = []
): WorkoutItem | null {
  const todayCandidate = todayWorkouts.find((w) => !isRestType(w.type) && !w.isCompleted);
  if (todayCandidate) return todayCandidate;

  const upcomingCandidate = upcomingWeekWorkouts.find(
    (w) => !isRestType(w.type) && !w.isCompleted
  );
  return upcomingCandidate ?? null;
}
