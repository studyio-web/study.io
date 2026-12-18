import { Subject, StudySession, TodoItem, StudyRoom, RoomMember, UserProfile } from '../types';
import {
  LATE_NIGHT_GRACE_HOUR,
  calculateNonOverlappingSeconds,
  expandSessionsWithLateNightGrace,
} from './nonOverlappingTime';

export { LATE_NIGHT_GRACE_HOUR };

export const INITIAL_USER: UserProfile = {
  id: 'user-scholar-1',
  email: 'user@study.io',
  displayName: 'Focus Scholar',
  avatarUrl: '',
  bio: 'Dedicated to deep work & daily focus 🎯',
  dailyGoalHours: 4.0,
  streakDays: 0,
  level: 1,
  totalStudySeconds: 0,
  status: 'resting',
  study_mode: null,
  studyMode: null,
  currentSeasonId: '2026-09',
  seasonRp: 0,
  last_streak_bonus_date: undefined,
  lastStreakBonusDate: undefined,
  createdAt: new Date().toISOString(),
};

export const INITIAL_SUBJECTS: Subject[] = [

  {
    id: 'sub-2',
    name: 'Deep Work',
    color: '#10B981', // Emerald
    targetMinutesPerDay: 120,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'sub-3',
    name: 'Reading & Research',
    color: '#8B5CF6', // Purple
    targetMinutesPerDay: 45,
    createdAt: new Date().toISOString(),
  },
];

export const INITIAL_ROOMS: StudyRoom[] = [
  {
    id: 'room-global',
    name: 'Silent Focus Lounge 🌿',
    description: 'Quiet, high-intensity focus hall. Keep distractions off.',
    category: 'general',
    tags: ['Silent', 'Deep Work', 'All Subjects'],
    isPrivate: false,
    maxMembers: 50,
    memberCount: 1,
    createdBy: 'system',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'room-stem',
    name: 'Code & Problem Solving ⚡',
    description: 'Algorithms, engineering, and focused problem solving.',
    category: 'stem',
    tags: ['Coding', 'Math', 'Engineering'],
    isPrivate: false,
    maxMembers: 30,
    memberCount: 1,
    createdBy: 'system',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'room-pomo',
    name: 'Pomodoro Focus Room ⏱️',
    description: 'Structured study intervals with mindful recharge breaks.',
    category: 'pomodoro',
    tags: ['Pomodoro', 'Timed'],
    isPrivate: false,
    maxMembers: 40,
    memberCount: 1,
    createdBy: 'system',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'room-private-club',
    name: 'Deep Work Syndicate 🔒',
    description: 'Password-protected private focus group.',
    category: 'general',
    tags: ['Private', 'Deep Work'],
    isPrivate: true,
    passcode: '1234',
    maxMembers: 15,
    memberCount: 1,
    createdBy: 'system',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'room-reading',
    name: 'Quiet Reading Room 📖',
    description: 'Literature, papers, notes, and reflective deep work.',
    category: 'general',
    tags: ['Reading', 'Research', 'Quiet'],
    isPrivate: false,
    maxMembers: 25,
    memberCount: 1,
    createdBy: 'system',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'room-mcat-prep',
    name: 'MCAT & Medical Squad 🔒',
    description: 'Dedicated med school & biology sprint group.',
    category: 'medical',
    tags: ['Medical', 'MCAT', 'Private'],
    isPrivate: true,
    passcode: 'medfocus',
    maxMembers: 20,
    memberCount: 1,
    createdBy: 'system',
    createdAt: new Date().toISOString(),
  },
];

// No fake bots - only real active studiers appear in rooms
export const INITIAL_ROOM_MEMBERS: RoomMember[] = [];

// Empty initial study sessions - real sessions recorded as user studies
export function generateInitialSessions(_userId = 'user-scholar-1'): StudySession[] {
  return [];
}

