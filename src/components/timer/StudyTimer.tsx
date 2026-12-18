'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useStudy, showPushNotification, isPlaceholderSubjectName } from '../../context/StudyContext';
import { toast } from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { useIntro } from '../../context/IntroContext';
import { usePremium } from '../../context/PremiumContext';
import { useFocusGoals } from '../../context/FocusGoalContext';
import { SubjectManagerModal, SubjectManager } from './SubjectManagerModal';
import { ErrorBoundary } from '../common/ErrorBoundary';
import {
  formatSeconds,
  formatHoursAndMins,
  getLocalStartOfDay,
  getLocalEndOfDay,
  getYesterdayRange,
} from '../../lib/utils';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  Maximize2,
  FolderPlus,
  Flame,
  Clock,
  Sparkles,
  ChevronDown,
  MessageCircle,
  Check,
  X,
  Coffee,
  SkipForward,
  Music,
  Volume2,
  CloudRain,
  Radio,
  Headphones,
  Wind,
  ChevronUp,
  Loader2,
  Settings,
  Shield,
  Lock,
  AlertTriangle,
  Bell,
  BellOff,
} from 'lucide-react';
import { loadTimerAlarmEnabled, saveTimerAlarmEnabled } from '../../lib/timerAlarm';
import {
  calculateNonOverlappingSeconds,
  calculateNonOverlappingSecondsInRange,
  expandSessionsWithLateNightGrace,
} from '../../lib/nonOverlappingTime';
import { splitSessionAtMidnights, deriveSplitSessionId } from '../../lib/sessionSplitting';
import { resolveFallbackStudySubject } from '../../lib/timerSyncGuards';
import { TimerAlarmModal } from './TimerAlarmModal';
import { AlarmSetupModal } from './AlarmSetupModal';
import { BackgroundBatteryHintSheet } from './BackgroundBatteryHintSheet';
import { ResetConfirmModal } from './ResetConfirmModal';
import { App } from '@capacitor/app';
import {
  StrictMode,
  isStrictModeSupported,
  loadStrictModeEnabled,
  saveStrictModeEnabled,
  loadUltraStrictEnabled,
  saveUltraStrictEnabled,
  saveUninstallProtectionEnabled,
  loadAllowedApps,
  saveAllowedApps,
} from '../../lib/strictModePlugin';
import {
  StrictModeAllowedAppsModal,
  StrictModePermissionModal,
  StrictModeConfigModal,
  StrictCountdownWarningModal,
} from './StrictModeModal';
import { soundFx, AmbientSoundType } from '../../lib/audio';
import { ProCrown } from '../common/ProCrown';
import { useAtmosphere } from '../focus/useAtmosphere';
import confetti from 'canvas-confetti';
import { CountdownEditor } from './CountdownEditor';
import { enterFullscreenSafely, exitFullscreenSafely } from './FocusModeModal';
import { TimerNotification, isNativeAndroid } from '../../lib/timerNotificationPlugin';
import { notify } from '../../lib/notifications';
import { getSupabase } from '../../lib/supabase';
import { fetchAuthoritativeServerTime, saveValidatedSession, computeElapsedSessionSeconds, getServerNow } from '../../lib/serverTime';
import { getDailyQuote } from '../../lib/quotes';
import { motion, useReducedMotion } from 'framer-motion';
import { TimerDial } from './TimerDial';
import { StudySession, Subject, TimerMode, UserProfile, PomodoroCompletedPhase } from '../../types';
import { calculateFocusXP, getLevelFromLifetimeXP, getScholarTitle } from '../../lib/gamification';
import { calculateSessionRP, HARD_RESET_CAP_RP } from '../../lib/rankedSystem';
import { getRankTier, getAuthoritativeKnownSeasonRp, resolveSettlementRpRange } from '../../lib/ranks';
import { getLocalDateString } from '../../lib/dateUtils';
import { Skeleton } from '../common/Skeleton';
import { useRankTheme } from '../../hooks/useRankTheme';
import { useRank } from '../../context/RankContext';
import { useStudyMode } from '../../context/StudyModeContext';
import { triggerHaptic, registerBackButtonHandler } from '../../lib/native-feel';
import { hapticMedium, hapticSuccess } from '@/lib/haptics';
import { db } from '../../lib/db';
import { enqueueSyncEvent } from '../../lib/syncOutbox';
import { getDeviceId } from '../../lib/deviceId';

const EMPTY_STATE_QUOTES = [
  'Every long streak starts with one session.',
  'Future you will thank you for starting now.',
  "Small steps. Press Start whenever you're ready.",
];

