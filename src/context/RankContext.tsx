'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from 'react';
import { useAuth } from './AuthContext';
import { useStudy } from './StudyContext';
import {
  getRankTier,
  getNextTier,
  RankTier,
  HARD_RESET_CAP_RP,
  calculateSeasonRp,
  isWrenAccount,
  resolveAccountSeasonCarryover,
} from '@/lib/ranks';
import { getSupabase } from '@/lib/supabase';
import { LeaderboardEntry } from '@/types';
import { useDevRankPreview } from '@/lib/devRankPreview';
import { getCachedUserState, saveCachedUserState, isRealUserAccount } from '@/lib/userCache';
import { getLevelFromLifetimeXP } from '@/lib/gamification';
import { queryStudySessionsWithCreditedFallback } from '@/lib/studySessionQuery';
import { calculateNonOverlappingSecondsInRange } from '@/lib/nonOverlappingTime';
import { db } from '@/lib/db';

function getUtcMonthKey(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export interface UserRankState {
  seasonRp: number;
  tier: RankTier;
  rankTitle: string;
  badge: string;
  badgeUrl: string;
  focusMinutes: number;
  thisMonthSeconds: number;
  nextTier: RankTier | null;
  progressPercent: number;
}

interface RankContextType {
  userRank: UserRankState;
  leaderboard: LeaderboardEntry[];
  currentUserEntry: LeaderboardEntry | null;
  timeframe: 'today' | 'week' | 'month' | 'all';
  setTimeframe: (tf: 'today' | 'week' | 'month' | 'all') => void;
  isLoading: boolean;
  isFetching: boolean;
  refetchRank: () => Promise<void>;
  refetchLeaderboard: () => Promise<void>;
  lastUpdated: number | null;
  isOffline: boolean;
}

const RankContext = createContext<RankContextType | undefined>(undefined);

// In-memory cache per user id to prevent cross-account pollution
const rankCacheByUserId: Record<
  string,
  {
    entries: LeaderboardEntry[];
    currentUserEntry: LeaderboardEntry | null;
    timestamp: number;
    timeframe: string;
  }
> = {};

export function clearRankCache(userId?: string) {
  if (userId) {
    delete rankCacheByUserId[userId];
  } else {
    for (const k of Object.keys(rankCacheByUserId)) {
      delete rankCacheByUserId[k];
    }
  }
}

export function RankProvider({ children }: { children: React.ReactNode }) {
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { isStudying } = useStudy();
  const { previewRp, isPreviewActive } = useDevRankPreview();

  const [timeframe, setTimeframe] = useState<'today' | 'week' | 'month' | 'all'>('month');
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [lastUpdated, setLastUpdated] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const snap = localStorage.getItem('studyio_rank_last_updated');
      return snap ? Number(snap) : null;
    } catch {
      return null;
    }
  });
  const [isOffline, setIsOffline] = useState<boolean>(() => {
    if (typeof navigator !== 'undefined') return !navigator.onLine;
    return false;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Dexie Stale-While-Revalidate initial load
  useEffect(() => {
    if (typeof window !== 'undefined' && db && db.leaderboard) {
      db.leaderboard.get(timeframe).then((snap) => {
        if (snap && Array.isArray(snap.data) && snap.data.length > 0) {
          setLeaderboard((prev) => (prev.length === 0 ? snap.data : prev));
          setLastUpdated((prev) => prev || snap.updated_at);
        }
      }).catch(() => {});
    }
  }, [timeframe]);
  const [currentUserEntry, setCurrentUserEntry] = useState<LeaderboardEntry | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const uid = user?.id;
      if (uid && !uid.startsWith('user-scholar') && uid !== 'guest') {
        const stored = localStorage.getItem(`studyio_cached_user_entry_${uid}`);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed && typeof parsed === 'object' && parsed.season_rp) {
            return parsed as LeaderboardEntry;
          }
        }
      }
      const cachedState = getCachedUserState(uid);
      const isUidMatch = Boolean(uid && cachedState && (cachedState.userId === uid || cachedState.profile?.id === uid));
      const rp = Number((isUidMatch ? cachedState?.rp : 0) || user?.seasonRp || (user as any)?.season_rp || 0);
      if (rp > 0) {
        const tier = getRankTier(rp);
        return {
          user_id: uid || (isUidMatch ? cachedState?.profile?.id : undefined) || 'me',
          name: (isUidMatch ? cachedState?.profile?.displayName : undefined) || user?.displayName || 'Scholar',
          display_name: (isUidMatch ? cachedState?.profile?.displayName : undefined) || user?.displayName || null,
          username: (isUidMatch ? cachedState?.profile?.username : undefined) || user?.username || null,
          avatar_url: (isUidMatch ? cachedState?.profile?.avatarUrl : undefined) || user?.avatarUrl || null,
          level: Number((isUidMatch ? cachedState?.profile?.level : undefined) ?? user?.level ?? 1),
          lifetime_xp: Number((isUidMatch ? (cachedState?.profile?.lifetime_xp ?? cachedState?.profile?.xp) : undefined) ?? user?.lifetime_xp ?? user?.xp ?? 0),
          rank_title: (isUidMatch ? cachedState?.rankTitle : undefined) || tier.name,
          tier: tier.tier,
          division: tier.division,
          badge: tier.badge,
          badge_url: tier.imagePath,
          season_rp: rp,
          this_month_seconds: rp * 36,
          total_seconds: rp * 36,
          focus_minutes: Math.floor(rp * 0.6),
          is_current_user: true,
        };
      }
    } catch {}
    return null;
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isFetching, setIsFetching] = useState<boolean>(false);

  const prevUserIdRef = useRef<string | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const pendingRefetchRef = useRef<boolean>(false);
  const latestUserIdRef = useRef<string | undefined>(user?.id);
  latestUserIdRef.current = user?.id;
  const fetchRankDataRef = useRef<() => Promise<void>>(async () => {});

  const [prevRankUserId, setPrevRankUserId] = useState<string | null>(user?.id || null);
  if (user?.id !== prevRankUserId) {
    setPrevRankUserId(user?.id || null);
    if (prevRankUserId) {
      clearRankCache(prevRankUserId);
    }
    clearRankCache();
    setLeaderboard([]);
    let newEntry: LeaderboardEntry | null = null;
    if (user?.id && !user.id.startsWith('user-scholar') && user.id !== 'guest') {
      try {
        const stored = localStorage.getItem(`studyio_cached_user_entry_${user.id}`);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed && parsed.season_rp && (!parsed._month || parsed._month === getUtcMonthKey())) {
            newEntry = parsed;
          }
        }
      } catch {}
    }
    setCurrentUserEntry(newEntry);
  }

  // Clear cache on login / logout or user switch
  useEffect(() => {
    const currentId = user?.id || null;
    if (prevUserIdRef.current && prevUserIdRef.current !== currentId) {
      clearRankCache(prevUserIdRef.current);
      clearRankCache();
      setLeaderboard([]);
      let newEntry: LeaderboardEntry | null = null;
      if (currentId && !currentId.startsWith('user-scholar') && currentId !== 'guest') {
        try {
          const stored = localStorage.getItem(`studyio_cached_user_entry_${currentId}`);
          if (stored) {
            const parsed = JSON.parse(stored);
            if (parsed && parsed.season_rp) {
              newEntry = parsed;
            }
          }
        } catch {}
      }
      setCurrentUserEntry(newEntry);
    }
    prevUserIdRef.current = currentId;
  }, [user?.id]);

  const fetchRankData = useCallback(async () => {
    if (inFlightRef.current) {
      pendingRefetchRef.current = true;
      return;
    }
    const requestedUserId = user?.id;
    inFlightRef.current = true;
    pendingRefetchRef.current = false;
    setIsFetching(true);

    try {
      let apiSucceeded = false;

      try {
        const supabase = getSupabase();
        let headers: Record<string, string> = {};
        if (supabase) {
          try {
            const { data } = await supabase.auth.getSession();
            if (data?.session?.access_token) {
              headers['Authorization'] = `Bearer ${data.session.access_token}`;
            }
          } catch {}
        }

        const url = `/api/leaderboard?timeframe=${timeframe}&limit=30&offset=0${requestedUserId ? `&userId=${encodeURIComponent(requestedUserId)}` : ''}`;
        const res = await fetch(url, {
          cache: 'no-store',
          headers,
        });

        if (res.ok) {
          const data = await res.json();
          if (data.success && Array.isArray(data.entries)) {
            apiSucceeded = true;
            // Ignore stale currentUserEntry assignment if user switched while request was in flight
            if (latestUserIdRef.current === requestedUserId) {
              setLeaderboard(data.entries);
              const nowTs = Date.now();
              setLastUpdated(nowTs);
              try {
                localStorage.setItem('studyio_rank_last_updated', String(nowTs));
              } catch {}
              if (typeof window !== 'undefined' && db && db.leaderboard) {
                db.leaderboard.put({
                  id: timeframe,
                  season_id: 'current',
                  data: data.entries,
                  updated_at: nowTs,
                }).catch(() => {});
              }

              let myEntry: LeaderboardEntry | null = data.currentUserEntry || null;
              if (!myEntry && requestedUserId) {
                myEntry = data.entries.find((e: LeaderboardEntry) => e.user_id === requestedUserId || (user?.username && e.username === user.username)) || null;
              }
              if (myEntry) {
                myEntry.is_current_user = true;
              }
              setCurrentUserEntry(myEntry);

              if (requestedUserId) {
                rankCacheByUserId[requestedUserId] = {
                  entries: data.entries,
                  currentUserEntry: myEntry,
                  timestamp: Date.now(),
                  timeframe,
                };
                if (myEntry) {
                  try {
                    localStorage.setItem(
                      `studyio_cached_user_entry_${requestedUserId}`,
                      JSON.stringify({ ...myEntry, _month: getUtcMonthKey() })
                    );
                    saveCachedUserState({
                      userId: requestedUserId,
                      rp: myEntry.season_rp,
                      rankBadge: myEntry.badge,
                      rankTitle: myEntry.rank_title,
                    });
                  } catch {}
                }
              }
            }
          }
        }
      } catch (err) {
        console.warn('[RankContext] API route error, attempting fallback:', err);
      }

      if (!apiSucceeded) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            const now = new Date();
            const monthStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0);
            const monthEndMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0);
            const monthStartISO = new Date(monthStartMs).toISOString();
            const monthEndISO = new Date(monthEndMs - 1).toISOString();
            const currentMonthStr = getUtcMonthKey();

            const [
              { data: profiles },
              { data: monthSessions },
            ] = await Promise.all([
              supabase
                .from('profiles')
                .select('id, username, name, avatar_url, level, lifetime_xp, season_base_rp, season_rp, last_reset_month, current_rank, rank_title, rank_badge'),
              queryStudySessionsWithCreditedFallback(
                (cols) =>
                  supabase
                    .from('study_sessions')
                    .select(cols)
                    .gte('started_at', monthStartISO)
                    .lte('started_at', monthEndISO),
                'user_id, credited_seconds, duration_seconds, started_at, ended_at',
                'user_id, duration_seconds, started_at, ended_at'
              ),
            ]);

            const monthSecsByUser: Record<string, number> = {};
            if (Array.isArray(monthSessions)) {
              const byUser = new Map<string, any[]>();
              for (const s of monthSessions) {
                if (!s?.user_id) continue;
                const arr = byUser.get(s.user_id) || [];
                arr.push(s);
                byUser.set(s.user_id, arr);
              }
              for (const [uid, list] of byUser.entries()) {
                monthSecsByUser[uid] = calculateNonOverlappingSecondsInRange(list, monthStartMs, monthEndMs);
              }
            }

            if (Array.isArray(profiles) && profiles.length > 0) {
              const mapped: LeaderboardEntry[] = profiles.map((p) => {
                const isMe = Boolean(user?.id && p.id === user.id);
                const mSec = monthSecsByUser[p.id] || 0;
                const carryoverRp = resolveAccountSeasonCarryover(p, Number(p.season_base_rp || 0));
                const computedSeasonRp = calculateSeasonRp(carryoverRp, mSec);
                const seasonRp =
                  p.last_reset_month === currentMonthStr
                    ? Math.max(computedSeasonRp, Number(p.season_rp || 0))
                    : computedSeasonRp;
                const tierObj = getRankTier(seasonRp);

                return {
                  user_id: p.id,
                  name: p.name || p.username || 'Scholar',
                  display_name: p.name || p.username || null,
                  username: p.username || null,
                  avatar_url: p.avatar_url || null,
                  level: Math.max(Number(p.level || 1), getLevelFromLifetimeXP(Number(p.lifetime_xp || 0))),
                  lifetime_xp: Number(p.lifetime_xp || 0),
                  rank_title: tierObj.name,
                  tier: tierObj.tier,
                  division: tierObj.division,
                  badge: tierObj.badge,
                  badge_url: tierObj.imagePath,
                  season_rp: seasonRp,
                  this_month_seconds: mSec,
                  total_seconds: mSec,
                  focus_minutes: Math.floor(mSec / 60),
                  is_current_user: isMe,
                };
              });

              mapped.sort((a, b) => (b.total_seconds || 0) - (a.total_seconds || 0));
              mapped.forEach((e, i) => {
                e.rank = i + 1;
              });
              setLeaderboard(mapped);
              const myFbEntry = mapped.find((e) => e.is_current_user) || null;
              setCurrentUserEntry(myFbEntry);
              if (myFbEntry && user?.id) {
                try {
                  localStorage.setItem(
                    `studyio_cached_user_entry_${user.id}`,
                    JSON.stringify({ ...myFbEntry, _month: currentMonthStr })
                  );
                  saveCachedUserState({
                    userId: user.id,
                    rp: myFbEntry.season_rp,
                    rankBadge: myFbEntry.badge,
                    rankTitle: myFbEntry.rank_title,
                  });
                } catch {}
              }
            }
          }
        } catch (fbErr) {
          console.warn('[RankContext] Supabase fallback error:', fbErr);
        }
      }
    } finally {
      setIsLoading(false);
      setIsFetching(false);
      inFlightRef.current = false;
      if (pendingRefetchRef.current) {
        pendingRefetchRef.current = false;
        void fetchRankDataRef.current();
      }
    }
  }, [timeframe, user?.id]);

  fetchRankDataRef.current = fetchRankData;

  // Defer leaderboard fetch slightly on cold startup when authenticated so critical Timer/Auth chunks settle first;
  // skip fetching entirely on logged-out landing/login views.
  const hasPerformedInitialFetchRef = useRef(false);
  useEffect(() => {
    if (authLoading || !isAuthenticated || !isRealUserAccount(user?.id)) {
      setIsLoading(false);
      return;
    }

    if (!hasPerformedInitialFetchRef.current) {
      hasPerformedInitialFetchRef.current = true;
      const timer = setTimeout(() => {
        fetchRankData();
      }, 350);
      return () => clearTimeout(timer);
    }

    fetchRankData();
  }, [fetchRankData, authLoading, isAuthenticated, user?.id]);

  // Live updates: Listen to session saved events
  useEffect(() => {
    const handleSessionSaved = () => {
      fetchRankData();
    };

    window.addEventListener('studypulse:session-saved', handleSessionSaved);
    window.addEventListener('studyio:session-saved', handleSessionSaved);
    window.addEventListener('studyio:sync-pull-after-push', handleSessionSaved);

    return () => {
      window.removeEventListener('studypulse:session-saved', handleSessionSaved);
      window.removeEventListener('studyio:session-saved', handleSessionSaved);
      window.removeEventListener('studyio:sync-pull-after-push', handleSessionSaved);
    };
  }, [fetchRankData]);


  // Calculate live userRank strictly from currentUserEntry or single source of truth getRankTier
  const userRank: UserRankState = useMemo(() => {
    if (isPreviewActive && previewRp !== null) {
      const tier = getRankTier(previewRp);
      const nextTier = getNextTier(tier.name);
      let progress = 100;
      if (nextTier) {
        progress = Math.min(100, Math.max(0, Math.round(((previewRp - tier.minRp) / (nextTier.minRp - tier.minRp)) * 100)));
      }
      return {
        seasonRp: previewRp,
        tier,
        rankTitle: tier.name,
        badge: tier.badge,
        badgeUrl: tier.imagePath,
        focusMinutes: Math.floor(previewRp * 0.36),
        thisMonthSeconds: previewRp * 36,
        nextTier,
        progressPercent: progress,
      };
    }

    // Resolve authoritative live season RP from user state and leaderboard entry
    // Prioritize verified server leaderboard entry when available; fallback to verified user state baseline
    const isEntryValid = Boolean(
      currentUserEntry &&
      user?.id &&
      (currentUserEntry.user_id === user.id || (user.username && currentUserEntry.username === user.username))
    );
    const entrySeasonRp = isEntryValid ? Number(currentUserEntry?.season_rp || 0) : 0;
    const userSeasonRp = Number(user?.seasonRp ?? (user as any)?.season_rp ?? user?.rp ?? 0);
    const userBaseRp = resolveAccountSeasonCarryover(user, Number(user?.season_base_rp ?? user?.carryover_rp ?? 0));
    const cachedStateRp = Number(getCachedUserState(user?.id)?.rp || 0);
    const authoritativeRp = Math.max(entrySeasonRp, userSeasonRp, userBaseRp, cachedStateRp);

    const tier = getRankTier(authoritativeRp);
    const nextTier = getNextTier(tier.name);
    let progress = 100;
    if (nextTier) {
      progress = Math.min(100, Math.max(0, Math.round(((authoritativeRp - tier.minRp) / (nextTier.minRp - tier.minRp)) * 100)));
    }

    const focusMinutes = (isEntryValid ? currentUserEntry?.focus_minutes : undefined) ?? (user?.totalFocusMinutes || 0);
    const thisMonthSeconds = (isEntryValid ? (currentUserEntry?.this_month_seconds ?? currentUserEntry?.total_seconds) : undefined) || 0;

    return {
      seasonRp: authoritativeRp,
      tier,
      rankTitle: tier.name,
      badge: tier.badge,
      badgeUrl: tier.imagePath,
      focusMinutes,
      thisMonthSeconds,
      nextTier,
      progressPercent: progress,
    };
  }, [isPreviewActive, previewRp, currentUserEntry, user]);

  return (
    <RankContext.Provider
      value={{
        userRank,
        leaderboard,
        currentUserEntry,
        timeframe,
        setTimeframe,
        isLoading,
        isFetching,
        refetchRank: fetchRankData,
        refetchLeaderboard: fetchRankData,
        lastUpdated,
        isOffline,
      }}
    >
      {children}
    </RankContext.Provider>
  );
}

export function useRank(): RankContextType {
  const context = useContext(RankContext);
  if (!context) {
    throw new Error('useRank must be used within a RankProvider');
  }
  return context;
}
