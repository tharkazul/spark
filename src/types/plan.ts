import { SportType } from './activity';
export { SportType };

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

export interface PlannedWorkout {
  id: string | number;
  user_id?: number;
  date: string; // YYYY-MM-DD
  day?: string; // 'MON', 'TUE'
  sport: SportType | string;
  description: string;
  target_rooka: number;
  details?: string;
  steps_json?: string | WorkoutStep[];
  isCompleted?: boolean;
  actualMetrics?: string;
  executionScore?: number;
  title?: string;
  type?: SportType | string;
  dateStr?: string;
  duration?: string;
  rookaPoints?: number;
  target_spark?: number;
  steps?: WorkoutStep[];
  is_benchmark?: boolean;
  benchmark_type?: string;
  /**
   * Who prescribed this session. `details` is the coach's own words, so it is
   * only presented as a note from the coach when the coach wrote the row.
   * Rows that predate the column read as 'coach'.
   */
  source?: 'coach' | 'user' | 'recurring' | 'template';
  /** Key session of a training method block, e.g. 'norwegian_4x4' (server/services/trainingMethods.js). */
  method?: string | null;
}
