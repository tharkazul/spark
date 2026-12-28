export type SubscriptionTier = 'free' | 'subscription' | 'rooka_plus' | 'premium' | 'admin';

export interface UserProfile {
  id: number;
  username: string;
  email?: string;
  /** The address was typed in but never confirmed with a code. */
  email_unverified?: boolean;
  subscription_tier: SubscriptionTier;
  total_rooka: number;
  level: number;
  gender?: string;
  last_cycle_start?: string;
  cycle_tracking_enabled?: boolean;
  coach_tone: string;
  coach_name?: string;
  coach_context?: string;
  coach_avatar_neutral?: string;
  coach_avatar_hype?: string;
  coach_avatar_disappointed?: string;
  athlete_context?: string;
  long_term_memory?: string;
  profile_picture_url?: string;
  garmin_connected?: boolean;
  /** How Garmin is linked: Garmin's official connection, or not at all. */
  garmin_connection?: 'official' | null;
  /** Garmin will take planned workouts: false when the athlete didn't allow workout import on Garmin's page. */
  garmin_takes_workouts?: boolean;
  strava_connected?: boolean;
  /** Post to Strava (hand-logged workouts only, see useStravaPost). Separate from strava_connected, the old import. */
  strava_post_available?: boolean;
  strava_post_connected?: boolean;
  suunto_connected?: boolean;
  trainerday_connected?: boolean;
  /** False when the TrainerDay account is free: TrainerDay only takes workouts from paid accounts. */
  trainerday_pro?: boolean;
  wahoo_connected?: boolean;
  /** Whether to offer Wahoo at all: only a test group until it's open to everyone. */
  wahoo_available?: boolean;
  /** Consent to send data to the AI coach (Google Gemini): null = not answered yet. */
  aiConsent?: boolean | null;
  /** Usage statistics (which screens and buttons are used); on unless the athlete turned them off. */
  usageStatsEnabled?: boolean;
  /** Latest time ("08:30") for the coach's morning message; earlier once a Garmin watch says the athlete is up. */
  morningMessageTime?: string;
  target_event?: string;
  event_date?: string;
  target_ctl?: number;
  current_ctl?: number;
  goal_type?: 'race' | 'physiological';
  goalType?: 'race' | 'physiological';
  /** Main race goal's event type (season plan); undefined = detected from the name. */
  eventType?: string;
  /** How much detail the coach writes in sessions. */
  detail_level?: 'short' | 'normal' | 'deep';
  /** Town used for the weather forecast (Profile -> Preferences). */
  homeTown?: string | null;
  target_mode?: string;
  targetMode?: string;
  target_value?: string;
  targetValue?: string;
  target_weight?: number | string | null;
  targetWeight?: number | string | null;
  target_vo2max?: number | string | null;
  targetVo2max?: number | string | null;
  daily_availability?: Record<string, number>; // e.g. { MON: 45, TUE: 45, WED: 60, THU: 45, FRI: 60, SAT: 90, SUN: 45 }
  training_availability?: Record<string, { available: boolean; maxMinutes: number }> | string;
  trainingAvailability?: Record<string, { available: boolean; maxMinutes: number }> | string;
  athlete_metrics?: {
    max_hr?: number;
    resting_hr?: number;
    ftp?: number;
    weight_kg?: number;
  };
  daily_token_usage?: number;
  dailyTokenUsage?: number;
  daily_token_limit?: number;
  dailyTokenLimit?: number;
  rooka_start_date?: string | null;
  rookaStartDate?: string | null;
  is_first_day?: boolean;
  isFirstDay?: boolean;
  onboarding_completed?: boolean;
  /** Set by the server when the athlete has no training zone table yet. */
  needsZoneSetup?: boolean;
  streak_days?: number;
  current_streak?: number;
}

export interface GoalMilestone {
  id: string;
  name: string;
  eventName?: string;
  date: string;
  eventDate?: string;
  target_ctl?: number;
  targetCtl?: number;
  is_main: boolean;
  isARace?: boolean;
  goal_type: 'race' | 'physiological';
  goalType?: 'race' | 'physiological';
  target_mode: 'finish' | 'time' | 'weight' | 'vo2max' | 'custom';
  targetMode?: 'finish' | 'time' | 'weight' | 'vo2max' | 'custom';
  target_value?: string;
  targetValue?: string;
  target_weight?: number | string;
  targetWeight?: number | string;
  target_vo2max?: number | string;
  targetVo2max?: number | string;
  artwork_url?: string;
}

export interface RecurringTraining {
  id: number | string;
  user_id?: number;
  title: string;
  day_of_week: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun' | string;
  start_time?: string;
  duration_minutes: number;
  sport: string;
  intensity?: 'easy' | 'moderate' | 'hard' | string;
  is_active?: boolean | number;
  created_at?: string;
}

export interface BenchmarkTest {
  id: number;
  user_id?: number;
  sport_type: string;
  test_name: string;
  metrics_json?: string | Record<string, any>;
  coach_notes?: string;
  completed_at?: string;
  created_at?: string;
}

