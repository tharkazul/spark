export type SportType = 'SWIM' | 'BIKE' | 'RUN' | 'STRENGTH' | 'MOBILITY' | 'REST';

export interface ActivityLap {
  lap_index: number;
  distance_km: number;
  elapsed_time_min: number;
  split_pace?: string;
  average_heartrate?: number;
  elevation_gain_m?: number;
}

export interface StrengthSetItem {
  exerciseName: string;
  weight?: number;
  reps?: number;
  durationSec?: number;
  completed?: boolean;
}

export interface Activity {
  id: string | number;
  user_id?: number;
  name: string;
  sport_type: SportType | string;
  distance_km: number;
  elevation_m?: number;
  moving_time_min: number;
  average_heartrate?: number;
  max_heartrate?: number;
  average_power_w?: number;
  start_date: string;
  tss?: number;
  rooka_score?: number;
  sets_json?: string;
  polyline?: string;
  kudos_count?: number;
  has_kudosed?: boolean;
  laps?: ActivityLap[];
  type?: SportType | string;
  moving_time?: number;
  moving_time_s?: number;
  elapsed_time?: number;
  elapsed_time_s?: number;
  distance?: number;
  total_elevation_gain?: number;
  start_date_local?: string;
  average_speed?: number;
  calories?: number;
  source?: string;
  is_hidden?: number | boolean;
  linked_activity_id?: number | string | null;
  linked_activity_name?: string | null;
  /** "Garmin <device model>" when Garmin data is in this workout (Garmin's brand rules); shown under the title. */
  garmin_attribution?: string | null;
  /** "Wahoo" when Wahoo data is in this workout. Only sent to the athlete it belongs to. */
  wahoo_attribution?: string | null;
  /** This workout on Strava, when Strava data is in it. Only sent to the athlete it belongs to. */
  strava_url?: string | null;
  /** Post to Strava, for the athlete's own hand-logged workouts: a button, or the link once posted. */
  strava_post?: { posted: boolean; url?: string | null } | null;
}

export interface PMCDataPoint {
  date: string;
  ctl: number; // Fitness
  atl: number; // Fatigue
  tsb: number; // Form
}
