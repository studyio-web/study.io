import { UserProfile, Subject } from '../types';
import { resolveScholarName, resolveScholarHandle } from './scholarIdentity';
import { db } from './db';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

export interface CachedUserState {
  userId?: string;
  profile: Partial<UserProfile> | null;
  isPro: boolean;
  premiumUntil?: string | null;
  plan?: string | null;
  subscriptionStatus?: string;
  cancelAtCycleEnd?: boolean;
  trialUsed?: boolean;
  trialEndsAt?: string | null;
  currentPeriodEnd?: string | null;
  autoRenew?: boolean;
  streakCount: number;
  rankBadge: string;
  rankTitle?: string;
  rp?: number;
  subjects: Subject[];
  lastUpdated?: number;
}

export const CACHED_USER_STATE_KEY = 'studyio_cached_user_state';

/**
 * Checks whether an account ID belongs to a real authenticated user
 * rather than a guest, demo, or fallback placeholder account.
 */
export function isRealUserAccount(userId?: string | null): boolean {
  if (!userId || typeof userId !== 'string') return false;
  const lower = userId.trim().toLowerCase();
  return (
    lower.length > 0 &&
    !lower.startsWith('user-scholar') &&
    !lower.startsWith('user-demo') &&
    !lower.startsWith('guest') &&
    lower !== 'scholar' &&
    lower !== 'null' &&
    lower !== 'undefined'
  );
}

/**
 * Checks whether there is a verified, authenticated cached session on this device.
 * Guarantees that guest/mock accounts can NEVER be treated as authenticated.
 */
export function hasValidCachedSession(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const isAuth = localStorage.getItem('studypulse_is_authenticated') === 'true';
    if (!isAuth) return false;

    const cached = getCachedUserState();
    const cachedId = cached?.profile?.id;
    if (cachedId && isRealUserAccount(cachedId)) {
      return true;
    }

    const saved = localStorage.getItem('studypulse_active_user');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed?.id && isRealUserAccount(parsed.id)) {
        return true;
      }
    }
  } catch {}
  return false;
}

/**
 * Synchronously retrieves cached user profile, Pro status, streak, rank badge,
 * and subjects list from localStorage for sub-second optimistic app launch.
 * If forUserId is specified, guarantees only data belonging to that user is returned.
 */
export function getCachedUserState(forUserId?: string): CachedUserState | null {
  if (typeof window === 'undefined') return null;
  try {
    // 1. Try user-scoped storage key first if specific user ID is requested
    if (forUserId && isRealUserAccount(forUserId)) {
      const userScoped = localStorage.getItem(`${CACHED_USER_STATE_KEY}_${forUserId}`);
      if (userScoped) {
        const parsed = JSON.parse(userScoped);
        if (parsed && typeof parsed === 'object') {
          if (parsed.profile) {
            parsed.profile.displayName = resolveScholarName(parsed.profile);
            parsed.profile.username = resolveScholarHandle(parsed.profile);
          }
          return parsed as CachedUserState;
        }
      }
    }

    // 2. Global fallback cache (strictly validated against forUserId)
    const raw = localStorage.getItem(CACHED_USER_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const cachedUid = parsed.userId || parsed.profile?.id;
      // If caller requested a specific user, reject if the global cache belongs to another account
      if (forUserId && cachedUid && cachedUid !== forUserId) {
        return null;
      }
      if (parsed.profile) {
        parsed.profile.displayName = resolveScholarName(parsed.profile);
        parsed.profile.username = resolveScholarHandle(parsed.profile);
      }
      return parsed as CachedUserState;
    }
  } catch (err) {
    console.warn('[userCache] Error reading cached user state:', err);
  }
  return null;
}

/**
 * Updates the cached user state in localStorage without blocking UI execution.
 * Saves to both the active key and user-scoped key to prevent cross-account leakage.
 */
export function saveCachedUserState(updates: Partial<CachedUserState>): void {
  if (typeof window === 'undefined') return;
  try {
    const explicitUserId = updates.userId || updates.profile?.id;

    // Never persist a guest or mock profile as cached user state
    if (explicitUserId && !isRealUserAccount(explicitUserId)) {
      return;
    }

    const prev = getCachedUserState(explicitUserId);
    const prevUserId = prev?.userId || prev?.profile?.id;
    const targetUserId = explicitUserId || (prevUserId && isRealUserAccount(prevUserId) ? prevUserId : undefined);

    // If previous cache belongs to the same user (or caller omitted userId for partial update), preserve existing fields (including isPro)
    const isSameUser = Boolean(
      prev && (!explicitUserId || prevUserId === explicitUserId)
    );

    const base: CachedUserState = isSameUser && prev
      ? prev
      : {
          userId: targetUserId,
          profile: null,
          isPro: false,
          streakCount: 0,
          rankBadge: '/badges/bronze.png',
          subjects: [],
          lastUpdated: 0,
        };

    const next: CachedUserState = {
      ...base,
      ...updates,
      userId: targetUserId || base.userId,
      lastUpdated: Date.now(),
    };

    localStorage.setItem(CACHED_USER_STATE_KEY, JSON.stringify(next));
    if (targetUserId && isRealUserAccount(targetUserId)) {
      localStorage.setItem(`${CACHED_USER_STATE_KEY}_${targetUserId}`, JSON.stringify(next));
    }
  } catch (err) {
    console.warn('[userCache] Error saving cached user state:', err);
  }
}

