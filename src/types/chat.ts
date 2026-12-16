export interface TokenUsage {
  daily_token_usage: number;
  daily_token_limit: number;
  subscription_tier: string;
  is_first_day?: boolean;
}

export interface ProposedWorkoutItem {
  date: string;
  sport: string;
  description: string;
  target_rooka?: number;
  details?: string;
  steps_json?: string | any[];
}

export interface EventInvitePayload {
  type: 'event_invite';
  invite_id: number | string;
  micro_plan_id: number | string;
  sport: string;
  date: string;
  description?: string;
  inviter_name?: string;
  inviter_avatar?: string;
  status: 'pending' | 'accepted' | 'declined';
}

/** The coach's first message: asks the athlete to allow AI processing. */
export interface AiConsentPayload {
  type: 'ai_consent';
}

/** Local coach card about an over-the-air app update (never stored on the server). */
export interface AppUpdatePayload {
  type: 'app_update';
  status: 'ready' | 'done';
  updateId: string;
}

export interface WorkoutProposalPayload {
  type: 'workout_proposal';
  plan: ProposedWorkoutItem[];
  status: 'pending' | 'accepted' | 'rejected';
}

export interface ConnectionRequestPayload {
  type: 'connection_request' | 'connection_accepted';
  friend_id?: number;
  fromUserId?: number;
  username?: string;
  status?: string;
}

export interface CreatedWorkoutPayload {
  type: 'created_workout';
  workouts: ProposedWorkoutItem[];
}

export interface WorkoutDebriefPayload {
  type: 'workout_debrief';
  activity_id?: number | string;
  workout_title: string;
  sport: string;
  planned: {
    duration_min: number;
    distance_km?: number;
    rooka_points?: number;
    target_intensity?: string;
  };
  actual: {
    duration_min: number;
    distance_km?: number;
    rooka_points?: number;
    avg_hr?: number;
    avg_pace?: string;
  };
  key_insight: string;
  whats_next: string;
}

export interface ReplyReference {
  id?: string | number;
  role: 'user' | 'coach' | 'assistant';
  content: string;
}

export interface ReplyPayload {
  type: 'reply';
  replyTo: ReplyReference;
}

export type ChatPayload =
  | AiConsentPayload
  | AppUpdatePayload
  | EventInvitePayload
  | WorkoutProposalPayload
  | ConnectionRequestPayload
  | CreatedWorkoutPayload
  | WorkoutDebriefPayload
  | ReplyPayload;

export interface ChatMessage {
  id: string | number;
  clientId?: string;
  tempId?: string;
  user_id?: number;
  role: 'user' | 'coach' | 'assistant';
  content: string;
  mood?: string;
  timestamp: string;
  images?: string[];
  proposedPlan?: ProposedWorkoutItem[];
  proposalStatus?: 'pending' | 'accepted' | 'rejected';
  payload_json?: ChatPayload;
  isStreaming?: boolean;
  isError?: boolean;
  created_at?: string;
  text?: string;
  sender?: string;
}

