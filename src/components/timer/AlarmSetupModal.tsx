'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Bell,
  Clock,
  Maximize2,
  BatteryCharging,
  CheckCircle2,
  AlertTriangle,
  Play,
  Volume2,
  X,
  ChevronRight,
  ExternalLink,
  ShieldAlert,
} from 'lucide-react';
import { TimerNotification, isNativeAndroid, AlarmPermissionsResult } from '../../lib/timerNotificationPlugin';
import { triggerHaptic } from '../../lib/native-feel';
import { toast } from 'react-hot-toast';

interface AlarmSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onProceed: () => void;
}

export function AlarmSetupModal({ isOpen, onClose, onProceed }: AlarmSetupModalProps) {
  const [permissions, setPermissions] = useState<AlarmPermissionsResult>({
    exactAlarm: false,
    fullScreen: false,
    notifications: false,
    runningChannelEnabled: true,
    batteryOptimized: true,
    backgroundRestricted: false,
    standbyBucket: -1,
  });
  const [loading, setLoading] = useState(true);
  const [manufacturer, setManufacturer] = useState<string>('');
  const [isTesting, setIsTesting] = useState(false);
  const [testCountdown, setTestCountdown] = useState(10);
  const [oemConfirmed, setOemConfirmed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem('studyio_oem_bg_confirmed_v295') === '1';
    } catch {
      return false;
    }
  });

  const refreshPermissions = useCallback(async () => {
    if (!isNativeAndroid()) return;
    try {
      const perms = await TimerNotification.checkAlarmPermissions();
      setPermissions(perms);
      const dev = await TimerNotification.getDeviceManufacturer().catch(() => null);
      if (dev?.manufacturer) {
        setManufacturer(dev.manufacturer.toLowerCase());
      }
    } catch (err) {
      console.warn('[AlarmSetup] Could not check permissions:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      refreshPermissions();
      // Auto re-check permissions when returning from system settings
      const handleFocus = () => refreshPermissions();
      const handleVis = () => {
        if (document.visibilityState === 'visible') refreshPermissions();
      };
      window.addEventListener('focus', handleFocus);
      document.addEventListener('visibilitychange', handleVis);
      return () => {
        window.removeEventListener('focus', handleFocus);
        document.removeEventListener('visibilitychange', handleVis);
      };
    }
  }, [isOpen, refreshPermissions]);

  const handleTestAlarm = async () => {
    triggerHaptic('medium');
    setIsTesting(true);
    setTestCountdown(10);
    try {
      await TimerNotification.testAlarm({ seconds: 10 });
      toast.success('Test alarm scheduled for 10 seconds! Lock your phone now to test.', {
        duration: 5000,
        icon: '⏰',
      });

      const interval = setInterval(() => {
        setTestCountdown((prev) => {
          if (prev <= 1) {
            clearInterval(interval);
            setIsTesting(false);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } catch (err: any) {
      setIsTesting(false);
      toast.error(`Test alarm failed: ${err.message || 'Unknown error'}`);
    }
  };

  const runningChannelOk = permissions.runningChannelEnabled !== false;
  const notBgRestricted = !permissions.backgroundRestricted;
  const notifFullyAllowed = permissions.notifications && runningChannelOk;
  const batteryFullyAllowed = !permissions.batteryOptimized && notBgRestricted;
  const osPermissionsGranted =
    notifFullyAllowed &&
    permissions.exactAlarm &&
    permissions.fullScreen &&
    batteryFullyAllowed;

  const getBrandGuidance = () => {
    if (manufacturer.includes('xiaomi') || manufacturer.includes('redmi') || manufacturer.includes('poco')) {
      return {
        brand: 'Xiaomi / MIUI / HyperOS',
        hint: 'Go to Settings > Apps > Study.io and turn ON "Autostart" + set Battery Saver to "No restrictions" so the timer notification is never killed.',
      };
    }
    if (manufacturer.includes('samsung')) {
      return {
        brand: 'Samsung OneUI',
        hint: 'Open App Battery Settings -> select "Unrestricted", and in Device Care > Background usage limits add Study.io to "Never sleeping apps".',
      };
    }
    if (manufacturer.includes('oppo') || manufacturer.includes('realme')) {
      return {
        brand: 'Oppo / Realme / ColorOS',
        hint: 'Enable "Allow background activity" and "Autostart" in App Info -> Battery usage.',
      };
    }
    if (manufacturer.includes('vivo') || manufacturer.includes('iqoo')) {
      return {
        brand: 'Vivo / Funtouch OS / iQOO',
        hint: 'Vivo kills background timers after 3–5 min unless you allow "High background power consumption" (or "Unrestricted") AND enable "Autostart".',
      };
    }
    if (manufacturer.includes('oneplus')) {
      return {
        brand: 'OnePlus / OxygenOS',
        hint: 'Open App Info -> Battery usage and enable "Allow background activity" + "Allow auto-launch".',
      };
    }
    if (manufacturer.includes('huawei') || manufacturer.includes('honor')) {
      return {
        brand: 'Huawei / Honor',
        hint: 'Set App Launch to "Manage manually" and enable "Auto-launch" and "Run in background".',
      };
    }
    return null;
  };

  const brandInfo = getBrandGuidance();
  const allGranted = osPermissionsGranted && (!brandInfo || oemConfirmed);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 py-6 bg-black/80 overflow-y-auto overscroll-contain">
        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.94, y: 16 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="relative w-full max-w-md max-h-[85dvh] flex flex-col overflow-hidden rounded-3xl bg-[#0F1015] border border-white/10 shadow-2xl text-white text-left my-auto"
        >
          {/* Header */}
          <div className="shrink-0 flex items-start justify-between p-5 pb-3.5 border-b border-white/10">
            <div>
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400">
                  <Clock className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-bold text-white tracking-wide">
                  Keep Timer &amp; Alarms Active
                </h3>
              </div>
              <p className="text-xs text-white/60 mt-1.5 leading-relaxed">
                Enable these permissions so Study.io&apos;s live timer notification never disappears after closing the app and alarms ring on time:
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-3"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            {/* 1. Notifications & Live Channel */}
            <div className="flex items-center justify-between p-3 rounded-2xl bg-white/[0.03] border border-white/5">
              <div className="flex items-center gap-3">
                <Bell className="w-4 h-4 text-white/60 flex-shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-white">Notifications &amp; Live Timer</div>
                  <div className="text-[11px] text-white/50">
                    {!permissions.notifications
                      ? 'Required to show persistent timer & alarms'
                      : !runningChannelOk
                        ? 'Your "Running Timer" channel is muted/blocked'
                        : 'Shows live timer in status bar & lock screen'}
                  </div>
                </div>
              </div>
              {notifFullyAllowed ? (
                <div className="flex items-center gap-1 text-emerald-400 text-xs font-medium px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Allowed</span>
                </div>
              ) : (
                <button
                  onClick={() =>
                    permissions.notifications && !runningChannelOk
                      ? TimerNotification.openRunningChannelSettings().then(refreshPermissions)
                      : TimerNotification.requestNotificationsPermission().then(refreshPermissions)
                  }
                  className="px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold hover:bg-amber-500/25 active:scale-95 transition-all shrink-0"
                >
                  {permissions.notifications && !runningChannelOk ? 'Unmute' : 'Allow'}
                </button>
              )}
            </div>

            {/* 2. Alarms & Reminders */}
            <div className="flex items-center justify-between p-3 rounded-2xl bg-white/[0.03] border border-white/5">
              <div className="flex items-center gap-3">
                <Clock className="w-4 h-4 text-white/60 flex-shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-white">Alarms &amp; Reminders</div>
                  <div className="text-[11px] text-white/50">Wakes up phone at exact end time</div>
                </div>
              </div>
              {permissions.exactAlarm ? (
                <div className="flex items-center gap-1 text-emerald-400 text-xs font-medium px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Allowed</span>
                </div>
              ) : (
                <button
                  onClick={() => TimerNotification.requestExactAlarmPermission()}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold hover:bg-amber-500/25 active:scale-95 transition-all"
                >
                  Enable
                </button>
              )}
            </div>

            {/* 3. Full-Screen Alerts */}
            <div className="flex items-center justify-between p-3 rounded-2xl bg-white/[0.03] border border-white/5">
              <div className="flex items-center gap-3">
                <Maximize2 className="w-4 h-4 text-white/60 flex-shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-white">Full-Screen Alerts</div>
                  <div className="text-[11px] text-white/50">Turns screen on over lock screen</div>
                </div>
              </div>
              {permissions.fullScreen ? (
                <div className="flex items-center gap-1 text-emerald-400 text-xs font-medium px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Allowed</span>
                </div>
              ) : (
                <button
                  onClick={() => TimerNotification.requestFullScreenPermission()}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold hover:bg-amber-500/25 active:scale-95 transition-all"
                >
                  Enable
                </button>
              )}
            </div>

            {/* 4. Unrestricted Battery & Background Use */}
            <div className="flex items-center justify-between p-3 rounded-2xl bg-white/[0.03] border border-white/5">
              <div className="flex items-center gap-3">
                <BatteryCharging className="w-4 h-4 text-white/60 flex-shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-white">Unrestricted Battery</div>
                  <div className="text-[11px] text-white/50">
                    {permissions.backgroundRestricted
                      ? 'System set Background Usage to Restricted — change to Unrestricted'
                      : 'Prevents Android killing background timer'}
                  </div>
                </div>
              </div>
              {batteryFullyAllowed ? (
                <div className="flex items-center gap-1 text-emerald-400 text-xs font-medium px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Allowed</span>
                </div>
              ) : (
                <button
                  onClick={() =>
                    permissions.backgroundRestricted
                      ? TimerNotification.openAppBatterySettings()
                      : TimerNotification.requestIgnoreBatteryOptimization()
                  }
                  className="px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold hover:bg-amber-500/25 active:scale-95 transition-all shrink-0"
                >
                  {permissions.backgroundRestricted ? 'Fix Restricted' : 'Enable'}
                </button>
              )}
            </div>

          {/* 5. Brand-Specific Background Power & Autostart Permission */}
          {brandInfo && (
            <div className={`p-3.5 rounded-2xl border text-xs ${oemConfirmed ? 'bg-emerald-500/[0.06] border-emerald-500/25 text-emerald-200' : 'bg-amber-500/[0.08] border-amber-500/30 text-amber-100'}`}>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="font-semibold flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>Required for {brandInfo.brand}</span>
                </div>
                {oemConfirmed ? (
                  <span className="inline-flex items-center gap-1 text-emerald-400 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/25">
                    <CheckCircle2 className="w-3 h-3" /> Enabled
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-300 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/25">
                    <AlertTriangle className="w-3 h-3" /> Required
                  </span>
                )}
              </div>
              <p className="text-[11px] opacity-85 leading-relaxed mb-2.5">{brandInfo.hint}</p>
              <div className="grid grid-cols-2 gap-2 mb-2">
                <button
                  type="button"
                  onClick={() => TimerNotification.openAutostartSettings().catch(() => {})}
                  className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-[11px] font-semibold transition-all active:scale-95 flex items-center justify-center gap-1"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span>1. Autostart</span>
                </button>
                <button
                  type="button"
                  onClick={() => TimerNotification.openAppBatterySettings().catch(() => {})}
                  className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-[11px] font-semibold transition-all active:scale-95 flex items-center justify-center gap-1"
                >
                  <BatteryCharging className="w-3 h-3 shrink-0" />
                  <span>2. App Battery</span>
                </button>
              </div>
              {!oemConfirmed && (
                <button
                  type="button"
                  onClick={() => {
                    try {
                      localStorage.setItem('studyio_oem_bg_confirmed_v295', '1');
                    } catch {}
                    setOemConfirmed(true);
                    toast.success('Background running confirmed!');
                  }}
                  className="w-full py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-emerald-300 text-[11px] font-bold transition-all active:scale-95"
                >
                  I Enabled Background Power &amp; Autostart
                </button>
              )}
            </div>
          )}

          {/* DND & Volume Warning */}
          <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/5 flex items-start gap-2.5 text-[11px] text-white/50">
            <Volume2 className="w-4 h-4 text-white/40 flex-shrink-0 mt-0.5" />
            <span>
              Tip: Keep Study.io locked/pinned in Recents or allow High Background Power Consumption so the timer never stops during long sessions.
            </span>
          </div>

          {/* Test Alarm in 10s */}
          <div>
            <button
              onClick={handleTestAlarm}
              disabled={isTesting}
              className="w-full py-2.5 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-white font-medium text-xs flex items-center justify-center gap-2 transition-all active:scale-98 disabled:opacity-60"
            >
              <Play className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
              <span>
                {isTesting ? `Alarm ringing in ${testCountdown}s (Lock phone now!)` : 'Test alarm in 10 seconds'}
              </span>
            </button>
          </div>
          </div>

          {/* Sticky Bottom Actions */}
          <div className="shrink-0 p-5 pt-3 border-t border-white/10 bg-[#0F1015] flex flex-col gap-2">
            {!allGranted && !loading && (
              <div className="text-[11px] text-amber-300/90 text-center">
                Grant all permissions above so the notification does not disappear after closing the app.
              </div>
            )}
            <button
              onClick={() => {
                try {
                  localStorage.setItem('studyio_alarm_setup_checked', '1');
                  localStorage.setItem('studyio_alarm_setup_v292', '1');
                  localStorage.setItem('studyio_alarm_setup_v295', '1');
                } catch {}
                onProceed();
              }}
              className={`w-full py-3 px-5 rounded-2xl active:scale-98 text-black font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all shadow-lg ${allGranted ? 'bg-emerald-500 hover:bg-emerald-400 shadow-emerald-500/20' : 'bg-amber-400 hover:bg-amber-300 shadow-amber-500/20'}`}
            >
              <span>{allGranted ? 'All Ready — Start Focus' : 'Continue Anyway'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body
  );
}
