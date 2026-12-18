'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../../context/AuthContext';
import { isStrictModeSupported } from '../../lib/strictModePlugin';
import { useStudy } from '../../context/StudyContext';
import {
  Timer,
  BarChart3,
  Maximize2,
  Minimize2,
  Settings,
  Flame,
  User,
  LogIn,
  LogOut,
  Trophy,
  CheckSquare,
  Users,
  Check,
  HelpCircle,
  Lock,
} from 'lucide-react';
import { ProCrown } from './ProCrown';
import { VerifiedScholarBadge } from './VerifiedScholarBadge';
import { usePremium } from '../../context/PremiumContext';
import {
  PREMIUM_GOLD_GRADIENT,
  PREMIUM_GOLD_BORDER,
  PREMIUM_GOLD_GLOW,
} from '../../lib/premium';
import { resolveAppAvatar, isAppAvatar } from '@/lib/avatars';
import { resolveScholarName, resolveScholarHandle } from '@/lib/scholarIdentity';
import { isRealUserAccount } from '@/lib/userCache';
import { HelpFeedbackModal } from './HelpFeedbackModal';
import toast from 'react-hot-toast';

import { Logo } from '../Logo';
import { calculateStreak, getCachedStreak, getEffectiveStreakStudyDates, getLastStreakStudyDate, getTodayDateString, setCachedStreak, MAX_PRO_STREAK_RESTORES, getMonthlyRestoresRemaining, getRestorableStreakInfo, getStoredRestoredStreakDates, setStoredRestoredStreakDates } from '../../lib/mockData';
import { getSupabase } from '../../lib/supabase';
import { buildCurrentMonthCalendar } from '../../lib/streakInfo';
import { StreakInfoPopover } from './StreakInfoPopover';
import { useRank } from '../../context/RankContext';
import { getTierBadge, getLevelTitle } from '../../lib/gamification';
import { useRankTheme } from '../../hooks/useRankTheme';
import { TierIcon } from './TierIcon';
import { RankCrestBadge } from './RankCrestBadge';
import Image from 'next/image';
import { getRankIconPath } from '../../utils/rankIcons';
import { FacetedGearIcon } from './GeometricIcons';
import { hapticTick } from '@/lib/haptics';
import { registerBackButtonHandler } from '@/lib/native-feel';

export type NavTabType = 'timer' | 'tasks' | 'analytics' | 'leaderboard' | 'settings' | 'rooms';

interface NavbarProps {
  activeTab: NavTabType;
  setActiveTab: (tab: NavTabType) => void;
  onOpenAuth: () => void;
  onOpenProfile: () => void;
  onOpenSettings: () => void;
  hideTopBar?: boolean;
  hideBottomBar?: boolean;
}

const StreakBadge = React.memo(
  React.forwardRef<
    HTMLButtonElement,
    { streak: number; isOpen: boolean; onToggle: () => void; hasRestorable?: boolean }
  >(function StreakBadge({ streak, isOpen, onToggle, hasRestorable }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-label={`Streak: ${streak} days.${hasRestorable ? ' Streak restore available.' : ''} Tap to see how streaks work`}
        className={`relative flex items-center h-8 sm:h-9 px-2 sm:px-3 bg-[var(--surface)] border text-[var(--text)] shadow-card cursor-pointer select-none rounded-xl gap-1 sm:gap-1.5 shrink-0 transition-[transform,border-color,background-color] duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A] ${
          isOpen
            ? 'border-[#E6C15A]/50 bg-white/[0.06]'
            : hasRestorable
              ? 'border-[#E6C15A]/45 hover:border-[#E6C15A]/70'
              : 'border-[var(--border)] hover:border-white/20'
        }`}
        title={hasRestorable ? `${streak} Day Streak • Pro Streak Restore Available` : `${streak} Day Streak`}
      >
        <Flame
          className={`w-4 h-4 shrink-0 ${streak >= 1 ? 'text-orange-500' : 'text-zinc-500 opacity-50'}`}
          fill="currentColor"
          strokeWidth={2}
        />
        <span className="text-xs font-bold font-mono text-[var(--text)] min-w-[1ch] text-center inline-block">
          {streak}
        </span>
        {hasRestorable && (
          <span
            aria-hidden="true"
            className="w-2 h-2 rounded-full bg-[#E6C15A] shadow-[0_0_6px_rgba(230,193,90,0.8)] shrink-0"
          />
        )}
      </button>
    );
  })
);

