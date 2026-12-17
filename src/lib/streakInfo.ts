import { getEffectiveStreakStudyDates, getTodayDateString } from './mockData';
import type { StudySession } from '../types';

export interface StreakRuleRow {
  id: 'daily-session' | 'local-reset' | 'miss-day';
  title: string;
  description: string;
}

export interface WeekDayStatus {
  dateKey: string;
  label: string;
  isCounted: boolean;
  isToday: boolean;
  isFuture: boolean;
}

export interface MonthDayCell {
  dayNumber: number;
  dateKey: string;
  isCounted: boolean;
  isRestored?: boolean;
  isToday: boolean;
  isFuture: boolean;
}

export interface MonthStreakCalendar {
  monthLabel: string;
  leadingEmptyDays: number;
  days: MonthDayCell[];
}

export interface StreakPopupCopy {
  streak: number;
  isActive: boolean;
  isTodayCounted: boolean;
  statusLine: string;
  showStartButton: boolean;
  rules: StreakRuleRow[];
}

export const STREAK_RULES: StreakRuleRow[] = [
  {
    id: 'daily-session',
    title: 'One session a day',
    description: 'Any saved focus session counts toward your daily streak.',
  },
  {
    id: 'local-reset',
    title: 'Local midnight reset',
    description: 'Days follow your local time, with a 4:00 AM late-night grace window.',
  },
  {
    id: 'miss-day',
    title: 'Miss a day, start over',
    description: 'Skipping a full day resets your streak back to zero.',
  },
];

/**
 * Builds the exact copy and state flags for the "How streaks work" popup
 * using the app's real streak rules (no invented minimums, freezes, or milestones).
 */
export function buildStreakPopupCopy(params: {
  streak: number;
  isTodayCounted: boolean;
}): StreakPopupCopy {
  const streak = Math.max(0, Math.round(params.streak || 0));
  const isTodayCounted = Boolean(params.isTodayCounted);

  return {
    streak,
    isActive: streak >= 1,
    isTodayCounted,
    statusLine: isTodayCounted
      ? "You're safe for today. Come back tomorrow."
      : 'Start a session today to keep your streak.',
    showStartButton: !isTodayCounted,
    rules: STREAK_RULES,
  };
}

/**
 * Returns Mon-Sun status for the current local week using getEffectiveStreakStudyDates.
 */
export function buildCurrentWeekStrip(
  sessions: StudySession[] | any[],
  now: Date = new Date(),
  restoredDates?: string[] | null
): WeekDayStatus[] {
  const effectiveDates = getEffectiveStreakStudyDates(sessions, restoredDates);
  const todayKey = getTodayDateString(0, now);

  // JS getDay(): 0 = Sun, 1 = Mon, ... 6 = Sat -> convert to Mon=0 .. Sun=6
  const jsDay = now.getDay();
  const mondayOffset = jsDay === 0 ? -6 : 1 - jsDay;
  const labels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

  return labels.map((label, idx) => {
    const offset = mondayOffset + idx;
    const dateKey = getTodayDateString(offset, now);
    const isToday = dateKey === todayKey;
    const isFuture = dateKey > todayKey;
    const isCounted = !isFuture && effectiveDates.has(dateKey);
    return {
      dateKey,
      label,
      isCounted,
      isToday,
      isFuture,
    };
  });
}

/**
 * Returns the full current-month calendar grid (Mon-Sun columns) using getEffectiveStreakStudyDates.
 */
export function buildCurrentMonthCalendar(
  sessions: StudySession[] | any[],
  now: Date = new Date(),
  restoredDates?: string[] | null
): MonthStreakCalendar {
  const effectiveDates = getEffectiveStreakStudyDates(sessions, restoredDates);
  const restoredSet = new Set(Array.isArray(restoredDates) ? restoredDates : []);
  const todayKey = getTodayDateString(0, now);

  const year = now.getFullYear();
  const month = now.getMonth();
  const monthLabel = now.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstJsDay = new Date(year, month, 1).getDay();
  const leadingEmptyDays = firstJsDay === 0 ? 6 : firstJsDay - 1;
  const mm = String(month + 1).padStart(2, '0');

  const days: MonthDayCell[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dd = String(d).padStart(2, '0');
    const dateKey = `${year}-${mm}-${dd}`;
    const isToday = dateKey === todayKey;
    const isFuture = dateKey > todayKey;
    const isCounted = !isFuture && effectiveDates.has(dateKey);
    const isRestored = !isFuture && restoredSet.has(dateKey);
    days.push({
      dayNumber: d,
      dateKey,
      isCounted,
      isRestored,
      isToday,
      isFuture,
    });
  }

  return {
    monthLabel,
    leadingEmptyDays,
    days,
  };
}
