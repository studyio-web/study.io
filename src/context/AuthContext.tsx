'use client';

import React, { createContext, useContext, useState, useEffect, useRef, ReactNode, useCallback } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { UserProfile, StudyMode } from '../types';
import { INITIAL_USER, cleanupLegacyDemoData, calculateStreak, getCachedStreak, getLastStreakStudyDate, setCachedStreak, clearCachedStreak, getStoredRestoredStreakDates, setStoredRestoredStreakDates } from '../lib/mockData';
import { clearRankCache } from './RankContext';
import { getSupabase } from '../lib/supabase';
import { isStrictModeSupported } from '../lib/strictModePlugin';
import { getRankFromRp, getSoftResetRp, HARD_RESET_CAP_RP, calculateSeasonRp, getCurrentMonthFocusSeconds, getRankTier, resolveLiveSeasonStats } from '../lib/ranks';
import { initPushNotifications, clearPushTokenOnLogout } from '../lib/pushNotifications';
import { getCurrentSeasonId, resolveUserSeasonReset, getRankBadgePath } from '../lib/rankedSystem';
import { getLevelFromLifetimeXP, getScholarTitle } from '../lib/gamification';
import { resolveAppAvatar, isAppAvatar, getDeterministicDefaultAvatar, FREE_AVATAR_IMAGE_MAP } from '../lib/avatars';
import { getCachedUserState, saveCachedUserState, clearCachedUserState, clearDeviceAccountCache, isRealUserAccount, hasValidCachedSession } from '../lib/userCache';
import { resolveScholarName, resolveScholarHandle, isRawOAuthName, hasInstitutionalCode } from '../lib/scholarIdentity';
import { queryStudySessionsWithCreditedFallback } from '../lib/studySessionQuery';
import { getSyncOutboxQueue } from '../lib/syncOutbox';
import { db } from '../lib/db';

export type StoredAccount = {
  id: string;
  email: string;
  password: string;
  displayName: string;
  avatarUrl: string;
  createdAt: string;
};

