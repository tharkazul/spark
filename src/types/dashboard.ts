import type { Activity } from './activity';

export type SportType = 'RUN' | 'BIKE' | 'SWIM' | 'STRENGTH' | 'MOBILITY' | 'REST';

export interface WorkoutStep {
  id?: string;
  type: 'warmup' | 'interval' | 'recovery' | 'cooldown' | 'repeat' | 'rest';
  condition_type?: 'time' | 'time_sec' | 'distance' | 'distance_km' | 'reps';
  condition_value?: number;
  target_type?: 'no.target' | 'heart.rate.zone' | 'power.zone' | 'power.exact' | 'pace.zone' | 'pace.exact' | 'speed.zone' | 'speed.exact' | 'weight';
  zone?: number;
  weight?: number;
  exerciseName?: string;
  garmin_exercise_name?: string;
  garmin_category_key?: string;
  garmin_exercise_key?: string;
  iterations?: number;
  steps?: WorkoutStep[];
  target_value?: string;
  notes?: string;
}

export interface WorkoutItem {
  id: string;
  day?: string;
  dateStr?: string;
  date?: string;
  type: SportType;
  sport?: SportType | string;
  title: string;
  duration: string;
  rookaPoints: number;
  sparkPoints?: number;
  isStructured: boolean;
  steps?: WorkoutStep[];
  isCompleted: boolean;
  /** The synced/logged activity matched to this planned workout, when done or attempted. */
  matchedActivity?: Activity;
  actualMetrics?: string | {
    avgHr?: number;
    maxHr?: number;
    avgPower?: number;
    normalizedPower?: number;
    distanceKm?: number;
    durationMins?: number;
    calories?: number;
  };
  executionScore?: number;
  notes?: string;
  coachNote?: string;
  isCoachCreated?: boolean;
  /** Rule-based standard week (no AI); the coach can tailor it on request. */
  isTemplate?: boolean;
  source?: string;
  /** Key session of a training method block, e.g. 'norwegian_4x4'. */
  method?: string;
  isSynced?: boolean;
  syncedToGarmin?: boolean;
  syncedToAppleWatch?: boolean;
}

export interface NutritionMacro {
  carbs: number;
  carbsTarget: number;
  protein: number;
  proteinTarget: number;
  fat: number;
  fatTarget: number;
  focusTitle: string;
  rationale: string;
  loggedItems?: string | string[];
  loggedCarbs?: number;
  loggedProtein?: number;
  loggedFat?: number;
}

export interface DayAgenda {
  dayName: string;
  dateStr: string;
  fullDate?: string;
  isToday?: boolean;
  isPast?: boolean;
  workouts: WorkoutItem[];
  /** All visible logged activities on this date (matched + unplanned). */
  loggedActivities?: Activity[];
  /** Logged activities on this date that did not match a planned workout (e.g. a jog on a rest day). */
  unplannedActivities?: Activity[];
}

export interface TrainingPhaseDetail {
  name: string;
  /** Compact label for the 4-block timeline (falls back to `name`). */
  shortName?: string;
  weeks: string;
  focus: string;
  description: string;
  status: 'completed' | 'active' | 'upcoming';
  progressPercent?: number;
  achievementLabel?: string;
  targetCTL?: number;
  achievedCTL?: number;
}

export interface MacroPeriodInfo {
  raceTargetName: string;
  daysRemaining: number;
  currentPhaseIndex: number;
  targetCTL: number;
  currentCTL: number;
  phases: TrainingPhaseDetail[];
  goalType?: 'race' | 'physiological';
  isPrimaryGoal?: boolean;
  goalLabel?: string;
}