export function Navbar({
  activeTab,
  setActiveTab,
  onOpenAuth,
  onOpenProfile,
  onOpenSettings,
  hideTopBar = false,
  hideBottomBar = false,
}: NavbarProps) {
  const { user, isAuthenticated, isLoading, isSigningOut, logout, updateProfile } = useAuth();
  const { isStudying, isUltraStrict, setIsFocusModeOpen, gamification, sessions } = useStudy();
  const { theme, userRank, totalRP } = useRankTheme();
  const { isPremium, openPremiumModal } = usePremium();

  const isUltra = Boolean(
    isUltraStrict ||
    (isStrictModeSupported() && typeof window !== 'undefined' && localStorage.getItem('studyio_ultra_strict_enabled') === 'true')
  );
  const [showPersonaMenu, setShowPersonaMenu] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    setIsOnline(navigator.onLine);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const isOffline = !isOnline;
  const isSignOutBlocked = isUltra || isStudying;
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isKeyboardActive, setIsKeyboardActive] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const baselineHeightRef = useRef<number>(0);

  // Synchronize keyboard open/close state via visualViewport and window height
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const getViewportHeight = () => {
      return window.visualViewport ? window.visualViewport.height : window.innerHeight;
    };

    // Initialize baseline height when keyboard is not visible
    if (baselineHeightRef.current === 0) {
      baselineHeightRef.current = getViewportHeight();
    }

    let rafId: number | null = null;
    const focusTimers: ReturnType<typeof setTimeout>[] = [];
    let orientationTimer: ReturnType<typeof setTimeout> | null = null;

    const checkKeyboard = () => {
      const activeEl = document.activeElement as HTMLElement | null;
      const isInput = Boolean(
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.isContentEditable)
      );

      // Fast-path during desktop zoom/resize: skip layout viewport reads when no input is focused
      if (!isInput) {
        setIsKeyboardActive((prev) => (prev ? false : prev));
        return;
      }

      const currentHeight = getViewportHeight();

      // If user rotated or resized window, adapt baseline
      if (currentHeight > baselineHeightRef.current) {
        baselineHeightRef.current = currentHeight;
      }

      // Keyboard is active ONLY IF an input is focused AND the viewport has contracted by > 120px
      const vvDiff = window.visualViewport ? window.innerHeight - window.visualViewport.height : 0;
      const heightShrunk = baselineHeightRef.current - currentHeight > 120;
      const isKeyboardOpen = heightShrunk || vvDiff > 120;

      setIsKeyboardActive(isKeyboardOpen);
    };

    const scheduleCheckKeyboard = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        checkKeyboard();
      });
    };

    const handleFocusChange = () => {
      // Allow slight delay for virtual keyboard animation to begin or complete
      focusTimers.push(setTimeout(checkKeyboard, 50));
      focusTimers.push(setTimeout(checkKeyboard, 250));
    };

    const handleOrientationChange = () => {
      if (orientationTimer) clearTimeout(orientationTimer);
      orientationTimer = setTimeout(() => {
        baselineHeightRef.current = getViewportHeight();
        checkKeyboard();
      }, 300);
    };

    window.visualViewport?.addEventListener('resize', scheduleCheckKeyboard);
    window.addEventListener('resize', scheduleCheckKeyboard);
    window.addEventListener('focusin', handleFocusChange);
    window.addEventListener('focusout', handleFocusChange);
    window.addEventListener('orientationchange', handleOrientationChange);

    return () => {
      window.visualViewport?.removeEventListener('resize', scheduleCheckKeyboard);
      window.removeEventListener('resize', scheduleCheckKeyboard);
      window.removeEventListener('focusin', handleFocusChange);
      window.removeEventListener('focusout', handleFocusChange);
      window.removeEventListener('orientationchange', handleOrientationChange);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      focusTimers.forEach(clearTimeout);
      if (orientationTimer) clearTimeout(orientationTimer);
    };
  }, []);

  // Reset keyboard state and blur any dangling input when activeTab changes
  useEffect(() => {
    const activeEl = document.activeElement as HTMLElement | null;
    if (
      activeEl &&
      (activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.isContentEditable)
    ) {
      activeEl.blur();
    }
    setIsKeyboardActive(false);
  }, [activeTab]);

  // Dismiss keyboard when user taps on blank / non-interactive areas
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handlePointerDown = (e: PointerEvent | TouchEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.isContentEditable)
      ) {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          target !== activeEl &&
          !activeEl.contains(target) &&
          target.tagName !== 'INPUT' &&
          target.tagName !== 'TEXTAREA' &&
          !target.isContentEditable &&
          !target.closest('button') &&
          !target.closest('[role="button"]') &&
          !target.closest('form')
        ) {
          activeEl.blur();
        }
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
    };
  }, []);

  const shouldHideBottom =
    hideBottomBar ||
    (hideTopBar && activeTab === 'rooms') ||
    isKeyboardActive;

  const handleTabClick = (tab: NavTabType) => {
    hapticTick();
    setActiveTab(tab);
  };

  const [isStreakOpen, setIsStreakOpen] = useState(false);
  const [isRestoringStreak, setIsRestoringStreak] = useState(false);
  const streakBtnRef = useRef<HTMLButtonElement>(null);

  const restoredStreakDates = useMemo(() => {
    if (Array.isArray(user?.streak_restored_dates) && user.streak_restored_dates.length > 0) {
      return user.streak_restored_dates;
    }
    return getStoredRestoredStreakDates(user?.id);
  }, [user?.streak_restored_dates, user?.id]);

  const restoresRemaining = getMonthlyRestoresRemaining(restoredStreakDates);

  const {
    streak: displayStreak,
    lastStudyDate: displayStreakLastDate,
    hasLiveSessions,
    isTodayCounted,
    monthCalendar,
    restorableStreak,
  } = useMemo(() => {
    const todayStr = getTodayDateString(0);
    // 1. If sessions are available and belong to current user, calculate the live streak
    if (Array.isArray(sessions) && sessions.length > 0) {
      const validSessions = sessions.filter(s => !s.userId || !user?.id || s.userId === user.id);
      if (validSessions.length > 0) {
        const effectiveDates = getEffectiveStreakStudyDates(validSessions, restoredStreakDates);
        return {
          streak: calculateStreak(validSessions, new Date(), restoredStreakDates),
          lastStudyDate: getLastStreakStudyDate(validSessions, restoredStreakDates),
          hasLiveSessions: true,
          isTodayCounted: effectiveDates.has(todayStr),
          monthCalendar: buildCurrentMonthCalendar(validSessions, new Date(), restoredStreakDates),
          restorableStreak: getRestorableStreakInfo(validSessions, restoredStreakDates),
        };
      }
    }
    // 2. Fall back to user profile streak if available
    if (user?.streakDays !== undefined && user.streakDays !== null) {
      const s = Math.max(0, user.streakDays);
      return {
        streak: s,
        lastStudyDate: undefined,
        hasLiveSessions: false,
        isTodayCounted: false,
        monthCalendar: s === 0 ? buildCurrentMonthCalendar([], new Date(), restoredStreakDates) : null,
        restorableStreak: null,
      };
    }
    // 3. Fall back to validated non-expired cached streak strictly for this user
    const cached = getCachedStreak(user?.id);
    return {
      streak: cached,
      lastStudyDate: undefined,
      hasLiveSessions: false,
      isTodayCounted: false,
      monthCalendar: cached === 0 ? buildCurrentMonthCalendar([], new Date(), restoredStreakDates) : null,
      restorableStreak: null,
    };
  }, [sessions, user?.streakDays, user?.id, restoredStreakDates]);

  const handleRestoreStreak = useCallback(async () => {
    if (!isPremium || !restorableStreak?.canRestore || isRestoringStreak) return;
    if (restoresRemaining < restorableStreak.restoresNeeded) {
      toast.error('No Pro streak restores remaining this month.');
      return;
    }

    setIsRestoringStreak(true);
    try {
      const supabase = getSupabase();
      const sessionRes = supabase ? await supabase.auth.getSession() : null;
      const accessToken = sessionRes?.data?.session?.access_token;

      const res = await fetch('/api/streak/restore', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          dates: restorableStreak.missedDates,
          restoredStreak: restorableStreak.restoredStreak,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || 'Could not restore streak.');
        return;
      }

      const nextDates: string[] = Array.isArray(data?.restoredDates)
        ? data.restoredDates
        : Array.from(new Set([...restoredStreakDates, ...restorableStreak.missedDates]));

      setStoredRestoredStreakDates(nextDates, user?.id);
      updateProfile(
        {
          streak_restored_dates: nextDates,
          streakDays: restorableStreak.restoredStreak,
        },
        { skipRemoteWrite: true }
      );
      hapticTick();
      toast.success(`Streak restored! Your ${restorableStreak.restoredStreak}-day streak is back.`);
    } catch {
      toast.error('Failed to restore streak. Please try again.');
    } finally {
      setIsRestoringStreak(false);
    }
  }, [isPremium, restorableStreak, isRestoringStreak, restoresRemaining, restoredStreakDates, user?.id, updateProfile]);

  useEffect(() => {
    if (hasLiveSessions) {
      setCachedStreak(displayStreak, displayStreakLastDate, user?.id);
    }
  }, [hasLiveSessions, displayStreak, displayStreakLastDate, user?.id]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setShowPersonaMenu(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setShowPersonaMenu(false);
      }
    }

    if (showPersonaMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showPersonaMenu]);

  // Handle hardware Android back button to dismiss persona dropdown or help modal
  useEffect(() => {
    if (!showPersonaMenu && !isHelpOpen) return;
    return registerBackButtonHandler(() => {
      if (isHelpOpen) {
        setIsHelpOpen(false);
        return true;
      }
      if (showPersonaMenu) {
        setShowPersonaMenu(false);
        return true;
      }
      return false;
    });
  }, [showPersonaMenu, isHelpOpen]);

  // Sync fullscreen state with document fullscreenchange events & vendor fallbacks
  useEffect(() => {
    const handleFullscreenChange = () => {
      if (typeof document === 'undefined') return;
      const doc = document as any;
      setIsFullscreen(
        Boolean(
          doc.fullscreenElement ||
          doc.webkitFullscreenElement ||
          doc.mozFullScreenElement ||
          doc.msFullscreenElement
        )
      );
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);

    handleFullscreenChange();

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
    };
  }, []);

  // Native fullscreen toggle with cross-browser / vendor prefix safety
  const toggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return;
    const doc = document as any;
    const docEl = document.documentElement as any;

    try {
      const isFs = Boolean(
        doc.fullscreenElement ||
        doc.webkitFullscreenElement ||
        doc.mozFullScreenElement ||
        doc.msFullscreenElement
      );

      if (!isFs) {
        const requestFs =
          docEl.requestFullscreen ||
          docEl.webkitRequestFullscreen ||
          docEl.mozRequestFullScreen ||
          docEl.msRequestFullscreen;

        if (requestFs) {
          const promise = requestFs.call(docEl);
          if (promise && typeof promise.catch === 'function') {
            promise.catch((err: any) => console.warn('Fullscreen request failed:', err));
          }
        }
      } else {
        const exitFs =
          doc.exitFullscreen ||
          doc.webkitExitFullscreen ||
          doc.mozCancelFullScreen ||
          doc.msExitFullscreen;

        if (exitFs) {
          const promise = exitFs.call(doc);
          if (promise && typeof promise.catch === 'function') {
            promise.catch((err: any) => console.warn('Exit fullscreen failed:', err));
          }
        }
      }
    } catch (err) {
      console.warn('Fullscreen toggle failed:', err);
    }
  }, []);

  const effectiveAvatar = useMemo(() => {
    return resolveAppAvatar(user?.avatarUrl, user?.username || user?.displayName || user?.id);
  }, [user?.avatarUrl, user?.username, user?.displayName, user?.id]);

  const [imageError, setImageError] = useState(false);
  useEffect(() => {
    setImageError(false);
  }, [effectiveAvatar]);

  // Prevent UI flickering on window focus/tab switch by caching the resolved database name
  const [cachedName, setCachedName] = useState<string>('');

  useEffect(() => {
    const resolved = resolveScholarName(user);
    if (resolved) {
      setCachedName(resolved);
    }
  }, [user]);

  const displayName = useMemo(() => {
    return resolveScholarName({ ...user, displayName: cachedName || user?.displayName });
  }, [cachedName, user]);

  const scholarHandle = useMemo(() => {
    return resolveScholarHandle(user);
  }, [user]);

  // Prevent level/title flicker by falling back to stored user_metadata / user profile
  const effectiveLevel = Math.max(
    Number(gamification.level || 1),
    Number((user?.user_metadata as any)?.level || 0),
    Number(user?.level || 0)
  );
  const effectiveTitle = gamification.title || (user?.user_metadata as any)?.levelTitle || user?.levelTitle || getLevelTitle(effectiveLevel);
  const effectiveTierBadge = gamification.tierBadge || getTierBadge(effectiveLevel);

  // SVG Progress Ring calculations (radius 18, circumference 113.1)
  const radius = 17;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (gamification.progressPercent / 100) * circumference;

  const { userRank: sharedRank } = useRank();
  const liveSeasonRp = sharedRank.seasonRp;
  const liveRank = sharedRank.tier;

  return (
    <>
      {!hideTopBar && (
        <header
          className={`sticky top-0 z-40 w-full transition-colors header-edge-to-edge ${
            activeTab === 'rooms'
              ? 'bg-[#0A0A0B]'
              : 'bg-[var(--bg)]/95 backdrop-blur-xl'
          }`}
        >
          <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          {/* Logo & Brand */}
          <div className="flex items-center gap-2.5 sm:gap-6">
            <div className="flex items-center gap-2.5 cursor-pointer select-none group" onClick={() => handleTabClick('timer')}>
              <Logo className="w-7 h-7 transition-transform group-hover:scale-105" />
              <div className="flex flex-col justify-center">
                <div className="text-sm sm:text-base font-hud font-extrabold tracking-tight text-[var(--text)] flex items-center gap-1.5 leading-none lowercase">
                  <span>study.io</span>
                </div>
              </div>
            </div>

            {/* Navigation Tabs - Desktop HUD strip */}
            <nav className="hidden md:flex items-center gap-1 p-1 rounded-2xl bg-[var(--surface)] border border-[var(--border)] shadow-card">
              {([
                { id: 'timer', label: 'TIMER', Icon: Timer },
                { id: 'tasks', label: 'TASKS', Icon: CheckSquare },
                { id: 'analytics', label: 'STATS', Icon: BarChart3 },
                { id: 'rooms', label: 'ROOMS', Icon: Users },
              ] as const).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  onClick={() => handleTabClick(id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-hud font-bold tracking-wider uppercase transition-all cursor-pointer ${
                    activeTab === id
                      ? 'nav-tab-active bg-[var(--accent)] text-[var(--accent-contrast)] shadow-sm'
                      : 'text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.06]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
          </div>

          {/* Right Action Bar */}
          <div className="flex items-center gap-1.5 sm:gap-3">

            {/* Upgrade Header Link (Free users) or Pro Badge (Premium users) */}
            {!isPremium ? (
              <Link
                href="/premium"
                prefetch={true}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-xl text-xs font-hud font-bold tracking-wider uppercase text-[#1A1405] hover:opacity-95 active:scale-95 transition-all shadow-sm select-none flex-shrink-0"
                style={{
                  background: PREMIUM_GOLD_GRADIENT,
                  boxShadow: `0 0 10px ${PREMIUM_GOLD_GLOW}`,
                }}
                title="Upgrade to Premium"
                aria-label="Upgrade to Premium"
              >
                <ProCrown size={16} variant="mono" />
                <span className="hidden sm:inline">UPGRADE</span>
              </Link>
            ) : (
              <Link
                href="/premium"
                prefetch={true}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-xl text-xs font-hud font-bold tracking-wider uppercase text-[#1A1405] hover:opacity-95 active:scale-95 transition-all shadow-sm select-none flex-shrink-0"
                style={{
                  background: PREMIUM_GOLD_GRADIENT,
                  boxShadow: `0 0 10px ${PREMIUM_GOLD_GLOW}`,
                }}
                title="Premium Active — Click to view membership status"
                aria-label="Premium Active"
              >
                <ProCrown size={16} variant="mono" />
                <span className="hidden sm:inline">PRO</span>
              </Link>
            )}

            {/* Sign In Button (if not authenticated or account is not a verified real user) */}
            {!isAuthenticated || !isRealUserAccount(user?.id) ? (
              onOpenAuth ? (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-xl text-[var(--accent-contrast)] font-bold text-xs transition-all hover:scale-105 active:scale-95 flex-shrink-0 font-hud tracking-wider cursor-pointer"
                  style={{ background: 'var(--accent)', boxShadow: `0 0 14px ${theme.glow}` }}
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>SIGN IN</span>
                </button>
              ) : (
                <Link
                  href="/?auth=1"
                  className="flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-xl text-[var(--accent-contrast)] font-bold text-xs transition-all hover:scale-105 active:scale-95 flex-shrink-0 font-hud tracking-wider"
                  style={{ background: 'var(--accent)', boxShadow: `0 0 14px ${theme.glow}` }}
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>SIGN IN</span>
                </Link>
              )
            ) : (
              <div className="flex items-center gap-2">
                {/* Streak Pill */}
                <StreakBadge
                  ref={streakBtnRef}
                  streak={displayStreak}
                  isOpen={isStreakOpen}
                  onToggle={() => setIsStreakOpen((prev) => !prev)}
                  hasRestorable={Boolean(
                    isPremium &&
                      restorableStreak?.canRestore &&
                      restoresRemaining >= restorableStreak.restoresNeeded
                  )}
                />
                <StreakInfoPopover
                  isOpen={isStreakOpen}
                  onClose={() => setIsStreakOpen(false)}
                  onStartSession={() => setActiveTab('timer')}
                  anchorRef={streakBtnRef}
                  streak={displayStreak}
                  isTodayCounted={isTodayCounted}
                  monthCalendar={monthCalendar}
                  isPremium={isPremium}
                  restoresRemaining={restoresRemaining}
                  restoresTotal={MAX_PRO_STREAK_RESTORES}
                  restorableStreak={restorableStreak}
                  isRestoringStreak={isRestoringStreak}
                  onRestoreStreak={handleRestoreStreak}
                  onUpgradePro={openPremiumModal}
                />

                {/* Rank Status Pill */}
                {isLoading && (!user || user.id.startsWith('user-scholar') || user.id === 'guest') ? (
                  <div className="relative flex items-center h-8 sm:h-9 w-24 sm:w-28 bg-[var(--surface)] border border-[var(--border)] shadow-card rounded-xl animate-pulse overflow-hidden">
                    <div className="w-6 h-6 rounded-full bg-fg/10 ml-1.5"></div>
                    <div className="w-10 h-3 bg-fg/10 ml-2 rounded"></div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleTabClick('leaderboard')}
                    className={`relative flex items-center h-8 sm:h-9 pl-1 pr-3 bg-[var(--surface)] border text-[var(--text)] shadow-card cursor-pointer select-none rounded-xl transition-all hover:scale-105 active:scale-95 ${
                      activeTab === 'leaderboard'
                        ? 'border-white/25 ring-1 ring-white/15 bg-fg/[0.08]'
                        : 'border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-fg/[0.04]'
                    }`}
                    title={`View Leaderboard • Rank: ${liveRank.name.toUpperCase()} (${liveSeasonRp.toLocaleString()} Season RP)`}
                    aria-label={`Open Leaderboard • Current Rank: ${liveRank.name.toUpperCase()}`}
                  >
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <RankCrestBadge
                        tier={liveRank.tier}
                        division={liveRank.division}
                        size={36}
                        className="-ml-3"
                      />
                      <span
                        className="text-xs font-bold tracking-wider font-hud uppercase truncate text-[var(--text)]"
                      >
                        {liveRank.name.toUpperCase()}
                      </span>
                    </div>
                  </button>
                )}
              </div>
            )}




        {/* Native Fullscreen Toggle Button */}
        <button
          onClick={toggleFullscreen}
          className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-strong)] text-[var(--text-dim)] hover:text-[var(--text)] shadow-card transition-colors hidden sm:flex items-center justify-center cursor-pointer"
          title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
          aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
        >
          {isFullscreen ? (
            <Minimize2 className="w-4 h-4" />
          ) : (
            <Maximize2 className="w-4 h-4" />
          )}
        </button>

        {/* User Profile Pill with Dynamic Level & Circular Progress Ring */}
        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setShowPersonaMenu(!showPersonaMenu)}
            className="flex items-center gap-2.5 p-0 lg:p-1 rounded-full lg:rounded-2xl hover:bg-fg/5 lg:border lg:border-[var(--border)] lg:shadow-card transition-all active:scale-[0.98]"
            title={`Level ${effectiveLevel} (${effectiveTitle}) · ${gamification.totalXP} Total XP`}
          >
            {/* Avatar with SVG Circular XP Progress Ring */}
            <div className="relative flex items-center justify-center w-10 h-10">
              <svg className="absolute inset-0 w-10 h-10 -rotate-90 pointer-events-none" viewBox="0 0 38 38">
                {/* Background track circle */}
                <circle
                  cx="19"
                  cy="19"
                  r={radius}
                  stroke="rgb(var(--fg) / 0.14)"
                  fill="none"
                  strokeWidth="2.5"
                />
                {/* Dynamic XP Progress Stroke */}
                <circle
                  cx="19"
                  cy="19"
                  r={radius}
                  className="fill-none transition-all duration-500 ease-out"
                  stroke="rgb(var(--fg) / 0.65)"
                  strokeWidth="2.5"
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeDashoffset}
                  strokeLinecap="round"
                />
              </svg>

              {/* Avatar */}
              <div className="w-[30px] h-[30px] rounded-full overflow-hidden flex items-center justify-center relative shadow-inner bg-[var(--surface-2)]">
                {effectiveAvatar && isAppAvatar(effectiveAvatar) && !imageError ? (
                  <img
                    src={effectiveAvatar}
                    alt={displayName || 'User Avatar'}
                    className="w-full h-full object-cover transition-opacity duration-300"
                    referrerPolicy="no-referrer"
                    onError={() => setImageError(true)}
                  />
                ) : (
                  <div className="w-full h-full rounded-full bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 flex items-center justify-center font-bold text-[11px] uppercase">
                    {(displayName || user?.email || 'U').charAt(0)}
                  </div>
                )}
              </div>

              {/* Online/Studying status in DP's down right corner */}
              <span
                className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-[var(--surface)] z-20 ${isStudying ? 'bg-primary animate-pulse' : 'bg-slate-400 dark:bg-slate-500'
                  }`}
              />
            </div>

            {/* User Identity & Level Display */}
            <div className="text-left hidden lg:flex lg:flex-col lg:justify-center shrink-0">
              <div className="flex items-baseline gap-1.5">
                <div className="inline-flex items-center gap-1 min-w-0">
                  <span className="text-[13px] font-bold text-[var(--text)] leading-tight truncate block max-w-[130px]">
                    {displayName}
                  </span>
                  {isPremium && (
                    <span title="Verified Scholar" className="inline-flex items-center shrink-0">
                      <VerifiedScholarBadge size={14} />
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 whitespace-nowrap">
                <span className="text-[10px] font-extrabold font-mono leading-none text-[var(--text)] whitespace-nowrap">
                  Lv. {effectiveLevel}
                </span>
                <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-[var(--surface-2)] text-[var(--text-dim)] font-medium leading-tight border border-[var(--border)] whitespace-nowrap">
                  {effectiveTierBadge.icon} {effectiveTitle}
                </span>
              </div>
            </div>
          </button>

          {/* Interactive User Account Dropdown with Full Gamification Dashboard */}
          <AnimatePresence>
            {showPersonaMenu && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: -6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: -6 }}
                transition={{ type: 'spring', damping: 25, stiffness: 350 }}
                className="absolute right-0 mt-2.5 w-80 rounded-2xl bg-[var(--surface)] border border-[var(--border)] shadow-2xl p-4 z-50 overflow-hidden"
              >
                {/* Subtle ambient accent glow */}
                <div
                  className="absolute -top-12 -right-12 w-32 h-32 rounded-full blur-2xl pointer-events-none opacity-20"
                  style={{ backgroundColor: 'var(--accent)' }}
                />

                {/* User Header */}
                <div className="pb-3 border-b border-fg/[0.08] relative z-10">
                  <div className="flex items-center justify-between">
                    <div className="min-w-0 pr-2">
                      <div className="font-bold text-sm text-[var(--text)] truncate flex items-center gap-1">
                        <span className="truncate">{displayName}</span>
                        {isPremium && (
                          <span title="Verified Scholar" className="flex items-center flex-shrink-0">
                            <VerifiedScholarBadge size={14} />
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono text-[var(--text-dim)] truncate mt-0.5">
                        {scholarHandle ? `@${scholarHandle} • ` : ''}{user?.email}
                      </div>
                    </div>
                    <span className="text-base flex-shrink-0">{effectiveTierBadge.icon}</span>
                  </div>

                  {/* Level & Title Pill + Streak */}
                  <div className="mt-2.5 flex items-center justify-between">
                    <span className="text-[10px] font-hud font-bold tracking-wider uppercase px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-dim)]">
                      Lv. {effectiveLevel} · {effectiveTitle}
                    </span>
                    <span className="text-amber-400 font-mono font-bold text-xs flex items-center gap-1">
                      <Flame className="w-3.5 h-3.5 fill-amber-400" />
                      {displayStreak}d
                    </span>
                  </div>
                </div>

                {/* Gamification Progress Card */}
                <div className="my-3 p-3 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] relative z-10">
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-[var(--text-dim)] font-hud text-[11px] font-bold tracking-wider uppercase flex items-center gap-1.5">
                      <Trophy className="w-3.5 h-3.5 text-amber-400" />
                      <span>Total XP</span>
                    </span>
                    <span className="text-[var(--text)] font-extrabold font-mono text-xs">
                      {gamification.totalXP.toLocaleString()} XP
                    </span>
                  </div>

                  {/* Mini Progress Bar */}
                  <div className="w-full h-1.5 rounded-full bg-fg/[0.08] overflow-hidden relative">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ background: 'var(--tier-gradient)', width: `${gamification.progressPercent}%` }}
                    />
                  </div>

                  {/* XP Footnote */}
                  <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono text-[var(--text-dim)]">
                    <span>{gamification.xpInCurrentLevel} / {gamification.xpNeededForNextLevel} XP</span>
                    <span className="font-semibold font-mono" style={{ color: theme.accent }}>
                      {gamification.xpRemaining} XP to Lv. {gamification.level + 1}
                    </span>
                  </div>
                </div>

                {/* Actions */}
                <div className="space-y-1 relative z-10">
                  <button
                    onClick={() => { onOpenProfile(); setShowPersonaMenu(false); }}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-hud font-semibold tracking-wider text-[var(--text)] hover:bg-fg/[0.06] border border-transparent hover:border-fg/10 transition-all flex items-center gap-2.5 cursor-pointer active:scale-[0.99]"
                  >
                    <User className="w-3.5 h-3.5 text-[var(--text-dim)]" />
                    <span>EDIT PROFILE</span>
                  </button>

                  <button
                    onClick={() => {
                      setActiveTab('settings');
                      setShowPersonaMenu(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-hud font-semibold tracking-wider text-[var(--text)] hover:bg-fg/[0.06] border border-transparent hover:border-fg/10 transition-all flex items-center gap-2.5 cursor-pointer active:scale-[0.99]"
                  >
                    <FacetedGearIcon className="w-3.5 h-3.5 text-[var(--text-dim)]" />
                    <span>SETTINGS &amp; PREFERENCES</span>
                  </button>

                  <Link
                    href="/premium"
                    onClick={() => setShowPersonaMenu(false)}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-hud font-semibold tracking-wider text-[#E6C15A] hover:bg-[#E6C15A]/10 border border-transparent hover:border-[#E6C15A]/20 transition-all flex items-center gap-2.5 cursor-pointer active:scale-[0.99]"
                  >
                    <ProCrown size={16} variant="gold" />
                    <span>{isPremium ? 'PREMIUM MEMBERSHIP' : 'UPGRADE TO PREMIUM'}</span>
                  </Link>

                  <button
                    onClick={() => {
                      setIsHelpOpen(true);
                      setShowPersonaMenu(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-hud font-semibold tracking-wider text-[var(--text)] hover:bg-fg/[0.06] border border-transparent hover:border-fg/10 transition-all flex items-center gap-2.5 cursor-pointer active:scale-[0.99]"
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-[var(--text-dim)]" />
                    <span>HELP &amp; FEEDBACK</span>
                  </button>

                  {!isAuthenticated ? (
                    !isSignOutBlocked && (
                      <button
                        onClick={() => { onOpenAuth(); setShowPersonaMenu(false); }}
                        className="w-full text-left px-3 py-2 rounded-xl text-xs font-hud font-semibold tracking-wider text-primary hover:bg-primary/10 border border-transparent hover:border-primary/20 transition-all flex items-center gap-2.5 cursor-pointer"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        <span>SIGN IN / SWITCH ACCOUNT</span>
                      </button>
                    )
                  ) : !isSignOutBlocked ? (
                    <button
                      onClick={() => {
                        if (isOffline) {
                          toast('Connect to the internet to sign out safely so local data is preserved.', { icon: 'ℹ️' });
                          return;
                        }
                        setShowPersonaMenu(false);
                        logout();
                      }}
                      disabled={isSigningOut}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs font-hud font-semibold tracking-wider text-[var(--text-dim)] hover:text-red-400 hover:bg-red-500/10 border border-transparent hover:border-red-500/20 transition-all flex items-center gap-2.5 cursor-pointer disabled:opacity-60"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{isSigningOut ? 'SIGNING OUT...' : 'SIGN OUT'}</span>
                    </button>
                  ) : (
                    <div className="w-full px-3 py-2 rounded-xl text-[11px] font-hud font-semibold tracking-wider text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 flex items-center gap-2 select-none">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {isUltra
                          ? 'LOCKDOWN ACTIVE'
                          : 'FOCUS IN PROGRESS'}
                      </span>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        </div>
      </div>
    </header>
  )}

    {/* Mobile Floating Dock Navigation: Full-width Pill with Sliding Tier Indicator */}
    <AnimatePresence>
      {!shouldHideBottom && (
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 16 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          className="fixed bottom-3 sm:bottom-6 left-0 right-0 z-50 md:hidden flex justify-center px-3 pb-[env(safe-area-inset-bottom,16px)] pointer-events-none"
        >
          <nav
            aria-label="Mobile Floating Dock Navigation"
            className="w-full max-w-md bg-black border border-[var(--border)] rounded-full p-1 shadow-card transition-all pointer-events-auto"
          >
            <div className="relative flex items-center justify-between w-full">
              {/* Sliding active indicator pill in Tier Accent */}
              <div
                className="absolute top-0.5 bottom-0.5 rounded-full transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] pointer-events-none bg-fg/[0.14] border border-fg/20 shadow-sm"
                style={{
                  width: '25%',
                  transform: `translateX(${activeTab === 'timer'
                    ? '0%'
                    : activeTab === 'tasks'
                      ? '100%'
                      : activeTab === 'analytics'
                        ? '200%'
                        : activeTab === 'rooms'
                          ? '300%'
                          : '0%'
                    })`,
                  opacity: (activeTab === 'leaderboard' || activeTab === 'settings') ? 0 : 1,
                }}
              />

              {/* Tab 1: Timer */}
              <button
                onClick={() => handleTabClick('timer')}
                className={`relative z-10 flex-1 flex flex-col items-center justify-center py-1.5 rounded-full transition-all active:scale-95 cursor-pointer ${activeTab === 'timer'
                  ? 'text-[var(--text)] font-bold drop-shadow-sm'
                  : 'text-[var(--text-dim)] hover:text-[var(--text)]'
                  }`}
                aria-label="Timer"
              >
                <Timer className="w-4 h-4" />
                <span className="text-[8.5px] font-hud font-bold tracking-wider uppercase mt-0.5">Timer</span>
              </button>

              {/* Tab 2: Tasks */}
              <button
                onClick={() => handleTabClick('tasks')}
                className={`relative z-10 flex-1 flex flex-col items-center justify-center py-1.5 rounded-full transition-all active:scale-95 cursor-pointer ${activeTab === 'tasks'
                  ? 'text-[var(--text)] font-bold drop-shadow-sm'
                  : 'text-[var(--text-dim)] hover:text-[var(--text)]'
                  }`}
                aria-label="Tasks"
              >
                <CheckSquare className="w-4 h-4" />
                <span className="text-[8.5px] font-hud font-bold tracking-wider uppercase mt-0.5">Tasks</span>
              </button>

              {/* Tab 3: Analytics */}
              <button
                onClick={() => handleTabClick('analytics')}
                className={`relative z-10 flex-1 flex flex-col items-center justify-center py-1.5 rounded-full transition-all active:scale-95 cursor-pointer ${activeTab === 'analytics'
                  ? 'text-[var(--text)] font-bold drop-shadow-sm'
                  : 'text-[var(--text-dim)] hover:text-[var(--text)]'
                  }`}
                aria-label="Analytics"
              >
                <BarChart3 className="w-4 h-4" />
                <span className="text-[8.5px] font-hud font-bold tracking-wider uppercase mt-0.5">Stats</span>
              </button>

              {/* Tab 4: Rooms */}
              <button
                onClick={() => handleTabClick('rooms')}
                className={`relative z-10 flex-1 flex flex-col items-center justify-center py-1.5 rounded-full transition-all active:scale-95 cursor-pointer ${activeTab === 'rooms'
                  ? 'text-[var(--text)] font-bold drop-shadow-sm'
                  : 'text-[var(--text-dim)] hover:text-[var(--text)]'
                  }`}
                aria-label="Rooms"
              >
                <Users className="w-4 h-4" />
                <span className="text-[8.5px] font-hud font-bold tracking-wider uppercase mt-0.5">Rooms</span>
              </button>
            </div>
          </nav>
        </motion.div>
      )}
    </AnimatePresence>

    {/* Help & Feedback Modal */}
    <HelpFeedbackModal isOpen={isHelpOpen} onClose={() => setIsHelpOpen(false)} />
    </>
  );
}