export function StudyTimer() {
  const dailyQuote = getDailyQuote();
  const { user, isLoading, updateProfile } = useAuth();
  const { firstSessionHintVisible, dismissFirstSessionHint } = useIntro();
  const { isFocus, loading: studyModeLoading } = useStudyMode();
  const { theme, userRank, totalRP } = useRankTheme();
  const { userRank: rankContextState } = useRank();
  const { isPremium } = usePremium();
  const { goals, refreshGoals, checkGoalReached } = useFocusGoals();
  const {
    subjects = [],
    selectedSubject,
    selectedSubjectId,
    setSelectedSubjectId,
    timerMode,
    setTimerMode,
    countdownTarget,
    setCountdownTarget,
    isStudying,
    isPaused,
    isRunning,
    isBlockedByOtherTab,
    startTimeRef,
    clientSessionIdRef,
    syncTimerWithServerTime,
    elapsedSeconds,
    pomodoroPhase,
    pomodoroWorkDuration,
    pomodoroBreakDuration,
    pomodoroPreset,
    setPomodoroPreset,
    pomodoroCompletedPhase,
    setPomodoroPhase,
    setPomodoroCompletedPhase,
    saveAndStartBreak,
    skipPomodoroBreak,
    startPomodoroBreak,
    setIsFocusModeOpen,
    startTimer,
    pauseTimer,
    resumeTimer,
    stopTimer,
    freezeTimerAt,
    resetTimer,
    recordLocalStop,
    restoreTimerSession,
    clearPersistedTimer,
    sessions,
    refetchSessions,
    addSession,
    addSessions,
    currentNotes,
    triggerXpEarned,
    triggerLevelUp,
    showRankSettlement,
    settlementData,
    activeTaskId,
    hasHydrated,
    isLoadingSessions,
    isRemoteTransitioning,
    isRemoteSession,
    isUltraStrict,
    setIsUltraStrict,
    syncTimerMode,
    autoCloseNotice,
    dismissAutoCloseNotice,
  } = useStudy();

  const subjectList = Array.isArray(subjects) ? subjects : [];
  const activeSubjects = useMemo(() => subjectList.filter(sub => sub && !sub.is_archived && !isPlaceholderSubjectName(sub.name)), [subjectList]);

  const [isManageSubjectsOpen, setIsManageSubjectsOpen] = useState(false);
  const isSubjectModalOpen = isManageSubjectsOpen;
  const setIsSubjectModalOpen = setIsManageSubjectsOpen;
  const {
    ambientSound,
    ambientVolume,
    isLoading: isAmbientLoading,
    loadingSound: ambientLoadingSound,
    selectAtmosphere,
    setVolume: setAmbientVolume,
    activeOption: activeAtmosphereOption,
    preloadAll: preloadAtmosphere,
    options: atmosphereOptions,
  } = useAtmosphere();
  const [isAmbientMenuOpen, setIsAmbientMenuOpen] = useState(false);

  useEffect(() => {
    if (isAmbientMenuOpen) {
      preloadAtmosphere();
    }
  }, [isAmbientMenuOpen, preloadAtmosphere]);
  const [customCountdownInput, setCustomCountdownInput] = useState("");
  const [isEditingCountdown, setIsEditingCountdown] = useState(false);

  const handleAmbientChange = (type: AmbientSoundType | 'none') => {
    selectAtmosphere(type);
  };

  const handleVolumeChange = (vol: number) => {
    setAmbientVolume(vol);
  };

  // Strict Mode State & Background Enforcement (Strictly Native Android Only)
  const [isAndroid, setIsAndroid] = useState(false);
  const [isStrictMode, setIsStrictMode] = useState(false);
  const [allowedApps, setAllowedApps] = useState<string[]>([]);
  const [isAllowedAppsModalOpen, setIsAllowedAppsModalOpen] = useState(false);
  const [isStrictConfigOpen, setIsStrictConfigOpen] = useState(false);
  const [isPermissionModalOpen, setIsPermissionModalOpen] = useState(false);
  const [isStrictWarningModalOpen, setIsStrictWarningModalOpen] = useState(false);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const pendingStartSubjectIdRef = useRef<string | null>(null);
  const [hasUsagePerm, setHasUsagePerm] = useState(false);
  const [hasOverlayPerm, setHasOverlayPerm] = useState(false);
  const [isDeviceAdminActive, setIsDeviceAdminActive] = useState(false);

  // Optional Timer Alarm state for Countdown, Ultra Strict & Pomodoro modes
  const [isAlarmEnabled, setIsAlarmEnabled] = useState<boolean>(() => loadTimerAlarmEnabled());
  const [isAlarmRinging, setIsAlarmRinging] = useState(false);
  const [isAlarmSetupOpen, setIsAlarmSetupOpen] = useState(false);
  const [isBgBatteryHintOpen, setIsBgBatteryHintOpen] = useState(false);
  const [alarmModalData, setAlarmModalData] = useState<{
    mode: 'countdown' | 'pomodoro';
    phase?: 'work' | 'break';
    isUltraStrict?: boolean;
    subjectName?: string;
    focusedDurationSeconds?: number;
  } | null>(null);
  const hasCountdownCompletedFiredRef = useRef(false);
  const isSavingRef = useRef(false);

  useEffect(() => {
    const handleAlarmChanged = (e: Event) => {
      const custom = e as CustomEvent<{ enabled: boolean }>;
      if (typeof custom.detail?.enabled === 'boolean') {
        setIsAlarmEnabled(custom.detail.enabled);
      }
    };
    window.addEventListener('studyio_timer_alarm_changed', handleAlarmChanged);
    return () => window.removeEventListener('studyio_timer_alarm_changed', handleAlarmChanged);
  }, []);

  const isStudyingRef = useRef(isStudying);
  const restoreSessionRef = useRef<any>(null);
  const savedSessionKeysRef = useRef<Set<string>>(new Set());
  const stoppedSessionKeysRef = useRef<Set<string>>(new Set());
  const alarmDismissedRef = useRef(false);
  isStudyingRef.current = isStudying;

  const isAlarmDismissedForSession = useCallback(() => {
    if (alarmDismissedRef.current) return true;
    try {
      return localStorage.getItem('studyio_timer_alarm_dismissed') === 'true';
    } catch {
      return false;
    }
  }, []);
  const isRemoteSessionRef = useRef(isRemoteSession);
  isRemoteSessionRef.current = isRemoteSession;
  const isStrictModeRef = useRef(isStrictMode);
  isStrictModeRef.current = isStrictMode;
  const isUltraStrictRef = useRef(isUltraStrict);
  isUltraStrictRef.current = isUltraStrict;
  const allowedAppsRef = useRef(allowedApps);
  allowedAppsRef.current = allowedApps;
  const pendingEnableDeviceAdminRef = useRef(false);
  const isTogglingStrictRef = useRef(false);
  const lastStrictToggleTimeRef = useRef(0);
  const isTogglingUltraRef = useRef(false);
  const lastUltraToggleTimeRef = useRef(0);

  const STRICT_MODE_TOAST_ID = 'strict-mode-toggle-toast';
  const ULTRA_STRICT_TOAST_ID = 'ultra-strict-toggle-toast';
  const pendingStrictModeTargetRef = useRef<'strict' | 'ultra' | null>(null);

  const verifyAllStrictPermissions = useCallback(async () => {
    try {
      const [{ granted: usageGranted }, { granted: overlayGranted }] = await Promise.all([
        StrictMode.hasUsagePermission(),
        StrictMode.hasOverlayPermission(),
      ]);
      setHasUsagePerm(usageGranted);
      setHasOverlayPerm(overlayGranted);
      return {
        usageGranted,
        overlayGranted,
        allGranted: Boolean(usageGranted && overlayGranted),
      };
    } catch {
      return { usageGranted: false, overlayGranted: false, allGranted: false };
    }
  }, []);

  useEffect(() => {
    const supported = isStrictModeSupported();
    setIsAndroid(supported);
    if (supported) {
      setIsStrictMode(loadStrictModeEnabled());
      const ultra = loadUltraStrictEnabled();
      setIsUltraStrict(ultra);
      if (ultra) {
        setTimerMode('countdown');
      }
      setAllowedApps(loadAllowedApps());
    } else {
      setIsStrictMode(false);
    }
  }, []);

  // Sync state to native SharedPreferences and live Foreground Service
  // When a session is running remotely from desktop (isRemoteSession), Strict Mode is safely bypassed on the phone!
  useEffect(() => {
    if (isAndroid) {
      verifyAllStrictPermissions().then(({ allGranted }) => {
        if (!allGranted && !isStudyingRef.current && (loadStrictModeEnabled() || loadUltraStrictEnabled())) {
          setIsStrictMode(false);
          saveStrictModeEnabled(false);
          setIsUltraStrict(false);
          saveUltraStrictEnabled(false);
          saveUninstallProtectionEnabled(false);
          setIsDeviceAdminActive(false);
        }
      }).catch(() => { });
      StrictMode.isDeviceAdminActive().then(({ active }) => {
        if (!isUltraStrict) {
          setIsDeviceAdminActive(false);
        } else {
          setIsDeviceAdminActive(active);
          if (active) {
            saveUninstallProtectionEnabled(true);
          }
        }
      }).catch(() => { });
      StrictMode.syncStrictConfig({
        enabled: isStrictMode && !isRemoteSession,
        allowedPackages: allowedApps,
        isUltraStrict: isUltraStrict && !isRemoteSession,
        uninstallProtection: Boolean(isUltraStrict && !isRemoteSession && isDeviceAdminActive),
      }).catch(() => { });
    }
  }, [isAndroid, isStrictMode, allowedApps, isUltraStrict, isRemoteSession, isDeviceAdminActive]);

  // Hardware Android Back Button: dismiss any open timer modal before leaving tab or exiting app
  useEffect(() => {
    const hasAnyTimerModal = Boolean(
      isResetConfirmOpen ||
      isAllowedAppsModalOpen ||
      isPermissionModalOpen ||
      isStrictWarningModalOpen ||
      isStrictConfigOpen ||
      isEditingCountdown ||
      isManageSubjectsOpen
    );
    if (!hasAnyTimerModal) return;

    return registerBackButtonHandler(() => {
      if (isResetConfirmOpen) {
        setIsResetConfirmOpen(false);
        return true;
      }
      if (isAllowedAppsModalOpen) {
        setIsAllowedAppsModalOpen(false);
        return true;
      }
      if (isPermissionModalOpen) {
        setIsPermissionModalOpen(false);
        return true;
      }
      if (isStrictWarningModalOpen) {
        setIsStrictWarningModalOpen(false);
        return true;
      }
      if (isStrictConfigOpen) {
        setIsStrictConfigOpen(false);
        return true;
      }
      if (isEditingCountdown) {
        setIsEditingCountdown(false);
        return true;
      }
      if (isManageSubjectsOpen) {
        setIsManageSubjectsOpen(false);
        return true;
      }
      return false;
    });
  }, [
    isResetConfirmOpen,
    isAllowedAppsModalOpen,
    isPermissionModalOpen,
    isStrictWarningModalOpen,
    isStrictConfigOpen,
    isEditingCountdown,
    isManageSubjectsOpen,
  ]);

  const handleToggleStrictMode = async () => {
    if (!isStrictModeSupported()) return;
    const now = Date.now();
    if (now - lastStrictToggleTimeRef.current < 400 || isTogglingStrictRef.current) {
      return;
    }
    lastStrictToggleTimeRef.current = now;
    isTogglingStrictRef.current = true;

    try {
      if (isStudying) {
        toast('Strict Mode cannot be changed during active focus sessions', {
          id: STRICT_MODE_TOAST_ID,
          icon: '🔒',
        });
        return;
      }
      if (isStrictMode) {
        setIsStrictMode(false);
        saveStrictModeEnabled(false);
        setIsUltraStrict(false);
        saveUltraStrictEnabled(false);
        saveUninstallProtectionEnabled(false);
        setIsDeviceAdminActive(false);
        if (isAndroid) {
          StrictMode.setUninstallProtectionEnabled({ enabled: false }).catch(() => { });
          StrictMode.deactivateDeviceAdmin().catch(() => { });
          StrictMode.syncStrictConfig({
            enabled: false,
            allowedPackages: allowedApps,
            isUltraStrict: false,
            uninstallProtection: false,
          }).catch(() => { });
        }
        triggerHaptic('light');
        toast('Strict Mode disabled', { id: STRICT_MODE_TOAST_ID });
      } else {
        triggerHaptic('medium');
        const { allGranted } = await verifyAllStrictPermissions();
        if (!allGranted) {
          pendingStrictModeTargetRef.current = 'strict';
          setIsPermissionModalOpen(true);
          toast('Grant all required Android permissions to enable Strict Mode', {
            id: STRICT_MODE_TOAST_ID,
            icon: '🛡️',
          });
        } else {
          setIsStrictMode(true);
          saveStrictModeEnabled(true);
          const currentAllowed = loadAllowedApps();
          if (currentAllowed.length === 0) {
            setIsAllowedAppsModalOpen(true);
          }
          toast.success('Strict Mode enabled', { id: STRICT_MODE_TOAST_ID, icon: '🛡️' });
        }
      }
    } finally {
      setTimeout(() => {
        isTogglingStrictRef.current = false;
      }, 350);
    }
  };

  const handleToggleUltraStrict = async () => {
    if (!isStrictModeSupported()) return;
    const now = Date.now();
    if (now - lastUltraToggleTimeRef.current < 400 || isTogglingUltraRef.current) {
      return;
    }
    lastUltraToggleTimeRef.current = now;
    isTogglingUltraRef.current = true;

    try {
      if (isStudying) {
        toast('Ultra Strict Mode cannot be changed during active focus sessions', {
          id: ULTRA_STRICT_TOAST_ID,
          icon: '🔒',
        });
        return;
      }
      const nextUltra = !isUltraStrict;
      if (nextUltra) {
        const { allGranted } = await verifyAllStrictPermissions();
        if (!allGranted) {
          pendingStrictModeTargetRef.current = 'ultra';
          setIsPermissionModalOpen(true);
          toast('Grant all required Android permissions to enable Ultra Strict Mode', {
            id: ULTRA_STRICT_TOAST_ID,
            icon: '🛡️',
          });
          return;
        }
        setIsUltraStrict(true);
        saveUltraStrictEnabled(true);
        setIsStrictMode(true);
        saveStrictModeEnabled(true);
        setTimerMode('countdown');
        syncTimerMode('countdown', true, countdownTarget);
        toast.success('Ultra Strict enabled: Countdown mode only', { id: ULTRA_STRICT_TOAST_ID, icon: '⚡' });
      } else {
        setIsUltraStrict(false);
        saveUltraStrictEnabled(false);
        syncTimerMode(timerMode, false);
        saveUninstallProtectionEnabled(false);
        setIsDeviceAdminActive(false);
        if (isAndroid) {
          StrictMode.setUninstallProtectionEnabled({ enabled: false }).catch(() => { });
          StrictMode.deactivateDeviceAdmin().catch(() => { });
          StrictMode.syncStrictConfig({
            enabled: isStrictMode,
            allowedPackages: allowedApps,
            isUltraStrict: false,
            uninstallProtection: false,
          }).catch(() => { });
        }
        toast('Ultra Strict disabled', { id: ULTRA_STRICT_TOAST_ID });
      }
      triggerHaptic('medium');
    } finally {
      setTimeout(() => {
        isTogglingUltraRef.current = false;
      }, 350);
    }
  };

  // Enforce Countdown mode on Android whenever Ultra Strict is enabled and timer is idle
  useEffect(() => {
    if (isAndroid && isUltraStrict && timerMode !== 'countdown' && !isStudying) {
      setTimerMode('countdown');
    }
  }, [isAndroid, isUltraStrict, timerMode, isStudying, setTimerMode]);

  const handleRequestPermission = async () => {
    try {
      await StrictMode.requestUsagePermission();
      setIsPermissionModalOpen(false);
    } catch (e) {
      console.warn('[StrictMode] request permission failed:', e);
    }
  };

  const handleRequestOverlayPermission = async () => {
    try {
      await StrictMode.requestOverlayPermission();
    } catch (e) {
      console.warn('[StrictMode] request overlay permission failed:', e);
    }
  };

  const handleRequestDeviceAdmin = async () => {
    if (!isAndroid) return;
    pendingEnableDeviceAdminRef.current = true;
    try {
      const res = (await StrictMode.requestDeviceAdmin()) as { active?: boolean; launched?: boolean } | undefined;
      if (res?.active) {
        setIsDeviceAdminActive(true);
        saveUninstallProtectionEnabled(true);
        pendingEnableDeviceAdminRef.current = false;
        toast.success('Uninstall Protection activated!', {
          id: 'device-admin-status-toast',
          icon: '🛡️',
        });
      }
    } catch (e) {
      console.warn('Failed to open device admin settings:', e);
    }
  };

  // Re-verify permission when Strict Config modal opens or on app resume/focus
  useEffect(() => {
    if (!isAndroid) return;
    const checkAllPermissions = async () => {
      try {
        const { allGranted } = await verifyAllStrictPermissions();
        const { active: adminActive } = await StrictMode.isDeviceAdminActive();
        if (!isUltraStrictRef.current) {
          setIsDeviceAdminActive(false);
          saveUninstallProtectionEnabled(false);
          if (adminActive) {
            StrictMode.setUninstallProtectionEnabled({ enabled: false }).catch(() => { });
            StrictMode.deactivateDeviceAdmin().catch(() => { });
          }
        } else {
          setIsDeviceAdminActive(adminActive);
          if (adminActive) {
            saveUninstallProtectionEnabled(true);
            if (pendingEnableDeviceAdminRef.current) {
              pendingEnableDeviceAdminRef.current = false;
              toast.success('Uninstall Protection activated!', {
                id: 'device-admin-status-toast',
                icon: '🛡️',
              });
            }
          }
        }

        if (!allGranted && !isStudyingRef.current && (isStrictModeRef.current || isUltraStrictRef.current)) {
          setIsStrictMode(false);
          saveStrictModeEnabled(false);
          setIsUltraStrict(false);
          saveUltraStrictEnabled(false);
          saveUninstallProtectionEnabled(false);
          setIsDeviceAdminActive(false);
        } else if (allGranted && isPermissionModalOpen) {
          const pendingTarget = pendingStrictModeTargetRef.current;
          pendingStrictModeTargetRef.current = null;
          setIsPermissionModalOpen(false);
          setIsStrictMode(true);
          saveStrictModeEnabled(true);
          if (pendingTarget === 'ultra') {
            setIsUltraStrict(true);
            saveUltraStrictEnabled(true);
            setTimerMode('countdown');
            syncTimerMode('countdown', true, countdownTarget);
            toast.success('Ultra Strict enabled: Countdown mode only', { id: ULTRA_STRICT_TOAST_ID, icon: '⚡' });
          } else if (allowedAppsRef.current.length === 0) {
            setIsAllowedAppsModalOpen(true);
          }
        }
      } catch { }
    };

    window.addEventListener('focus', checkAllPermissions);
    const handleVisibility = () => {
      if (!document.hidden) {
        checkAllPermissions();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    let appStateHandle: any = null;
    try {
      import('@capacitor/app').then(({ App }) => {
        appStateHandle = App.addListener('appStateChange', (state) => {
          if (state.isActive) {
            checkAllPermissions();
          }
        });
      }).catch(() => { });
    } catch { }

    return () => {
      window.removeEventListener('focus', checkAllPermissions);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (appStateHandle && typeof appStateHandle.remove === 'function') {
        appStateHandle.remove();
      }
    };
  }, [isAndroid, isPermissionModalOpen]);

  // Background app monitoring via Capacitor App listener
  useEffect(() => {
    if (!isAndroid) return;

    let appListenerHandle: { remove: () => Promise<void> } | null = null;

    const checkForegroundViolation = async () => {
      if (!isStudyingRef.current || !isStrictModeRef.current || isRemoteSessionRef.current) return;
      try {
        const fg = await StrictMode.getForegroundApp();
        if (
          fg.packageName &&
          !fg.isSystemOrLauncher &&
          fg.packageName !== 'com.studyio.app'
        ) {
          const allowed = allowedAppsRef.current;
          const isBlocked = !allowed.includes(fg.packageName);
          if (isBlocked) {
            // Blocked app violation detected while in background!
            triggerHaptic('heavy');
            const appName = fg.name || fg.packageName;
            notify('strict_mode_blocked', {
              title: isUltraStrictRef.current ? 'Ultra Strict Mode 🚫' : 'Blocked by Study.io',
              body: `${appName} is blocked during Strict Mode`,
              channelId: 'timer_alerts',
            }).catch(() => { });
            // Trigger native full-screen BlockedAppActivity immediately!
            StrictMode.blockAppDirect({
              packageName: fg.packageName,
              name: appName,
              isUltraStrict: isUltraStrictRef.current,
            }).catch(() => { });
          }
        }
      } catch (err) {
        console.warn('[StrictMode] App check error:', err);
      }
    };

    App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive && isStudyingRef.current && isStrictModeRef.current && !isRemoteSessionRef.current) {
        // App went to background: check immediately and followup at 300ms
        checkForegroundViolation();
        setTimeout(checkForegroundViolation, 300);
      }
      if (isActive) {
        restoreSessionRef.current?.();
      }
    }).then((handle) => {
      appListenerHandle = handle;
    }).catch(() => { });

    return () => {
      appListenerHandle?.remove().catch(() => { });
    };
  }, [isAndroid]);

  const [showDropdown, setShowDropdown] = useState(false);

  // Client-Side Background Sync (Anti-Tamper & Sleep Reconcile):
  // When mobile WebView or browser tab awakens from sleep/background, fetch authoritative
  // server time from Supabase/API and immediately reconcile the timer instead of relying on paused setInterval.
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const handleVisibilitySync = async () => {
      if (document.visibilityState === 'visible') {
        restoreSessionRef.current?.();
        if (isStudying && !isPaused) {
          console.log('[TIMER Background Sync]: App returned to foreground, fetching server time from Supabase/API...');
          try {
            const serverTime = await fetchAuthoritativeServerTime();
            if (syncTimerWithServerTime) {
              await syncTimerWithServerTime(serverTime);
            }
          } catch (syncErr) {
            console.warn('[TIMER Background Sync]: Error syncing server time:', syncErr);
          }
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilitySync);
    window.addEventListener('focus', handleVisibilitySync);
    window.addEventListener('resume' as any, handleVisibilitySync);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilitySync);
      window.removeEventListener('focus', handleVisibilitySync);
      window.removeEventListener('resume' as any, handleVisibilitySync);
    };
  }, [isStudying, isPaused, syncTimerWithServerTime]);
  const [overviewView, setOverviewView] = useState<'today' | 'yesterday'>('today');
  const [isSaving, setIsSaving] = useState(false);

  const [subjectWarning, setSubjectWarning] = useState(false);
  const [isCountdownCompleted, setIsCountdownCompleted] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        return localStorage.getItem('studyio_timer_countdown_completed') === 'true';
      } catch { }
    }
    return false;
  });
  const [isCountdownHalfwayNotified, setIsCountdownHalfwayNotified] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        if (localStorage.getItem('studyio_timer_countdown_halfway_notified') === 'true') {
          return true;
        }
        const savedSeconds = parseInt(localStorage.getItem('studyio_timer_seconds') || '0', 10);
        const savedTarget = parseInt(localStorage.getItem('studyio_timer_countdown_target') || '0', 10);
        if (savedTarget > 0 && savedSeconds >= Math.floor(savedTarget / 2)) {
          return true;
        }
      } catch { }
    }
    return false;
  });

  // Release Ultra Strict phone lockdown as soon as countdown completes
  useEffect(() => {
    if (isCountdownCompleted && isAndroid && isUltraStrict) {
      StrictMode.syncStrictConfig({
        enabled: isStrictMode,
        allowedPackages: allowedApps,
        isUltraStrict: false,
        uninstallProtection: false,
      }).catch(() => { });
    }
  }, [isCountdownCompleted, isAndroid, isUltraStrict, isStrictMode, allowedApps]);

  // Cross-device synchronization: when session is saved on another device, dismiss countdown complete & alarms
  useEffect(() => {
    const handleRemoteSessionSaved = () => {
      setIsCountdownCompleted(false);
      setIsCountdownHalfwayNotified(false);
      try {
        localStorage.removeItem('studyio_timer_countdown_completed');
        localStorage.removeItem('studyio_timer_countdown_halfway_notified');
        localStorage.removeItem('studyio_timer_alarm_dismissed');
        localStorage.removeItem('studyio_timer_alarm_fired');
      } catch { }
      soundFx.stopTimerAlarm();
      if (isNativeAndroid()) {
        TimerNotification.cancelAlarm().catch(() => { });
        TimerNotification.stopAlarm().catch(() => { });
      }
      setIsAlarmRinging(false);
      setAlarmModalData(null);
      refetchSessions();
    };

    window.addEventListener('studyio_remote_session_saved', handleRemoteSessionSaved);
    return () => {
      window.removeEventListener('studyio_remote_session_saved', handleRemoteSessionSaved);
    };
  }, [refetchSessions]);

  // Safe handler to open Subject Manager / Add Subject
  const handleOpenSubjectManager = useCallback((e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setShowDropdown(false);
    setIsManageSubjectsOpen(true);
  }, []);

  // Lock the motivation quote in useState on initial load so it NEVER changes while timer is running
  const [lockedEmptyQuote] = useState(() => {
    return EMPTY_STATE_QUOTES[Math.floor(Math.random() * EMPTY_STATE_QUOTES.length)];
  });

  // Auto-dismiss subject warning after 5 seconds
  useEffect(() => {
    if (!subjectWarning) return;
    const timer = setTimeout(() => {
      setSubjectWarning(false);
    }, 5000);
    return () => clearTimeout(timer);
  }, [subjectWarning]);

  // Maintain a fresh ref to the currently active subject to prevent stale closures in timer callbacks
  const activeSubjectRef = useRef<Subject | null>(selectedSubject);
  useEffect(() => {
    const sub =
      (Array.isArray(subjects) ? subjects : []).find(s => s && s.id === selectedSubjectId && !s.is_archived) ||
      selectedSubject ||
      null;
    activeSubjectRef.current = sub;
  }, [selectedSubject, selectedSubjectId, subjects]);

  // Streamlined control handlers cleanly controlling synchronized StudyContext timer engine
  const handleStartSession = useCallback(async () => {
    if (isStudying || isRemoteSession) {
      return;
    }
    dismissFirstSessionHint();
    isSavingRef.current = false;
    hasCountdownCompletedFiredRef.current = false;
    alarmDismissedRef.current = false;
    setIsCountdownCompleted(false);
    setIsCountdownHalfwayNotified(false);
    try {
      localStorage.removeItem('studyio_timer_countdown_completed');
      localStorage.removeItem('studyio_timer_countdown_halfway_notified');
      localStorage.removeItem('studyio_timer_alarm_dismissed');
      localStorage.removeItem('studyio_timer_alarm_fired');
    } catch { }
    const activeSub =
      activeSubjectRef.current ||
      selectedSubject ||
      activeSubjects.find(s => s && s.id === selectedSubjectId) ||
      null;

    if (!isFocus && (!activeSub?.id || (activeSub.name || '').trim().toLowerCase() === 'unassigned')) {
      alert("Please choose a subject before recording focus time.");
      setSubjectWarning(true);
      if (activeSubjects.length === 0) {
        handleOpenSubjectManager();
      } else {
        setShowDropdown(true);
      }
      return;
    }
    setSubjectWarning(false);

    // Warning confirmation prompt before starting Countdown with Strict Mode / Ultra Strict Mode
    if (isAndroid && (isStrictMode || isUltraStrict) && timerMode === 'countdown') {
      pendingStartSubjectIdRef.current = activeSub?.id || null;
      hapticMedium();
      setIsStrictWarningModalOpen(true);
      return;
    }

    hapticMedium();
    if (isAndroid) {
      StrictMode.syncStrictConfig({
        enabled: isStrictMode,
        allowedPackages: allowedApps,
        isUltraStrict: isUltraStrict,
        uninstallProtection: Boolean(isUltraStrict && isDeviceAdminActive),
      }).catch(() => { });

      try {
        const perms = await TimerNotification.checkAlarmPermissions().catch(() => null);
        if (perms) {
          if (!perms.notifications) {
            await TimerNotification.requestNotificationsPermission().catch(() => { });
          } else if (perms.runningChannelEnabled === false) {
            await TimerNotification.openRunningChannelSettings().catch(() => { });
          }
          if (perms.batteryOptimized) {
            let alreadyPrompted = false;
            try {
              alreadyPrompted = localStorage.getItem('studyio_battery_opt_prompted_v1') === '1';
              if (!alreadyPrompted) {
                localStorage.setItem('studyio_battery_opt_prompted_v1', '1');
              }
            } catch { }
            if (!alreadyPrompted) {
              await TimerNotification.requestIgnoreBatteryOptimization().catch(() => { });
            }
          }
          if ((timerMode === 'countdown' || timerMode === 'pomodoro') && !perms.exactAlarm) {
            await TimerNotification.requestExactAlarmPermission().catch(() => { });
          }
        }
      } catch { }
    }
    startTimer(activeSub?.id);
    if (isAndroid) {
      try {
        if (!localStorage.getItem('studyio_bg_hint_shown_v1')) {
          localStorage.setItem('studyio_bg_hint_shown_v1', '1');
          setIsBgBatteryHintOpen(true);
        }
      } catch { }
    }
  }, [isFocus, isStudying, isRemoteSession, activeSubjects, selectedSubject, selectedSubjectId, startTimer, handleOpenSubjectManager, isAndroid, isStrictMode, allowedApps, isUltraStrict, timerMode]);

  const handleConfirmStrictCountdown = useCallback(async () => {
    const subId = pendingStartSubjectIdRef.current || selectedSubject?.id;
    setIsStrictWarningModalOpen(false);
    if (!isFocus && !subId) return;

    if (isAndroid) {
      const { allGranted } = await verifyAllStrictPermissions();
      if (!allGranted) {
        pendingStrictModeTargetRef.current = isUltraStrict ? 'ultra' : 'strict';
        setIsPermissionModalOpen(true);
        toast('Grant all required Android permissions before starting', {
          id: STRICT_MODE_TOAST_ID,
          icon: '🛡️',
        });
        return;
      }

      if (isUltraStrict) {
        try {
          const authRes = await StrictMode.verifyDeviceCredential({
            title: 'Verify to start Ultra Strict Mode',
            subtitle: 'Use fingerprint, face unlock, or device PIN/password',
          });
          if (!authRes?.verified) {
            toast('Verification cancelled — Ultra Strict session not started', {
              id: ULTRA_STRICT_TOAST_ID,
              icon: '🔒',
            });
            return;
          }
        } catch {
          toast('Device verification failed — Ultra Strict session not started', {
            id: ULTRA_STRICT_TOAST_ID,
            icon: '🔒',
          });
          return;
        }
      }

      StrictMode.syncStrictConfig({
        enabled: isStrictMode,
        allowedPackages: allowedApps,
        isUltraStrict: isUltraStrict,
        uninstallProtection: Boolean(isUltraStrict && isDeviceAdminActive),
      }).catch(() => { });

      try {
        const perms = await TimerNotification.checkAlarmPermissions().catch(() => null);
        if (perms) {
          if (!perms.notifications) {
            await TimerNotification.requestNotificationsPermission().catch(() => { });
          }
          if (perms.batteryOptimized) {
            let alreadyPrompted = false;
            try {
              alreadyPrompted = localStorage.getItem('studyio_battery_opt_prompted_v1') === '1';
              if (!alreadyPrompted) {
                localStorage.setItem('studyio_battery_opt_prompted_v1', '1');
              }
            } catch { }
            if (!alreadyPrompted) {
              await TimerNotification.requestIgnoreBatteryOptimization().catch(() => { });
            }
          }
          if (!perms.exactAlarm) {
            await TimerNotification.requestExactAlarmPermission().catch(() => { });
          }
        }
      } catch { }
    }
    hapticMedium();
    startTimer(subId);
  }, [selectedSubject?.id, isAndroid, isStrictMode, allowedApps, isUltraStrict, startTimer]);

  const handleCancelStrictCountdown = useCallback(() => {
    setIsStrictWarningModalOpen(false);
    pendingStartSubjectIdRef.current = null;
  }, []);

  const handlePause = useCallback(() => {
    hapticMedium();
    pauseTimer();
  }, [pauseTimer]);

  const handleResume = useCallback(() => {
    hapticMedium();
    resumeTimer();
  }, [resumeTimer]);

  const handleReset = useCallback(() => {
    const activeSid = clientSessionIdRef?.current;
    if (activeSid) {
      stoppedSessionKeysRef.current.add(activeSid);
    }
    isSavingRef.current = false;
    hasCountdownCompletedFiredRef.current = false;
    alarmDismissedRef.current = false;
    soundFx.stopTimerAlarm();
    if (isNativeAndroid()) {
      TimerNotification.cancelAlarm().catch(() => { });
      TimerNotification.stopAlarm().catch(() => { });
      TimerNotification.stop({
        sessionId: activeSid || undefined,
        caller: 'StudyTimer.handleReset',
      }).catch(() => { });
    }
    setIsAlarmRinging(false);
    setAlarmModalData(null);
    hapticMedium();
    setIsCountdownCompleted(false);
    setIsCountdownHalfwayNotified(false);
    try {
      localStorage.removeItem('studyio_timer_countdown_completed');
      localStorage.removeItem('studyio_timer_countdown_halfway_notified');
      localStorage.removeItem('studyio_timer_pomodoro_completed');
      localStorage.removeItem('studyio_timer_completed_at');
      localStorage.removeItem('studyio_timer_alarm_dismissed');
      localStorage.removeItem('studyio_timer_alarm_fired');
    } catch { }
    resetTimer(isCountdownCompleted);
    clearPersistedTimer();
    if (clientSessionIdRef) clientSessionIdRef.current = null;
  }, [resetTimer, clearPersistedTimer, isCountdownCompleted, clientSessionIdRef]);

  const handleRequestReset = useCallback(() => {
    if (isStudying || elapsedSeconds > 0 || isCountdownCompleted) {
      triggerHaptic('warning');
      setIsResetConfirmOpen(true);
    } else {
      handleReset();
    }
  }, [isStudying, elapsedSeconds, isCountdownCompleted, handleReset]);

  const handleStopAndSave = useCallback(async (durationOverride?: number | React.MouseEvent) => {
    toast.dismiss();
    if (isSaving || isSavingRef.current) {
      console.warn('[handleStopAndSave] Save operation already in progress, ignoring duplicate call');
      return;
    }
    isSavingRef.current = true;
    setIsSaving(true);

    try {
      // 1. Capture exact real-time duration & freeze timer IMMEDIATELY before any async work or buffering
      const rawSeconds = isRunning && startTimeRef?.current
        ? Math.max(elapsedSeconds, Math.floor((getServerNow() - startTimeRef.current) / 1000))
        : elapsedSeconds;

      const seconds = typeof durationOverride === 'number'
        ? durationOverride
        : (isCountdownCompleted && countdownTarget > 0 ? countdownTarget : rawSeconds);

      if (isStudying) {
        freezeTimerAt(seconds);
      }
      if (clientSessionIdRef?.current) {
        recordLocalStop(clientSessionIdRef.current);
      }

      const preSessionKnownRp = getAuthoritativeKnownSeasonRp(user, rankContextState?.seasonRp);
      // Immediately silence & disarm any active timer alarm + native foreground service
      hasCountdownCompletedFiredRef.current = false;
      soundFx.stopTimerAlarm();
      setIsAlarmRinging(false);
      setAlarmModalData(null);
      if (isNativeAndroid()) {
        console.log('[TimerNotif] StudyTimer stop & save calling TimerNotification.stop', { sessionId: clientSessionIdRef?.current });
        TimerNotification.cancelAlarm().catch(() => { });
        TimerNotification.stop({
          sessionId: clientSessionIdRef?.current || undefined,
          caller: 'StudyTimer.handleStopAndSave_pre',
        }).catch(() => { });
      }

      triggerHaptic('medium');

      // Anti-Exploit: Immediately purge timer seconds cache to prevent ghost resurrects
      try {
        localStorage.removeItem('studyio_timer_seconds');
        localStorage.removeItem('timer-start-time');
        localStorage.removeItem('studyio_timer_start_time');
        localStorage.removeItem('studyio_timer_countdown_completed');
        localStorage.removeItem('studyio_timer_countdown_halfway_notified');
        localStorage.removeItem('studyio_timer_pomodoro_completed');
      } catch { }

      // Direct, fresh capture of active subject via shared fallback resolver (never aborts studied time)
      const activeSubject = resolveFallbackStudySubject({
        subjectOverride: activeSubjectRef.current,
        selectedSubject,
        selectedSubjectId,
        subjects: [...activeSubjects, ...(Array.isArray(subjects) ? subjects : [])],
        userId: user?.id || 'guest',
        selectedSubjectStorageKey: user?.id ? `study_io_selected_subject_${user.id}` : undefined,
        subjectsStorageKey: user?.id ? `study_io_subjects_${user.id}` : undefined,
      }) as Subject;
      if (!selectedSubjectId || selectedSubjectId !== activeSubject.id) {
        setSelectedSubjectId(activeSubject.id);
      }

      const selectedSub: Subject = activeSubject as Subject;
      const isUuid = (id?: string | null) => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
      let subjectId = isUuid(selectedSub.id) ? selectedSub.id : null;
      const currentMode = timerMode || 'stopwatch';
      const notesToSave = currentNotes?.trim() || null;
      let completedMs = getServerNow();
      if (typeof window !== 'undefined' && (currentMode === 'countdown' || currentMode === 'pomodoro')) {
        try {
          const storedCompletedAt = Number(localStorage.getItem('studyio_timer_completed_at') || '0');
          if (!isNaN(storedCompletedAt) && storedCompletedAt > 0 && storedCompletedAt <= completedMs) {
            completedMs = storedCompletedAt;
          }
        } catch { }
      }
      completedMs = Math.floor(completedMs / 1000) * 1000;
      const now = new Date(completedMs);
      const endedAt = now.toISOString();
      const startedAt = new Date(now.getTime() - seconds * 1000).toISOString();

      // Handle non-positive durations (allow any duration > 0 including short test sessions)
      if (seconds <= 0) {
        resetTimer();
        clearPersistedTimer();
        return;
      }

      const supabase = getSupabase();

      // 2. Resolve active user fast from local context/session before falling back to network getUser()
      let activeUser: any = isUuid(user?.id) ? { id: user!.id } : null;
      if (!activeUser && supabase) {
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          if (sessionData?.session?.user) {
            activeUser = sessionData.session.user;
          } else {
            const authRes = await supabase.auth.getUser();
            if (!authRes.error && authRes.data?.user) {
              activeUser = authRes.data.user;
            }
          }
        } catch (err) {
          console.warn('Error fetching active user:', err);
        }
      }
      const currentUserId = activeUser?.id || user?.id;

      // If logged in but subjectId is not a UUID (e.g. local subject), resolve UUID from Supabase subjects table
      if (supabase && currentUserId && !subjectId && selectedSub.name) {
        try {
          const { data: matchedSub } = await supabase
            .from('subjects')
            .select('id')
            .eq('user_id', currentUserId)
            .ilike('name', selectedSub.name.trim())
            .maybeSingle();

          if (matchedSub?.id) {
            subjectId = matchedSub.id;
          } else {
            const { data: createdSub } = await supabase
              .from('subjects')
              .insert({
                user_id: currentUserId,
                name: selectedSub.name.trim(),
                color: selectedSub.color || '#10B981',
                daily_goal_minutes: selectedSub.daily_goal_minutes || 60,
              })
              .select('id')
              .single();
            if (createdSub?.id) {
              subjectId = createdSub.id;
            }
          }
        } catch (err) {
          console.warn('Could not resolve or create subject in Supabase:', err);
        }
      }

      // Guarantee a stable UUID client_session_id so server and client idempotency can catch duplicates
      if (!clientSessionIdRef.current || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientSessionIdRef.current)) {
        clientSessionIdRef.current =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : '00000000-0000-4000-8000-' + Math.random().toString(16).substring(2, 14).padEnd(12, '0');
      }
      const currentClientSessionId = clientSessionIdRef.current;

      const splits = splitSessionAtMidnights(
        new Date(startedAt),
        new Date(endedAt),
        {
          userId: currentUserId || 'guest',
          subjectId: subjectId || selectedSub?.id || undefined,
          subjectName: selectedSub.name || 'General Study',
          notes: notesToSave && notesToSave.trim().length > 0 ? notesToSave.trim() : undefined,
        }
      );

      // Build deterministic split payloads per local calendar day (e.g. 11 PM - 12 AM today, 12 AM - 2 AM tomorrow)
      const splitPayloads = (
        splits.length > 0
          ? splits.map((split, idx) => ({
            client_session_id: deriveSplitSessionId(currentClientSessionId, idx),
            user_id: currentUserId,
            subject_id: subjectId,
            fallback_subject_id: selectedSub?.id || null,
            duration_seconds: split.durationSeconds,
            started_at: split.startTime,
            ended_at: split.endTime,
            notes: notesToSave && notesToSave.trim().length > 0 ? notesToSave.trim() : null,
            mode: currentMode || 'stopwatch',
            insertedRecordId: null as string | null,
            savedOnServer: false,
            isDuplicateOrDiscarded: false,
            discardReason: '' as string,
          }))
          : [
            {
              client_session_id: currentClientSessionId,
              user_id: currentUserId,
              subject_id: subjectId,
              fallback_subject_id: selectedSub?.id || null,
              duration_seconds: Math.min(seconds, 43200),
              started_at: startedAt,
              ended_at: endedAt,
              notes: notesToSave && notesToSave.trim().length > 0 ? notesToSave.trim() : null,
              mode: currentMode || 'stopwatch',
              insertedRecordId: null as string | null,
              savedOnServer: false,
              isDuplicateOrDiscarded: false,
              discardReason: '' as string,
            },
          ]
      );

      const sessionPayload = {
        user_id: currentUserId,
        subject_id: subjectId || selectedSub?.id || null,
        duration_seconds: seconds,
        started_at: startedAt,
        ended_at: endedAt,
        notes: notesToSave && notesToSave.trim().length > 0 ? notesToSave.trim() : null,
        mode: currentMode || 'stopwatch',
      };

      console.log("Saving focus session payloads (split by midnight):", splitPayloads);
      console.log('[Timer Write: StudyTimer handleStopAndSave]', {
        timestamp: new Date().toISOString(),
        final_duration_saved: seconds,
        sessionPayload,
        splitCount: splitPayloads.length,
      });

      // Pre-flight check: if this exact session or an untagged duplicate in this exact time window was already saved locally
      const isAlreadyRecorded =
        (currentClientSessionId && savedSessionKeysRef.current.has(currentClientSessionId)) ||
        (currentClientSessionId && sessions.some(s => s.client_session_id === currentClientSessionId)) ||
        sessions.some(s => {
          // Never treat a session with a different explicit client_session_id as a duplicate
          if (
            s.client_session_id &&
            currentClientSessionId &&
            s.client_session_id !== currentClientSessionId &&
            !s.client_session_id.startsWith(`${currentClientSessionId}:`)
          ) {
            return false;
          }
          const sStart = new Date(s.startTime || (s as any).started_at || 0).getTime();
          const sSub = ((s.subjectId || '') + '::' + (s.subjectName || '')).trim().toLowerCase();
          const targetSub = ((selectedSub?.id || '') + '::' + (selectedSub?.name || '')).trim().toLowerCase();
          const sDuration = Number(s.durationSeconds ?? (s as any).duration_seconds ?? 0);
          return (
            sSub === targetSub &&
            Math.abs(sStart - new Date(startedAt).getTime()) <= 5000 &&
            Math.abs(sDuration - seconds) <= 5
          );
        });

      const resetAfterDuplicateOrSave = () => {
        if (currentClientSessionId) {
          savedSessionKeysRef.current.add(currentClientSessionId);
          stoppedSessionKeysRef.current.add(currentClientSessionId);
          recordLocalStop(currentClientSessionId);
        } else {
          recordLocalStop(null);
        }
        resetTimer(true);
        clearPersistedTimer();
        if (clientSessionIdRef) clientSessionIdRef.current = null;
        setIsCountdownCompleted(false);
        setIsCountdownHalfwayNotified(false);
        setPomodoroCompletedPhase(null);
        try {
          localStorage.removeItem('studyio_timer_countdown_completed');
          localStorage.removeItem('studyio_timer_countdown_halfway_notified');
          localStorage.removeItem('studyio_timer_pomodoro_completed');
          localStorage.removeItem('studyio_timer_completed_at');
        } catch { }
        soundFx.stopTimerAlarm();
        setIsAlarmRinging(false);
        setAlarmModalData(null);
        if (isNativeAndroid()) {
          console.log('[TimerNotif] StudyTimer resetAfterDuplicateOrSave calling TimerNotification.stop', { sessionId: currentClientSessionId });
          TimerNotification.stop({
            sessionId: currentClientSessionId || undefined,
            caller: 'StudyTimer.resetAfterDuplicateOrSave',
          }).catch(() => { });
        }
      };

      if (isAlreadyRecorded) {
        console.warn('[handleStopAndSave] Session already recorded in local sessions state:', currentClientSessionId);
        toast('Session already saved ✅', { id: 'session-already-saved', duration: 4000 });
        resetAfterDuplicateOrSave();
        void refetchSessions().catch(() => { });
        return;
      }

      // Immediately suppress remote resurrection while this save request is in-flight
      recordLocalStop(currentClientSessionId);
      savedSessionKeysRef.current.add(currentClientSessionId);

      // 3. Save each midnight-split chunk via server-side validation, queuing individual chunks offline if needed
      let isServerValidated = false;
      const plannedDuration =
        currentMode === 'countdown'
          ? countdownTarget
          : (currentMode === 'pomodoro' ? pomodoroWorkDuration : null);

      if (currentUserId) {
        for (const payload of splitPayloads) {
          try {
            const saveResult = await saveValidatedSession({
              started_at: payload.started_at,
              ended_at: payload.ended_at,
              subject_id: payload.subject_id,
              notes: payload.notes,
              mode: payload.mode,
              planned_duration_seconds: plannedDuration,
              client_session_id: payload.client_session_id || undefined,
            });

            if (saveResult.success) {
              if (
                saveResult.isDuplicate ||
                saveResult.discarded ||
                saveResult.reason?.toLowerCase().includes('already recorded') ||
                (typeof saveResult.calculatedSeconds === 'number' && saveResult.calculatedSeconds <= 0)
              ) {
                console.warn('[handleStopAndSave] Duplicate/overlapping chunk discarded by server:', saveResult);
                payload.isDuplicateOrDiscarded = true;
                payload.discardReason = saveResult.discarded
                  ? 'Session overlaps an already saved session ✅'
                  : 'Session was already saved ✅';
                continue;
              }

              isServerValidated = true;
              payload.savedOnServer = true;
              payload.insertedRecordId = saveResult.session?.id || null;
              if (typeof saveResult.calculatedSeconds === 'number') {
                payload.duration_seconds = saveResult.calculatedSeconds;
              }
              if (saveResult.session?.started_at) {
                payload.started_at = saveResult.session.started_at;
              }
              if (saveResult.session?.ended_at) {
                payload.ended_at = saveResult.session.ended_at;
              }
              console.log('Session chunk validated and persisted via server:', saveResult);
            } else {
              console.warn('Server/fallback session chunk validation returned error; queueing for sync:', saveResult.error);
            }
          } catch (err) {
            console.error('Exception during Supabase study_sessions validated chunk save:', err);
          }

          if (!payload.savedOnServer && !payload.isDuplicateOrDiscarded) {
            if (typeof window !== 'undefined' && db && db.sessions) {
              try {
                await db.sessions.put({
                  id: payload.client_session_id,
                  user_id: currentUserId,
                  duration_seconds: payload.duration_seconds,
                  credited_seconds: payload.duration_seconds,
                  raw_seconds: payload.duration_seconds,
                  overlap_seconds_removed: 0,
                  overlap_adjusted: false,
                  started_at: payload.started_at,
                  ended_at: payload.ended_at,
                  subject_id: payload.subject_id,
                  mode: payload.mode,
                  notes: payload.notes,
                  client_session_id: payload.client_session_id,
                  offline_synced: false,
                  created_at: new Date().toISOString(),
                }).catch((err) => console.warn('[StudyTimer] Dexie local save error:', err));
              } catch { }
            }

            const devId = typeof window !== 'undefined' ? getDeviceId() : null;
            await enqueueSyncEvent(
              'session',
              'create',
              {
                user_id: currentUserId,
                subject_id: payload.subject_id,
                duration_seconds: payload.duration_seconds,
                started_at: payload.started_at,
                ended_at: payload.ended_at,
                notes: payload.notes,
                mode: payload.mode,
                device_id: devId,
                client_session_id: payload.client_session_id,
                session_id: payload.client_session_id,
              },
              payload.client_session_id,
              payload.ended_at
            ).catch((err) => console.warn('[StudyTimer] Outbox enqueue error:', err));
          }
        }
      }

      const activePayloads = splitPayloads.filter(p => !p.isDuplicateOrDiscarded && p.duration_seconds > 0);
      if (activePayloads.length === 0) {
        const msg = splitPayloads.find(p => p.discardReason)?.discardReason || 'Session was already saved ✅';
        toast(msg, { id: 'session-already-saved', duration: 4000 });
        resetAfterDuplicateOrSave();
        void refetchSessions().catch(() => { });
        return;
      }

      const finalDurationSeconds = activePayloads.reduce((sum, p) => sum + Math.max(0, p.duration_seconds), 0);

      // 4. Build one StudySession entry per day chunk so Yesterday & Today both update in real time
      const saveTimestamp = new Date().toISOString();
      const newSessions: StudySession[] = activePayloads.map((payload, idx) => ({
        id: payload.insertedRecordId || payload.client_session_id || `sess-${Date.now()}-${idx}`,
        client_session_id: payload.client_session_id || undefined,
        userId: payload.user_id || 'guest',
        userName: user?.displayName || 'Scholar',
        userAvatar: user?.avatarUrl,
        subjectId: payload.subject_id || selectedSub.id,
        subjectName: selectedSub.name || 'General Study',
        subjectColor: selectedSub.color || '#10b981',
        subject_name: selectedSub.name || 'General Study',
        startTime: payload.started_at,
        endTime: payload.ended_at,
        durationSeconds: payload.duration_seconds,
        notes: notesToSave || '',
        mode: currentMode,
        createdAt: saveTimestamp,
      }));

      // 4. Immediately backup all split chunks to localStorage cache and append to local state
      if (typeof window !== 'undefined') {
        try {
          const uid = sessionPayload.user_id || activeUser?.id || user?.id;
          if (uid) {
            const rawStored = localStorage.getItem(`study_io_sessions_${uid}`) || localStorage.getItem('studypulse_sessions');
            const parsedStored: StudySession[] = rawStored ? JSON.parse(rawStored) : [];
            const newIds = new Set(newSessions.map(s => s.id));
            const newClientIds = new Set(newSessions.map(s => s.client_session_id).filter(Boolean));
            const updated = [
              ...newSessions,
              ...parsedStored.filter(s => !newIds.has(s.id) && (!s.client_session_id || !newClientIds.has(s.client_session_id))),
            ];
            localStorage.setItem(`study_io_sessions_${uid}`, JSON.stringify(updated));
            localStorage.setItem('studypulse_sessions', JSON.stringify(updated));
          }
        } catch { }
      }

      // Immediately update local Daily Overview and Analytics stats state
      addSessions(newSessions);

      const todayStart = getLocalStartOfDay(new Date());
      const todayNextMidnightMs = new Date(
        todayStart.getFullYear(),
        todayStart.getMonth(),
        todayStart.getDate() + 1,
        0, 0, 0, 0
      ).getTime();
      const newIdsSet = new Set(newSessions.map(s => s.id));
      const allSessionsWithNew = [...newSessions, ...sessions.filter(s => !newIdsSet.has(s.id))];
      const totalToday = calculateNonOverlappingSecondsInRange(allSessionsWithNew, todayStart.getTime(), todayNextMidnightMs);
      const todayAddedSeconds = calculateNonOverlappingSecondsInRange(newSessions, todayStart.getTime(), todayNextMidnightMs);

      const dailyGoalSeconds = (user?.dailyGoalHours || 2) * 3600;
      if (totalToday >= dailyGoalSeconds && totalToday - todayAddedSeconds < dailyGoalSeconds) {
        confetti({
          particleCount: 120,
          spread: 80,
          origin: { y: 0.5 },
        });
      }

      // Free Fire RP Calculation & Post-Match Rank Settlement Trigger
      const todayString = getLocalDateString(new Date());
      let localStreakBonusDate: string | null = null;
      try {
        localStreakBonusDate = localStorage.getItem('studypulse_last_streak_bonus_date');
      } catch { }
      const lastStreakBonusDate = user?.last_streak_bonus_date || user?.lastStreakBonusDate || localStreakBonusDate;
      const hasStreakOrGoal = (user?.streakDays || 0) > 0 || totalToday >= dailyGoalSeconds;
      const hasCompletedTask = Boolean(activeTaskId);
      const rpBreakdown = calculateSessionRP(finalDurationSeconds, {
        hasStreakOrGoal,
        hasCompletedTask,
        lastStreakBonusDate,
        todayString,
      });

      const {
        effectiveBaseRp,
        prevRP,
        newRP,
        gainedRP,
      } = resolveSettlementRpRange({
        user,
        sessionsBefore: sessions,
        sessionsAfter: allSessionsWithNew,
        durationSeconds: finalDurationSeconds,
        knownPreSessionRp: preSessionKnownRp,
        isEligibleForRP: true,
      });

      // XP Calculation & Anti-Exploit Rules:
      // Award rate: 10 XP per full minute of recorded focus time: Math.floor(duration_seconds / 60) * 10
      // Duration gate: If session duration is under 60 seconds (< 1 min), earned focus XP is strictly 0.
      // Daily consistency streak bonus (+100 XP): First valid session (>= 60s) of the day
      const isValidSession = finalDurationSeconds >= 60;
      const focusXP = isValidSession ? Math.floor(finalDurationSeconds / 60) * 10 : 0;
      const appliedStreakBonus = isValidSession && (lastStreakBonusDate !== todayString);
      const totalEarnedXP = focusXP + (appliedStreakBonus ? 100 : 0);

      // Permanently increment lifetime_xp (never resets across seasons)
      const prevLifetimeXP = Math.max(
        Number(user?.lifetime_xp ?? 0),
        Number(user?.lifetimeXp ?? 0),
        Number(user?.xp ?? 0)
      );
      const newLifetimeXP = prevLifetimeXP + totalEarnedXP;
      const prevLevel = Math.max(getLevelFromLifetimeXP(prevLifetimeXP), Number(user?.level || 1));
      const newLevel = Math.max(getLevelFromLifetimeXP(newLifetimeXP), prevLevel);
      const newScholarTitle = getScholarTitle(newLevel);

      // Trigger celebratory XP gain notification
      if (totalEarnedXP > 0) {
        const mins = Math.floor(finalDurationSeconds / 60);
        const reason = appliedStreakBonus
          ? `${mins} min Focus (+100 Daily Streak)`
          : `${mins} min Focus Session`;
        triggerXpEarned(totalEarnedXP, reason, 'focus');
      }

      if (newLevel > prevLevel) {
        triggerLevelUp(prevLevel, newLevel, newScholarTitle);
      }

      // Persist new RP, lifetime XP, level, and streak bonus date in profile
      const profileUpdates: Partial<UserProfile> = {
        seasonRp: Math.round(newRP),
        rp: Math.round(newRP),
        season_base_rp: effectiveBaseRp,
        carryover_rp: effectiveBaseRp,
        rank_title: getRankTier(newRP).name.toUpperCase(),
        lifetime_xp: Math.round(newLifetimeXP),
        lifetimeXp: Math.round(newLifetimeXP),
        xp: Math.round(newLifetimeXP),
        level: Math.round(newLevel),
        levelTitle: newScholarTitle,
      };

      if (appliedStreakBonus || rpBreakdown.goalStreakBonus > 0) {
        profileUpdates.last_streak_bonus_date = todayString;
        profileUpdates.lastStreakBonusDate = todayString;
        try {
          localStorage.setItem('studypulse_last_streak_bonus_date', todayString);
        } catch { }
      }

      updateProfile(profileUpdates);

      // Reset and stop active timer UI/engine IMMEDIATELY before async refetch so Save/Stop button disappears right away
      resetAfterDuplicateOrSave();

      // Trigger Free Fire Post-Match Settlement Modal immediately
      showRankSettlement({
        prevRP,
        newRP,
        breakdown: {
          ...rpBreakdown,
          totalGained: gainedRP,
          sessionRP: gainedRP,
          isOfflinePending: Boolean(currentUserId) && !isServerValidated,
        },
        subjectName: selectedSub.name || 'General Study',
        subjectColor: selectedSub.color || '#10b981',
      });

      if (activeUser?.id) {
        void (async () => {
          try {
            await refetchSessions();
            if (isPremium) {
              checkGoalReached(todayAddedSeconds);
              await refreshGoals();
            }
          } catch (refetchErr) {
            console.warn('StudyTimer: Background refetch failed:', refetchErr);
          }
        })();
      }
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [
    isSaving,
    isRunning,
    startTimeRef,
    clientSessionIdRef,
    syncTimerWithServerTime,
    elapsedSeconds,
    selectedSubject,
    timerMode,
    user,
    currentNotes,
    addSessions,
    soundFx,
    sessions,
    freezeTimerAt,
    resetTimer,
    recordLocalStop,
    setPomodoroCompletedPhase,
    clearPersistedTimer,
    refetchSessions,
    activeTaskId,
    showRankSettlement,
    updateProfile,
    isPremium,
    checkGoalReached,
    refreshGoals,
    isCountdownCompleted,
    countdownTarget,
    pomodoroWorkDuration,
    rankContextState?.seasonRp,
  ]);

  // Check if daily focus goal is reached while timer is running (only counting post-midnight seconds for today)
  useEffect(() => {
    if (!isStudying || !isPremium || !goals.dailyMinutes || goals.dailyMinutes <= 0) return;
    const now = new Date();
    const todayStartMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
    const secondsSinceMidnight = Math.max(0, Math.floor((now.getTime() - todayStartMs) / 1000));
    const todayElapsed = Math.min(elapsedSeconds, secondsSinceMidnight);
    const currentTotalSecs = goals.todaySeconds + todayElapsed;
    if (currentTotalSecs >= goals.dailyMinutes * 60) {
      checkGoalReached(todayElapsed);
    }
  }, [isStudying, isPremium, goals.dailyMinutes, goals.todaySeconds, elapsedSeconds, checkGoalReached]);

  useEffect(() => {
    refetchSessions();
  }, [refetchSessions]);

  // 1. State Persistence Strategy: Persist timer state in localStorage periodically (every second while running or on pause)
  useEffect(() => {
    if (isSaving || !isStudying || elapsedSeconds < 0) return;
    try {
      localStorage.setItem('studyio_timer_seconds', String(elapsedSeconds));
      const subIdOrName = selectedSubject?.id || selectedSubject?.name || selectedSubjectId;
      if (subIdOrName) {
        localStorage.setItem('studyio_timer_subject', subIdOrName);
      }
      localStorage.setItem('studyio_timer_mode', timerMode || 'stopwatch');
      localStorage.setItem('timer-is-active', isPaused ? 'false' : 'true');
      localStorage.setItem('studyio_timer_is_active', isPaused ? 'false' : 'true');
      localStorage.setItem('studyio_timer_is_remote', isRemoteSession ? 'true' : 'false');
      if (isRemoteSession) {
        localStorage.setItem('studyio_remote_ultra_active', isUltraStrict ? 'true' : 'false');
      } else {
        localStorage.removeItem('studyio_remote_ultra_active');
      }
      if (!isPaused) {
        if (!localStorage.getItem('studyio_timer_start_time')) {
          const anchor = getServerNow() - (elapsedSeconds * 1000);
          localStorage.setItem('studyio_timer_start_time', String(anchor));
        }
      } else {
        localStorage.removeItem('studyio_timer_start_time');
      }
      if (timerMode === 'countdown') {
        localStorage.setItem('studyio_timer_countdown_target', String(countdownTarget));
      } else if (timerMode === 'pomodoro') {
        localStorage.setItem('studyio_timer_pomodoro_phase', pomodoroPhase);
      }
    } catch (e) {
      console.warn('Failed to persist timer state to localStorage:', e);
    }
  }, [isSaving, isStudying, elapsedSeconds, isPaused, selectedSubject, selectedSubjectId, timerMode, countdownTarget, pomodoroPhase, isRemoteSession, isUltraStrict]);

  // 2. On Component Mount / Page Load: Check native service or localStorage and recover session
  useEffect(() => {
    let isCancelled = false;

    const restoreSession = async () => {
      if (isSavingRef.current) return;
      try {
        if (isNativeAndroid()) {
          const serviceState = await TimerNotification.getServiceTimerState().catch(() => null);
          if (serviceState?.pendingStop?.hasPendingStop && (serviceState.pendingStop.elapsedSeconds ?? 0) > 0) {
            return;
          }
          if (serviceState && serviceState.isServiceActive && !isCancelled) {
            const {
              isRunning: serviceRunning,
              isPaused: servicePaused,
              mode: serviceMode,
              phase: servicePhase,
              startTime: serviceStartTime,
              elapsedSeconds: serviceElapsed,
              targetSeconds: serviceTarget,
              subject: serviceSubject,
              sessionId: serviceSessionId,
            } = serviceState;
            if (
              serviceSessionId &&
              (savedSessionKeysRef.current.has(serviceSessionId) || stoppedSessionKeysRef.current.has(serviceSessionId))
            ) {
              TimerNotification.stop({
                sessionId: serviceSessionId,
                caller: 'StudyTimer.restoreSession_already_stopped',
              }).catch(() => { });
              return;
            }
            const validatedMode = (serviceMode === 'pomodoro' || serviceMode === 'stopwatch' || serviceMode === 'countdown' ? serviceMode : 'stopwatch') as TimerMode;

            if (validatedMode === 'countdown' && serviceTarget > 0) {
              setCountdownTarget(serviceTarget);
            } else if (validatedMode === 'pomodoro' && servicePhase) {
              setPomodoroPhase(servicePhase === 'break' ? 'shortBreak' : (servicePhase as any));
            }

            const now = getServerNow();
            let currentElapsed = serviceElapsed;
            if (serviceRunning) {
              if (typeof (serviceState as any).baseElapsedSeconds === 'number') {
                currentElapsed = serviceElapsed;
              } else if (serviceStartTime > 0) {
                const effectiveCreatedAt = serviceStartTime - (serviceElapsed * 1000);
                const res = computeElapsedSessionSeconds({
                  startedAt: serviceStartTime,
                  serverNow: now,
                  accumulatedMs: serviceElapsed * 1000,
                  sessionCreatedAt: effectiveCreatedAt,
                  status: 'running',
                });
                currentElapsed = res.elapsedSeconds;
              }
            }

            // Check if Pomodoro work phase completed while app was backgrounded/killed
            const pomoWorkTarget = serviceTarget > 0 ? serviceTarget : pomodoroWorkDuration;
            if (
              validatedMode === 'pomodoro' &&
              (!servicePhase || servicePhase === 'work' || servicePhase === 'focus') &&
              ((pomoWorkTarget > 0 && currentElapsed >= pomoWorkTarget) || Boolean((serviceState as any).isCompleted))
            ) {
              const completedElapsed = pomoWorkTarget > 0 ? pomoWorkTarget : currentElapsed;
              restoreTimerSession(completedElapsed, 'pomodoro', serviceSubject, false, undefined, {
                sessionIdOverride: serviceSessionId || undefined,
              });
              setPomodoroPhase('work');
              setPomodoroCompletedPhase('work');
              return;
            }

            // Check if countdown target was completed while away
            if (
              (validatedMode === 'countdown' && serviceTarget > 0 && currentElapsed >= serviceTarget) ||
              (validatedMode !== 'pomodoro' && Boolean((serviceState as any).isCompleted))
            ) {
              const completedElapsed = serviceTarget > 0 ? serviceTarget : currentElapsed;
              restoreTimerSession(completedElapsed, validatedMode, serviceSubject, false, undefined, {
                sessionIdOverride: serviceSessionId || undefined,
              });
              setIsCountdownCompleted(true);
              return;
            }

            if (serviceRunning) {
              const startAnchorMs = getServerNow() - (currentElapsed * 1000);
              restoreTimerSession(currentElapsed, validatedMode, serviceSubject, true, startAnchorMs, {
                sessionIdOverride: serviceSessionId || undefined,
              });
              return;
            } else if (servicePaused && currentElapsed > 0) {
              restoreTimerSession(currentElapsed, validatedMode, serviceSubject, false, undefined, {
                sessionIdOverride: serviceSessionId || undefined,
              });
              return;
            }
          }
        }

        if (isCancelled) return;

        // Web or native fallback from localStorage
        const savedSecondsStr = localStorage.getItem('studyio_timer_seconds');
        const savedSeconds = savedSecondsStr !== null ? parseInt(savedSecondsStr, 10) : 0;
        const wasActive = localStorage.getItem('timer-is-active') === 'true' || localStorage.getItem('studyio_timer_is_active') === 'true';
        const savedStartTime = parseInt(localStorage.getItem('studyio_timer_start_time') || '0', 10);
        const savedPomodoroCompleted = localStorage.getItem('studyio_timer_pomodoro_completed');
        const isSavedRemote = localStorage.getItem('studyio_timer_is_remote') === 'true';
        const isSavedRemoteUltra = isSavedRemote && localStorage.getItem('studyio_remote_ultra_active') === 'true';
        const remoteRestoreOpts = isSavedRemote
          ? { isRemote: true, isUltraStrict: isSavedRemoteUltra, skipDbSync: true }
          : undefined;

        if ((!isNaN(savedSeconds) && savedSeconds > 0) || (wasActive && savedStartTime > 0) || savedPomodoroCompleted === 'work') {
          const savedSubject = localStorage.getItem('studyio_timer_subject') || undefined;
          const savedMode = localStorage.getItem('studyio_timer_mode') as TimerMode | null;
          const validatedMode = savedMode === 'pomodoro' || savedMode === 'stopwatch' || savedMode === 'countdown' ? savedMode : undefined;
          let restoredPomoPhase = 'work';

          if (validatedMode === 'countdown') {
            const savedTargetStr = localStorage.getItem('studyio_timer_countdown_target');
            if (savedTargetStr) {
              const savedTarget = parseInt(savedTargetStr, 10);
              if (!isNaN(savedTarget) && savedTarget > 0) {
                setCountdownTarget(savedTarget);
              }
            }
          } else if (validatedMode === 'pomodoro') {
            const savedPhase = localStorage.getItem('studyio_timer_pomodoro_phase') as any;
            if (savedPhase === 'work' || savedPhase === 'shortBreak' || savedPhase === 'longBreak') {
              restoredPomoPhase = savedPhase;
              setPomodoroPhase(savedPhase);
            }
          }

          const liveElapsed = wasActive && savedStartTime > 0
            ? Math.max(!isNaN(savedSeconds) && savedSeconds > 0 ? savedSeconds : 0, Math.floor((getServerNow() - savedStartTime) / 1000))
            : (!isNaN(savedSeconds) ? savedSeconds : 0);

          if (
            validatedMode === 'pomodoro' &&
            restoredPomoPhase === 'work' &&
            (savedPomodoroCompleted === 'work' || (pomodoroWorkDuration > 0 && liveElapsed >= pomodoroWorkDuration))
          ) {
            restoreTimerSession(pomodoroWorkDuration, 'pomodoro', savedSubject, false);
            setPomodoroPhase('work');
            setPomodoroCompletedPhase('work');
            return;
          }

          if (wasActive && savedStartTime > 0) {
            let currentCountdownTarget = countdownTarget;
            if (validatedMode === 'countdown') {
              const savedTargetStr = localStorage.getItem('studyio_timer_countdown_target');
              if (savedTargetStr) {
                const t = parseInt(savedTargetStr, 10);
                if (!isNaN(t) && t > 0) currentCountdownTarget = t;
              }
            }

            // Check if countdown target was completed while away
            if (
              validatedMode === 'countdown' &&
              currentCountdownTarget > 0 &&
              liveElapsed >= currentCountdownTarget
            ) {
              restoreTimerSession(currentCountdownTarget, validatedMode, savedSubject, false, undefined, remoteRestoreOpts);
              setIsCountdownCompleted(true);
              return;
            }

            restoreTimerSession(liveElapsed, validatedMode, savedSubject, true, savedStartTime, remoteRestoreOpts);
          } else if (!isNaN(savedSeconds) && savedSeconds > 0) {
            restoreTimerSession(savedSeconds, validatedMode, savedSubject, false, undefined, remoteRestoreOpts);
          }
        }
        // Check if native Android AlarmService is already ringing (unless user already dismissed/disabled it)
        if (isNativeAndroid()) {
          TimerNotification.getAlarmState()
            .then((state) => {
              if (state && state.isRinging && !isCancelled) {
                if (isAlarmDismissedForSession() || !loadTimerAlarmEnabled()) {
                  TimerNotification.cancelAlarm().catch(() => { });
                  TimerNotification.stopAlarm().catch(() => { });
                  return;
                }
                setIsAlarmRinging(true);
                setAlarmModalData({
                  mode: state.mode === 'pomodoro' ? 'pomodoro' : 'countdown',
                  phase: state.phase === 'break' ? 'break' : 'work',
                  subjectName: state.subject || undefined,
                  focusedDurationSeconds: state.durationSeconds > 0 ? state.durationSeconds : undefined,
                });
              }
            })
            .catch(() => { });
        }
      } catch (e) {
        console.warn('Failed to restore timer:', e);
      }
    };

    restoreSessionRef.current = restoreSession;
    restoreSession();
    return () => {
      isCancelled = true;
      restoreSessionRef.current = null;
    };
  }, [restoreTimerSession]);

  // 3. beforeunload event listener: warn user before closing or reloading tab if timer is running or has unsaved progress
  useEffect(() => {
    const hasUnsavedProgress = isRunning || (isStudying && elapsedSeconds > 0) || elapsedSeconds > 0;
    if (!hasUnsavedProgress) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
      return '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isRunning, isStudying, elapsedSeconds]);

  // Auto-reset halfway notification flag when timer is clean/idle at 0 seconds
  useEffect(() => {
    if (!isStudying && elapsedSeconds === 0 && isCountdownHalfwayNotified) {
      setIsCountdownHalfwayNotified(false);
      try {
        localStorage.removeItem('studyio_timer_countdown_halfway_notified');
      } catch { }
    }
  }, [isStudying, elapsedSeconds, isCountdownHalfwayNotified]);

  // Handle Countdown Halfway Notification
  useEffect(() => {
    if (timerMode !== 'countdown' || !isStudying || isCountdownCompleted || isCountdownHalfwayNotified) {
      return;
    }

    const halfwayTarget = Math.floor(countdownTarget / 2);
    if (halfwayTarget > 0 && elapsedSeconds >= halfwayTarget && elapsedSeconds < countdownTarget) {
      setIsCountdownHalfwayNotified(true);
      try {
        localStorage.setItem('studyio_timer_countdown_halfway_notified', 'true');
      } catch { }

      const remainingSeconds = Math.max(0, countdownTarget - elapsedSeconds);
      const remainingText = formatSeconds(remainingSeconds);

      toast(`Halfway there! ⏳ 50% of your countdown complete (${remainingText} remaining)`, {
        id: 'countdown-halfway-toast',
        icon: '⏱️',
        duration: 5000,
      });

      notify('countdown_halfway', {
        body: `50% of your countdown completed (${remainingText} remaining). Keep up the great focus!`,
      });
    }
  }, [timerMode, isStudying, elapsedSeconds, countdownTarget, isCountdownCompleted, isCountdownHalfwayNotified]);

  // Handle Countdown Completion
  useEffect(() => {
    if (
      timerMode === 'countdown' &&
      isStudying &&
      elapsedSeconds >= countdownTarget &&
      !isCountdownCompleted &&
      !hasCountdownCompletedFiredRef.current
    ) {
      hasCountdownCompletedFiredRef.current = true;
      isSavingRef.current = false;
      setIsCountdownCompleted(true);
      hapticSuccess();
      try {
        localStorage.setItem('studyio_timer_countdown_completed', 'true');
        if (!localStorage.getItem('studyio_timer_completed_at')) {
          localStorage.setItem('studyio_timer_completed_at', String(getServerNow()));
        }
      } catch { }
      pauseTimer();
      // Keep native completed notification and persisted state alive until session is saved or discarded
      if (!isNativeAndroid()) {
        notify('countdown_completed', {
          body: 'Your timer is up! Click Save session to record your progress.',
        });
      }
      confetti({ particleCount: 70, spread: 70, origin: { y: 0.6 } });
      setIsFocusModeOpen(false);
      exitFullscreenSafely();

      // Trigger 5-minute alarm if enabled for countdown / ultra strict and not already fired/dismissed
      if (isAlarmEnabled && !isAlarmDismissedForSession()) {
        let alreadyFired = false;
        try {
          alreadyFired = localStorage.getItem('studyio_timer_alarm_fired') === 'countdown';
          if (!alreadyFired) {
            localStorage.setItem('studyio_timer_alarm_fired', 'countdown');
          }
        } catch { }
        if (!alreadyFired) {
          soundFx.startTimerAlarm(300);
          setIsAlarmRinging(true);
          setAlarmModalData({
            mode: 'countdown',
            isUltraStrict,
            subjectName: selectedSubject?.name,
            focusedDurationSeconds: countdownTarget,
          });
        }
      }
    }
  }, [timerMode, isStudying, elapsedSeconds, countdownTarget, isCountdownCompleted, pauseTimer, setIsFocusModeOpen, isAlarmEnabled, isUltraStrict, selectedSubject?.name, isAlarmDismissedForSession]);

  // Handle Pomodoro Work / Break Completion Alarm
  const prevPomodoroCompletedPhaseRef = useRef<PomodoroCompletedPhase>(null);
  useEffect(() => {
    if (
      timerMode === 'pomodoro' &&
      pomodoroCompletedPhase &&
      pomodoroCompletedPhase !== prevPomodoroCompletedPhaseRef.current
    ) {
      const fireKey = `pomodoro_${pomodoroCompletedPhase}`;
      let alreadyFired = false;
      try {
        alreadyFired = localStorage.getItem('studyio_timer_alarm_fired') === fireKey;
      } catch { }

      if (isAlarmEnabled && !isAlarmDismissedForSession() && !alreadyFired) {
        try {
          localStorage.setItem('studyio_timer_alarm_fired', fireKey);
        } catch { }
        soundFx.startTimerAlarm(300);
        setIsAlarmRinging(true);
        setAlarmModalData({
          mode: 'pomodoro',
          phase: pomodoroCompletedPhase === 'work' ? 'work' : 'break',
          subjectName: selectedSubject?.name,
          focusedDurationSeconds: pomodoroCompletedPhase === 'work' ? pomodoroWorkDuration : pomodoroBreakDuration,
        });
      }
    }
    prevPomodoroCompletedPhaseRef.current = pomodoroCompletedPhase;
  }, [timerMode, pomodoroCompletedPhase, isAlarmEnabled, selectedSubject?.name, pomodoroWorkDuration, pomodoroBreakDuration, isAlarmDismissedForSession]);

  // Alarm action handlers
  const handleDismissAlarm = useCallback(() => {
    isSavingRef.current = false;
    alarmDismissedRef.current = true;
    try {
      localStorage.setItem('studyio_timer_alarm_dismissed', 'true');
    } catch { }
    soundFx.stopTimerAlarm();
    if (isNativeAndroid()) {
      TimerNotification.cancelAlarm().catch(() => { });
      TimerNotification.stopAlarm().catch(() => { });
    }
    setIsAlarmRinging(false);
    setAlarmModalData(null);
  }, [soundFx]);

  const handleSnoozeAlarm = useCallback(() => {
    handleDismissAlarm();
    if (timerMode === 'countdown') {
      const nextTarget = countdownTarget + 300;
      setCountdownTarget(nextTarget);
      setIsCountdownCompleted(false);
      try {
        localStorage.removeItem('studyio_timer_countdown_completed');
      } catch { }
      resumeTimer();
      toast.success('Snoozed for 5 minutes', { icon: '⏰' });
    }
  }, [handleDismissAlarm, timerMode, countdownTarget, setCountdownTarget, resumeTimer]);

  const handleStartBreakFromAlarm = useCallback(() => {
    handleDismissAlarm();
    try {
      localStorage.removeItem('studyio_timer_alarm_dismissed');
      localStorage.removeItem('studyio_timer_alarm_fired');
    } catch { }
    alarmDismissedRef.current = false;
    saveAndStartBreak();
  }, [handleDismissAlarm, saveAndStartBreak]);

  const handleStartFocusFromAlarm = useCallback(() => {
    handleDismissAlarm();
    try {
      localStorage.removeItem('studyio_timer_alarm_dismissed');
      localStorage.removeItem('studyio_timer_alarm_fired');
    } catch { }
    alarmDismissedRef.current = false;
    setPomodoroCompletedPhase(null);
    handleStartSession();
  }, [handleDismissAlarm, setPomodoroCompletedPhase, handleStartSession]);

  const handleSaveAndContinueFromAlarm = useCallback(async () => {
    handleDismissAlarm();
    triggerHaptic('medium');
    if (timerMode === 'countdown') {
      const savingToastId = toast.loading('Saving focus session...', { id: 'saving-session' });
      try {
        await handleStopAndSave(countdownTarget);
      } catch (err: any) {
        console.error('[StudyTimer] Error in handleSaveAndContinueFromAlarm:', err);
      } finally {
        toast.dismiss(savingToastId);
        setIsSaving(false);
        isSavingRef.current = false;
      }
    } else if (timerMode === 'pomodoro') {
      if (alarmModalData?.phase === 'work') {
        saveAndStartBreak();
      } else {
        handleStartSession();
      }
    }
  }, [handleDismissAlarm, timerMode, countdownTarget, handleStopAndSave, alarmModalData?.phase, saveAndStartBreak, handleStartSession]);

  // Synchronize native Android alarm actions & intent deep link events with WebView
  useEffect(() => {
    const handleStop = () => {
      handleDismissAlarm();
    };
    const handleSnooze = () => {
      handleSnoozeAlarm();
    };
    const handleSave = () => {
      handleSaveAndContinueFromAlarm();
    };
    const handleOpenAlarm = (e: any) => {
      if (isAlarmDismissedForSession() || !loadTimerAlarmEnabled()) {
        if (isNativeAndroid()) {
          TimerNotification.cancelAlarm().catch(() => { });
          TimerNotification.stopAlarm().catch(() => { });
        }
        return;
      }
      const detail = e.detail;
      setIsAlarmRinging(true);
      setAlarmModalData({
        mode: detail?.mode || 'countdown',
        phase: detail?.phase || 'work',
        subjectName: detail?.subject || selectedSubject?.name,
        focusedDurationSeconds: detail?.duration || countdownTarget,
      });
    };

    window.addEventListener('studyio:alarm-stop', handleStop);
    window.addEventListener('studyio:alarm-snooze', handleSnooze);
    window.addEventListener('studyio:alarm-save', handleSave);
    window.addEventListener('studyio:open-alarm', handleOpenAlarm);

    return () => {
      window.removeEventListener('studyio:alarm-stop', handleStop);
      window.removeEventListener('studyio:alarm-snooze', handleSnooze);
      window.removeEventListener('studyio:alarm-save', handleSave);
      window.removeEventListener('studyio:open-alarm', handleOpenAlarm);
    };
  }, [handleDismissAlarm, handleSnoozeAlarm, handleSaveAndContinueFromAlarm, selectedSubject?.name, countdownTarget, isAlarmDismissedForSession]);

  // Unified Alarm toggle handler
  const handleToggleAlarm = useCallback(() => {
    triggerHaptic('light');
    const next = !isAlarmEnabled;
    setIsAlarmEnabled(next);
    saveTimerAlarmEnabled(next);
    if (!next) {
      alarmDismissedRef.current = true;
      try {
        localStorage.setItem('studyio_timer_alarm_dismissed', 'true');
      } catch { }
      soundFx.stopTimerAlarm();
      setIsAlarmRinging(false);
      setAlarmModalData(null);
      if (isNativeAndroid()) {
        TimerNotification.cancelAlarm().catch(() => { });
        TimerNotification.stopAlarm().catch(() => { });
      }
    } else {
      alarmDismissedRef.current = false;
      try {
        localStorage.removeItem('studyio_timer_alarm_dismissed');
      } catch { }
    }
  }, [isAlarmEnabled, triggerHaptic, soundFx]);

  // Filtered sessions for Today & Yesterday (split cleanly at local midnight + 4 AM grace boundaries)
  const localDaySegments = useMemo(() => {
    const valid = sessions.filter(s => {
      const duration = Number(s.durationSeconds ?? (s as any).duration_seconds ?? (s as any).duration ?? 0);
      if (duration <= 0) return false;
      const rawName = (s.subject_name || s.subjectName || (s as any).subject?.name || (s as any).subject || '').trim().toLowerCase();
      return rawName !== 'unassigned';
    });
    return expandSessionsWithLateNightGrace(valid);
  }, [sessions]);

  const todaySessions = useMemo(() => {
    const todayStr = getLocalDateString(new Date(), 0);
    return localDaySegments.filter(s => s.dateKey === todayStr);
  }, [localDaySegments]);

  const yesterdaySessions = useMemo(() => {
    const yesterdayStr = getLocalDateString(new Date(), -1);
    return localDaySegments.filter(s => s.dateKey === yesterdayStr);
  }, [localDaySegments]);

  // Overview metrics (Today & Yesterday) - calculated strictly merging overlapping sessions to prevent 2x cheat
  const overviewTodaySeconds = useMemo(() => {
    return calculateNonOverlappingSeconds(todaySessions);
  }, [todaySessions]);
  const overviewTodaySessionsCount = todaySessions.length;

  const yesterdayTotalSeconds = useMemo(() => {
    return calculateNonOverlappingSeconds(yesterdaySessions);
  }, [yesterdaySessions]);
  const yesterdaySessionsCount = yesterdaySessions.length;

  // Calculate today's subject study time (completed sessions only to avoid active ticking re-evaluations)
  const todaySubjectSeconds = useMemo(() => {
    if (!selectedSubject?.id) return 0;
    const subjSessions = todaySessions.filter(s => s && s.subjectId === selectedSubject.id);
    return calculateNonOverlappingSeconds(subjSessions);
  }, [todaySessions, selectedSubject?.id]);

  const shouldReduceMotion = useReducedMotion() ?? false;

  // Time calculations strictly for display
  let displayTime = formatSeconds(elapsedSeconds);
  let ringPercent = 0;
  let litCount = 0;

  if (timerMode === 'pomodoro') {
    const target = pomodoroPhase === 'work' ? pomodoroWorkDuration : pomodoroBreakDuration;
    const remaining = Math.max(0, target - elapsedSeconds);
    displayTime = formatSeconds(remaining);
    const fraction = target > 0 ? Math.max(0, Math.min(1, remaining / target)) : 0;
    litCount = isStudying ? Math.round(fraction * 60) : 0;
    ringPercent = isStudying ? fraction * 100 : 0;
  } else if (timerMode === 'countdown') {
    const target = countdownTarget;
    const remaining = isCountdownCompleted ? 0 : Math.max(0, target - elapsedSeconds);
    displayTime = formatSeconds(remaining);
    const fraction = target > 0 ? Math.max(0, Math.min(1, remaining / target)) : 0;
    litCount = isCountdownCompleted ? 60 : (isStudying ? Math.round(fraction * 60) : 0);
    ringPercent = isCountdownCompleted ? 100 : (isStudying ? fraction * 100 : 0);
  } else {
    displayTime = formatSeconds(elapsedSeconds);
    litCount = 0;
    ringPercent = 0;
  }

  // Derive status text in sentence case
  let statusText = 'Ready';
  if (isCountdownCompleted) {
    statusText = 'Completed';
  } else if (isUltraStrict) {
    statusText = isStudying ? (isPaused ? 'Paused' : 'Ultra Focus') : 'Ultra Focus Mode';
  } else if (timerMode === 'pomodoro') {
    if (isPaused) {
      statusText = 'Paused';
    } else if (isStudying) {
      statusText = pomodoroPhase === 'work' ? 'Focus' : 'Break';
    } else {
      statusText = pomodoroPhase === 'work' ? 'Ready' : 'Break time';
    }
  } else if (isPaused) {
    statusText = 'Paused';
  } else if (isStudying) {
    statusText = 'Studying';
  } else {
    statusText = 'Ready';
  }

  const ambientLabel = activeAtmosphereOption?.label || 'Silent';

  // Muted teal-gray (#5A6B6A) for General Focus, neutral slate-gray (#64748B) when no subject is selected
  const subjectColor = !selectedSubject
    ? '#64748B'
    : selectedSubject?.color || '#10B981';

  // Recent 4 sessions (filtering unassigned / null-subject sessions)
  const recentSessions = [...sessions]
    .filter(s => {
      const name = (s.subject_name || s.subjectName || (s as any).subject?.name || (s as any).subject || '').trim().toLowerCase();
      return name && name !== 'unassigned' && (s.subjectId || (s as any).subject_id);
    })
    .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())
    .slice(0, 4);

  // Dynamic Motivation & Boost Messaging - memoized based on saved sessions and locked quote
  const { primaryBoostMessage, secondaryBoostMessage } = useMemo(() => {
    if (isLoading) {
      return {
        primaryBoostMessage: 'Ready to begin your session.',
        secondaryBoostMessage: 'hover:scale-[1.02]',
      };
    }

    const currentStreak = user?.streakDays ?? 0;
    const focusMinutes = Math.floor(overviewTodaySeconds / 60);
    const sessionCount = todaySessions.length;

    let primary = '';
    let secondary = '';

    // 1. Streak-based evaluation
    if (currentStreak >= 30) {
      primary = "30-day streak! You've basically made this a lifestyle.";
    } else if (currentStreak >= 14) {
      primary = "Two weeks strong — this is becoming a habit now.";
    } else if (currentStreak >= 7) {
      primary = "7-day streak! Consistency is compounding.";
    } else if (currentStreak >= 3) {
      primary = `You're on a ${currentStreak}-day streak — don't break the chain.`;
    } else if (currentStreak === 2) {
      primary = "You're on a 2-day streak — don't break the chain.";
    } else if (currentStreak === 1) {
      primary = "Day 1 logged. Come back tomorrow to start a streak.";
    }

    // 2. Session-length based evaluation (based on completed focus time)
    let sessionMsg = '';
    if (focusMinutes >= 240) {
      sessionMsg = '4+ hours today. Seriously — consider a break.';
    } else if (focusMinutes >= 120) {
      sessionMsg = '2 hours of deep focus already. Great pace.';
    } else if (focusMinutes >= 25) {
      sessionMsg = 'Nice, you completed a full focus block today.';
    }

    // Priority & secondary combining logic
    if (primary) {
      if (sessionMsg) {
        secondary = sessionMsg;
      }
    } else if (sessionMsg) {
      primary = sessionMsg;
    } else if (currentStreak === 0 && overviewTodaySeconds === 0 && sessionCount === 0) {
      // Locked quote evaluated once on page load
      primary = lockedEmptyQuote;
    } else {
      primary = 'No pressure — just hit Start and your streak begins.';
    }

    return {
      primaryBoostMessage: primary,
      secondaryBoostMessage: secondary,
    };
  }, [isLoading, user?.streakDays, overviewTodaySeconds, todaySessions.length, lockedEmptyQuote]);

  return (
    <div className="max-w-[520px] w-full h-full max-h-full mx-auto flex flex-col items-center justify-between px-3 sm:px-6 pt-1 sm:pt-2 pb-1 select-none relative overflow-hidden">
      {/* Subject Manager Modal */}
      {isManageSubjectsOpen && (
        <ErrorBoundary
          fallbackTitle="Subject Manager"
          resetKey={isManageSubjectsOpen}
          onClose={() => setIsManageSubjectsOpen(false)}
        >
          <SubjectManager
            isOpen={isManageSubjectsOpen}
            onClose={() => setIsManageSubjectsOpen(false)}
          />
        </ErrorBoundary>
      )}

      {/* Top Section: Alerts + Mode Selector + Subject Chip */}
      <div className="w-full flex flex-col items-center shrink-0">
        {/* Subject warning banner */}
        {subjectWarning && (
          <div className="w-full max-w-sm mb-2 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs font-medium backdrop-blur-md shadow-lg shadow-amber-500/10">
            <div className="flex items-center gap-2">
              <span>⚠️</span>
              <span>
                {activeSubjects.length === 0 ? 'Please add a subject before starting.' : 'Please select a subject before starting.'}
              </span>
            </div>
            <button
              onClick={() => setSubjectWarning(false)}
              className="p-1 rounded-lg hover:bg-amber-500/20 text-amber-300 transition-colors cursor-pointer"
              title="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}


        {/* Break Over Alert Banner */}
        {pomodoroCompletedPhase === 'break' && (
          <div className="w-full max-w-md mb-2 flex items-center justify-between gap-3 px-3.5 py-2 rounded-2xl bg-white/[0.04] border border-white/10 text-xs text-white backdrop-blur-md shadow-lg">
            <div className="flex items-center gap-2.5">
              <Flame className="w-4 h-4 text-amber-400" />
              <div>
                <div className="text-sm font-semibold text-white">Break over, ready to study?</div>
                <div className="text-[11px] text-zinc-400">Timer switched back to focus mode.</div>
              </div>
            </div>
            <button
              onClick={() => setPomodoroCompletedPhase(null)}
              className="p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white transition-colors cursor-pointer"
              title="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Controls motion container: fades in and rises 8px over 250ms */}
        <motion.div
          initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
          className="w-full flex flex-col items-center shrink-0"
        >
          {/* 1. Mode selector */}
          <div className="w-full max-w-[340px] flex items-center justify-center min-h-[38px]">
            <div className="relative inline-flex items-center p-1 bg-fg/[0.04] border border-fg/[0.08] rounded-full shadow-card">
              {(['stopwatch', 'countdown', 'pomodoro'] as TimerMode[]).map((mode) => {
                const isActive = timerMode === mode;
                const label = mode === 'stopwatch' ? 'Stopwatch' : mode === 'countdown' ? 'Countdown' : 'Pomodoro';
                return (
                  <button
                    key={mode}
                    type="button"
                    disabled={isStudying || isCountdownCompleted}
                    onClick={() => {
                      if (!isStudying && !isCountdownCompleted) {
                        syncTimerMode(mode, false);
                        if (mode === 'countdown') {
                          setIsCountdownHalfwayNotified(false);
                          try {
                            localStorage.removeItem('studyio_timer_countdown_halfway_notified');
                          } catch { }
                        }
                      }
                    }}
                    className={`relative px-4 py-1.5 text-xs font-medium rounded-full transition-colors z-10 ${isActive ? 'text-[var(--text)]' : 'text-[var(--text-dim)] hover:text-[var(--text)]'
                      } ${isStudying || isCountdownCompleted ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
                  >
                    {isActive && (
                      <motion.div
                        layoutId="activeTimerMode"
                        className="absolute inset-0 bg-fg/[0.12] [[data-theme='paper']_&]:bg-[var(--surface)] border border-fg/[0.1] [[data-theme='paper']_&]:border-[var(--border-strong)] rounded-full shadow-card"
                        transition={shouldReduceMotion ? { duration: 0 } : { type: 'tween', duration: 0.2 }}
                      />
                    )}
                    <span className="relative z-10">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Subject chip - quiet skeleton while study mode is loading; hidden in Focus mode; normal in Subject mode */}
          {studyModeLoading ? (
            <div className="relative mt-2 sm:mt-2.5 mb-1 z-30">
              <div
                className="relative inline-flex items-center justify-center min-w-[220px] sm:min-w-[260px] max-w-[340px] h-[44px] sm:h-[48px] px-8 sm:px-10 rounded-full border border-[var(--border)] bg-[var(--surface)] opacity-50 animate-pulse"
                aria-hidden="true"
              >
                <div className="flex items-center justify-center gap-2.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--border-strong)]" />
                  <span className="w-24 h-3.5 rounded bg-[var(--border-strong)]" />
                </div>
              </div>
            </div>
          ) : isFocus ? null : (
            <div className="relative mt-2 sm:mt-2.5 mb-1 z-30">
              <button
                type="button"
                onClick={(e) => {
                  if (activeSubjects.length === 0) {
                    handleOpenSubjectManager(e);
                  } else {
                    setShowDropdown(!showDropdown);
                  }
                }}
                disabled={isStudying || isRemoteTransitioning}
                className={`relative inline-flex items-center justify-center min-w-[220px] sm:min-w-[260px] max-w-[340px] px-8 sm:px-10 py-2.5 sm:py-3 rounded-full border bg-[var(--surface)] hover:bg-[var(--surface-2)] active:scale-[0.98] transition-all text-sm font-semibold cursor-pointer shadow-card ${subjectWarning
                  ? 'border-amber-500/60 ring-1 ring-amber-500/30'
                  : 'border-[var(--border)] hover:border-[var(--border-strong)]'
                  } ${isStudying ? 'opacity-90 cursor-not-allowed' : ''}`}
              >
                <div className="flex items-center justify-center gap-2.5 min-w-0 max-w-full">
                  <span
                    className="w-2.5 h-2.5 rounded-full flex-shrink-0 shadow-[0_0_8px_rgba(255,255,255,0.2)]"
                    style={{
                      backgroundColor: selectedSubject
                        ? (selectedSubject.color || '#10B981')
                        : activeSubjects.length === 0
                          ? 'var(--accent)'
                          : '#71717A',
                    }}
                  />
                  <span className={`truncate text-sm sm:text-[15px] ${selectedSubject ? 'text-[var(--text)] font-semibold' : 'text-[var(--text-dim)] font-medium'}`}>
                    {selectedSubject?.name || 'Choose a subject'}
                  </span>
                  {isStudying && (
                    <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-fg/[0.08] text-[var(--text-dim)] flex-shrink-0">
                      Locked
                    </span>
                  )}
                </div>
                <ChevronDown className={`absolute right-4 sm:right-5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-dim)] flex-shrink-0 transition-transform duration-200 pointer-events-none ${showDropdown ? 'rotate-180' : ''}`} />
              </button>

              {/* Subject Dropdown Popover */}
              {showDropdown && !isStudying && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowDropdown(false)} />
                  <div className="absolute top-full left-1/2 -translate-x-1/2 mt-2 w-72 bg-[var(--surface)] backdrop-blur-xl border border-[var(--border-strong)] rounded-2xl p-2.5 shadow-card z-50 text-[var(--text)]">
                    <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-[var(--text-dim)] border-b border-fg/[0.06] mb-1">
                      Select subject
                    </div>
                    <div
                      className="max-h-56 overflow-y-auto space-y-0.5 no-scrollbar [&::-webkit-scrollbar]:hidden"
                      style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
                    >
                      {activeSubjects.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => {
                            setSelectedSubjectId(sub.id);
                            setShowDropdown(false);
                            setSubjectWarning(false);
                          }}
                          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs sm:text-sm transition-colors cursor-pointer ${sub.id === selectedSubjectId
                            ? 'bg-fg/[0.1] text-[var(--text)] font-medium'
                            : 'text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.05]'
                            }`}
                        >
                          <div className="flex items-center gap-2.5 truncate">
                            <span
                              className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                              style={{ backgroundColor: sub.color || '#10B981' }}
                            />
                            <span className="truncate">{sub.name}</span>
                          </div>
                          <span className="text-[10px] font-mono text-[var(--text-dim)] ml-2 shrink-0">
                            {Math.floor((sub.targetMinutesPerDay || 60) / 60)}h goal
                          </span>
                        </button>
                      ))}
                    </div>
                    <div className="pt-2 mt-2 border-t border-fg/[0.06]">
                      <button
                        type="button"
                        onClick={handleOpenSubjectManager}
                        className="w-full flex items-center justify-center gap-2 py-1.5 rounded-lg text-xs font-medium text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.05] transition-colors cursor-pointer"
                      >
                        <FolderPlus className="w-3.5 h-3.5 text-[var(--text-dim)]" />
                        <span>Manage subjects</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </motion.div>
      </div>

      {/* 3. The Dial (flex-1 min-h-0 centers vertically and absorbs remaining height) */}
      <div className="w-full flex-1 min-h-0 flex items-center justify-center my-auto py-1">
        <motion.div
          initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, delay: shouldReduceMotion ? 0 : 0.08, ease: 'easeOut' }}
          className="w-full h-full min-h-0 flex items-center justify-center"
        >
          <TimerDial
            displayTime={displayTime}
            ringPercent={ringPercent}
            litCount={litCount}
            statusText={statusText}
            subjectName={undefined}
            isRunning={isRunning}
            isPaused={isPaused}
            isStudying={isStudying}
            shouldReduceMotion={shouldReduceMotion}
            timerMode={timerMode}
            onStartCountdownEdit={() => setIsEditingCountdown(true)}
            pomodoroPreset={pomodoroPreset}
            onSelectPomodoroPreset={setPomodoroPreset}
          />
        </motion.div>
      </div>

      {/* Bottom Section: Primary Button Stack + Atmosphere/Focus + Today (shrink-0, pinned to bottom) */}
      <div className="w-full flex flex-col items-center shrink-0 mt-auto pb-0.5 sm:pb-1">
        {/* Auto-Close Notice Banner */}
        {autoCloseNotice && (
          <div className="w-full max-w-md mx-auto mb-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5 text-amber-200 text-xs animate-in fade-in duration-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold text-amber-300">Session Auto-Closed</p>
              <p className="text-amber-200/80 mt-0.5">{autoCloseNotice}</p>
            </div>
            <button
              type="button"
              onClick={dismissAutoCloseNotice}
              className="p-1 text-amber-400 hover:text-amber-200 transition-colors"
              aria-label="Dismiss notice"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* 4. Primary Button Stack */}
        <div className="w-full flex items-center justify-center mt-1.5 mb-2.5 relative">
          {/* Timer Alarm Toggle Button (Mobile: zero-height absolute overlay above Start so dial never shifts on Countdown/Pomodoro) */}
          {(timerMode === 'countdown' || timerMode === 'pomodoro') && !isCountdownCompleted && !pomodoroCompletedPhase && (
            <div className="flex sm:hidden items-center justify-center absolute -top-11 left-1/2 -translate-x-1/2 z-10">
              <button
                type="button"
                onClick={handleToggleAlarm}
                className={`w-9 h-9 rounded-full border flex items-center justify-center transition-all cursor-pointer select-none active:scale-95 ${isAlarmEnabled
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-400 shadow-[0_0_10px_rgba(245,158,11,0.25)]'
                  : 'border-fg/[0.08] bg-fg/[0.03] hover:bg-fg/[0.08] text-[var(--text-dim)] hover:text-[var(--text)]'
                  }`}
                title={isAlarmEnabled ? 'Timer Alarm: ON (Click to turn off)' : 'Timer Alarm: OFF (Click to turn on)'}
                aria-label={isAlarmEnabled ? 'Timer Alarm: ON' : 'Timer Alarm: OFF'}
              >
                {isAlarmEnabled ? (
                  <Bell className="w-4 h-4 text-amber-400 shrink-0" />
                ) : (
                  <BellOff className="w-4 h-4 text-[var(--text-dim)] shrink-0" />
                )}
              </button>
            </div>
          )}
          {isCountdownCompleted ? (
            <div className="flex flex-col items-center gap-2 w-full max-w-[360px] animate-in fade-in zoom-in-95 duration-200">
              <div className="flex items-center gap-2.5 w-full justify-center">
                <button
                  type="button"
                  onClick={async () => {
                    toast.dismiss();
                    // Immediately silence & disarm alarm so save proceeds unhindered
                    soundFx.stopTimerAlarm();
                    setIsAlarmRinging(false);
                    setAlarmModalData(null);
                    triggerHaptic('medium');
                    const savingToastId = toast.loading('Saving focus session...', { id: 'saving-session' });
                    try {
                      await handleStopAndSave(countdownTarget);
                    } catch (err: any) {
                      console.error('[StudyTimer] Error in handleStopAndSave:', err);
                      toast.error('Failed to save session. Retrying...', { id: savingToastId });
                    } finally {
                      toast.dismiss(savingToastId);
                      setIsSaving(false);
                      isSavingRef.current = false;
                    }
                  }}
                  disabled={isSaving}
                  className="flex-1 h-[52px] rounded-full font-bold text-sm active:scale-[0.98] transition-all duration-120 flex items-center justify-center gap-2 relative z-20 cursor-pointer pointer-events-auto text-[var(--accent-contrast)] bg-[var(--accent)] hover:brightness-105 disabled:opacity-50 shadow-lg shadow-[0_0_20px_var(--glow)]"
                >
                  {isSaving ? (
                    <>
                      <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4 stroke-[2.5]" />
                      <span>Save session</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleRequestReset}
                  disabled={isSaving}
                  className="w-12 h-[52px] rounded-full border border-fg/20 bg-fg/[0.04] hover:bg-fg/[0.08] text-[var(--text-dim)] hover:text-[var(--text)] active:scale-[0.98] transition-transform duration-120 flex items-center justify-center relative z-20 cursor-pointer pointer-events-auto shrink-0 disabled:opacity-50"
                  title="Reset without saving"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[11px] sm:text-xs text-[var(--text-dim)] font-mono select-none whitespace-nowrap text-center">
                Countdown complete ({formatSeconds(countdownTarget)}). Save to claim your RP &amp; XP!
              </p>
            </div>
          ) : pomodoroCompletedPhase === 'work' ? (
            <div className="flex items-center gap-2.5 w-full max-w-[360px] justify-center">
              <button
                onClick={async () => {
                  if (isSaving || isSavingRef.current) return;
                  isSavingRef.current = true;
                  setIsSaving(true);
                  alarmDismissedRef.current = false;
                  soundFx.stopTimerAlarm();
                  if (isNativeAndroid()) {
                    TimerNotification.cancelAlarm().catch(() => { });
                    TimerNotification.stopAlarm().catch(() => { });
                  }
                  setIsAlarmRinging(false);
                  setAlarmModalData(null);
                  try {
                    await saveAndStartBreak();
                  } catch (err) {
                    console.error('[StudyTimer] Error in saveAndStartBreak:', err);
                    toast.error('Failed to save session. Please try again.');
                  } finally {
                    isSavingRef.current = false;
                    setIsSaving(false);
                  }
                }}
                disabled={isSaving || isRemoteTransitioning}
                className="flex-1 h-[52px] rounded-full font-medium text-sm active:scale-[0.98] transition-transform duration-120 flex items-center justify-center gap-2 text-[var(--accent-contrast)] bg-[var(--accent)] hover:brightness-105 cursor-pointer disabled:opacity-50 shadow-sm"
              >
                {isSaving ? (
                  <>
                    <div className="w-4 h-4 border-2 border-[var(--accent-contrast)] border-t-transparent rounded-full animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Coffee className="w-4 h-4 fill-current" />
                    <span>Save &amp; start break</span>
                  </>
                )}
              </button>
              <button
                onClick={async () => {
                  if (isSaving || isSavingRef.current) return;
                  isSavingRef.current = true;
                  setIsSaving(true);
                  alarmDismissedRef.current = false;
                  soundFx.stopTimerAlarm();
                  if (isNativeAndroid()) {
                    TimerNotification.cancelAlarm().catch(() => { });
                    TimerNotification.stopAlarm().catch(() => { });
                  }
                  setIsAlarmRinging(false);
                  setAlarmModalData(null);
                  try {
                    await skipPomodoroBreak();
                  } finally {
                    isSavingRef.current = false;
                    setIsSaving(false);
                  }
                }}
                disabled={isSaving || isRemoteTransitioning}
                className="px-5 h-[52px] rounded-full border border-fg/20 bg-fg/[0.04] hover:bg-fg/[0.08] text-[var(--text)] font-medium text-sm active:scale-[0.98] transition-transform duration-120 cursor-pointer disabled:opacity-50"
              >
                <span>Skip</span>
              </button>
            </div>
          ) : timerMode === 'pomodoro' && pomodoroPhase === 'shortBreak' ? (
            isPaused ? (
              <div className="flex items-center gap-2.5 w-[min(280px,85vw)] sm:w-[260px] justify-center">
                <button
                  onClick={() => {
                    alarmDismissedRef.current = false;
                    try {
                      localStorage.removeItem('studyio_timer_alarm_dismissed');
                      localStorage.removeItem('studyio_timer_alarm_fired');
                    } catch { }
                    startPomodoroBreak();
                  }}
                  disabled={isSaving || isRemoteTransitioning}
                  className="flex-1 h-[52px] rounded-full font-medium text-sm text-[var(--accent-contrast)] bg-[var(--accent)] hover:brightness-105 active:scale-[0.98] transition-transform duration-120 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Start break</span>
                </button>
                <button
                  onClick={handleReset}
                  disabled={isSaving || isRemoteTransitioning}
                  className="px-5 h-[52px] rounded-full border border-fg/20 bg-fg/[0.04] hover:bg-fg/[0.08] text-[var(--text)] font-medium text-sm active:scale-[0.98] transition-transform duration-120 cursor-pointer disabled:opacity-50"
                >
                  <span>Skip</span>
                </button>
              </div>
            ) : (
              <button
                onClick={handleReset}
                disabled={isSaving || isRemoteTransitioning}
                className="w-[min(280px,85vw)] sm:w-[240px] h-[52px] rounded-full border border-fg/20 bg-fg/[0.04] hover:bg-fg/[0.08] text-[var(--text)] font-medium text-sm active:scale-[0.98] transition-transform duration-120 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <span>End break</span>
              </button>
            )
          ) : pomodoroCompletedPhase === 'break' ? (
            <div className="flex flex-col items-center">
              <button
                onClick={() => {
                  setPomodoroCompletedPhase(null);
                  handleStartSession();
                }}
                disabled={isSaving || isRemoteTransitioning}
                className="btn-primary-action w-[min(280px,85vw)] sm:w-[240px] h-[52px] rounded-full font-semibold text-sm text-[var(--accent-contrast)] bg-[var(--accent)] hover:brightness-105 active:scale-[0.98] transition-transform duration-120 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm"
              >
                <Flame className="w-4 h-4 fill-current" />
                <span>Start focus session</span>
              </button>
            </div>
          ) : !isStudying ? (
            <div className="flex flex-col items-center relative">
              {firstSessionHintVisible && (
                <div
                  role="status"
                  className="mb-3 px-3.5 py-2 rounded-full bg-white text-black text-xs font-semibold shadow-xl flex items-center gap-2 relative"
                >
                  <span>Start your first session</span>
                  <button
                    type="button"
                    aria-label="Dismiss hint"
                    onClick={(e) => {
                      e.stopPropagation();
                      dismissFirstSessionHint();
                    }}
                    className="w-5 h-5 rounded-full inline-flex items-center justify-center hover:bg-black/10 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3 h-3 rotate-45 bg-white"
                  />
                </div>
              )}
              {isFocus ? (
                <button
                  type="button"
                  onClick={handleStartSession}
                  disabled={isSaving || isRemoteTransitioning}
                  className="btn-primary-action w-[min(280px,85vw)] sm:w-[240px] h-[52px] rounded-full font-semibold text-sm text-[var(--accent-contrast)] bg-[var(--accent)] shadow-sm hover:brightness-105 active:scale-[0.98] transition-transform duration-120 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Start focus</span>
                </button>
              ) : !selectedSubject?.id ? (
                <button
                  type="button"
                  onClick={(e) => {
                    if (activeSubjects.length === 0) {
                      handleOpenSubjectManager(e);
                    } else {
                      setShowDropdown(true);
                    }
                  }}
                  className="w-[min(280px,85vw)] sm:w-[240px] h-[52px] rounded-full font-medium text-sm bg-fg/[0.08] text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.12] border border-fg/[0.06] active:scale-[0.98] transition-transform duration-120 flex items-center justify-center gap-2 cursor-pointer text-center px-4"
                  title="Choose a subject to start"
                >
                  <span className="truncate">Choose a subject to start</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStartSession}
                  disabled={isSaving || isRemoteTransitioning}
                  className="btn-primary-action w-[min(280px,85vw)] sm:w-[240px] h-[52px] rounded-full font-semibold text-sm text-[var(--accent-contrast)] bg-[var(--accent)] shadow-sm hover:brightness-105 active:scale-[0.98] transition-transform duration-120 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Start session</span>
                </button>
              )}
            </div>
          ) : isUltraStrict && isPaused ? (
            /* Ultra Strict Session Paused: Provide Resume button so the user can continue their countdown session */
            <div className="flex items-center justify-center w-[min(280px,85vw)] sm:w-[260px]">
              <button
                type="button"
                onClick={handleResume}
                disabled={isSaving || isRemoteTransitioning}
                className="w-full h-[52px] rounded-full font-semibold text-sm text-[var(--accent-contrast)] bg-[var(--accent)] shadow-sm hover:brightness-105 active:scale-[0.98] transition-transform duration-120 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Resume session</span>
              </button>
            </div>
          ) : isUltraStrict ? (
            /* Ultra Strict Session Running: No Stop, Pause, or Reset buttons until countdown completes */
            <div className="flex items-center justify-center w-[min(280px,85vw)] sm:w-[260px]">
              <div className="w-full h-[52px] rounded-full border border-rose-500/30 bg-rose-500/10 text-rose-400 font-hud text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 select-none shadow-[0_0_15px_rgba(244,63,94,0.18)]">
                <Lock className="w-4 h-4 shrink-0 text-rose-400 animate-pulse" />
                <span>Ultra Focus • Locked</span>
              </div>
            </div>
          ) : !isPaused ? (
            <div className="flex items-center gap-2.5 w-[min(280px,85vw)] sm:w-[260px] justify-center">
              <button
                type="button"
                onClick={handlePause}
                disabled={isSaving || isRemoteTransitioning}
                className="flex-1 h-[52px] rounded-full border border-fg/20 bg-fg/[0.04] hover:bg-fg/[0.08] text-[var(--text)] font-medium text-sm active:scale-[0.98] transition-transform duration-120 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Pause className="w-4 h-4" />
                <span>Pause</span>
              </button>
              <button
                type="button"
                onClick={() => handleStopAndSave()}
                disabled={isSaving}
                className="flex-1 h-[52px] rounded-full border border-rose-500/40 bg-rose-500/[0.06] hover:bg-rose-500/15 text-rose-300 text-sm font-medium active:scale-[0.98] transition-all duration-120 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isSaving ? (
                  <>
                    <div className="w-4 h-4 border-2 border-rose-300 border-t-transparent rounded-full animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Square className="w-4 h-4 fill-current" />
                    <span>Stop</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 w-[min(300px,92vw)] sm:w-[320px] justify-center">
              <button
                type="button"
                onClick={handleResume}
                disabled={isSaving || isRemoteTransitioning}
                className="flex-1 h-[52px] rounded-full font-semibold text-sm text-[var(--accent-contrast)] bg-[var(--accent)] hover:brightness-105 active:scale-[0.98] transition-transform duration-120 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Resume</span>
              </button>
              <button
                type="button"
                onClick={() => handleStopAndSave()}
                disabled={isSaving}
                className="flex-1 h-[52px] rounded-full border border-rose-500/40 bg-rose-500/[0.06] hover:bg-rose-500/15 text-rose-300 text-sm font-medium active:scale-[0.98] transition-all duration-120 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isSaving ? (
                  <>
                    <div className="w-4 h-4 border-2 border-rose-300 border-t-transparent rounded-full animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Square className="w-4 h-4 fill-current" />
                    <span>Stop</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleRequestReset}
                disabled={isSaving || isRemoteTransitioning}
                className="w-12 h-[52px] rounded-full border border-fg/20 bg-fg/[0.04] hover:bg-fg/[0.08] text-[var(--text-dim)] hover:text-[var(--text)] active:scale-[0.98] transition-transform duration-120 flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-50"
                title="Reset timer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* 5. Sleek Row of Auxiliary Control Buttons */}
        <div className="flex flex-nowrap sm:flex-wrap items-center justify-center gap-1.5 sm:gap-2 mt-2 relative z-20 w-full max-w-full px-1 sm:px-2">
          {/* Atmosphere Button */}
          <div className="relative shrink min-w-0">
            <button
              type="button"
              onClick={() => setIsAmbientMenuOpen(!isAmbientMenuOpen)}
              className="h-8 inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 rounded-full border border-fg/[0.08] bg-fg/[0.03] hover:bg-fg/[0.06] text-[var(--text-dim)] hover:text-[var(--text)] text-[11px] sm:text-xs font-medium transition-colors cursor-pointer select-none whitespace-nowrap max-w-full"
            >
              {isAmbientLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
              ) : (
                <Music className={`w-3.5 h-3.5 shrink-0 ${ambientSound !== 'none' ? 'text-[var(--accent,#E6C15A)]' : 'text-[var(--text-dim)]'}`} />
              )}
              <span className="truncate max-w-[74px] sm:max-w-[85px]">
                {ambientSound === 'none' ? 'Atmosphere' : ambientLabel}
              </span>
              {ambientSound !== 'none' && !isAmbientLoading && (
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${isPaused ? 'bg-amber-400' : 'bg-[var(--accent,#E6C15A)] animate-pulse'
                    }`}
                />
              )}
            </button>

            {isAmbientMenuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setIsAmbientMenuOpen(false)} />
                <div className="absolute bottom-full left-0 mb-2 z-50 bg-[var(--surface)] backdrop-blur-xl border border-[var(--border)] rounded-2xl p-2.5 shadow-card min-w-[220px] w-56 max-w-[calc(100vw-32px)] max-h-[340px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden text-[var(--text)]">
                  <div className="flex flex-col gap-1">
                    {[
                      { id: 'none', label: 'Silent', icon: <span className="w-3.5 h-3.5 rounded-full bg-zinc-500 mx-0.5" /> },
                      { id: 'rain', label: 'Gentle Rain', icon: <CloudRain className="w-4 h-4" /> },
                      { id: 'campfire', label: 'Fireplace', icon: <Flame className="w-4 h-4" /> },
                      { id: 'calmnoise', label: 'Calm Music', icon: <Music className="w-4 h-4" /> },
                      { id: 'starlitpiano', label: 'Starlit Piano', icon: <Music className="w-4 h-4" /> },
                      { id: 'zensanctuary', label: 'Zen Sanctuary', icon: <Music className="w-4 h-4" /> },
                      { id: 'brownnoise', label: 'Brown Noise', icon: <Headphones className="w-4 h-4" /> },
                      { id: 'pinknoise', label: 'Pink Noise', icon: <Radio className="w-4 h-4" /> },
                      { id: 'whitenoise', label: 'White Noise', icon: <Radio className="w-4 h-4" /> },
                    ].map((option) => {
                      const isSelected = ambientSound === option.id;
                      const isLocked = !isPremium && (option.id === 'brownnoise' || option.id === 'pinknoise');
                      const isOptionLoading = isAmbientLoading && (ambientLoadingSound === option.id || (isSelected && !ambientLoadingSound));

                      return (
                        <button
                          key={option.id}
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            handleAmbientChange(option.id as any);
                          }}
                          className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs transition-colors cursor-pointer ${isSelected
                            ? 'bg-fg/[0.1] text-[var(--text)] font-medium'
                            : 'text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.05]'
                            }`}
                        >
                          <div className="flex items-center gap-2">
                            {option.icon}
                            <span>{option.label}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {isLocked && <ProCrown size={14} variant="gold" />}
                            {!isLocked && isOptionLoading && (
                              <div className="flex items-center gap-1 text-[11px] font-mono text-[var(--accent)]">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span className="text-[10px]">Loading...</span>
                              </div>
                            )}
                            {!isLocked && isSelected && !isOptionLoading && (
                              <Check className="w-3.5 h-3.5 text-[var(--text)]" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {ambientSound !== 'none' && (
                    <div className="mt-2 pt-2 border-t border-[var(--border)] flex items-center gap-3 px-2">
                      <Volume2 className="w-3.5 h-3.5 text-[var(--text-dim)]" />
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={ambientVolume}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                        className="flex-1 accent-[var(--accent)] bg-fg/10 rounded-lg cursor-pointer h-1.5"
                      />
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Focus Button - always visible in any mode */}
          <button
            type="button"
            onClick={() => {
              enterFullscreenSafely();
              setIsFocusModeOpen(true);
            }}
            className="h-8 inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 rounded-full border border-fg/[0.08] bg-fg/[0.03] hover:bg-fg/[0.06] text-[var(--text-dim)] hover:text-[var(--text)] text-[11px] sm:text-xs font-medium transition-colors cursor-pointer select-none whitespace-nowrap shrink-0"
            title="Fullscreen Focus Mode"
          >
            <Maximize2 className="w-3.5 h-3.5 shrink-0" />
            <span>Focus</span>
          </button>

          {/* Timer Alarm Toggle Button (PC / Desktop only - positioned alongside Atmosphere and Focus) */}
          {(timerMode === 'countdown' || timerMode === 'pomodoro') && !isCountdownCompleted && !pomodoroCompletedPhase && (
            <button
              type="button"
              onClick={handleToggleAlarm}
              className={`hidden sm:inline-flex h-8 items-center gap-1.5 px-3 rounded-full border text-xs font-medium transition-all cursor-pointer select-none whitespace-nowrap shrink-0 active:scale-95 ${isAlarmEnabled
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-400 font-medium shadow-[0_0_10px_rgba(245,158,11,0.2)]'
                : 'border-fg/[0.08] bg-fg/[0.03] hover:bg-fg/[0.06] text-[var(--text-dim)] hover:text-[var(--text)]'
                }`}
              title={isAlarmEnabled ? 'Timer Alarm: ON (Click to turn off)' : 'Timer Alarm: OFF (Click to turn on)'}
              aria-label={isAlarmEnabled ? 'Timer Alarm: ON' : 'Timer Alarm: OFF'}
            >
              {isAlarmEnabled ? (
                <Bell className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <BellOff className="w-3.5 h-3.5 text-[var(--text-dim)] shrink-0" />
              )}
              <span>{isAlarmEnabled ? 'Alarm: ON' : 'Alarm: OFF'}</span>
            </button>
          )}

          {/* Strict Mode Button (Strictly Native Android Only; hidden during remote sync) */}
          {isAndroid && !isRemoteSession && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setIsStrictConfigOpen(true);
              }}
              className={`h-8 inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 rounded-full border text-[11px] sm:text-xs font-medium transition-colors cursor-pointer select-none whitespace-nowrap shrink-0 ${isStrictMode
                ? 'border-white/20 bg-white/10 text-white font-medium shadow-xs'
                : 'border-fg/[0.08] bg-fg/[0.03] hover:bg-fg/[0.06] text-[var(--text-dim)] hover:text-[var(--text)]'
                }`}
              title={
                isStudying && isStrictMode
                  ? (isUltraStrict ? 'Ultra Strict Mode is active (all apps locked)' : 'Strict Mode is active and locked during study')
                  : (isUltraStrict ? 'Ultra Strict Mode (Full Lockdown)' : 'Strict Mode')
              }
            >
              <Shield className={`w-3.5 h-3.5 shrink-0 ${isStrictMode ? (isUltraStrict ? 'text-rose-400' : 'text-emerald-400') : 'text-[var(--text-dim)]'}`} />
              <span>
                {isUltraStrict && isStrictMode
                  ? 'Ultra: ON'
                  : isStrictMode
                    ? 'Strict: ON'
                    : 'Strict: OFF'}
              </span>
              {isStrictMode && (
                <span className="inline-flex items-center gap-1 ml-0.5">
                  {isStudying ? (
                    <Lock className="w-3 h-3 text-white/50 shrink-0" />
                  ) : allowedApps.length > 0 ? (
                    <span className="px-1.5 py-0.5 rounded-full bg-white/10 text-[10px] font-mono text-white/80 leading-none">
                      {allowedApps.length}
                    </span>
                  ) : null}
                </span>
              )}
            </button>
          )}
        </div>

        {/* 6. Today total one-liner */}
        <div className="mt-1.5 sm:mt-2 text-xs font-mono text-[var(--text-faint)] select-none">
          Today: {formatHoursAndMins(overviewTodaySeconds)}
        </div>
      </div>

      {/* Countdown Editor Modal */}
      {isEditingCountdown && (
        <CountdownEditor
          initialSeconds={countdownTarget}
          onSave={(seconds) => {
            setCountdownTarget(seconds);
            setIsCountdownHalfwayNotified(false);
            try {
              localStorage.removeItem('studyio_timer_countdown_halfway_notified');
            } catch { }
            setIsEditingCountdown(false);
          }}
          onCancel={() => setIsEditingCountdown(false)}
        />
      )}

      {/* Strict Mode Allowed Apps Modal */}
      {isAndroid && isAllowedAppsModalOpen && (
        <StrictModeAllowedAppsModal
          isOpen={isAllowedAppsModalOpen}
          onClose={() => setIsAllowedAppsModalOpen(false)}
          allowedApps={allowedApps}
          onSaveAllowedApps={(apps) => setAllowedApps(apps)}
        />
      )}

      {/* Strict Mode Permission Modal */}
      {isAndroid && isPermissionModalOpen && (
        <StrictModePermissionModal
          isOpen={isPermissionModalOpen}
          onClose={() => {
            pendingStrictModeTargetRef.current = null;
            setIsPermissionModalOpen(false);
          }}
          onRequestPermission={handleRequestPermission}
          hasUsagePermission={hasUsagePerm}
          hasOverlayPermission={hasOverlayPerm}
          onRequestOverlayPermission={handleRequestOverlayPermission}
        />
      )}

      {/* Strict Mode Configuration Sheet */}
      {isAndroid && isStrictConfigOpen && (
        <StrictModeConfigModal
          isOpen={isStrictConfigOpen}
          onClose={() => setIsStrictConfigOpen(false)}
          isStrictMode={isStrictMode}
          isUltraStrict={isUltraStrict}
          onToggleStrictMode={handleToggleStrictMode}
          onToggleUltraStrict={handleToggleUltraStrict}
          allowedAppsCount={allowedApps.length}
          onOpenAllowedApps={() => {
            if (isStudying) {
              toast('Allowed apps cannot be modified during active focus sessions', { icon: '🔒' });
              return;
            }
            setIsStrictConfigOpen(false);
            setIsAllowedAppsModalOpen(true);
          }}
          hasUsagePermission={hasUsagePerm}
          hasOverlayPermission={hasOverlayPerm}
          isDeviceAdminActive={isDeviceAdminActive}
          onRequestUsagePermission={handleRequestPermission}
          onRequestOverlayPermission={handleRequestOverlayPermission}
          onRequestDeviceAdmin={handleRequestDeviceAdmin}
          isFocusing={isStudying}
        />
      )}

      {/* Strict Mode Countdown Warning Confirmation Modal */}
      {isAndroid && isStrictWarningModalOpen && (
        <StrictCountdownWarningModal
          isOpen={isStrictWarningModalOpen}
          isUltraStrict={isUltraStrict}
          countdownSeconds={countdownTarget}
          subjectName={selectedSubject?.name}
          allowedApps={allowedApps}
          allowedAppsCount={allowedApps.length}
          onConfirm={handleConfirmStrictCountdown}
          onCancel={handleCancelStrictCountdown}
        />
      )}

      {isAndroid && (
        <BackgroundBatteryHintSheet
          isOpen={isBgBatteryHintOpen}
          onDismiss={() => setIsBgBatteryHintOpen(false)}
        />
      )}

      {/* One-Time Android Alarm Verification & Setup Modal */}
      {isAndroid && (
        <AlarmSetupModal
          isOpen={isAlarmSetupOpen}
          onClose={() => {
            setIsAlarmSetupOpen(false);
            pendingStartSubjectIdRef.current = null;
          }}
          onProceed={() => {
            try {
              localStorage.setItem('studyio_alarm_setup_checked', '1');
              localStorage.setItem('studyio_alarm_setup_v292', '1');
              localStorage.setItem('studyio_alarm_setup_v295', '1');
            } catch { }
            setIsAlarmSetupOpen(false);
            const subId = pendingStartSubjectIdRef.current || selectedSubject?.id;
            if (subId) startTimer(subId);
          }}
        />
      )}

      {/* Optional 5-Minute Timer Alarm Ringing Modal */}
      <TimerAlarmModal
        isOpen={isAlarmRinging}
        mode={alarmModalData?.mode || 'countdown'}
        phase={alarmModalData?.phase || 'work'}
        isUltraStrict={Boolean(alarmModalData?.isUltraStrict)}
        subjectName={alarmModalData?.subjectName}
        focusedDurationSeconds={alarmModalData?.focusedDurationSeconds ?? (timerMode === 'countdown' ? countdownTarget : pomodoroWorkDuration)}
        seasonRp={user?.seasonRp ?? 0}
        onDismiss={handleDismissAlarm}
        onSnooze={alarmModalData?.mode === 'countdown' ? handleSnoozeAlarm : undefined}
        onSave={handleSaveAndContinueFromAlarm}
        onStartBreak={alarmModalData?.mode === 'pomodoro' && alarmModalData?.phase === 'work' ? handleStartBreakFromAlarm : undefined}
        onStartFocus={alarmModalData?.mode === 'pomodoro' && alarmModalData?.phase === 'break' ? handleStartFocusFromAlarm : undefined}
      />

      {/* Reset Timer Confirmation Modal */}
      <ResetConfirmModal
        isOpen={isResetConfirmOpen}
        onConfirm={() => {
          setIsResetConfirmOpen(false);
          handleReset();
        }}
        onCancel={() => setIsResetConfirmOpen(false)}
        elapsedSeconds={elapsedSeconds > 0 ? elapsedSeconds : (isCountdownCompleted ? countdownTarget : 0)}
      />
    </div>
  );
}

