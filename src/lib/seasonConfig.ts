'use client';

import { useState, useEffect, useCallback } from 'react';

export const SEASON_START = { month: 12, day: 1 } as const;
export const SEASON_END = { month: 1, day: 2 } as const;

const DECORATIONS_KEY = 'studyio_seasonal_decorations';
const SEASON_OVERRIDE_KEY = 'studyio_season_override';
const GREETING_KEY_PREFIX = 'studyio_seasonal_greeting_';

function toMmDd(month: number, day: number): number {
  return month * 100 + day;
}

/**
 * Returns true if the given local date (default: now) falls within
 * [SEASON_START, SEASON_END] inclusive. Handles year-wrapping windows (e.g. Dec 1 – Jan 2).
 * Supports dev override via localStorage `studyio_season_override`:
 *   'on' | 'off' | 'YYYY-MM-DD'
 */
export function isWithinSeasonWindow(date?: Date): boolean {
  let target = date;
  if (!target && typeof window !== 'undefined') {
    try {
      const override = localStorage.getItem(SEASON_OVERRIDE_KEY);
      if (override === 'on') return true;
      if (override === 'off') return false;
      if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) {
        const [y, m, d] = override.split('-').map(Number);
        target = new Date(y, m - 1, d);
      }
    } catch {
      // ignore storage errors
    }
  }
  const now = target || new Date();
  const cur = toMmDd(now.getMonth() + 1, now.getDate());
  const start = toMmDd(SEASON_START.month, SEASON_START.day);
  const end = toMmDd(SEASON_END.month, SEASON_END.day);

  if (start <= end) {
    return cur >= start && cur <= end;
  }
  return cur >= start || cur <= end;
}

/**
 * Returns the season starting year (e.g. Dec 2026 and Jan 1–2 2027 both return 2026).
 */
export function getSeasonYear(date: Date = new Date()): number {
  const month = date.getMonth() + 1;
  const year = date.getFullYear();
  if (SEASON_START.month > SEASON_END.month && month <= SEASON_END.month) {
    return year - 1;
  }
  return year;
}

export function isSeasonalDecorationsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const val = localStorage.getItem(DECORATIONS_KEY);
    if (val === null) return true;
    return val === 'true';
  } catch {
    return true;
  }
}

export function setSeasonalDecorationsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(DECORATIONS_KEY, enabled ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent('studyio_seasonal_changed', { detail: enabled }));
  } catch {
    // ignore
  }
}

export function isSeasonalGreetingDismissed(userId?: string | null, seasonYear = getSeasonYear()): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const uid = userId || 'anon';
    return localStorage.getItem(`${GREETING_KEY_PREFIX}${uid}_${seasonYear}`) === 'true';
  } catch {
    return false;
  }
}

export function dismissSeasonalGreeting(userId?: string | null, seasonYear = getSeasonYear()): void {
  if (typeof window === 'undefined') return;
  try {
    const uid = userId || 'anon';
    localStorage.setItem(`${GREETING_KEY_PREFIX}${uid}_${seasonYear}`, 'true');
  } catch {
    // ignore
  }
}

export function useSeason() {
  const [inSeason, setInSeason] = useState(false);
  const [enabled, setEnabledState] = useState(true);
  const [seasonYear, setSeasonYear] = useState(() => getSeasonYear());

  const sync = useCallback(() => {
    setInSeason(isWithinSeasonWindow());
    setEnabledState(isSeasonalDecorationsEnabled());
    setSeasonYear(getSeasonYear());
  }, []);

  useEffect(() => {
    sync();
    window.addEventListener('studyio_seasonal_changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('studyio_seasonal_changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, [sync]);

  const setEnabled = useCallback((val: boolean) => {
    setSeasonalDecorationsEnabled(val);
    setEnabledState(val);
  }, []);

  return {
    inSeason,
    enabled,
    active: inSeason && enabled,
    seasonYear,
    setEnabled,
  };
}