interface AuthContextType {
  user: UserProfile;
  isAuthenticated: boolean;
  isLoading: boolean;
  isSigningOut: boolean;
  signInWithEmail: (email: string, pass: string) => Promise<void>;
  signUpWithEmail: (email: string, pass: string, name?: string) => Promise<void>;
  loginWithEmail: (email: string, pass: string, name?: string) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  updateProfile: (updates: Partial<UserProfile>, options?: { skipRemoteWrite?: boolean }) => void;
  refetchProfile: (force?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  resetAllData: () => void;
  resetFocusData: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile>(() => {
    if (typeof window !== 'undefined') {
      try {
        const cached = getCachedUserState();
        if (cached?.profile && isRealUserAccount(cached.profile.id)) {
          const profile = { ...INITIAL_USER, ...cached.profile } as UserProfile;
          const resolvedDisplayName = resolveScholarName(profile);
          profile.displayName = resolvedDisplayName;
          profile.username = resolveScholarHandle(profile);
          profile.avatarUrl = resolveAppAvatar(profile.avatarUrl, resolvedDisplayName);
          profile.streakDays = cached.streakCount ?? profile.streakDays ?? 0;
          if (typeof cached.rp === 'number' && cached.rp > 0) {
            profile.seasonRp = Math.max(Number(profile.seasonRp || 0), cached.rp);
            profile.rp = Math.max(Number(profile.rp || 0), cached.rp);
          }
          if (cached.rankTitle && !profile.rank_title) {
            profile.rank_title = cached.rankTitle;
          }
          return profile;
        }
        const saved = localStorage.getItem('studypulse_active_user');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && typeof parsed === 'object' && isRealUserAccount(parsed.id)) {
            parsed.displayName = resolveScholarName(parsed);
            parsed.username = resolveScholarHandle(parsed);
            if (typeof cached?.rp === 'number' && cached.rp > 0) {
              parsed.seasonRp = Math.max(Number(parsed.seasonRp || 0), cached.rp);
              parsed.rp = Math.max(Number(parsed.rp || 0), cached.rp);
            }
            if (cached?.rankTitle && !parsed.rank_title) {
              parsed.rank_title = cached.rankTitle;
            }
            return parsed;
          }
        }
      } catch { }
    }
    return INITIAL_USER;
  });

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    return hasValidCachedSession();
  });

  const [isLoading, setIsLoading] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      if (window.location.pathname.startsWith('/auth/callback')) {
        return true;
      }
      if (hasValidCachedSession()) {
        return false;
      }
      return true;
    }
    return true;
  });

  const [isSigningOut, setIsSigningOut] = useState<boolean>(false);
  const isSigningOutRef = useRef<boolean>(false);
  const lastProfileFetchTimeRef = useRef<number>(0);
  const syncProfileInFlightRef = useRef<{ userId: string; promise: Promise<void> } | null>(null);
  const oauthInProgressRef = useRef<boolean>(false);

  const processedOAuthCodesRef = useRef<Set<string>>(new Set());

  // Synchronously populate user state & auth cache BEFORE flipping isAuthenticated=true / isLoading=false
  // so the guest-account guard effect never mistakes a freshly signed-in user for INITIAL_USER.
  const seedAuthenticatedUser = useCallback(
    (authUser: { id: string; email?: string; user_metadata?: Record<string, unknown> }) => {
      if (!authUser?.id || !isRealUserAccount(authUser.id)) return;
      try {
        localStorage.setItem('studypulse_is_authenticated', 'true');
      } catch { }
      setUser((prev) => {
        const isSameRealUser = prev?.id === authUser.id && isRealUserAccount(prev.id);
        const cachedForThisUser = getCachedUserState(authUser.id);
        const cachedStreakForUser = getCachedStreak(authUser.id);
        const baseSource = isSameRealUser
          ? prev
          : ({ ...INITIAL_USER, ...(cachedForThisUser?.profile || {}) } as UserProfile);
        const resolvedDisplayName = resolveScholarName({
          ...baseSource,
          email: authUser.email || baseSource.email,
          user_metadata: authUser.user_metadata,
        });
        const resolvedHandle = resolveScholarHandle({
          ...baseSource,
          email: authUser.email || baseSource.email,
          user_metadata: authUser.user_metadata,
        });
        const cleanAvatar = resolveAppAvatar(
          isSameRealUser ? prev.avatarUrl : cachedForThisUser?.profile?.avatarUrl,
          resolvedHandle || resolvedDisplayName || authUser.id
        );
        const nextUser: UserProfile = {
          ...baseSource,
          id: authUser.id,
          email: authUser.email || baseSource.email || '',
          displayName: resolvedDisplayName,
          username: resolvedHandle || baseSource.username || authUser.email?.split('@')[0] || 'scholar',
          avatarUrl: cleanAvatar,
          streakDays: isSameRealUser
            ? prev.streakDays
            : (cachedForThisUser?.streakCount ?? (cachedStreakForUser > 0 ? cachedStreakForUser : 0)),
          seasonRp: isSameRealUser ? prev.seasonRp : (cachedForThisUser?.rp ?? 0),
          rp: isSameRealUser ? prev.rp : (cachedForThisUser?.rp ?? 0),
          rank_title: isSameRealUser ? prev.rank_title : (cachedForThisUser?.rankTitle || 'BRONZE I'),
          user_metadata: {
            ...(authUser.user_metadata || {}),
            avatar_url: undefined,
            picture: undefined,
          },
        };
        try {
          localStorage.setItem('studypulse_active_user', JSON.stringify(nextUser));
        } catch { }
        return nextUser;
      });
    },
    []
  );

  // Helper to persist to localStorage & unified user cache (ONLY for real authenticated accounts)
  const saveUser = useCallback((newUser: UserProfile) => {
    setUser(newUser);
    if (!isRealUserAccount(newUser.id)) return;
    try {
      localStorage.setItem('studypulse_active_user', JSON.stringify(newUser));
      saveCachedUserState({
        profile: newUser,
        streakCount: newUser.streakDays,
        rankBadge: getRankTier(newUser.seasonRp || 0).badge,
        rankTitle: newUser.rank_title,
        rp: newUser.seasonRp,
      });
    } catch {
      // ignore
    }
  }, []);

  const isTransientNetworkAuthError = (err: any): boolean => {
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    if (isOffline) return true;
    const name = String(err?.name || '').toLowerCase();
    const msg = String(err?.message || '').toLowerCase();
    return (
      name === 'aborterror' ||
      msg.includes('abort') ||
      msg.includes('lock') ||
      msg.includes('fetch') ||
      msg.includes('network') ||
      msg.includes('timeout') ||
      msg.includes('502') ||
      msg.includes('503') ||
      msg.includes('504')
    );
  };

  const isExpiredJwtError = (err: any): boolean => {
    const msg = String(err?.message || '').toLowerCase();
    return msg.includes('jwt expired') || msg.includes('token is expired');
  };

  const isSessionInvalidError = (err: any): boolean => {
    if (!err || isTransientNetworkAuthError(err)) return false;
    const status = Number(err?.status || err?.code || 0);
    if (status === 401 || status === 403 || status === 404) return true;
    const msg = String(err?.message || '').toLowerCase();
    return (
      msg.includes('user from sub claim') ||
      msg.includes('does not exist') ||
      msg.includes('user_not_found') ||
      msg.includes('invalid jwt') ||
      msg.includes('invalid_jwt') ||
      msg.includes('bad_jwt') ||
      msg.includes('session_not_found') ||
      msg.includes('refresh_token_not_found') ||
      msg.includes('invalid claim') ||
      msg.includes('jwt expired')
    );
  };

  const forceLocalSignOut = useCallback(
    async (supabase: ReturnType<typeof getSupabase>, targetUserId?: string) => {
      try {
        if (supabase) {
          await supabase.auth.signOut({ scope: 'local' });
        }
      } catch {
        // ignore
      }
      await clearDeviceAccountCache(targetUserId);
      clearRankCache(targetUserId);
      clearRankCache();
      clearCachedStreak(targetUserId);
      try {
        localStorage.removeItem('studypulse_is_authenticated');
        localStorage.removeItem('studypulse_active_user');
      } catch {
        // ignore
      }
      setUser(INITIAL_USER);
      setIsAuthenticated(false);
    },
    []
  );

  const verifySessionWithServer = useCallback(
    async (
      supabase: NonNullable<ReturnType<typeof getSupabase>>,
      authUserId: string,
      accessToken?: string,
      isFreshSignIn?: boolean
    ): Promise<'confirmed' | 'invalid' | 'unconfirmed'> => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return isFreshSignIn ? 'confirmed' : 'unconfirmed';
      }
      try {
        // Pass explicit accessToken when available to bypass GoTrue navigator.locks contention
        const { data: verifiedData, error: verifyErr } = accessToken
          ? await supabase.auth.getUser(accessToken)
          : await supabase.auth.getUser();

        if (verifyErr) {
          // If an existing access_token is simply expired, try refreshing before concluding it's invalid
          if (!isFreshSignIn && (isExpiredJwtError(verifyErr) || Number((verifyErr as any)?.status) === 401)) {
            const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
            if (!refreshErr && refreshed?.session?.user?.id === authUserId) {
              return 'confirmed';
            }
            if (refreshErr && isSessionInvalidError(refreshErr)) {
              return 'invalid';
            }
            if (!refreshErr && !refreshed?.session?.user) {
              return 'invalid';
            }
            return 'unconfirmed';
          }
          if (isSessionInvalidError(verifyErr)) {
            return 'invalid';
          }
          return isFreshSignIn ? 'confirmed' : 'unconfirmed';
        }

        if (!verifiedData?.user || verifiedData.user.id !== authUserId) {
          return 'invalid';
        }
        return 'confirmed';
      } catch (err) {
        if (isTransientNetworkAuthError(err)) {
          return isFreshSignIn ? 'confirmed' : 'unconfirmed';
        }
        return isFreshSignIn ? 'confirmed' : 'unconfirmed';
      }
    },
    []
  );

  // Fetch or create profile row in Supabase (coalesced + parallelized for fast startup)
  const syncSupabaseProfile = useCallback(async (
    supabase: ReturnType<typeof getSupabase>,
    authUser: { id: string; email?: string; user_metadata?: Record<string, unknown> },
    options?: { accessToken?: string; isFreshSignIn?: boolean }
  ) => {
    if (!supabase || !authUser?.id) return;

    if (syncProfileInFlightRef.current && syncProfileInFlightRef.current.userId === authUser.id) {
      return syncProfileInFlightRef.current.promise;
    }

    lastProfileFetchTimeRef.current = Date.now();

    const runSync = (async () => {
      // Confirm with Supabase Auth server when online so deleted/unconfirmed accounts are signed out immediately
      const verifyStatus = await verifySessionWithServer(
        supabase,
        authUser.id,
        options?.accessToken,
        options?.isFreshSignIn
      );
      if (verifyStatus === 'invalid') {
        console.warn('[AuthContext] Session not confirmed by server; signing out.');
        await forceLocalSignOut(supabase, authUser.id);
        return;
      }
      const isServerConfirmed = verifyStatus === 'confirmed';

      // Immediately extract user_metadata for stable, zero-flicker UI
      const rawMetaName = (authUser.user_metadata?.full_name as string) || (authUser.user_metadata?.name as string) || (authUser.user_metadata?.display_name as string) || (authUser.email ? authUser.email.split('@')[0] : '');
      const cleanMetaName = rawMetaName.includes('(') ? rawMetaName.split(' (')[0].trim() : rawMetaName;

      setUser(prev => {
        const isSwitchingAccount = Boolean(
          prev.id &&
          prev.id !== authUser.id &&
          isRealUserAccount(prev.id)
        );

        if (isSwitchingAccount) {
          clearRankCache(prev.id);
          clearRankCache();
          clearCachedStreak(prev.id);
          try {
            localStorage.removeItem(`studyio_cached_user_entry_${prev.id}`);
          } catch { }
        }

        // Prioritize existing local state to prevent flickering back to raw oauth names during background refetches
        const resolvedDisplayName = resolveScholarName({ ...(isSwitchingAccount ? {} : prev), user_metadata: authUser.user_metadata });
        const resolvedHandle = resolveScholarHandle({ ...(isSwitchingAccount ? {} : prev), user_metadata: authUser.user_metadata });
        const cleanAvatar = resolveAppAvatar(isSwitchingAccount ? undefined : prev.avatarUrl, resolvedHandle || resolvedDisplayName || authUser.id);

        // Look up cached user state specifically for the incoming authUser.id
        const cachedForThisUser = getCachedUserState(authUser.id);
        const cachedStreakForUser = getCachedStreak(authUser.id);

        const baseUser: UserProfile = isSwitchingAccount
          ? {
            ...INITIAL_USER,
            ...(cachedForThisUser?.profile || {}),
            id: authUser.id,
            email: authUser.email || '',
            displayName: resolvedDisplayName,
            username: resolvedHandle || authUser.email?.split('@')[0] || 'scholar',
            avatarUrl: cleanAvatar,
            streakDays: cachedForThisUser?.streakCount ?? (cachedStreakForUser > 0 ? cachedStreakForUser : 0),
            seasonRp: cachedForThisUser?.rp ?? 0,
            rp: cachedForThisUser?.rp ?? 0,
            rank_title: cachedForThisUser?.rankTitle || 'BRONZE I',
          }
          : {
            ...prev,
            id: authUser.id,
            email: authUser.email || prev.email || '',
            displayName: resolvedDisplayName,
            username: resolvedHandle || prev.username,
            avatarUrl: cleanAvatar,
          };

        const merged: UserProfile = {
          ...baseUser,
          user_metadata: {
            ...(authUser.user_metadata || {}),
            avatar_url: undefined,
            picture: undefined,
          },
        };
        try { localStorage.setItem('studypulse_active_user', JSON.stringify(merged)); } catch { }
        return merged;
      });

      try {
        const [profileRes, sessionsRes] = await Promise.all([
          supabase
            .from('profiles')
            .select('*')
            .eq('id', authUser.id)
            .maybeSingle(),
          queryStudySessionsWithCreditedFallback(
            (cols) => supabase.from('study_sessions').select(cols).eq('user_id', authUser.id).order('started_at', { ascending: false }).limit(5000),
            'id, user_id, subject_id, credited_seconds, duration_seconds, started_at, ended_at, notes, mode',
            'id, user_id, subject_id, duration_seconds, started_at, ended_at, notes, mode'
          ),
        ]);

        const { data: existingProfile, error: profileErr } = profileRes;

        // Do not clobber or recreate profile if query failed transiently on mobile network
        if (profileErr) {
          console.warn('[AuthContext] Skipping profile repair due to fetch error:', profileErr.message);
          return;
        }

        let profile = existingProfile;

        // Truly new account without a profiles row yet: only insert if server confirmed the auth user exists
        if (!profile) {
          if (!isServerConfirmed) {
            console.warn('[AuthContext] Profile missing and auth user not confirmed by server; signing out.');
            await forceLocalSignOut(supabase, authUser.id);
            return;
          }
          const freeAvatarKeys = Object.keys(FREE_AVATAR_IMAGE_MAP).slice(0, 38);
          const defaultAvatar =
            freeAvatarKeys[Math.floor(Math.random() * freeAvatarKeys.length)] ||
            getDeterministicDefaultAvatar(authUser.id);
          const generatedPlaceholderHandle = `scholar_${authUser.id.replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase()}`;
          const { data: createdProfile, error: createErr } = await supabase
            .from('profiles')
            .upsert(
              {
                id: authUser.id,
                username: generatedPlaceholderHandle,
                avatar_url: defaultAvatar,
                xp: 0,
                lifetime_xp: 0,
                level: 1,
                is_onboarded: false,
              },
              { onConflict: 'id' }
            )
            .select('*')
            .maybeSingle();

          if (!createErr && createdProfile) {
            profile = createdProfile;
          } else {
            // Minimal fallback row if optional columns (e.g. is_onboarded) differ
            const { data: minimalProfile } = await supabase
              .from('profiles')
              .upsert(
                {
                  id: authUser.id,
                  username: generatedPlaceholderHandle,
                  avatar_url: defaultAvatar,
                  xp: 0,
                  lifetime_xp: 0,
                  level: 1,
                },
                { onConflict: 'id' }
              )
              .select('*')
              .maybeSingle();
            profile = minimalProfile || {
              id: authUser.id,
              username: generatedPlaceholderHandle,
              avatar_url: defaultAvatar,
              xp: 0,
              lifetime_xp: 0,
              level: 1,
              is_onboarded: false,
            };
          }
        }

        // Compute total accumulated study minutes including any still-queued offline sessions so offline data is never overwritten
        const rawDbSessions = sessionsRes.data || [];
        const pendingOutbox = await getSyncOutboxQueue().catch(() => []);
        const seenClientIds = new Set(rawDbSessions.map((s: any) => s?.client_session_id).filter(Boolean));
        const pendingOfflineSessions = pendingOutbox
          .filter(
            (ev) =>
              ev &&
              ev.entity_type === 'session' &&
              ev.payload &&
              (!ev.payload.user_id || ev.payload.user_id === authUser.id) &&
              (!ev.payload.client_session_id || !seenClientIds.has(ev.payload.client_session_id))
          )
          .map((ev) => ({
            id: ev.payload.client_session_id || ev.entity_id || ev.event_id,
            started_at: ev.payload.started_at,
            ended_at: ev.payload.ended_at,
            credited_seconds: Number(ev.payload.duration_seconds || 0),
            duration_seconds: Number(ev.payload.duration_seconds || 0),
          }));
        const dbSessions = [...rawDbSessions, ...pendingOfflineSessions];

        const currentMonthStudySeconds = getCurrentMonthFocusSeconds(dbSessions || []);
        const totalStudySeconds = dbSessions
          ? dbSessions.reduce((acc: any, s: any) => acc + (Number(s.credited_seconds ?? s.duration_seconds ?? 0)), 0)
          : 0;

        const currentMonthStr = new Date().toISOString().substring(0, 7);
        const isNewSeason =
          !profile?.last_reset_month ||
          profile.last_reset_month !== currentMonthStr ||
          (typeof profile?.current_season_id === 'string' && profile.current_season_id !== currentMonthStr);

        // Compute exact reset for any user dynamically based on previous month study sessions & profile
        const userReset = resolveUserSeasonReset(profile, dbSessions || []);

        const carryoverRp = userReset.startingRP;
        const calculatedRP = calculateSeasonRp(carryoverRp, currentMonthStudySeconds);
        const currentRankObj = getRankTier(calculatedRP);
        const effectiveRankTitle = currentRankObj.name.toUpperCase();
        const effectiveBadge = currentRankObj.badge;

        const refNow = new Date();
        const startOfCurrMonthUTC = Date.UTC(refNow.getUTCFullYear(), refNow.getUTCMonth(), 1, 0, 0, 0, 0);
        const startOfPrevMonthUTC = Date.UTC(refNow.getUTCFullYear(), refNow.getUTCMonth() - 1, 1, 0, 0, 0, 0);
        const prevMonthStudySeconds = (dbSessions || []).reduce((acc: number, s: any) => {
          const ts = new Date(s?.started_at || s?.startTime || s?.created_at || 0).getTime();
          if (ts >= startOfPrevMonthUTC && ts < startOfCurrMonthUTC) {
            return acc + Math.max(0, Number(s?.credited_seconds ?? s?.duration_seconds ?? s?.durationSeconds ?? 0));
          }
          return acc;
        }, 0);
        const hasPrevMonthEvidence =
          profile?.is_onboarded !== false &&
          prevMonthStudySeconds > 0 &&
          (userReset.previousRP > 0 || Boolean(profile?.last_season_rank));
        const isAlertAckHere = (() => {
          try {
            return localStorage.getItem(`season_reset_alert_acknowledged_${currentMonthStr}`) === 'true';
          } catch {
            return false;
          }
        })();

        const emitPendingResetAlert = () => {
          if (!hasPrevMonthEvidence || isAlertAckHere) return;
          const pendingResetAlert = {
            needs_reset: true,
            previous_rank: userReset.previousRankTitle,
            new_rank: userReset.newRankTitle,
            starting_rp: userReset.startingRP,
            month_name: new Date().toLocaleString('en-US', { month: 'long' }),
          };
          try {
            localStorage.setItem(
              `studypulse_pending_season_reset_${currentMonthStr.replace('-', '_')}`,
              JSON.stringify(pendingResetAlert)
            );
            window.dispatchEvent(
              new CustomEvent('studypulse:season-reset-pending', { detail: pendingResetAlert })
            );
          } catch { }
        };

        let currentProfileRP = Number(profile?.season_rp ?? 0);

        // AUTO-REPAIR CORRUPTED PROFILES:
        let needsRepair = false;
        if (isNewSeason) {
          currentProfileRP = calculatedRP;
          needsRepair = true;
        } else if (Number(profile?.season_base_rp ?? 0) !== userReset.startingRP) {
          currentProfileRP = calculatedRP;
          needsRepair = true;
        } else if (
          Math.abs(currentProfileRP - calculatedRP) > 5 ||
          Number(profile?.total_study_seconds ?? 0) > totalStudySeconds + 3600 ||
          profile?.rank_badge !== effectiveBadge ||
          profile?.rank_title !== effectiveRankTitle ||
          profile?.current_rank !== effectiveRankTitle
        ) {
          currentProfileRP = calculatedRP; // Reset RP
          needsRepair = true;
        }

        const syncedRP = calculatedRP;
        const focusTimeXP = Math.floor(totalStudySeconds / 60) * 10;
        let currentLifetimeXP = Math.max(
          Number(profile?.lifetime_xp ?? 0),
          Number(profile?.xp ?? 0),
          focusTimeXP
        );
        const calculatedLifetimeXP = currentLifetimeXP;
        const calculatedLevel = Math.max(
          Number(profile?.level ?? 1),
          getLevelFromLifetimeXP(currentLifetimeXP)
        );
        const calculatedTitle = getScholarTitle(calculatedLevel);

        const mappedDbSessions = (dbSessions || []).map((s: any) => ({
          id: s.id,
          startTime: s.started_at,
          endTime: s.ended_at,
          durationSeconds: Number(s.credited_seconds ?? s.duration_seconds ?? 0),
        })) as any;
        const profileRestored: string[] = Array.isArray(profile?.streak_restored_dates)
          ? profile.streak_restored_dates
          : [];
        const metaRestored: string[] = Array.isArray(authUser?.user_metadata?.streak_restored_dates)
          ? authUser.user_metadata.streak_restored_dates
          : [];
        const dbRestoredDates = Array.from(new Set([...profileRestored, ...metaRestored]));
        const effectiveRestoredDates = Array.from(
          new Set([...dbRestoredDates, ...getStoredRestoredStreakDates(authUser.id)])
        );
        if (effectiveRestoredDates.length > 0) {
          setStoredRestoredStreakDates(effectiveRestoredDates, authUser.id);
        }
        const computedStreak = calculateStreak(mappedDbSessions, new Date(), effectiveRestoredDates);
        const lastStreakStudyDate = getLastStreakStudyDate(mappedDbSessions, effectiveRestoredDates);
        setCachedStreak(computedStreak, lastStreakStudyDate, authUser.id);

        const dbStreak = Number(profile?.streak_days ?? 0);
        if (computedStreak !== dbStreak) {
          needsRepair = true;
        }

        if (pendingOfflineSessions.length === 0 && (needsRepair || calculatedLevel > (profile?.level || 1) || calculatedLifetimeXP > Number(profile?.lifetime_xp || 0)) && authUser.id && !authUser.id.startsWith('user-scholar')) {
          try {
            const updatePayload: any = {
              level: Math.round(calculatedLevel),
              lifetime_xp: Math.round(calculatedLifetimeXP),
              xp: Math.round(calculatedLifetimeXP),
              streak_days: computedStreak,
            };
            if (needsRepair) {
              updatePayload.season_rp = Math.round(calculatedRP);
              updatePayload.season_base_rp = carryoverRp;
              updatePayload.last_reset_month = currentMonthStr;
              updatePayload.rank_title = effectiveRankTitle;
              updatePayload.current_rank = effectiveRankTitle;
              updatePayload.rank_badge = effectiveBadge;
              updatePayload.last_season_rank = userReset.previousRankTitle;
              updatePayload.streak_days = computedStreak;
            }
            await supabase.from('profiles').update(updatePayload).eq('id', authUser.id);
          } catch (e) {
            console.warn('Failed to sync level to Supabase profile:', e);
          }
        }

        if (isNewSeason || !isAlertAckHere) {
          emitPendingResetAlert();
        }

        let storedStreakBonusDate: string | undefined;
        try {
          storedStreakBonusDate = localStorage.getItem('studypulse_last_streak_bonus_date') || undefined;
        } catch { }

        const streakBonusDate = profile?.last_streak_bonus_date || storedStreakBonusDate;

        if (profile) {
          const cleanAvatar = resolveAppAvatar(profile.avatar_url, profile.username || cleanMetaName || authUser.id);
          if (!isAppAvatar(profile.avatar_url)) {
            supabase.from('profiles').update({ avatar_url: cleanAvatar }).eq('id', authUser.id).then();
          }

          const rawGoal =
            profile.daily_goal_hours ??
            (profile.daily_goal_minutes !== undefined && profile.daily_goal_minutes !== null
              ? Number(profile.daily_goal_minutes) >= 30
                ? Number((Number(profile.daily_goal_minutes) / 60).toFixed(2))
                : Number(profile.daily_goal_minutes)
              : undefined);

          setUser(prev => {
            const finalStreak = computedStreak;
            setCachedStreak(finalStreak, lastStreakStudyDate, authUser.id);
            const rawMetaFull = (authUser.user_metadata?.full_name || authUser.user_metadata?.name || '') as string;
            const cleanHandle = resolveScholarHandle({
              username: profile.username || prev.username,
              is_onboarded: profile.is_onboarded,
              user_metadata: authUser.user_metadata,
            });
            const cleanDisplayName = resolveScholarName({
              name: profile.name,
              username: profile.username,
              displayName: profile.display_name || prev.displayName,
              is_onboarded: profile.is_onboarded,
              user_metadata: authUser.user_metadata,
            });
            const canKeepExplicitName = Boolean(
              profile.name &&
              !hasInstitutionalCode(profile.name) &&
              (profile.is_onboarded || !isRawOAuthName(profile.name, rawMetaFull))
            );
            const synced: UserProfile = {
              id: profile.id || authUser.id,
              email: authUser.email || prev.email || '',
              username: cleanHandle || '',
              name: canKeepExplicitName ? profile.name : undefined,
              displayName: cleanDisplayName,
              avatarUrl: cleanAvatar,
              dailyGoalHours: Number(rawGoal ?? prev.dailyGoalHours ?? 4.0),
              streakDays: finalStreak,
              level: calculatedLevel,
              levelTitle: calculatedTitle,
              xp: currentLifetimeXP,
              lifetime_xp: currentLifetimeXP,
              lifetimeXp: currentLifetimeXP,
              currentSeasonId:
                needsRepair || profile.last_reset_month === currentMonthStr
                  ? currentMonthStr
                  : (prev.currentSeasonId || profile.last_reset_month || getCurrentSeasonId()),
              last_reset_month: needsRepair ? currentMonthStr : (profile.last_reset_month ?? prev.last_reset_month),
              last_season_rank: needsRepair ? userReset.previousRankTitle : (profile.last_season_rank ?? prev.last_season_rank),
              seasonRp: syncedRP,
              rp: syncedRP,
              rank_title: getRankTier(syncedRP).name.toUpperCase(),
              season_base_rp: carryoverRp,
              carryover_rp: carryoverRp,
              last_streak_bonus_date: streakBonusDate || prev.last_streak_bonus_date,
              streak_restored_dates: effectiveRestoredDates,
              lastStreakBonusDate: streakBonusDate || prev.last_streak_bonus_date,
              last_seen_level: Number((profile as Record<string, unknown>).last_seen_level ?? prev.last_seen_level ?? prev.level ?? 1),
              totalStudySeconds: totalStudySeconds,
              total_focus_minutes: Math.floor(totalStudySeconds / 60),
              totalFocusMinutes: Math.floor(totalStudySeconds / 60),
              total_study_seconds: totalStudySeconds,
              status: prev.status || 'resting',
              study_mode: (profile.study_mode as StudyMode | null) ?? null,
              studyMode: (profile.study_mode as StudyMode | null) ?? null,
              intro_completed_at: profile.intro_completed_at ?? null,
              introCompletedAt: profile.intro_completed_at ?? null,
              createdAt: profile.created_at || prev.createdAt || new Date().toISOString(),
              is_onboarded: profile.is_onboarded ?? prev.is_onboarded,
              onboarding_done: profile.is_onboarded === false
                ? false
                : Boolean(
                    (profile as any).onboarding_done ??
                    authUser.user_metadata?.onboarding_done ??
                    (profile.is_onboarded === true ||
                      (cleanHandle && !cleanHandle.toLowerCase().startsWith('scholar')))
                  ),
              username_updated_at: profile.username_updated_at ?? (prev as any).username_updated_at,
              user_metadata: {
                ...(authUser.user_metadata || {}),
                avatar_url: undefined,
                picture: undefined,
                level: calculatedLevel,
                levelTitle: calculatedTitle,
              },
            };
            try {
              localStorage.setItem('studypulse_active_user', JSON.stringify(synced));
              saveCachedUserState({
                profile: synced,
                streakCount: finalStreak,
                rankBadge: effectiveBadge,
                rankTitle: effectiveRankTitle,
                rp: syncedRP,
              });
            } catch { }
            return synced;
          });
        }
      } catch {
        // fallback
      }
    })();

    syncProfileInFlightRef.current = { userId: authUser.id, promise: runSync };
    try {
      await runSync;
    } finally {
      if (syncProfileInFlightRef.current?.promise === runSync) {
        syncProfileInFlightRef.current = null;
      }
    }
  }, [verifySessionWithServer, forceLocalSignOut]);

  // Deep-link listener for Capacitor return trip (both warm resume and cold launch URL):
  // intercept com.studyio.app://auth?code=...
  const processedDeepLinksRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    let handle: { remove: () => Promise<void> } | undefined;

    const handleOAuthDeepLink = async (rawUrl: string) => {
      if (!rawUrl || processedDeepLinksRef.current.has(rawUrl)) return;
      processedDeepLinksRef.current.add(rawUrl);
      try {
        console.log('[Capacitor] appUrlOpen intercepted deep link:', rawUrl);
        let code: string | null = null;

        // 1. Extract code parameter from custom scheme or https URL
        try {
          const normalized = rawUrl.replace(/^[a-zA-Z0-9+.-]+:\/\//, 'https://native.app/');
          const parsed = new URL(normalized);
          code = parsed.searchParams.get('code');
          if (!code && parsed.hash) {
            const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
            code = hashParams.get('code');
          }
        } catch {
          const match = rawUrl.match(/[?&#]code=([^&#]+)/);
          if (match) {
            code = decodeURIComponent(match[1]);
          }
        }

        // 2. Exchange code for session on the client (deduplicated by PKCE code so dual intent/scheme bounces never double-exchange)
        if (code) {
          if (processedOAuthCodesRef.current.has(code)) {
            console.log('[Capacitor] Skipping duplicate OAuth code exchange.');
            return;
          }
          processedOAuthCodesRef.current.add(code);
          oauthInProgressRef.current = true;
          setIsLoading(true);
          const supabase = getSupabase();
          if (supabase) {
            const { data, error } = await supabase.auth.exchangeCodeForSession(code);
            if (error) {
              console.error('[Capacitor] Client exchangeCodeForSession error:', error.message);
              oauthInProgressRef.current = false;
              setIsLoading(false);
              if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('studyio:oauth-error', { detail: { message: error.message } }));
              }
              return;
            }

            if (data?.session?.user) {
              seedAuthenticatedUser(data.session.user);
              setIsAuthenticated(true);
              try {
                (window as any).AndroidFullscreenBridge?.flushCookies?.();
              } catch { }
              oauthInProgressRef.current = false;
              setIsLoading(false);
              void syncSupabaseProfile(supabase, data.session.user, {
                accessToken: data.session.access_token,
                isFreshSignIn: true,
              });
              if (typeof window !== 'undefined' && window.location.pathname === '/') {
                try {
                  window.history.replaceState({}, '', '/dashboard');
                } catch {}
              }
              return;
            }
          }
          oauthInProgressRef.current = false;
          setIsLoading(false);
          return;
        }

        // 3. Fallback: Check if access_token and refresh_token are present in hash
        const accessMatch = rawUrl.match(/[?&#]access_token=([^&#]+)/);
        const refreshMatch = rawUrl.match(/[?&#]refresh_token=([^&#]+)/);
        if (accessMatch && refreshMatch) {
          oauthInProgressRef.current = true;
          const accessToken = decodeURIComponent(accessMatch[1]);
          const refreshToken = decodeURIComponent(refreshMatch[1]);
          const supabase = getSupabase();
          if (supabase) {
            setIsLoading(true);
            const { data, error } = await supabase.auth.setSession({
              access_token: accessToken,
              refresh_token: refreshToken,
            });
            if (!error && data?.session?.user) {
              seedAuthenticatedUser(data.session.user);
              setIsAuthenticated(true);
              try {
                (window as any).AndroidFullscreenBridge?.flushCookies?.();
              } catch { }
              oauthInProgressRef.current = false;
              setIsLoading(false);
              void syncSupabaseProfile(supabase, data.session.user, {
                accessToken: data.session.access_token,
                isFreshSignIn: true,
              });
              if (typeof window !== 'undefined' && window.location.pathname === '/') {
                try {
                  window.history.replaceState({}, '', '/dashboard');
                } catch {}
              }
              return;
            }
            oauthInProgressRef.current = false;
            setIsLoading(false);
          }
          return;
        }

        // Standard web navigation fallback if a http(s) URL was opened
        if (rawUrl.startsWith('https://') || rawUrl.startsWith('http://')) {
          window.location.href = rawUrl;
        }
      } catch (err) {
        console.error('[Capacitor] appUrlOpen processing error:', err);
        setIsLoading(false);
      }
    };

    CapacitorApp.addListener('appUrlOpen', async (event) => {
      await handleOAuthDeepLink(event.url || '');
    })
      .then((h) => {
        handle = h;
      })
      .catch((err) => {
        console.warn('Capacitor appUrlOpen listener error:', err);
      });

    CapacitorApp.getLaunchUrl()
      .then((launchResult) => {
        if (launchResult?.url) {
          void handleOAuthDeepLink(launchResult.url);
        }
      })
      .catch(() => { });

    return () => {
      handle?.remove();
    };
  }, [syncSupabaseProfile, seedAuthenticatedUser]);

  const refetchUserProfile = useCallback(async (force = false) => {
    const supabase = getSupabase();
    if (!supabase || !user?.id || user.id.startsWith('user-scholar') || user.id.startsWith('guest')) return;

    const now = Date.now();
    if (!force && now - lastProfileFetchTimeRef.current < 2500) {
      return; // Throttled to prevent spamming
    }
    lastProfileFetchTimeRef.current = now;

    try {
      const [profileRes, sessionsRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('*')
          .eq('id', user.id)
          .maybeSingle(),
        queryStudySessionsWithCreditedFallback(
          (cols) => supabase.from('study_sessions').select(cols).eq('user_id', user.id).order('started_at', { ascending: false }).limit(5000),
          'id, user_id, credited_seconds, duration_seconds, started_at, ended_at',
          'id, user_id, duration_seconds, started_at, ended_at'
        ),
      ]);

      const { data, error } = profileRes;

      if (data && !error) {
        const currentMonthStr = new Date().toISOString().substring(0, 7);
        const dbSessions = sessionsRes.data;

        const userReset = resolveUserSeasonReset(data, dbSessions || []);
        let lastResetMonth = data.last_reset_month;
        const resolvedCarryover =
          lastResetMonth === currentMonthStr
            ? Math.max(Number(data.season_base_rp || 0), userReset.startingRP)
            : userReset.startingRP;
        const liveStats = resolveLiveSeasonStats(
          { ...data, season_base_rp: resolvedCarryover },
          dbSessions || []
        );
        const newStartingRP = liveStats.startingRp;
        const resolvedSeasonRp = liveStats.seasonRp;
        const resolvedRankTitle = liveStats.rankTier.fullTitle || userReset.newRankTitle;
        const prevRankTitle = userReset.previousRankTitle;
        const newBadge = liveStats.rankTier.badge;

        const mappedSess = (dbSessions || []).map((s: any) => ({
          id: s.id,
          startTime: s.started_at,
          endTime: s.ended_at,
          durationSeconds: Number(s.credited_seconds ?? s.duration_seconds ?? 0),
        })) as any;
        const profileRestored: string[] = Array.isArray(data?.streak_restored_dates)
          ? data.streak_restored_dates
          : [];
        const metaRestored: string[] = Array.isArray((user as any)?.user_metadata?.streak_restored_dates)
          ? (user as any).user_metadata.streak_restored_dates
          : [];
        const dbRestoredDates = Array.from(new Set([...profileRestored, ...metaRestored]));
        const effectiveRestoredDates = Array.from(
          new Set([...dbRestoredDates, ...getStoredRestoredStreakDates(user.id)])
        );
        if (effectiveRestoredDates.length > 0) {
          setStoredRestoredStreakDates(effectiveRestoredDates, user.id);
        }
        const computedStreak = calculateStreak(mappedSess, new Date(), effectiveRestoredDates);
        const lastStreakStudyDate = getLastStreakStudyDate(mappedSess, effectiveRestoredDates);
        setCachedStreak(computedStreak, lastStreakStudyDate, user.id);
        if (Number(data.streak_days ?? 0) !== computedStreak) {
          data.streak_days = computedStreak;
          try {
            await supabase.from('profiles').update({ streak_days: computedStreak }).eq('id', user.id);
          } catch { }
        }

        const isRefetchNewSeason = data.last_reset_month !== currentMonthStr;

        if (
          lastResetMonth !== currentMonthStr ||
          Number(data.season_base_rp ?? 0) !== newStartingRP ||
          Number(data.season_rp ?? 0) !== resolvedSeasonRp ||
          data.rank_badge !== newBadge ||
          data.rank_title !== resolvedRankTitle ||
          data.current_rank !== resolvedRankTitle
        ) {
          lastResetMonth = currentMonthStr;

          try {
            await supabase.from('profiles').update({
              season_rp: resolvedSeasonRp,
              season_base_rp: newStartingRP,
              last_reset_month: lastResetMonth,
              rank_title: resolvedRankTitle,
              rank_badge: newBadge,
              current_rank: resolvedRankTitle,
              last_season_rank: prevRankTitle,
            }).eq('id', user.id);
          } catch (syncErr) {
            console.warn('[AuthContext] Profile update sync warning:', syncErr);
          }

          data.season_rp = resolvedSeasonRp;
          data.season_base_rp = newStartingRP;
          data.last_reset_month = lastResetMonth;
          data.rank_title = resolvedRankTitle;
          data.rank_badge = newBadge;
          data.current_rank = resolvedRankTitle;
          data.last_season_rank = prevRankTitle;
        }

        try {
          const acked = localStorage.getItem(`season_reset_alert_acknowledged_${currentMonthStr}`) === 'true';
          if ((isRefetchNewSeason || !acked) && data.is_onboarded !== false) {
            const refNow = new Date();
            const startCurr = Date.UTC(refNow.getUTCFullYear(), refNow.getUTCMonth(), 1, 0, 0, 0, 0);
            const startPrev = Date.UTC(refNow.getUTCFullYear(), refNow.getUTCMonth() - 1, 1, 0, 0, 0, 0);
            const prevSecs = (dbSessions || []).reduce((acc: number, s: any) => {
              const ts = new Date(s?.started_at || s?.startTime || s?.created_at || 0).getTime();
              if (ts >= startPrev && ts < startCurr) {
                return acc + Math.max(0, Number(s?.credited_seconds ?? s?.duration_seconds ?? 0));
              }
              return acc;
            }, 0);
            if (prevSecs > 0 && (userReset.previousRP > 0 || Boolean(prevRankTitle))) {
              const pendingResetAlert = {
                needs_reset: true,
                previous_rank: userReset.previousRankTitle,
                new_rank: userReset.newRankTitle,
                starting_rp: userReset.startingRP,
                month_name: new Date().toLocaleString('en-US', { month: 'long' }),
              };
              localStorage.setItem(
                `studypulse_pending_season_reset_${currentMonthStr.replace('-', '_')}`,
                JSON.stringify(pendingResetAlert)
              );
              window.dispatchEvent(
                new CustomEvent('studypulse:season-reset-pending', { detail: pendingResetAlert })
              );
            }
          }
        } catch { }

        const resolvedAvatar = resolveAppAvatar(data.avatar_url, data.username || user.username || user.displayName || user.id);
        if (!isAppAvatar(data.avatar_url)) {
          supabase.from('profiles').update({ avatar_url: resolvedAvatar }).eq('id', user.id).then();
        }

        const sessionsTotalSeconds = (dbSessions || []).reduce(
          (acc: number, s: any) => acc + Number(s.credited_seconds ?? s.duration_seconds ?? 0),
          0
        );
        const sessionsXP = Math.floor(sessionsTotalSeconds / 60) * 10;

        setUser(prev => {
          const finalStreak = computedStreak;
          setCachedStreak(finalStreak, lastStreakStudyDate, user.id);

          const resolvedLifetimeXP = Math.max(
            Number(data.lifetime_xp ?? 0),
            Number(data.xp ?? 0),
            Number(prev.lifetime_xp ?? 0),
            Number(prev.xp ?? 0),
            sessionsXP
          );
          const resolvedLevel = Math.max(
            Number(data.level || 1),
            Number(prev.level || 1),
            getLevelFromLifetimeXP(resolvedLifetimeXP)
          );
          const resolvedScholarTitle = getScholarTitle(resolvedLevel);

          // If database was holding stale values, silently repair it
          if (resolvedLevel > Number(data.level || 1) || resolvedLifetimeXP > Number(data.lifetime_xp || 0)) {
            supabase.from('profiles').update({
              level: resolvedLevel,
              lifetime_xp: resolvedLifetimeXP,
              xp: resolvedLifetimeXP,
            }).eq('id', user.id).then();
          }

          const cleanHandle = resolveScholarHandle({
            username: data.username || prev.username,
            is_onboarded: data.is_onboarded ?? prev.is_onboarded,
            user_metadata: prev.user_metadata,
          });
          const resolvedDisplayName = resolveScholarName({
            name: data.name,
            username: data.username || prev.username,
            displayName: data.display_name || prev.displayName,
            is_onboarded: data.is_onboarded ?? prev.is_onboarded,
            user_metadata: prev.user_metadata,
          });
          const rawMetaFull = (prev.user_metadata?.full_name || prev.user_metadata?.name || '') as string;
          const canKeepExplicitName = Boolean(
            data.name &&
            !hasInstitutionalCode(data.name) &&
            (data.is_onboarded || !isRawOAuthName(data.name, rawMetaFull))
          );

          const updated: UserProfile = {
            ...prev,
            username: cleanHandle || prev.username || '',
            name: canKeepExplicitName ? data.name : prev.name,
            displayName: resolvedDisplayName,
            avatarUrl: resolvedAvatar,
            dailyGoalHours: data.daily_goal_hours ?? prev.dailyGoalHours,
            streakDays: finalStreak,
            streak_restored_dates: effectiveRestoredDates,
            level: resolvedLevel,
            levelTitle: resolvedScholarTitle,
            rp: resolvedSeasonRp,
            seasonRp: resolvedSeasonRp,
            season_base_rp: newStartingRP,
            carryover_rp: newStartingRP,
            rank_title: resolvedRankTitle,
            xp: resolvedLifetimeXP,
            lifetime_xp: resolvedLifetimeXP,
            lifetimeXp: resolvedLifetimeXP,
            totalStudySeconds: Math.max(Number(data.total_study_seconds || 0), sessionsTotalSeconds, Number(prev.totalStudySeconds || 0)),
            total_focus_minutes: Math.floor(Math.max(Number(data.total_study_seconds || 0), sessionsTotalSeconds, Number(prev.totalStudySeconds || 0)) / 60),
            totalFocusMinutes: Math.floor(Math.max(Number(data.total_study_seconds || 0), sessionsTotalSeconds, Number(prev.totalStudySeconds || 0)) / 60),
            total_study_seconds: Math.max(Number(data.total_study_seconds || 0), sessionsTotalSeconds, Number(prev.totalStudySeconds || 0)),
            study_mode: (data.study_mode as StudyMode | null) ?? null,
            studyMode: (data.study_mode as StudyMode | null) ?? null,
            intro_completed_at: data.intro_completed_at ?? null,
            introCompletedAt: data.intro_completed_at ?? null,
            is_onboarded: data.is_onboarded ?? prev.is_onboarded,
            onboarding_done: data.is_onboarded === false
              ? false
              : Boolean(
                  (data as any).onboarding_done ??
                  prev.onboarding_done ??
                  (prev.user_metadata as any)?.onboarding_done ??
                  (data.is_onboarded === true ||
                    (cleanHandle && !cleanHandle.toLowerCase().startsWith('scholar')))
                ),
            username_updated_at: data.username_updated_at ?? (prev as any).username_updated_at,
            user_metadata: {
              ...(prev.user_metadata || {}),
              level: resolvedLevel,
              levelTitle: resolvedScholarTitle,
            }
          };
          try {
            localStorage.setItem('studypulse_active_user', JSON.stringify(updated));
            saveCachedUserState({
              profile: updated,
              streakCount: finalStreak,
              rankBadge: newBadge,
              rankTitle: resolvedRankTitle,
              rp: resolvedSeasonRp,
            });
          } catch { }
          return updated;
        });
      }
    } catch (err) {
      console.warn('[AuthContext] refetchUserProfile error:', err);
    }
  }, [user?.id, user?.username, user?.displayName]);

  // Initial fetch and automatic sync across devices (on window focus, visibility, Capacitor app resume, remote session saved)
  useEffect(() => {
    if (!user?.id || user.id.startsWith('user-scholar') || user.id.startsWith('guest')) return;

    refetchUserProfile(false);

    const handleResume = () => {
      refetchUserProfile(false);
    };

    window.addEventListener('focus', handleResume);
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        handleResume();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('studyio_remote_session_saved', handleResume);

    let appStateHandle: any = null;
    try {
      CapacitorApp.addListener('appStateChange', (state) => {
        if (state.isActive) {
          handleResume();
        }
      }).then((h) => {
        appStateHandle = h;
      }).catch(() => { });
    } catch { }

    return () => {
      window.removeEventListener('focus', handleResume);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('studyio_remote_session_saved', handleResume);
      appStateHandle?.remove?.();
    };
  }, [user?.id, refetchUserProfile]);

  // Clean legacy demo data and setup Supabase Auth Listener
  useEffect(() => {
    let isSubscribed = true;
    cleanupLegacyDemoData();

    // Check local storage initial state (never treat guest/placeholder Scholar as authenticated)
    try {
      const saved = localStorage.getItem('studypulse_active_user');
      const parsed = saved ? JSON.parse(saved) : null;
      const isValidLocalUser = Boolean(
        hasValidCachedSession() &&
        parsed &&
        typeof parsed === 'object' &&
        isRealUserAccount(parsed.id)
      );

      if (isValidLocalUser) {
        setIsAuthenticated(true);
        const cachedStreak = getCachedStreak(parsed.id);
        parsed.avatarUrl = resolveAppAvatar(parsed.avatarUrl, parsed.username || parsed.displayName || parsed.id);
        parsed.streakDays = cachedStreak;
        const live = resolveLiveSeasonStats(parsed, []);
        if (live.startingRp > 0) {
          parsed.season_base_rp = Math.max(Number(parsed.season_base_rp || 0), live.startingRp);
          parsed.carryover_rp = Math.max(Number(parsed.carryover_rp || 0), live.startingRp);
        }
        const cachedState = getCachedUserState(parsed.id);
        const existingRp = Math.max(
          Number(parsed.seasonRp || 0),
          Number(parsed.rp || 0),
          Number(cachedState?.rp || 0)
        );
        const bestRp = Math.max(existingRp, live.startingRp);
        if (bestRp > 0) {
          parsed.seasonRp = bestRp;
          parsed.rp = bestRp;
          parsed.rank_title = getRankTier(bestRp).name.toUpperCase();
        }
        if (!parsed.user_metadata) parsed.user_metadata = {};
        if (parsed.level && !parsed.user_metadata.level) {
          parsed.user_metadata.level = parsed.level;
        }
        if (parsed.levelTitle && !parsed.user_metadata.levelTitle) {
          parsed.user_metadata.levelTitle = parsed.levelTitle;
        }
        setUser(parsed);
      } else {
        setIsAuthenticated(false);
        setUser(INITIAL_USER);
        localStorage.removeItem('studypulse_is_authenticated');
        localStorage.removeItem('studypulse_active_user');
        clearCachedUserState();
      }
    } catch {
      setIsAuthenticated(false);
      setUser(INITIAL_USER);
    }

    const supabase = getSupabase();
    if (!supabase) {
      setIsLoading(false);
      return;
    }

    // If currently on /auth/callback route, keep isLoading true while the server exchanges the code
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/auth/callback')) {
      return () => {
        isSubscribed = false;
      };
    }

    // Check current active session in Supabase
    const hasCachedAuth = hasValidCachedSession();

    supabase.auth.getSession().then(async ({ data: { session }, error }) => {
      if (!isSubscribed) return;
      if (session?.user) {
        seedAuthenticatedUser(session.user);
        setIsAuthenticated(true);
        // Release loading state immediately; syncSupabaseProfile runs in parallel in background
        setIsLoading(false);
        void syncSupabaseProfile(supabase, session.user, {
          accessToken: session.access_token,
        });
      } else {
        const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
        const hasOAuthParams =
          typeof window !== 'undefined' &&
          (window.location.search.includes('code=') ||
            window.location.hash.includes('access_token='));

        if ((isOffline || Boolean(error) || hasOAuthParams) && hasCachedAuth) {
          console.log('[Auth] Preserving cached auth state on startup (offline, transient error, or OAuth callback).');
          setIsAuthenticated(true);
        } else if (hasOAuthParams) {
          console.log('[Auth] OAuth callback parameters detected; deferring session teardown.');
        } else if (hasCachedAuth) {
          // Attempt silent token refresh before concluding the session is truly gone
          try {
            const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
            if (!isSubscribed) return;
            if (refreshed?.session?.user) {
              seedAuthenticatedUser(refreshed.session.user);
              setIsAuthenticated(true);
              setIsLoading(false);
              void syncSupabaseProfile(supabase, refreshed.session.user, {
                accessToken: refreshed.session.access_token,
              });
              return;
            }
            const errMsg = String(refreshErr?.message || '').toLowerCase();
            const isTransientNetworkError =
              isOffline ||
              errMsg.includes('fetch') ||
              errMsg.includes('network') ||
              errMsg.includes('timeout') ||
              errMsg.includes('502') ||
              errMsg.includes('503') ||
              errMsg.includes('504');
            if (refreshErr && isTransientNetworkError) {
              console.log('[Auth] Refresh failed due to offline/network; preserving cached auth state.');
              setIsAuthenticated(true);
              setIsLoading(false);
              return;
            }
          } catch {
            if (!isSubscribed) return;
            if (isOffline) {
              setIsAuthenticated(true);
              setIsLoading(false);
              return;
            }
          }
          setIsAuthenticated(false);
          setUser(INITIAL_USER);
          try {
            localStorage.removeItem('studypulse_is_authenticated');
            localStorage.removeItem('studypulse_active_user');
            clearCachedUserState();
          } catch { }
        } else {
          setIsAuthenticated(false);
          setUser(INITIAL_USER);
          try {
            localStorage.removeItem('studypulse_is_authenticated');
            localStorage.removeItem('studypulse_active_user');
            clearCachedUserState();
          } catch { }
        }
      }
      if (isSubscribed) {
        setIsLoading(false);
      }
    }).catch(() => {
      if (isSubscribed) {
        if (hasCachedAuth) {
          console.log('[Auth] getSession failed (network error); preserving cached session.');
          setIsAuthenticated(true);
        } else {
          setIsAuthenticated(false);
        }
        setIsLoading(false);
      }
    });

    // Listen to real-time auth changes (Sign In, Sign Out, Token Refresh)
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!isSubscribed) return;
      if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
        try {
          localStorage.removeItem('studypulse_cached_profile');
          localStorage.removeItem('studypulse_active_sessions');
          if (session?.user) {
            const currentActiveUserRaw = localStorage.getItem('studypulse_active_user');
            if (currentActiveUserRaw) {
              const parsed = JSON.parse(currentActiveUserRaw);
              if (parsed?.id && parsed.id !== session.user.id) {
                // Different account detected! Purge all previous user caches (including Dexie tasks/outbox)
                await clearDeviceAccountCache(parsed.id);
                clearRankCache(parsed.id);
                clearRankCache();
                clearCachedStreak(parsed.id);
              }
            }
          }
        } catch { }
      }

      if (session?.user) {
        seedAuthenticatedUser(session.user);
        setIsAuthenticated(true);
        try {
          localStorage.removeItem('study_io_selected_subject_guest');
          localStorage.removeItem('studypulse_selected_subject_id');
          if (event === 'SIGNED_IN') {
            (window as any).AndroidFullscreenBridge?.flushCookies?.();
          }
        } catch { }
        setIsLoading(false);
        void syncSupabaseProfile(supabase, session.user, {
          accessToken: session.access_token,
          isFreshSignIn: event === 'SIGNED_IN',
        });
        if (typeof window !== 'undefined' && event !== 'INITIAL_SESSION') {
          window.dispatchEvent(new CustomEvent('studypulse:auth-changed', { detail: { session } }));
        }
      } else if (event === 'SIGNED_OUT') {
        // User explicitly signed out
        setIsAuthenticated(false);
        setUser(INITIAL_USER);
        await clearDeviceAccountCache();
        clearRankCache();
        clearCachedStreak();
      } else {
        // Do NOT log the user out on transient TOKEN_REFRESHED / INITIAL_SESSION null events in mobile WebViews.
        const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
        const stillHasCachedSession = hasValidCachedSession();
        if (isOffline || stillHasCachedSession) {
          console.log('[Auth] Preserving session on non-signout auth event:', event);
          setIsLoading(false);
          return;
        }
        setIsAuthenticated(false);
        setUser(INITIAL_USER);
        await clearDeviceAccountCache();
        clearRankCache();
      }
      if (isSubscribed) {
        setIsLoading(false);
      }
    });

    const handleReconnectAuth = () => {
      supabase.auth.getSession().then(({ data: { session } }) => {
        if (session?.user) {
          seedAuthenticatedUser(session.user);
          setIsAuthenticated(true);
          syncSupabaseProfile(supabase, session.user, {
            accessToken: session.access_token,
          });
        }
      }).catch(() => { });
    };
    let lastServerVerifyAt = 0;
    const handleVisibilityVerify = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (isSigningOutRef.current || oauthInProgressRef.current) return;
      if (
        typeof window !== 'undefined' &&
        (window.location.pathname.startsWith('/auth/callback') ||
          window.location.search.includes('code=') ||
          window.location.hash.includes('access_token='))
      ) {
        return;
      }
      const now = Date.now();
      if (now - lastServerVerifyAt < 15000) return;
      lastServerVerifyAt = now;
      supabase.auth.getSession().then(async ({ data: { session } }) => {
        if (!isSubscribed || oauthInProgressRef.current) return;
        if (!session?.user) {
          if (hasValidCachedSession()) {
            const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
            if (!isSubscribed || oauthInProgressRef.current) return;
            if (refreshErr && isSessionInvalidError(refreshErr)) {
              await forceLocalSignOut(supabase);
              if (typeof window !== 'undefined' && window.location.pathname !== '/') {
                window.location.href = '/';
              }
            } else if (!refreshErr && !refreshed?.session?.user && hasValidCachedSession()) {
              await forceLocalSignOut(supabase);
              if (typeof window !== 'undefined' && window.location.pathname !== '/') {
                window.location.href = '/';
              }
            }
          }
          return;
        }
        const status = await verifySessionWithServer(supabase, session.user.id, session.access_token, false);
        if (!isSubscribed || oauthInProgressRef.current) return;
        if (status === 'invalid') {
          console.warn('[AuthContext] Account/session invalidated on server; signing out.');
          await forceLocalSignOut(supabase, session.user.id);
          if (typeof window !== 'undefined' && window.location.pathname !== '/') {
            window.location.href = '/';
          }
        }
      }).catch(() => { });
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('studyio:sync-pull-after-push', handleReconnectAuth);
      window.addEventListener('focus', handleVisibilityVerify);
      document.addEventListener('visibilitychange', handleVisibilityVerify);
    }

    return () => {
      isSubscribed = false;
      subscription.unsubscribe();
      if (typeof window !== 'undefined') {
        window.removeEventListener('studyio:sync-pull-after-push', handleReconnectAuth);
        window.removeEventListener('focus', handleVisibilityVerify);
        document.removeEventListener('visibilitychange', handleVisibilityVerify);
      }
    };
  }, [syncSupabaseProfile, seedAuthenticatedUser, forceLocalSignOut, verifySessionWithServer]);

  useEffect(() => {
    if (isAuthenticated && user?.id && !user.id.startsWith('guest')) {
      initPushNotifications(user.id);
    }
  }, [isAuthenticated, user?.id]);

  // Never allow a guest/placeholder Scholar account to remain signed in once auth settles
  useEffect(() => {
    if (oauthInProgressRef.current || syncProfileInFlightRef.current) return;
    if (!isLoading && isAuthenticated && !isRealUserAccount(user?.id)) {
      setIsAuthenticated(false);
      setUser(INITIAL_USER);
      try {
        localStorage.removeItem('studypulse_is_authenticated');
        localStorage.removeItem('studypulse_active_user');
        clearCachedUserState();
      } catch { }
    }
  }, [isLoading, isAuthenticated, user?.id]);

  const getStoredAccounts = (): Record<string, StoredAccount> => {
    try {
      const raw = localStorage.getItem('studyio_registered_accounts');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  };

  const saveStoredAccount = (acc: StoredAccount) => {
    try {
      const accounts = getStoredAccounts();
      accounts[acc.email.toLowerCase()] = acc;
      localStorage.setItem('studyio_registered_accounts', JSON.stringify(accounts));
    } catch {
      // ignore
    }
  };


  // Sign Up: Requires valid email, min 6 char password
  const signUpWithEmail = useCallback(async (email: string, pass: string, name?: string) => {
    setIsLoading(true);
    const normalizedEmail = email.toLowerCase().trim();

    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      setIsLoading(false);
      throw new Error('Please enter a valid email address.');
    }

    if (!pass || pass.length < 6) {
      setIsLoading(false);
      throw new Error('Password must be at least 6 characters long.');
    }

    const supabase = getSupabase();
    if (supabase) {
      try {
        const { data, error } = await supabase.auth.signUp({
          email: normalizedEmail,
          password: pass,
          options: {
            data: { display_name: name || normalizedEmail.split('@')[0] },
            emailRedirectTo: 'https://studyio-web.vercel.app/auth/callback',
          },
        });

        if (error) {
          setIsLoading(false);
          throw new Error(formatAuthError(error));
        }

        if (data?.user) {
          // Explicitly save name into profiles table
          try {
            await supabase.from('profiles').upsert({
              id: data.user.id,
              name: name?.trim() || normalizedEmail.split('@')[0],
              avatar_url: getDeterministicDefaultAvatar(name?.trim() || normalizedEmail.split('@')[0] || data.user.id),
            });
          } catch {
            // ignore
          }

          await syncSupabaseProfile(supabase, data.user, {
            accessToken: data.session?.access_token,
            isFreshSignIn: true,
          });
          setIsAuthenticated(true);
          try { localStorage.setItem('studypulse_is_authenticated', 'true'); } catch { }
          setIsLoading(false);
          return;
        }
      } catch (err: unknown) {
        setIsLoading(false);
        throw new Error(formatAuthError(err));
      }
    }

    // Local Accounts Storage Fallback
    const accounts = getStoredAccounts();
    if (accounts[normalizedEmail]) {
      setIsLoading(false);
      throw new Error('An account with this email already exists. Please sign in.');
    }

    const newAccount: StoredAccount = {
      id: `user-${Date.now()}`,
      email: normalizedEmail,
      password: pass,
      displayName: name?.trim() || normalizedEmail.split('@')[0],
      avatarUrl: '',
      createdAt: new Date().toISOString(),
    };
    saveStoredAccount(newAccount);

    const newProfile: UserProfile = {
      id: newAccount.id,
      email: newAccount.email,
      displayName: newAccount.displayName,
      avatarUrl: newAccount.avatarUrl,
      dailyGoalHours: 4.0,
      streakDays: 0,
      level: 1,
      totalStudySeconds: 0,
      total_focus_minutes: 0,
      totalFocusMinutes: 0,
      total_study_seconds: 0,
      status: 'resting',
      createdAt: newAccount.createdAt,
    };
    saveUser(newProfile);
    setIsAuthenticated(true);
    try { localStorage.setItem('studypulse_is_authenticated', 'true'); } catch { }
    setIsLoading(false);
  }, [syncSupabaseProfile, saveUser]);

  // Sign In: Validates password and email
  const signInWithEmail = useCallback(async (email: string, pass: string) => {
    setIsLoading(true);
    const normalizedEmail = email.toLowerCase().trim();

    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      setIsLoading(false);
      throw new Error('Please enter a valid email address.');
    }

    if (!pass) {
      setIsLoading(false);
      throw new Error('Please enter your password.');
    }

    const supabase = getSupabase();
    if (supabase) {
      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password: pass,
        });

        if (error) {
          setIsLoading(false);
          throw new Error('Invalid email or password. Please try again.');
        }

        if (data?.user) {
          if (user?.id && isRealUserAccount(user.id) && user.id !== data.user.id) {
            await clearDeviceAccountCache(user.id);
            clearRankCache(user.id);
            clearCachedStreak(user.id);
          }
          await syncSupabaseProfile(supabase, data.user, {
            accessToken: data.session?.access_token,
            isFreshSignIn: true,
          });
          setIsAuthenticated(true);
          try { localStorage.setItem('studypulse_is_authenticated', 'true'); } catch { }
          setIsLoading(false);
          return;
        }
      } catch (err: unknown) {
        setIsLoading(false);
        const message = err instanceof Error ? err.message : 'Invalid credentials';
        throw new Error(message);
      }
    }

    // Local Accounts Verification Fallback
    const accounts = getStoredAccounts();
    const existing = accounts[normalizedEmail];

    if (!existing) {
      setIsLoading(false);
      throw new Error('No account found with this email. Please click "Create one" to sign up.');
    }

    if (existing.password !== pass) {
      setIsLoading(false);
      throw new Error('Incorrect password. Please verify your password and try again.');
    }

    setUser(prev => {
      const updatedProfile: UserProfile = {
        ...prev,
        id: existing.id,
        email: existing.email,
        displayName: existing.displayName,
        avatarUrl: existing.avatarUrl,
        status: 'resting',
      };
      try { localStorage.setItem('studypulse_active_user', JSON.stringify(updatedProfile)); } catch { }
      return updatedProfile;
    });
    setIsAuthenticated(true);
    try { localStorage.setItem('studypulse_is_authenticated', 'true'); } catch { }
    setIsLoading(false);
  }, [syncSupabaseProfile]);

  const loginWithEmail = useCallback(async (email: string, pass: string, name?: string) => {
    if (name) {
      await signUpWithEmail(email, pass, name);
    } else {
      await signInWithEmail(email, pass);
    }
  }, [signUpWithEmail, signInWithEmail]);

  const loginWithGoogle = useCallback(async () => {
    setIsLoading(true);
    const supabase = getSupabase();
    if (supabase) {
      try {
        const bridge = (window as any).AndroidFullscreenBridge;
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo:
              typeof window !== 'undefined' &&
              (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
                ? `${window.location.origin}/auth/callback`
                : 'https://studyio-web.vercel.app/auth/callback',
            queryParams: {
              prompt: 'select_account',
            },
            skipBrowserRedirect: Boolean(bridge?.flushCookies),
          },
        });
        if (error) throw error;
        if (data?.url && bridge?.flushCookies) {
          try { bridge.flushCookies(); } catch { }
          setTimeout(() => { window.location.assign(data.url); }, 80);
        }
        return;
      } catch (err) {
        setIsLoading(false);
        throw err;
      }
    }

    // Local development fallback
    setUser(prev => {
      const googleProfile: UserProfile = {
        ...prev,
        id: 'google-user-' + Math.floor(Math.random() * 10000),
        email: 'user.google@gmail.com',
        displayName: 'Google Scholar',
        avatarUrl: '',
      };
      try { localStorage.setItem('studypulse_active_user', JSON.stringify(googleProfile)); } catch { }
      return googleProfile;
    });
    setIsAuthenticated(true);
    try { localStorage.setItem('studypulse_is_authenticated', 'true'); } catch { }
    setIsLoading(false);
  }, []);

  const updateProfile = useCallback((updates: Partial<UserProfile>, options?: { skipRemoteWrite?: boolean }) => {
    setUser(prev => {
      // Guard against unnecessary state updates & render loops
      let hasChanges = false;
      for (const [key, val] of Object.entries(updates)) {
        if ((prev as any)[key] !== val) {
          hasChanges = true;
          break;
        }
      }
      if (!hasChanges) return prev;

      const updated: UserProfile = {
        ...prev,
        ...updates,
      };

      if (updates.avatarUrl !== undefined) {
        updated.avatarUrl = resolveAppAvatar(updates.avatarUrl, prev.username || prev.displayName || prev.id);
      }

      // Level and lifetime XP are strictly monotonic — never allow stale clients/fallbacks to downgrade them
      const calculatedIncomingLevel = updates.lifetime_xp !== undefined || updates.xp !== undefined
        ? getLevelFromLifetimeXP(Number(updates.lifetime_xp ?? updates.xp ?? 0))
        : 1;
      const safeLevel = Math.max(
        Number(prev.level || 1),
        Number(updates.level ?? 1),
        calculatedIncomingLevel
      );
      updated.level = safeLevel;

      if (updates.lifetime_xp !== undefined || updates.lifetimeXp !== undefined || updates.xp !== undefined) {
        const incomingXp = Number(updates.lifetime_xp ?? updates.lifetimeXp ?? updates.xp ?? 0);
        const safeXp = Math.max(Number(prev.lifetime_xp ?? 0), Number(prev.xp ?? 0), incomingXp);
        updated.lifetime_xp = safeXp;
        updated.lifetimeXp = safeXp;
        updated.xp = safeXp;
      }
      updated.levelTitle = updates.levelTitle || getScholarTitle(updated.level);

      updated.user_metadata = {
        ...(prev.user_metadata || {}),
        ...(updates.user_metadata || {}),
        level: updated.level,
        levelTitle: updated.levelTitle || (prev.user_metadata as any)?.levelTitle,
      };

      try {
        localStorage.setItem('studypulse_active_user', JSON.stringify(updated));
        saveCachedUserState({
          profile: updated,
          streakCount: updated.streakDays,
          rankBadge: getRankTier(updated.seasonRp || 0).badge,
          rankTitle: updated.rank_title || getRankTier(updated.seasonRp || 0).name.toUpperCase(),
          rp: updated.seasonRp,
        });
      } catch { }

      // Only send valid columns in the update payload to Supabase matching verified schema:
      // profiles: id, username, avatar_url, xp (integer), lifetime_xp (integer), level (integer)
      const supabase = getSupabase();
      if (!options?.skipRemoteWrite && supabase && prev.id && !prev.id.startsWith('user-scholar') && !prev.id.startsWith('guest')) {
        const payload: Record<string, any> = {};

        if (updates.name !== undefined && updates.name !== prev.name) {
          payload.name = String(updates.name).trim();
        }
        if (updates.is_onboarded !== undefined && updates.is_onboarded !== prev.is_onboarded) {
          payload.is_onboarded = Boolean(updates.is_onboarded);
        }
        if (updates.onboarding_done !== undefined && updates.onboarding_done !== prev.onboarding_done) {
          payload.onboarding_done = Boolean(updates.onboarding_done);
        }
        if (updates.username !== undefined && updates.username !== prev.username) {
          payload.username = updates.username.trim().toLowerCase();
        }
        if (updates.avatarUrl !== undefined && updates.avatarUrl !== prev.avatarUrl) {
          payload.avatar_url = resolveAppAvatar(updates.avatarUrl, prev.username || prev.displayName || prev.id);
        }
        if (updates.level !== undefined && Number(updates.level) !== Number(prev.level)) {
          payload.level = Math.round(Number(updates.level));
        }
        if (updates.lifetime_xp !== undefined || updates.lifetimeXp !== undefined) {
          const lXp = updates.lifetime_xp ?? updates.lifetimeXp;
          payload.lifetime_xp = Math.round(Number(lXp));
        }
        if (updates.xp !== undefined) {
          payload.xp = Math.round(Number(updates.xp));
        } else if (payload.lifetime_xp !== undefined) {
          // Strictly keep xp aligned with lifetime_xp as integer
          payload.xp = payload.lifetime_xp;
        }
        if (updates.dailyGoalHours !== undefined) {
          payload.daily_goal_minutes = Math.round(Number(updates.dailyGoalHours) * 60);
        }
        if (updates.streakDays !== undefined || (updates as any).streak_days !== undefined) {
          const s = Math.max(0, Math.round(Number(updates.streakDays ?? (updates as any).streak_days)));
          payload.streak_days = s;
          setCachedStreak(s);
        }
        if (updates.streak_restored_dates !== undefined) {
          setStoredRestoredStreakDates(updates.streak_restored_dates, user.id);
          payload.streak_restored_dates = updates.streak_restored_dates;
        }
        if (updates.seasonRp !== undefined || updates.rp !== undefined) {
          payload.season_rp = Math.round(Number(updates.seasonRp ?? updates.rp));
        }
        if (updates.season_base_rp !== undefined || (updates as any).carryover_rp !== undefined) {
          payload.season_base_rp = Math.round(Number(updates.season_base_rp ?? (updates as any).carryover_rp));
        }
        if (updates.rank_title !== undefined) {
          payload.rank_title = updates.rank_title;
        }
        if ((updates as any).current_rank !== undefined || updates.rank_title !== undefined) {
          payload.current_rank = (updates as any).current_rank || updates.rank_title;
        }
        if ((updates as any).rank_badge !== undefined) {
          payload.rank_badge = (updates as any).rank_badge;
        }
        if ((updates as any).last_season_rank !== undefined) {
          payload.last_season_rank = (updates as any).last_season_rank;
        }
        if ((updates as any).last_reset_month !== undefined) {
          payload.last_reset_month = (updates as any).last_reset_month;
        }
        if (updates.study_mode !== undefined || (updates as any).studyMode !== undefined) {
          payload.study_mode = updates.study_mode ?? (updates as any).studyMode;
        }

        if (Object.keys(payload).length > 0) {
          supabase
            .from('profiles')
            .update(payload)
            .eq('id', prev.id)
            .then(({ error }) => {
              const isMissingColumn = Boolean(
                error &&
                  (error.code === '42703' ||
                    error.code === 'PGRST204' ||
                    /Could not find the '.*' column/i.test(error.message || ''))
              );
              if (isMissingColumn && 'onboarding_done' in payload) {
                const { onboarding_done: _o, ...rest } = payload;
                if (Object.keys(rest).length > 0) {
                  supabase.from('profiles').update(rest).eq('id', prev.id).then(() => { });
                }
              } else if (error) {
                console.warn('[AuthContext] Profile update error:', error);
              }
            });
        }
        if (updates.onboarding_done !== undefined && updates.onboarding_done !== prev.onboarding_done) {
          supabase.auth.updateUser({
            data: { onboarding_done: Boolean(updates.onboarding_done) },
          }).catch(() => { });
        }
      }

      return updated;
    });
  }, []);

  const logout = useCallback(async () => {
    // Prevent logging out if Ultra Strict Mode is enabled, timer is actively running, or device is offline
    if (typeof window !== 'undefined') {
      const isUltra = isStrictModeSupported() && localStorage.getItem('studyio_ultra_strict_enabled') === 'true';
      const isTimerActive =
        localStorage.getItem('timer-is-active') === 'true' ||
        localStorage.getItem('studyio_timer_seconds') !== null;
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (isUltra || isTimerActive || isOffline) {
        console.warn('[AuthContext] Sign out blocked: Ultra Strict Mode, focus timer, or offline mode is active.');
        return;
      }
    }

    if (isSigningOutRef.current) return;
    isSigningOutRef.current = true;
    setIsSigningOut(true);

    const startedAt = Date.now();
    const closingUserId = user?.id;

    const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | null> =>
      Promise.race([p, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]).catch(() => null);

    try {
      await withTimeout(clearPushTokenOnLogout(closingUserId), 1500);

      const supabase = getSupabase();
      if (supabase) {
        await withTimeout(supabase.auth.signOut(), 2500);
        await withTimeout(supabase.auth.signOut({ scope: 'local' }), 1000);
      }

      await clearDeviceAccountCache(closingUserId);
      clearCachedStreak(closingUserId);
      clearCachedStreak();
      clearRankCache(closingUserId);
      clearRankCache();

      setUser(INITIAL_USER);
      setIsAuthenticated(false);

      if (typeof window !== 'undefined') {
        try {
          (window as any).AndroidFullscreenBridge?.flushCookies?.();
        } catch { }

        // Ensure the "Signing out..." notification stays visible long enough for user confirmation
        const elapsed = Date.now() - startedAt;
        if (elapsed < 900) {
          await new Promise((resolve) => setTimeout(resolve, 900 - elapsed));
        }

        if (window.location.pathname === '/') {
          window.location.reload();
        } else {
          window.location.href = '/';
        }
      }
    } catch (err) {
      console.warn('[AuthContext] Sign out cleanup error:', err);
      isSigningOutRef.current = false;
      setIsSigningOut(false);
    }
  }, [user?.id]);

  const resetAllData = useCallback(async () => {
    // Block reset if Ultra Strict Mode is enabled or timer is actively running
    if (typeof window !== 'undefined') {
      const isUltra = isStrictModeSupported() && localStorage.getItem('studyio_ultra_strict_enabled') === 'true';
      const isTimerActive =
        localStorage.getItem('timer-is-active') === 'true' ||
        localStorage.getItem('studyio_timer_seconds') !== null;
      if (isUltra || isTimerActive) {
        console.warn('[AuthContext] Reset data blocked: Ultra Strict Mode or focus timer is active.');
        return;
      }
    }

    const supabase = getSupabase();
    setUser(prev => {
      if (supabase && prev.id) {
        try {
          supabase.from('study_sessions').delete().eq('user_id', prev.id).then();
          supabase.from('todos').delete().eq('user_id', prev.id).then();
        } catch {
          // ignore
        }
      }
      return INITIAL_USER;
    });

    try {
      localStorage.removeItem('studypulse_active_user');
      localStorage.removeItem('studypulse_is_authenticated');
      localStorage.removeItem('studypulse_sessions');
      localStorage.removeItem('studypulse_todos');
      localStorage.removeItem('studypulse_subjects');
      localStorage.removeItem('studyio_registered_accounts');
    } catch {
      // ignore
    }
    setUser(INITIAL_USER);
    setIsAuthenticated(false);
    clearCachedUserState(user?.id);
    clearCachedStreak(user?.id);
    clearRankCache();
    clearPushTokenOnLogout(user?.id);
  }, [saveUser]);

  const resetFocusData = useCallback(async () => {
    if (typeof window !== 'undefined') {
      const isUltra = isStrictModeSupported() && localStorage.getItem('studyio_ultra_strict_enabled') === 'true';
      const isTimerActive =
        localStorage.getItem('timer-is-active') === 'true' ||
        localStorage.getItem('studyio_timer_seconds') !== null;
      if (isUltra || isTimerActive) {
        alert('Cannot delete account while in Ultra Strict Mode or while focus timer is active.');
        return;
      }
    }

    const supabase = getSupabase();

    try {
      let accessToken = '';
      if (supabase) {
        const { data: { session } } = await supabase.auth.getSession();
        accessToken = session?.access_token || '';
      }

      if (user.id && !user.id.startsWith('guest') && !user.id.startsWith('user-scholar')) {
        // 1. Delete ALL account data on the server first (preserving Pro subscription if active)
        const res = await fetch('/api/profile/reset-focus-data', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify({ confirmation: "I know what I'm doing" }),
        });

        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload?.error || 'Failed to delete account data');
        }

        // 2. Wipe auth user_metadata on the client session as well
        if (supabase) {
          await supabase.auth.updateUser({
            data: {
              is_onboarded: false,
              onboarding_done: false,
              study_mode: null,
              intro_completed_at: null,
              level: 1,
              xp: 0,
              lifetime_xp: 0,
              levelTitle: 'Novice Scholar',
            },
          }).catch(() => {});

          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
        }
      }

      // 3. Wipe ALL device storage, phone Preferences, IndexedDB, CacheStorage, and cookies
      // strictly AFTER server deletion so no mounted UI effect can re-persist old state.
      await clearDeviceAccountCache(user?.id);
      clearRankCache(user?.id);
      clearRankCache();
      clearCachedStreak(user?.id);
      clearPushTokenOnLogout(user?.id);
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {}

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

      window.location.replace('/');
    } catch (err: any) {
      console.error('Account reset failed:', err);
      throw err;
    }
  }, [user]);

  const deleteAccount = useCallback(async () => {
    // Block account deletion if Ultra Strict Mode is enabled or timer is actively running
    if (typeof window !== 'undefined') {
      const isUltra = isStrictModeSupported() && localStorage.getItem('studyio_ultra_strict_enabled') === 'true';
      const isTimerActive =
        localStorage.getItem('timer-is-active') === 'true' ||
        localStorage.getItem('studyio_timer_seconds') !== null;
      if (isUltra || isTimerActive) {
        alert('Cannot delete account while in Ultra Strict Mode or while focus timer is active.');
        return;
      }
    }

    setIsLoading(true);
    const supabase = getSupabase();

    try {
      if (supabase && user.id && !user.id.startsWith('guest') && !user.id.startsWith('user-scholar')) {
        // 1. Call the Postgres RPC function to purge auth.users and all cascading tables
        const { error } = await supabase.rpc('delete_user');
        if (error) throw error;

        // 2. Sign out the local session completely
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      }

      // 3. Clear all local application state, IndexedDB, and cached auth tokens
      await clearDeviceAccountCache(user?.id);
      clearRankCache(user?.id);
      clearRankCache();
      clearCachedStreak(user?.id);
      clearCachedUserState(user?.id);
      clearCachedUserState();
      clearPushTokenOnLogout(user?.id);
      localStorage.clear();
      sessionStorage.clear();

      setUser(INITIAL_USER);
      setIsAuthenticated(false);
      setIsLoading(false);

      // 4. Redirect cleanly to login or landing page
      window.location.href = '/';
    } catch (err: any) {
      console.error("Account deletion failed:", err);
      alert(err.message || "Failed to completely delete account. Please try again.");
      setIsLoading(false);
    }
  }, [saveUser, user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated,
        isLoading,
        isSigningOut,
        signInWithEmail,
        signUpWithEmail,
        loginWithEmail,
        loginWithGoogle,
        updateProfile,
        refetchProfile: refetchUserProfile,
        logout,
        resetAllData,
        resetFocusData,
        deleteAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

export function formatAuthError(err: unknown): string {
  if (!err) return 'Authentication failed. Please try again.';
  const raw = err instanceof Error ? err.message : String(err);
  const msg = raw.toLowerCase();

  if (msg.includes('invalid login credentials') || msg.includes('invalid_grant') || msg.includes('invalid credentials')) {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (msg.includes('user already registered') || msg.includes('already been registered') || msg.includes('already exists')) {
    return 'An account with this email already exists. Please switch to Sign In.';
  }
  if (msg.includes('password should be at least') || msg.includes('weak_password')) {
    return 'Password must be at least 6 characters long.';
  }
  if (msg.includes('email rate limit exceeded') || msg.includes('rate limit')) {
    return 'Too many attempts. Please wait a few moments and try again.';
  }
  if (msg.includes('unable to validate email address') || msg.includes('valid email')) {
    return 'Please enter a valid email address.';
  }
  if (msg.includes('signup is disabled') || msg.includes('signups not allowed')) {
    return 'New account registrations are temporarily restricted.';
  }
  if (msg.includes('network') || msg.includes('failed to fetch')) {
    return 'Unable to reach authentication server. Please check your connection.';
  }
  return raw || 'Authentication encountered an error. Please try again.';
}