export function getTodayDateString(offsetDays = 0, baseDate: Date = new Date()): string {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate(), 12, 0, 0, 0); // Noon prevents any daylight saving clock-shift day rollbacks
  if (offsetDays !== 0) {
    d.setDate(d.getDate() + offsetDays);
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Resolves the effective set of credited local study dates for streak tracking.
 * Applies a 4:00 AM late-night grace bridge: if a user had an active study day on D-2,
 * missed logging before midnight on D-1, and studied during [00:00, 04:00) local time on D,
 * that late-night session credits D-1 so their active streak does not drop to 1.
 */
export function getEffectiveStreakStudyDates(
  sessions: StudySession[] | any[],
  restoredDates?: string[] | null
): Set<string> {
  const creditedDays = new Set<string>();
  if (Array.isArray(sessions) && sessions.length > 0) {
    expandSessionsWithLateNightGrace(sessions, LATE_NIGHT_GRACE_HOUR).forEach(seg => {
      if (seg.dateKey && (seg.segmentSeconds || 0) > 0) {
        creditedDays.add(seg.dateKey);
      }
    });
  }

  if (Array.isArray(restoredDates)) {
    for (const d of restoredDates) {
      if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
        creditedDays.add(d);
      }
    }
  }

  return creditedDays;
}

/**
 * Returns the latest local study date string ('YYYY-MM-DD') credited toward the user's streak,
 * or undefined when no valid study sessions exist.
 */
export function getLastStreakStudyDate(
  sessions: StudySession[] | any[],
  restoredDates?: string[] | null
): string | undefined {
  const studyDates = getEffectiveStreakStudyDates(sessions, restoredDates);
  if (studyDates.size === 0) return undefined;
  let latest: string | undefined;
  for (const d of studyDates) {
    if (!latest || d > latest) latest = d;
  }
  return latest;
}

// Empty initial todos - user plans their own real daily tasks
export const INITIAL_TODOS: TodoItem[] = [];

/**
 * Calculates continuous study streak based on actual logged sessions (plus any Pro-restored dates).
 * A streak is active if the user has studied today (counts today), yesterday (streak is
 * preserved pending today's study session), or within the 00:00–03:59 late-night grace window
 * when day-before-yesterday was studied.
 */
export function calculateStreak(
  sessions: StudySession[] | any[],
  now: Date = new Date(),
  restoredDates?: string[] | null
): number {
  const studyDates = getEffectiveStreakStudyDates(sessions, restoredDates);
  if (studyDates.size === 0) return 0;

  const todayStr = getTodayDateString(0, now);
  const yesterdayStr = getTodayDateString(-1, now);
  const dayBeforeYesterdayStr = getTodayDateString(-2, now);
  const inLateNightGrace = now.getHours() < LATE_NIGHT_GRACE_HOUR;

  let offset: number;
  if (studyDates.has(todayStr)) {
    offset = 0;
  } else if (studyDates.has(yesterdayStr)) {
    offset = -1;
  } else if (inLateNightGrace && studyDates.has(dayBeforeYesterdayStr)) {
    offset = -2;
  } else {
    return 0;
  }

  let streak = 0;
  while (offset >= -3650) {
    const dStr = getTodayDateString(offset, now);
    if (studyDates.has(dStr)) {
      streak += 1;
      offset -= 1;
    } else {
      break;
    }
  }

  return streak;
}

export const MAX_PRO_STREAK_RESTORES = 2;

