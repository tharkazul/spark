export interface SocialFeedActivity {
  id: string | number;
  user_id: number;
  username: string;
  athlete_name?: string;
  profile_picture_url?: string;
  rooka_level: number;
  title: string;
  name?: string;
  sport_type: string;
  distance_km?: number;
  moving_time_min?: number;
  moving_time?: number;
  moving_time_s?: number;
  elapsed_time?: number;
  elapsed_time_s?: number;
  rooka_score: number;
  kudos_count: number;
  has_kudosed: boolean;
  start_date: string;
  start_date_local?: string;
  polyline?: string;
  sets_json?: string;
  elevation_m?: number;
  average_heartrate?: number;
  max_heartrate?: number;
  average_power_w?: number;
  equipped_title?: string;
  is_hidden?: number | boolean;
  linked_activity_id?: number | string | null;
  linked_activity_name?: string | null;
  garmin_attribution?: string | null;
  wahoo_attribution?: string | null;
}

export interface SocialConnection {
  friend_id: number;
  username: string;
  status: 'pending' | 'pending_received' | 'accepted';
  profile_picture_url?: string;
  subscription_tier?: string;
  role?: string;
}

export interface LeaderboardEntry {
  user_id: number;
  username: string;
  rooka_level: number;
  total_rooka_score: number;
  quests_completed_7d: number;
  total_activities?: number;
  total_minutes?: number;
  profile_picture_url?: string;
  rank: number;
}

export interface LeaderboardResponse {
  leaderboard: LeaderboardEntry[];
  questLeaderboard: LeaderboardEntry[];
  topActivities?: any[];
  /** Some of the athlete's own workouts of this week came from Strava, so they don't count here. */
  strava_excluded?: boolean;
  /** The same for Wahoo. */
  wahoo_excluded?: boolean;
}

export interface MentionUser {
  id: number;
  username: string;
  profile_picture_url?: string;
}

export interface PublicAthleteProfile {
  id: number;
  username: string;
  profilePictureUrl?: string;
  public_description?: string;
  total_rooka?: number;
  rooka_start_date?: string | null;
  levelInfo?: {
    level: number;
    currentXp: number;
    nextLevelXp: number;
    progressPercent?: number;
  };
  activeTitle?: {
    id: number;
    title: string;
    description?: string;
  } | null;
  activities?: any[];
  recentActivities?: any[];
  achievements?: any[];
  athlete_metrics?: {
    ftp?: number;
    weight_kg?: number;
    max_hr?: number;
  };
  trends?: {
    dates: string[];
    ctl: number[];
    atl: number[];
    tsb: number[];
    weight: (number | null)[];
  };
  connectionStatus?: 'none' | 'pending' | 'pending_received' | 'accepted' | 'self';
}