/**
 * Clears the cached user state (e.g. on user logout or account switch).
 */
export function clearCachedUserState(userId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (userId) {
      localStorage.removeItem(`${CACHED_USER_STATE_KEY}_${userId}`);
      const raw = localStorage.getItem(CACHED_USER_STATE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.userId === userId || parsed?.profile?.id === userId) {
          localStorage.removeItem(CACHED_USER_STATE_KEY);
        }
      }
    } else {
      localStorage.removeItem(CACHED_USER_STATE_KEY);
    }
  } catch {}
}

/**
 * Returns the user-scoped localStorage key for todos.
 */
export function getTodoStorageKey(userId?: string | null): string {
  return isRealUserAccount(userId) ? `study_io_todos_${userId}` : 'study_io_todos_guest';
}

const ACCOUNT_CACHE_EXACT_KEYS = [
  CACHED_USER_STATE_KEY,
  'studypulse_is_authenticated',
  'studypulse_active_user',
  'studypulse_sessions',
  'studypulse_subjects',
  'studypulse_todos',
  'studypulse_pending_sessions',
  'studypulse_selected_subject_id',
  'study_io_selected_subject_guest',
  'study_io_subjects_guest',
  'study_io_todos_guest',
  'studyio_cached_recent_sessions',
  'studyio_sync_outbox',
  'studypulse_cached_profile',
  'studypulse_active_sessions',
  'studypulse_last_streak_bonus_date',
  'studypulse_recap_viewed',
  'studypulse_season_recap',
];

const ACCOUNT_CACHE_PREFIXES = [
  `${CACHED_USER_STATE_KEY}_`,
  'studyio_cached_user_entry_',
  'study_io_sessions_',
  'study_io_subjects_',
  'study_io_todos_',
  'study_io_selected_subject_',
  'studypulse_streak_',
  'studypulse_last_seen_level_',
  'studypulse_rank_snap_',
  'studyio_joined_rooms',
  'studypulse_pending_season_reset_',
  'sb-',
];

function expireSupabaseCookies(): void {
  if (typeof document === 'undefined' || !document.cookie) return;
  try {
    const cookies = document.cookie.split(';');
    const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
    const domains = ['', hostname, hostname ? `.${hostname}` : ''].filter(Boolean);

    for (const rawCookie of cookies) {
      const eqIdx = rawCookie.indexOf('=');
      const name = (eqIdx > -1 ? rawCookie.slice(0, eqIdx) : rawCookie).trim();
      if (!name || !name.startsWith('sb-')) continue;
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
      for (const domain of domains) {
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; domain=${domain}; SameSite=Lax`;
      }
    }
  } catch {}
}

/**
 * Purges all cached account data from localStorage, IndexedDB (Dexie), and Supabase cookies
 * so signing out or switching accounts can never leak tasks, subjects, sessions, or tokens.
 */
export async function clearDeviceAccountCache(previousUserId?: string): Promise<void> {
  if (typeof window === 'undefined') return;

  clearCachedUserState(previousUserId);

  try {
    for (const key of ACCOUNT_CACHE_EXACT_KEYS) {
      localStorage.removeItem(key);
    }

    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (ACCOUNT_CACHE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {}

  try {
    if (typeof sessionStorage !== 'undefined') {
      const sKeys: string[] = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && (k.startsWith('sb-') || k.startsWith('study') || k.startsWith('studypulse'))) {
          sKeys.push(k);
        }
      }
      for (const k of sKeys) sessionStorage.removeItem(k);
    }
  } catch {}

  expireSupabaseCookies();

  try {
    if (db) {
      await Promise.allSettled([
        db.tasks?.clear(),
        db.subjects?.clear(),
        db.sessions?.clear(),
        db.profile?.clear(),
        db.leaderboard?.clear(),
        db.outbox?.clear(),
      ]);
    }
  } catch {}

  try {
    if (typeof window !== 'undefined' && Capacitor.isNativePlatform()) {
      const { keys } = await Preferences.keys();
      for (const k of keys || []) {
        if (k !== 'studyio_persistent_device_id') {
          await Preferences.remove({ key: k }).catch(() => {});
        }
      }
    }
  } catch {}

  try {
    if (typeof caches !== 'undefined') {
      const cacheNames = await caches.keys();
      await Promise.allSettled(cacheNames.map((name) => caches.delete(name)));
    }
  } catch {}

  try {
    window.dispatchEvent(new Event('studypulse_todos_updated'));
    window.dispatchEvent(new CustomEvent('studyio:account-cleared'));
  } catch {}
}