export function getMonthlyRestoresUsed(
  restoredDates?: string[] | null,
  now: Date = new Date()
): number {
  if (!Array.isArray(restoredDates) || restoredDates.length === 0) return 0;
  const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-`;
  return restoredDates.filter((d) => typeof d === 'string' && d.startsWith(monthPrefix)).length;
}

export function getMonthlyRestoresRemaining(
  restoredDates?: string[] | null,
  now: Date = new Date()
): number {
  return Math.max(0, MAX_PRO_STREAK_RESTORES - getMonthlyRestoresUsed(restoredDates, now));
}

export interface RestorableStreakInfo {
  canRestore: boolean;
  missedDates: string[];
  restoresNeeded: number;
  previousStreak: number;
  restoredStreak: number;
}

/**
 * Detects whether a user recently lost a streak (missed yesterday, or missed the last 2 days)
 * and calculates how many restores are needed to bridge it back.
 */
export function getRestorableStreakInfo(
  sessions: StudySession[] | any[],
  restoredDates?: string[] | null,
  now: Date = new Date()
): RestorableStreakInfo {
  const empty: RestorableStreakInfo = {
    canRestore: false,
    missedDates: [],
    restoresNeeded: 0,
    previousStreak: 0,
    restoredStreak: 0,
  };

  const studyDates = getEffectiveStreakStudyDates(sessions, restoredDates);
  if (studyDates.size === 0) return empty;

  const todayStr = getTodayDateString(0, now);
  const yesterdayStr = getTodayDateString(-1, now);
  const dayBeforeStr = getTodayDateString(-2, now);
  const inLateNightGrace = now.getHours() < LATE_NIGHT_GRACE_HOUR;

  const countEndingAtOffset = (startOffset: number): number => {
    let count = 0;
    let off = startOffset;
    while (off >= -3650) {
      if (studyDates.has(getTodayDateString(off, now))) {
        count += 1;
        off -= 1;
      } else {
        break;
      }
    }
    return count;
  };

  // Determine where the current active streak (if any) starts and where the most recent gap sits.
  // Supports:
  // - Missed yesterday (D-1), with or without a session today (D)
  // - Missed D-2 (e.g. Dec 16) even after already studying on D-1 (Dec 17)
  let currentStreak = 0;
  let gapStartOffset = -1;

  if (studyDates.has(todayStr)) {
    currentStreak = countEndingAtOffset(0);
    gapStartOffset = -currentStreak;
  } else if (studyDates.has(yesterdayStr)) {
    currentStreak = countEndingAtOffset(-1);
    gapStartOffset = -1 - currentStreak;
  } else if (inLateNightGrace && studyDates.has(dayBeforeStr)) {
    currentStreak = countEndingAtOffset(-2);
    gapStartOffset = -2 - currentStreak;
  }

  // Only allow restoring recent breaks (within the last 7 days)
  if (gapStartOffset < -7) {
    return empty;
  }

  const gapDate1 = getTodayDateString(gapStartOffset, now);
  const gapDate2 = getTodayDateString(gapStartOffset - 1, now);
  const priorDate1 = getTodayDateString(gapStartOffset - 1, now);
  const priorDate2 = getTodayDateString(gapStartOffset - 2, now);

  // 1-day gap
  if (!studyDates.has(gapDate1) && studyDates.has(priorDate1)) {
    const previousStreak = countEndingAtOffset(gapStartOffset - 1);
    if (previousStreak <= 0) return empty;
    return {
      canRestore: true,
      missedDates: [gapDate1],
      restoresNeeded: 1,
      previousStreak,
      restoredStreak: previousStreak + 1 + currentStreak,
    };
  }

  // 2-day consecutive gap
  if (!studyDates.has(gapDate1) && !studyDates.has(gapDate2) && studyDates.has(priorDate2)) {
    const previousStreak = countEndingAtOffset(gapStartOffset - 2);
    if (previousStreak <= 0) return empty;
    return {
      canRestore: true,
      missedDates: [gapDate2, gapDate1],
      restoresNeeded: 2,
      previousStreak,
      restoredStreak: previousStreak + 2 + currentStreak,
    };
  }

  return empty;
}

const RESTORED_STREAK_DATES_KEY = 'studyio_streak_restored_dates';

export function getStoredRestoredStreakDates(userId?: string): string[] {
  if (typeof window === 'undefined' || !userId || userId.startsWith('guest') || userId.startsWith('user-scholar')) {
    return [];
  }
  try {
    const raw = localStorage.getItem(`${RESTORED_STREAK_DATES_KEY}_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d));
  } catch {
    return [];
  }
}

export function setStoredRestoredStreakDates(dates: string[], userId?: string): void {
  if (typeof window === 'undefined' || !userId || userId.startsWith('guest') || userId.startsWith('user-scholar')) {
    return;
  }
  try {
    const clean = Array.from(
      new Set(dates.filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)))
    );
    if (clean.length === 0) {
      localStorage.removeItem(`${RESTORED_STREAK_DATES_KEY}_${userId}`);
    } else {
      localStorage.setItem(`${RESTORED_STREAK_DATES_KEY}_${userId}`, JSON.stringify(clean));
    }
  } catch {}
}

/**
 * Calculates continuous daily goal streak based on whether logged sessions on each
 * calendar day reached or exceeded the user's daily goal target (in seconds).
 * A streak is active if today's goal was met, or if yesterday's goal was met
 * (pending today's ongoing progress).
 */
