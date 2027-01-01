export type Subject = {
  id: string;
  name: string;
  color: string;
  icon?: string;
  targetMinutesPerDay?: number;
  daily_goal_minutes?: number;
  userId?: string;
  createdAt: string;
  is_archived?: boolean;
};

export type StudySession = {
  id: string;
  client_session_id?: string;
  userId: string;
  userName: string;
  userAvatar?: string;
  subjectId: string;
  subjectName: string;
  subjectColor: string;
  subject_name?: string;
  subject_color?: string;
  subject_id?: string;
  duration_seconds?: number;
  subject?: any;
  startTime: string; // ISO string
  endTime: string;   // ISO string
  durationSeconds: number;
  notes?: string;
  taskId?: string;
  mode: 'stopwatch' | 'pomodoro' | 'countdown';
  createdAt: string;
};

export type TodoItem = {
  id: string;
  userId: string;
  title: string;
  date: string; // YYYY-MM-DD
  completed: boolean;
  priority: 'low' | 'medium' | 'high';
  estimatedMinutes?: number;
  subjectId?: string;
  subjectName?: string;
  subjectColor?: string;
  completedAt?: string;
  createdAt: string;
};

export type StudyMode = 'focus' | 'subject';

export type UserProfile = {
  username?: string;
  name?: string;

  id: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  bio?: string;
  dailyGoalHours: number;
  streakDays: number;
  level: number;
  xp?: number;
  levelTitle?: string;
  totalStudySeconds: number;
  total_focus_minutes?: number;
  totalFocusMinutes?: number;
  total_study_seconds?: number;
  status: 'studying' | 'resting' | 'offline';
  study_mode?: StudyMode | null;
  studyMode?: StudyMode | null;
  intro_completed_at?: string | null;
  introCompletedAt?: string | null;
  onboarding_done?: boolean;
  currentSubjectId?: string;
  currentSubjectName?: string;
  currentSubjectColor?: string;
  activeSessionStartTime?: string; // ISO string if currently studying
  currentSessionElapsedSeconds?: number;
  createdAt: string;
  currentSeasonId?: string;
  seasonRp?: number;
  last_reset_month?: string;
  last_season_rank?: string;
  last_acknowledged_season?: string;
  username_changed_at?: string;
  username_updated_at?: string;
  rp?: number;
  rank_title?: string;
  season_base_rp?: number;
  carryover_rp?: number;
  carryoverRp?: number;
  lifetime_xp?: number;
  lifetimeXp?: number;
  last_streak_bonus_date?: string; // YYYY-MM-DD
  lastStreakBonusDate?: string;     // alias for convenience
  streak_restored_dates?: string[]; // YYYY-MM-DD dates restored via Pro streak restore (max 2)
  last_seen_level?: number;
  user_metadata?: {
    avatar_url?: string;
    picture?: string;
    full_name?: string;
    name?: string;
    display_name?: string;
    [key: string]: unknown;
  };
  is_onboarded?: boolean;
};

export type SeasonResetData = {
  needs_reset: boolean;
  previous_rank?: string;
  new_rank?: string;
  starting_rp?: number;
  month_name?: string;
};

export type RankSettlementBreakdown = {
  sessionRP: number;          // 10 RP per focused minute
  goalStreakBonus: number;     // +50 RP (Goal / Streak Bonus)
  taskBonus: number;           // +10 RP (Task Completion)
  totalGained: number;         // Total RP gained
  durationSeconds: number;
  isUnderMinDuration?: boolean;
  streakBonusClaimedToday?: boolean;
  isOfflinePending?: boolean;
};

export type RankSettlementData = {
  prevRP: number;
  newRP: number;
  breakdown: RankSettlementBreakdown;
  subjectName?: string;
  subjectColor?: string;
};

export type SeasonRecapData = {
  previousSeasonId: string;
  newSeasonId: string;
  previousRP: number;
  previousTierTitle: string;
  newRP: number;
  newTierTitle: string;
};

export type StudyRoom = {
  id: string;
  name: string;
  description: string;
  category: 'general' | 'stem' | 'medical' | 'language' | 'pomodoro' | 'custom';
  tags: string[];
  isPrivate: boolean;
  passcode?: string;
  maxMembers: number;
  memberCount: number;
  createdBy: string;
  createdAt: string;
};

export type RoomMember = {
  id: string;
  roomId: string;
  userId: string;
  displayName: string;
  avatarUrl: string;
  status: 'studying' | 'resting' | 'offline';
  currentSubjectName?: string;
  currentSubjectColor?: string;
  activeTimerSeconds: number;
  todayTotalSeconds: number;
  streakDays: number;
  isBot?: boolean;
  lastActive: string;
};

export type RoomChatMessage = {
  id: string;
  roomId: string;
  userId: string;
  userName: string;
  userAvatar: string;
  message: string;
  type: 'text' | 'cheer' | 'system' | 'milestone';
  cheerEmoji?: string;
  timestamp: string;
};

export type CheerReaction = {
  id: string;
  fromName: string;
  toName: string;
  emoji: string;
  x: number; // percentage on screen for floating animation
  y: number;
  timestamp: number;
};

export type TimerMode = 'stopwatch' | 'pomodoro' | 'countdown';

export type PomodoroPhase = 'work' | 'shortBreak' | 'longBreak';

export type PomodoroPreset = '25/5' | '50/10';

export type PomodoroCompletedPhase = 'work' | 'break' | null;

export type ActiveSession = {
  user_id: string;
  subject_id: string | null;
  subject_name: string | null;
  status: 'running' | 'paused' | 'stopped';
  started_at: string | null;
  elapsed_before_pause: number;
  timer_mode: 'stopwatch' | 'pomodoro';
  target_duration: number | null;
  updated_at: string;
};

export type LeaderboardEntry = {
  user_id: string;
  name: string;
  display_name?: string | null;
  username?: string | null;
  avatar_url?: string | null;
  level?: number;
  lifetime_xp: number;
  rank_title: string;
  total_seconds: number;
  focus_minutes?: number;
  season_rp?: number;
  is_current_user?: boolean;
  is_premium?: boolean;
  flair_frame?: string | null;
  tier?: string;
  division?: string;
  badge?: string;
  badge_url?: string;
  rank?: number;
  this_month_seconds?: number;
};

export * from './timetable';
