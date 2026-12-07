'use client';

import { useEffect, useCallback, useRef } from 'react';
import { useStudy } from '../../context/StudyContext';
import { useServiceWorker } from '../../hooks/useServiceWorker';
import { TimerNotification, isNativeAndroid } from '../../lib/timerNotificationPlugin';
import { requestNotificationPermission } from '../../lib/notifications';
import { getServerNow } from '../../lib/serverTime';
import { loadTimerAlarmEnabled } from '../../lib/timerAlarm';
import { resolveFallbackStudySubject } from '../../lib/timerSyncGuards';
import type { Subject } from '../../types';

/**
 * Detect touchscreen/mobile devices via the `pointer: coarse` media query.
 * Returns true on phones/tablets, false on laptops/desktops with a mouse.
 * Evaluated once at module load — device type doesn't change at runtime.
 */
function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent)
  );
}

const IS_MOBILE = isMobileDevice();

/**
 * TimerSWBridge — invisible component that bridges StudyContext timer state
 * to the Service Worker (Web) and Native Foreground Service (Android Capacitor)
 * for persistent background tracking, chronometer display, and push notifications.
 *
 * Mount this once inside StudyProvider (via Providers).
 */
export function TimerSWBridge() {
  const {
    subjects = [],
    selectedSubject,
    selectedSubjectId,
    isStudying,
    isPaused,
    isRunning,
    elapsedSeconds,
    timerMode,
    countdownTarget,
    pomodoroWorkDuration,
    pomodoroBreakDuration,
    pomodoroPhase,
    startTimeRef,
    clientSessionIdRef,
    restoreTimerSession,
    pauseTimer,
    resumeTimer,
    stopTimer,
    confirmStillStudying,
    isUltraStrict,
  } = useStudy();

  // Handle SW → page messages (Pause / Resume buttons in notification) on Web
  const handleSWMessage = useCallback((event: MessageEvent) => {
    if (event.data?.type === 'SW_PAUSE_TIMER') {
      pauseTimer();
    } else if (event.data?.type === 'SW_RESUME_TIMER') {
      resumeTimer();
    }
  }, [pauseTimer, resumeTimer]);

  const { postToSW, requestNotificationPermission: requestSWPermission } = useServiceWorker(handleSWMessage);

  // Track previous running state to detect transitions
  const prevRunningRef = useRef(false);
  const prevStudyingRef = useRef(false);
  const prevPausedRef = useRef(false);
  const prevPhaseRef = useRef(pomodoroPhase);
  const permissionRequestedRef = useRef(false);
  const isHandlingNativeStopRef = useRef(false);
  const isStudyingRef = useRef(isStudying);
  isStudyingRef.current = isStudying;

  const handleNativeStopAction = useCallback(async () => {
    if (isHandlingNativeStopRef.current) return;
    isHandlingNativeStopRef.current = true;
    try {
      const nativeState = await TimerNotification.getServiceTimerState().catch(() => null);
      const pending = nativeState?.pendingStop?.hasPendingStop ? nativeState.pendingStop : null;
      const liveReactElapsed = startTimeRef?.current
        ? Math.max(elapsedRef.current ?? 0, Math.floor((getServerNow() - startTimeRef.current) / 1000))
        : (elapsedRef.current ?? 0);
      const effectiveElapsed = Math.max(
        pending?.elapsedSeconds ?? 0,
        nativeState?.isServiceActive ? (nativeState.elapsedSeconds ?? 0) : 0,
        liveReactElapsed
      );
      const subjectLabel = pending?.subject || nativeState?.subject || selectedSubject?.name || '';
      const sessionId = pending?.sessionId || nativeState?.sessionId || clientSessionIdRef?.current || undefined;
      const modeStr = pending?.mode || nativeState?.mode;
      const restoredMode = (modeStr === 'pomodoro' || modeStr === 'countdown' || modeStr === 'stopwatch')
        ? modeStr
        : undefined;

      if (pending && (pending.elapsedSeconds ?? 0) > 0) {
        if (!isStudyingRef.current || !clientSessionIdRef?.current) {
          restoreTimerSession(effectiveElapsed, restoredMode, subjectLabel || undefined, false, undefined, {
            skipDbSync: true,
            sessionIdOverride: sessionId || null,
          });
        } else if (sessionId && clientSessionIdRef && !clientSessionIdRef.current) {
          clientSessionIdRef.current = sessionId;
        }
        await TimerNotification.clearPendingStopState().catch(() => { });
      }

      if (effectiveElapsed > 0 || isStudyingRef.current) {
        const subMatch = subjectLabel
          ? subjects.find(s => s && (s.name || '').trim().toLowerCase() === subjectLabel.trim().toLowerCase())
          : null;
        const subOverride = subjectLabel
          ? resolveFallbackStudySubject({
              subjectOverride: subMatch || {
                id: 'pending-subject',
                name: subjectLabel,
                color: '#10B981',
              },
              selectedSubject,
              selectedSubjectId,
              subjects,
            }) as Subject
          : undefined;
        await stopTimer(effectiveElapsed > 0 ? effectiveElapsed : undefined, undefined, subOverride);
      }
    } finally {
      isHandlingNativeStopRef.current = false;
    }
  }, [startTimeRef, selectedSubject, selectedSubjectId, subjects, clientSessionIdRef, restoreTimerSession, stopTimer]);

  // Request notification permission on first timer start — mobile or native Android
  useEffect(() => {
    const isNative = isNativeAndroid();
    if (!isMobileDevice() && !isNative) return;

    if (isStudying && !permissionRequestedRef.current) {
      permissionRequestedRef.current = true;
      if (isNative) {
        requestNotificationPermission().then((perm) => {
          console.log('[Native Timer Bridge] Notification permission:', perm);
        });
      } else {
        requestSWPermission().then((perm) => {
          console.log('[SW Bridge] Notification permission:', perm);
        });
      }
    }
  }, [isStudying, requestSWPermission]);

  // Helper to get current target (for countdown/pomodoro)
  const getTarget = useCallback((): number | null => {
    if (timerMode === 'pomodoro') {
      return pomodoroPhase === 'work' ? pomodoroWorkDuration : pomodoroBreakDuration;
    }
    if (timerMode === 'countdown') {
      return countdownTarget;
    }
    return null;
  }, [timerMode, pomodoroPhase, pomodoroWorkDuration, pomodoroBreakDuration, countdownTarget]);

  // Listen for native Android notification actions (Pause, Resume, Stop) & Alarm actions
  useEffect(() => {
    if (!isNativeAndroid()) return;

    let timerActionHandle: { remove: () => Promise<void> } | null = null;
    let alarmActionHandle: { remove: () => Promise<void> } | null = null;

    // Recover any pending notification Stop that happened while the Android WebView was dead
    TimerNotification.getServiceTimerState()
      .then((state) => {
        if (state?.pendingStop?.hasPendingStop && (state.pendingStop.elapsedSeconds ?? 0) > 0) {
          void handleNativeStopAction();
        }
      })
      .catch(() => { });

    TimerNotification.addListener('onTimerAction', (data: { action: 'pause' | 'resume' | 'stop' | 'confirm_still_studying' }) => {
      console.log('[Native Timer Bridge] Received onTimerAction:', data.action);
      if (data.action === 'pause') {
        pauseTimer();
      } else if (data.action === 'resume') {
        resumeTimer();
      } else if (data.action === 'stop') {
        void handleNativeStopAction();
      } else if (data.action === 'confirm_still_studying') {
        confirmStillStudying?.();
      }
    }).then((h) => {
      timerActionHandle = h;
    }).catch((err) => {
      console.warn('[Native Timer Bridge] Could not attach onTimerAction listener:', err);
    });

    TimerNotification.addListener('onAlarmAction', (data: { action: 'stop' | 'snooze' | 'save' }) => {
      console.log('[Native Timer Bridge] Received onAlarmAction:', data.action);
      if (data.action === 'stop') {
        TimerNotification.cancelAlarm().catch(() => {});
        window.dispatchEvent(new CustomEvent('studyio:alarm-stop'));
      } else if (data.action === 'snooze') {
        window.dispatchEvent(new CustomEvent('studyio:alarm-snooze'));
      } else if (data.action === 'save') {
        window.dispatchEvent(new CustomEvent('studyio:alarm-save'));
      }
    }).then((h) => {
      alarmActionHandle = h;
    }).catch((err) => {
      console.warn('[Native Timer Bridge] Could not attach onAlarmAction listener:', err);
    });

    return () => {
      timerActionHandle?.remove?.();
      alarmActionHandle?.remove?.();
    };
  }, [pauseTimer, resumeTimer, handleNativeStopAction, confirmStillStudying]);

  // Sync timer state transitions to Native Android Foreground Service or Web Service Worker
  useEffect(() => {
    const wasRunning = prevRunningRef.current;
    const wasStudying = prevStudyingRef.current;
    const wasPaused = prevPausedRef.current;
    const wasPhase = prevPhaseRef.current;

    prevRunningRef.current = isRunning;
    prevStudyingRef.current = isStudying;
    prevPausedRef.current = isPaused;
    prevPhaseRef.current = pomodoroPhase;

    const isNative = isNativeAndroid();
    // Skip if desktop web
    if (!isMobileDevice() && !isNative) return;

    const subjectName = selectedSubject?.name || '';
    const hidden = typeof document !== 'undefined' && document.hidden;
    const target = getTarget() ?? 0;

    const activeSessionId = (() => {
      try {
        return typeof window !== 'undefined' ? localStorage.getItem('studyio_timer_session_id') || undefined : undefined;
      } catch {
        return undefined;
      }
    })();

    if (isRunning && !wasRunning) {
      const isResume = wasStudying && wasPaused;
      const liveElapsed = startTimeRef?.current
        ? Math.max(elapsedSeconds ?? 0, Math.floor((getServerNow() - startTimeRef.current) / 1000))
        : (elapsedSeconds ?? 0);
      if (isNative) {
        // ALWAYS dispatch start() with complete timer configuration.
        // If the native service was killed when the app was closed from recents, a parameterless resume()
        // fails because the service has no state. Calling start() ensures the foreground service is safely
        // initialized/updated and the live chronometer notification appears immediately with accurate elapsed time.
        console.log('[TimerNotif] TimerSWBridge calling start()', { mode: timerMode, sessionId: activeSessionId, elapsed: liveElapsed });
        TimerNotification.start({
          mode: timerMode as 'stopwatch' | 'countdown' | 'pomodoro',
          phase: pomodoroPhase,
          startTime: Date.now(),
          elapsedSeconds: liveElapsed,
          targetSeconds: target,
          subject: subjectName || '',
          sessionId: activeSessionId,
          caller: isResume ? 'TimerSWBridge.resume' : 'TimerSWBridge.start',
        }).catch((err) =>
          console.warn('[Native Timer Bridge] start failed:', err)
        );

        // Schedule exact AlarmManager alarm for countdown or pomodoro completion ONLY if alarm is enabled (or always in Ultra Strict countdown)
        const isAlarmOn = loadTimerAlarmEnabled();
        if ((isAlarmOn || (isUltraStrict && timerMode === 'countdown')) && (timerMode === 'countdown' || timerMode === 'pomodoro')) {
          const remainingSeconds = Math.max(0, target - liveElapsed);
          if (target > 0 && remainingSeconds > 0) {
            const isBreak = pomodoroPhase === 'shortBreak' || pomodoroPhase === 'longBreak';
            const alarmPhase: 'work' | 'break' = isBreak ? 'break' : 'work';
            const triggerAtMs = Date.now() + (remainingSeconds * 1000);
            TimerNotification.scheduleAlarm({
              id: 'studyio_active_timer',
              triggerAtMs,
              label: timerMode === 'pomodoro' && isBreak ? 'Break Finished' : 'Session Complete',
              mode: timerMode as 'countdown' | 'pomodoro',
              phase: alarmPhase,
              subject: subjectName,
              durationSeconds: target,
            }).catch((err) =>
              console.warn('[Native Timer Bridge] scheduleAlarm failed:', err)
            );
          }
        } else if (!isAlarmOn) {
          TimerNotification.cancelAlarm().catch(() => {});
        }

        // Check for battery optimization on native Android so background timer & Ultra Strict blocking are never restricted
        const shouldCheckBattery = !localStorage.getItem('studyio_battery_prompt_v292') ||
          (isUltraStrict && !sessionStorage.getItem('studyio_ultra_battery_checked'));
        if (shouldCheckBattery) {
          localStorage.setItem('studyio_battery_prompt_v292', '1');
          localStorage.setItem('studyio_battery_prompt_checked', '1');
          if (isUltraStrict) {
            sessionStorage.setItem('studyio_ultra_battery_checked', '1');
          }
          TimerNotification.isBatteryOptimized()
            .then(({ isIgnoringBatteryOptimizations }) => {
              if (!isIgnoringBatteryOptimizations) {
                console.info(
                  '[Native Timer Bridge] Battery optimization is active. Requesting exemption for continuous background timer...'
                );
                TimerNotification.requestIgnoreBatteryOptimization().catch((err) =>
                  console.warn('[Native Timer Bridge] Could not request battery exemption:', err)
                );
              }
            })
            .catch(() => {});
        }
      } else {
        // Web Service Worker
        if (isResume) {
          postToSW({
            type: 'TIMER_RESUME',
            startTime: startTimeRef?.current ?? Date.now(),
            elapsed: elapsedSeconds,
            subject: subjectName,
            hidden,
          });
        } else {
          postToSW({
            type: 'TIMER_START',
            startTime: startTimeRef?.current ?? Date.now(),
            elapsed: elapsedSeconds,
            subject: subjectName,
            mode: timerMode,
            target,
            hidden,
          });
        }
      }
    } else if (!isRunning && wasRunning && isStudying && isPaused) {
      // Paused — never pause native service or cancel finish alarm during unfinished Ultra Strict countdown
      const ultraLocked = isUltraStrict && (timerMode === 'countdown' || timerMode === 'pomodoro') && target > 0 && elapsedSeconds < target;
      if (isNative) {
        if (!ultraLocked) {
          console.log('[TimerNotif] TimerSWBridge calling pause()', { sessionId: activeSessionId });
          TimerNotification.pause({ caller: 'TimerSWBridge.pause' }).catch((err) =>
            console.warn('[Native Timer Bridge] pause failed:', err)
          );
          TimerNotification.cancelAlarm().catch((err) =>
            console.warn('[Native Timer Bridge] cancelAlarm failed:', err)
          );
        }
      } else if (!ultraLocked) {
        postToSW({ type: 'TIMER_PAUSE', elapsed: elapsedSeconds });
      }
    } else if (!isStudying && wasStudying) {
      // Stopped — never stop native service or cancel finish alarm during unfinished Ultra Strict countdown
      const ultraLocked = isUltraStrict && (timerMode === 'countdown' || timerMode === 'pomodoro') && target > 0 && elapsedSeconds < target;
      if (isNative) {
        if (!ultraLocked) {
          console.log('[TimerNotif] TimerSWBridge calling stop()', { sessionId: activeSessionId });
          TimerNotification.stop({ sessionId: activeSessionId, caller: 'TimerSWBridge.stopped' }).catch((err) =>
            console.warn('[Native Timer Bridge] stop failed:', err)
          );
          TimerNotification.cancelAlarm().catch((err) =>
            console.warn('[Native Timer Bridge] cancelAlarm failed:', err)
          );
        }
      } else if (!ultraLocked) {
        postToSW({ type: 'TIMER_STOP' });
      }
    } else if (isRunning && wasRunning && wasPhase !== pomodoroPhase) {
      // Pomodoro phase changed while running
      if (isNative) {
        console.log('[TimerNotif] TimerSWBridge calling update()', { phase: pomodoroPhase, sessionId: activeSessionId });
        TimerNotification.update({
          mode: timerMode as 'stopwatch' | 'countdown' | 'pomodoro',
          phase: pomodoroPhase,
          targetSeconds: target,
          subject: subjectName || '',
          sessionId: activeSessionId,
          caller: 'TimerSWBridge.phaseChange',
        }).catch((err) =>
          console.warn('[Native Timer Bridge] update phase failed:', err)
        );

        const isAlarmOn = loadTimerAlarmEnabled();
        const remainingSeconds = Math.max(0, target - elapsedSeconds);
        if (isAlarmOn && remainingSeconds > 0) {
          const isBreak = pomodoroPhase === 'shortBreak' || pomodoroPhase === 'longBreak';
          const alarmPhase: 'work' | 'break' = isBreak ? 'break' : 'work';
          const triggerAtMs = Date.now() + (remainingSeconds * 1000);
          TimerNotification.scheduleAlarm({
            id: 'studyio_active_timer',
            triggerAtMs,
            label: isBreak ? 'Break Finished' : 'Session Complete',
            mode: timerMode as 'countdown' | 'pomodoro',
            phase: alarmPhase,
            subject: subjectName,
            durationSeconds: target,
          }).catch((err) =>
            console.warn('[Native Timer Bridge] scheduleAlarm phase update failed:', err)
          );
        } else if (!isAlarmOn) {
          TimerNotification.cancelAlarm().catch(() => {});
        }
      }
    }
  }, [isRunning, isStudying, isPaused, pomodoroPhase, timerMode, selectedSubject?.name, getTarget, elapsedSeconds, postToSW, startTimeRef, isUltraStrict]);

  const elapsedRef = useRef(elapsedSeconds);
  useEffect(() => {
    elapsedRef.current = elapsedSeconds;
  }, [elapsedSeconds]);

  // Send periodic tick to SW for web mobile (Native Android uses OS chronometer, no ticks needed!)
  useEffect(() => {
    if (isNativeAndroid() || !isMobileDevice() || !isRunning) return;
    const id = setInterval(() => {
      postToSW({
        type: 'TIMER_TICK',
        startTime: startTimeRef?.current ?? undefined,
        elapsed: elapsedRef.current,
        subject: selectedSubject?.name || '',
      });
    }, 10000);
    return () => clearInterval(id);
  }, [isRunning, selectedSubject?.name, postToSW, startTimeRef]);

  // Visibility change for SW (web mobile)
  useEffect(() => {
    if (isNativeAndroid() || !isMobileDevice()) return;
    const handleVisibility = () => {
      if (document.hidden) {
        postToSW({ type: 'APP_HIDDEN' });
      } else {
        postToSW({ type: 'APP_VISIBLE' });
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [postToSW]);

  return null; // no UI
}