export function calculateGoalStreak(sessions: StudySession[] | any[], dailyGoalSeconds: number = 3600): number {
  if (!sessions || sessions.length === 0 || dailyGoalSeconds <= 0) return 0;

  const segmentsByDate: Record<string, any[]> = {};
  expandSessionsWithLateNightGrace(sessions).forEach(seg => {
    if (!seg.dateKey || (seg.segmentSeconds || 0) <= 0) return;
    if (!segmentsByDate[seg.dateKey]) segmentsByDate[seg.dateKey] = [];
    segmentsByDate[seg.dateKey].push(seg);
  });

  const secondsByDate: Record<string, number> = {};
  Object.keys(segmentsByDate).forEach(dKey => {
    secondsByDate[dKey] = calculateNonOverlappingSeconds(segmentsByDate[dKey]);
  });

  const todayStr = getTodayDateString(0);
  const yesterdayStr = getTodayDateString(-1);

  const todaySecs = secondsByDate[todayStr] || 0;
  const yesterdaySecs = secondsByDate[yesterdayStr] || 0;

  let streak = 0;
  let offset = -1;

  if (todaySecs >= dailyGoalSeconds) {
    streak = 1;
    offset = -1;
  } else if (yesterdaySecs >= dailyGoalSeconds) {
    streak = 0;
    offset = -1;
  } else {
    return 0;
  }

  while (offset >= -3650) {
    const dStr = getTodayDateString(offset);
    if ((secondsByDate[dStr] || 0) >= dailyGoalSeconds) {
      streak += 1;
      offset -= 1;
    } else {
      break;
    }
  }

  return streak;
}

/**
 * Retrieves the cached streak from localStorage, validating that the last study
 * date was either today or yesterday. If forUserId is specified, guarantees only
 * streak data belonging to that user is returned. If the cache is stale (older than yesterday),
 * it purges the cache and returns 0.
 */
export function getCachedStreak(forUserId?: string): number {
  if (typeof window === 'undefined') return 0;
  try {
    // 1. Try user-scoped storage key first if specific user ID is provided
    if (forUserId) {
      const userScoped = localStorage.getItem(`studypulse_cached_streak_${forUserId}`);
      if (userScoped) {
        const data = JSON.parse(userScoped);
        if (data && typeof data.streak === 'number' && typeof data.lastStudyDate === 'string') {
          const today = getTodayDateString(0);
          const yesterday = getTodayDateString(-1);
          if (data.lastStudyDate === today || data.lastStudyDate === yesterday) {
            return Math.max(0, data.streak);
          }
        }
      }
    }

    // 2. Global fallback cache (strictly validated against forUserId)
    const raw = localStorage.getItem('studypulse_cached_streak_v2');
    if (raw) {
      const data = JSON.parse(raw);
      if (data && typeof data.streak === 'number' && typeof data.lastStudyDate === 'string') {
        // If caller requested a specific user and cache belongs to another, reject!
        if (forUserId && data.userId && data.userId !== forUserId) {
          return 0;
        }
        const today = getTodayDateString(0);
        const yesterday = getTodayDateString(-1);
        if (data.lastStudyDate === today || data.lastStudyDate === yesterday) {
          return Math.max(0, data.streak);
        }
      }
    }
    // If no valid v2 cache or expired, purge legacy and return 0
    localStorage.removeItem('studypulse_cached_streak');
    localStorage.removeItem('studypulse_cached_streak_v2');
  } catch {}
  return 0;
}

/**
 * Persists the streak to localStorage along with date and user metadata for freshness verification.
 * If streak is 0, removes the cache entirely.
 */
export function setCachedStreak(streak: number, lastStudyDate?: string, userId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (streak <= 0) {
      localStorage.removeItem('studypulse_cached_streak');
      localStorage.removeItem('studypulse_cached_streak_v2');
      if (userId) {
        localStorage.removeItem(`studypulse_cached_streak_${userId}`);
      }
    } else {
      const today = getTodayDateString(0);
      const effectiveDate = lastStudyDate || today;
      const payload = {
        streak: Math.max(0, streak),
        lastStudyDate: effectiveDate,
        updatedDate: today,
        userId: userId || undefined,
      };
      localStorage.setItem('studypulse_cached_streak_v2', JSON.stringify(payload));
      localStorage.setItem('studypulse_cached_streak', String(Math.max(0, streak)));
      if (userId) {
        localStorage.setItem(`studypulse_cached_streak_${userId}`, JSON.stringify(payload));
      }
    }
  } catch {}
}

export function clearCachedStreak(userId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem('studypulse_cached_streak');
    localStorage.removeItem('studypulse_cached_streak_v2');
    if (userId) {
      localStorage.removeItem(`studypulse_cached_streak_${userId}`);
    }
  } catch {}
}

/**
 * Automatically purges legacy demo data (e.g. Alex Rivers, fake 30-day sessions, bot lists)
 * from the browser's localStorage.
 */
