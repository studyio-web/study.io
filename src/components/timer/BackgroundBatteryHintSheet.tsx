'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BatteryCharging, ExternalLink, Lock, Settings, X } from 'lucide-react';
import { TimerNotification, isNativeAndroid } from '../../lib/timerNotificationPlugin';

interface BackgroundBatteryHintSheetProps {
  isOpen: boolean;
  onDismiss: () => void;
}

function getOemAutoStartLabel(manufacturer: string): { label: string; hint: string } | null {
  const m = manufacturer.toLowerCase();
  if (m.includes('xiaomi') || m.includes('redmi') || m.includes('poco')) {
    return { label: 'Xiaomi Autostart', hint: 'Enable Autostart and set Battery Saver to "No restrictions".' };
  }
  if (m.includes('vivo') || m.includes('iqoo')) {
    return { label: 'Vivo Autostart', hint: 'Enable Autostart and allow "High background power consumption".' };
  }
  if (m.includes('oppo') || m.includes('realme')) {
    return { label: 'Oppo / Realme Autostart', hint: 'Allow background activity & Autostart in App Battery settings.' };
  }
  if (m.includes('samsung')) {
    return { label: 'Samsung Battery', hint: 'Set Battery to Unrestricted and exclude Study.io from sleeping apps.' };
  }
  if (m.includes('oneplus')) {
    return { label: 'OnePlus Autostart', hint: 'Allow background activity & auto-launch in Battery optimization.' };
  }
  if (m.includes('huawei') || m.includes('honor')) {
    return { label: 'Huawei App Launch', hint: 'Set App Launch to Manual and allow Auto-launch & Run in background.' };
  }
  return null;
}

export function BackgroundBatteryHintSheet({ isOpen, onDismiss }: BackgroundBatteryHintSheetProps) {
  const [manufacturer, setManufacturer] = useState('');

  useEffect(() => {
    if (!isOpen || !isNativeAndroid()) return;
    TimerNotification.getDeviceManufacturer()
      .then((res) => {
        if (res?.manufacturer) setManufacturer(res.manufacturer);
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen || typeof document === 'undefined') return null;

  const oem = getOemAutoStartLabel(manufacturer);

  const dismissOnce = () => {
    try {
      localStorage.setItem('studyio_bg_hint_shown_v1', '1');
    } catch {}
    onDismiss();
  };

  return createPortal(
    <div className="fixed inset-x-0 bottom-0 z-[9998] p-3 pb-5 flex justify-center pointer-events-none">
      <div className="pointer-events-auto w-full max-w-md rounded-2xl bg-[#111319] border border-white/15 shadow-2xl p-4 text-white">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-400">
              <BatteryCharging className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-white leading-tight">
                Keep the timer running in the background
              </h4>
              <p className="text-[11px] text-white/65 mt-0.5 leading-snug">
                {oem ? oem.hint : 'Allow unrestricted battery so the timer notification stays live when the screen is off.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissOnce}
            className="p-1 rounded-lg text-white/50 hover:text-white hover:bg-white/10"
            aria-label="Skip"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-2.5 px-2.5 py-2 rounded-xl bg-white/[0.04] border border-white/10 flex items-center gap-2 text-[11px] text-white/75">
          <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Tip: Lock the app in recents so the system won&apos;t swipe-kill it.</span>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => TimerNotification.requestIgnoreBatteryOptimization().catch(() => {})}
            className="flex-1 min-w-[120px] py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
          >
            <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
            <span>Battery Unrestricted</span>
          </button>
          <button
            type="button"
            onClick={() => TimerNotification.openAppBatterySettings().catch(() => {})}
            className="flex-1 min-w-[110px] py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
          >
            <Settings className="w-3.5 h-3.5 text-white/80" />
            <span>App Settings</span>
          </button>
          {oem && (
            <button
              type="button"
              onClick={() => TimerNotification.openAutostartSettings().catch(() => {})}
              className="flex-1 min-w-[120px] py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5 text-sky-400" />
              <span>{oem.label}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={dismissOnce}
          className="mt-2.5 w-full py-2 rounded-xl bg-white text-black text-xs font-bold hover:bg-white/90"
        >
          Got it / Skip
        </button>
      </div>
    </div>,
    document.body
  );
}