export function cleanupLegacyDemoData(): boolean {
  if (typeof window === 'undefined') return false;

  let cleaned = false;
  try {
    const savedUser = localStorage.getItem('studypulse_active_user');
    if (savedUser) {
      const parsed = JSON.parse(savedUser);
      if (
        parsed.id === 'user-demo-1' ||
        parsed.id === 'user-scholar-1' ||
        parsed.id?.startsWith?.('user-scholar') ||
        parsed.id?.startsWith?.('guest') ||
        parsed.displayName === 'Alex Rivers' ||
        parsed.displayName === 'Focus Scholar' ||
        parsed.email === 'user@study.io' ||
        parsed.email === 'alex.studier@studypulse.io' ||
        parsed.displayName === 'Maya Lin' ||
        parsed.displayName === 'Kenji Sato'
      ) {
        localStorage.removeItem('studypulse_active_user');
        localStorage.removeItem('studypulse_is_authenticated');
        localStorage.removeItem('studyio_cached_user_state');
        cleaned = true;
      }
    }

    const savedSessions = localStorage.getItem('studypulse_sessions');
    if (savedSessions) {
      const parsed = JSON.parse(savedSessions);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter((s: any) => {
          if (s.id === 'sess-201' || s.id === 'sess-202' || s.id === 'sess-203' || s.userName === 'Alex Rivers' || s.userId === 'user-demo-1') return false;
          const name = (s.subject_name || s.subjectName || s.subject?.name || s.subject || '').trim().toLowerCase();
          return name !== 'unassigned';
        });
        if (filtered.length !== parsed.length) {
          localStorage.setItem('studypulse_sessions', JSON.stringify(filtered));
          cleaned = true;
        }
      }
    }

    const pendingSessions = localStorage.getItem('studypulse_pending_sessions');
    if (pendingSessions) {
      const parsed = JSON.parse(pendingSessions);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter((s: any) => {
          const name = (s.subject_name || s.subjectName || s.subject?.name || s.subject || '').trim().toLowerCase();
          return name !== 'unassigned';
        });
        if (filtered.length !== parsed.length) {
          localStorage.setItem('studypulse_pending_sessions', JSON.stringify(filtered));
          cleaned = true;
        }
      }
    }

    const savedTodos = localStorage.getItem('studypulse_todos');
    if (savedTodos) {
      const parsed = JSON.parse(savedTodos);
      if (
        Array.isArray(parsed) &&
        parsed.some((t: TodoItem) => t.userId === 'user-demo-1' || t.title?.includes('LeetCode Graph Traversal') || t.title?.includes('Calculus Problem Set'))
      ) {
        localStorage.removeItem('studypulse_todos');
        cleaned = true;
      }
    }

    const savedMembers = localStorage.getItem('studypulse_room_members');
    if (savedMembers) {
      localStorage.removeItem('studypulse_room_members');
      cleaned = true;
    }

    const savedMessages = localStorage.getItem('studypulse_room_messages');
    if (savedMessages) {
      localStorage.removeItem('studypulse_room_messages');
      cleaned = true;
    }

    // Purge stale streak caches if the user has broken their streak
    const savedUserStr = localStorage.getItem('studypulse_active_user');
    const savedSessionsStr = localStorage.getItem('studypulse_sessions');
    let realStreak = 0;
    if (savedSessionsStr) {
      try {
        const parsed = JSON.parse(savedSessionsStr);
        if (Array.isArray(parsed) && parsed.length > 0) {
          realStreak = calculateStreak(parsed);
        }
      } catch {}
    }
    if (realStreak === 0) {
      // Validate or purge legacy/stale cached streak keys
      const validCached = getCachedStreak();
      if (validCached === 0) {
        localStorage.removeItem('studypulse_cached_streak');
        localStorage.removeItem('studypulse_cached_streak_v2');
      }
      if (savedUserStr) {
        try {
          const parsedUser = JSON.parse(savedUserStr);
          if (parsedUser && typeof parsedUser === 'object' && Number(parsedUser.streakDays || 0) > 0 && realStreak === 0 && validCached === 0) {
            parsedUser.streakDays = 0;
            localStorage.setItem('studypulse_active_user', JSON.stringify(parsedUser));
            cleaned = true;
          }
        } catch {}
      }
    }
  } catch {
    // ignore
  }

  return cleaned;
}
