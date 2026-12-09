'use client';

import React, { useEffect, useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { BatteryCharging, Check, ChevronRight } from 'lucide-react';
import { App as CapacitorApp } from '@capacitor/app';
import { TimerNotification, isNativeAndroid } from '../../lib/timerNotificationPlugin';
import { registerBackButtonHandler, triggerHaptic } from '../../lib/native-feel';

interface BackgroundBatteryHintSheetProps {
  isOpen: boolean;
  onDismiss: () => void;
}

function getOemAutoStartLabel(manufacturer: string): { brand: string; hint: string } | null {
  const m = manufacturer.toLowerCase();
  if (m.includes('xiaomi') || m.includes('redmi') || m.includes('poco')) {
    return { brand: 'Xiaomi', hint: 'Enable Autostart and set Battery Saver to "No restrictions".' };
  }
  if (m.includes('vivo') || m.includes('iqoo')) {
    return { brand: 'Vivo', hint: 'Enable Autostart and allow High background power consumption.' };
  }
  if (m.includes('oppo') || m.includes('realme')) {
    return { brand: 'Oppo / Realme', hint: 'Allow background activity & Autostart in App Battery settings.' };
  }
  if (m.includes('samsung')) {
    return { brand: 'Samsung', hint: 'Set Battery to Unrestricted and exclude Study.io from sleeping apps.' };
  }
  if (m.includes('oneplus')) {
    return { brand: 'OnePlus', hint: 'Allow background activity & auto-launch in Battery optimization.' };
  }
  if (m.includes('huawei') || m.includes('honor')) {
    return { brand: 'Huawei', hint: 'Set App Launch to Manual and allow Auto-launch & Run in background.' };
  }
  return null;
}

export function BackgroundBatteryHintSheet({ isOpen, onDismiss }: BackgroundBatteryHintSheetProps) {
  const [mounted, setMounted] = useState(false);
  const [manufacturer, setManufacturer] = useState('');
  const [isBatteryUnrestricted, setIsBatteryUnrestricted] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [dragDownY, setDragDownY] = useState(0);

  const sheetRef = useRef<HTMLDivElement>(null);
  const dragStartYRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);

  useEffect(() => {
    setMounted(true);
    if (typeof window !== 'undefined') {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      setPrefersReducedMotion(mq.matches);
      const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
      mq.addEventListener?.('change', onChange);
      return () => mq.removeEventListener?.('change', onChange);
    }
  }, []);

  const dismissOnce = useCallback(() => {
    try {
      localStorage.setItem('studyio_bg_hint_shown_v1', '1');
    } catch {}
    onDismiss();
  }, [onDismiss]);

  const checkBatteryStatus = useCallback(() => {
    if (!isNativeAndroid()) return;
    TimerNotification.isBatteryOptimized()
      .then((res) => {
        if (typeof res?.isIgnoringBatteryOptimizations === 'boolean') {
          setIsBatteryUnrestricted(res.isIgnoringBatteryOptimizations);
        }
      })
      .catch(() => {});
  }, []);

  // Load manufacturer, initial battery status, and re-check on foreground return
  useEffect(() => {
    if (!isOpen) return;
    setDragDownY(0);

    if (isNativeAndroid()) {
      TimerNotification.getDeviceManufacturer()
        .then((res) => {
          const m = res?.manufacturer;
          if (m && m !== 'Unknown' && m !== 'Web Browser') {
            setManufacturer(m);
          } else if (typeof window !== 'undefined' && (window as any).__MOCK_MANUFACTURER__) {
            setManufacturer(String((window as any).__MOCK_MANUFACTURER__));
          } else if (m) {
            setManufacturer(m);
          }
        })
        .catch(() => {});
      checkBatteryStatus();
    } else if (typeof window !== 'undefined' && (window as any).__MOCK_MANUFACTURER__) {
      setManufacturer(String((window as any).__MOCK_MANUFACTURER__));
    }

    let appStateHandle: { remove: () => Promise<void> } | null = null;
    if (isNativeAndroid()) {
      CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) checkBatteryStatus();
      })
        .then((h) => {
          appStateHandle = h;
        })
        .catch(() => {});
    }

    const onVisOrFocus = () => {
      if (document.visibilityState === 'visible') checkBatteryStatus();
    };
    window.addEventListener('focus', onVisOrFocus);
    document.addEventListener('visibilitychange', onVisOrFocus);

    return () => {
      appStateHandle?.remove?.().catch(() => {});
      window.removeEventListener('focus', onVisOrFocus);
      document.removeEventListener('visibilitychange', onVisOrFocus);
    };
  }, [isOpen, checkBatteryStatus]);

  // Android hardware back button + Escape dismiss
  useEffect(() => {
    if (!isOpen) return;
    const unsubBack = registerBackButtonHandler(() => {
      dismissOnce();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissOnce();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unsubBack();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, dismissOnce]);

  // Move focus into dialog on open
  useEffect(() => {
    if (isOpen && mounted) {
      sheetRef.current?.focus();
    }
  }, [isOpen, mounted]);

  const handleDragStart = (e: React.PointerEvent) => {
    dragStartYRef.current = e.clientY;
    isDraggingRef.current = true;
    try {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
  };

  const handleDragMove = (e: React.PointerEvent) => {
    if (!isDraggingRef.current || dragStartYRef.current === null) return;
    const dy = e.clientY - dragStartYRef.current;
    if (dy > 0) setDragDownY(dy);
  };

  const handleDragEnd = () => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    if (dragDownY > 80) {
      dismissOnce();
    } else {
      setDragDownY(0);
    }
    dragStartYRef.current = null;
  };

  if (!isOpen || !mounted || typeof document === 'undefined') return null;

  const oem = getOemAutoStartLabel(manufacturer);
  let stepNum = 1;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bg-hint-title"
      className="fixed inset-0 z-[150] flex flex-col justify-end sm:justify-center sm:items-center bg-black/80 backdrop-blur-md transition-opacity duration-200"
      onClick={dismissOnce}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        className={`relative w-full sm:max-w-[480px] rounded-t-[28px] sm:rounded-[28px] overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[88dvh] text-white outline-none ${
          prefersReducedMotion ? '' : 'animate-in slide-in-from-bottom-8 duration-280'
        }`}
        style={{
          backgroundColor: '#0A0A0B',
          transform: dragDownY > 0 ? `translateY(${dragDownY}px)` : undefined,
          boxShadow: '0 -8px 40px -10px rgba(230, 193, 90, 0.18), 0 20px 60px rgba(0, 0, 0, 0.9)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Subtle SVG Noise Texture matching LockdownSheet */}
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none opacity-[0.04] mix-blend-overlay z-0"
          aria-hidden="true"
        >
          <filter id="bg-hint-sheet-grain">
            <feTurbulence type="fractalNoise" baseFrequency="0.75" numOctaves="3" stitchTiles="stitch" />
          </filter>
          <rect width="100%" height="100%" filter="url(#bg-hint-sheet-grain)" />
        </svg>

        {/* Soft Gold Glow along Top Edge */}
        <div
          className="absolute top-0 inset-x-0 h-28 pointer-events-none z-0"
          style={{
            background: 'radial-gradient(ellipse 90% 70px at 50% 0%, rgba(230, 193, 90, 0.25), transparent 75%)',
          }}
          aria-hidden="true"
        />

        {/* Invisible Swipe-Down Drag Zone (no visible handle) */}
        <div
          className="w-full h-4 shrink-0 sm:hidden z-10 relative touch-none select-none"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          aria-hidden="true"
        />

        {/* Scrollable Content */}
        <div className="overflow-y-auto px-6 pt-2 pb-4 z-10 relative">
          {/* Header */}
          <div className="flex flex-col items-start text-left pb-5">
            <BatteryCharging className="w-10 h-10 text-[#E6C15A] mb-3" strokeWidth={1.5} aria-hidden="true" />
            <h2
              id="bg-hint-title"
              className="font-hud text-[26px] sm:text-[28px] font-bold leading-tight text-white tracking-tight"
            >
              Keep your timer alive
            </h2>
            <p className="mt-1.5 text-[15px] text-white/70 leading-relaxed">
              Some phones stop apps in the background and your timer notification can disappear.
            </p>
          </div>

          {/* Plain Numbered List with 1px 8% White Hairlines */}
          <div className="border-t border-white/[0.08] divide-y divide-white/[0.08]">
            {/* Step 1: Battery Unrestricted */}
            <button
              type="button"
              onClick={() => TimerNotification.requestIgnoreBatteryOptimization().catch(() => {})}
              aria-label="Open battery settings"
              className="w-full min-h-[56px] py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer group"
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <span
                  className={`mt-0.5 w-6 h-6 shrink-0 flex items-center justify-center text-sm font-mono font-bold transition-opacity duration-150 ${
                    isBatteryUnrestricted ? 'text-emerald-400' : 'text-white/55'
                  }`}
                >
                  {isBatteryUnrestricted ? <Check className="w-4 h-4 stroke-[2.5]" /> : 1}
                </span>
                <div className="min-w-0">
                  <div className="text-[15px] font-semibold text-white leading-snug">
                    Allow unrestricted battery
                  </div>
                  <p className="text-[13px] text-white/65 leading-snug mt-0.5">
                    Allows the timer notification to stay live when the screen is off.
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 inline-flex items-center gap-0.5 text-[14px] font-semibold transition-opacity duration-150 ${
                  isBatteryUnrestricted ? 'text-emerald-400' : 'text-[#E6C15A] group-hover:opacity-80'
                }`}
              >
                <span>{isBatteryUnrestricted ? 'Done' : 'Open'}</span>
                {!isBatteryUnrestricted && <ChevronRight className="w-4 h-4" />}
              </span>
            </button>

            {/* Step 2: Manufacturer Autostart (OEM devices only) */}
            {oem && (
              <button
                type="button"
                onClick={() => TimerNotification.openAutostartSettings().catch(() => {})}
                aria-label={`Open ${oem.brand} Autostart settings`}
                className="w-full min-h-[56px] py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer group"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <span className="mt-0.5 w-6 h-6 shrink-0 flex items-center justify-center text-sm font-mono font-bold text-white/55">
                    2
                  </span>
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold text-white leading-snug">
                      Turn on {oem.brand} Autostart
                    </div>
                    <p className="text-[13px] text-white/65 leading-snug mt-0.5">
                      {oem.hint}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 inline-flex items-center gap-0.5 text-[14px] font-semibold text-[#E6C15A] group-hover:opacity-80">
                  <span>Open</span>
                  <ChevronRight className="w-4 h-4" />
                </span>
              </button>
            )}

            {/* Step 3: Lock the app in Recents (manual, no button) */}
            <div className="w-full py-3.5 flex items-start gap-3.5 text-left">
              <span className="mt-0.5 w-6 h-6 shrink-0 flex items-center justify-center text-sm font-mono font-bold text-white/55">
                {oem ? 3 : 2}
              </span>
              <div className="min-w-0">
                <div className="text-[15px] font-semibold text-white leading-snug">
                  Lock the app in Recents
                </div>
                <p className="text-[13px] text-white/65 leading-snug mt-0.5">
                  Lock study.io in your recent apps list so the system won&apos;t swipe-kill it.
                </p>
              </div>
            </div>
          </div>

          {/* Secondary Fallback Link: App Settings */}
          <div className="pt-2 flex justify-start">
            <button
              type="button"
              onClick={() => TimerNotification.openAppBatterySettings().catch(() => {})}
              aria-label="Open app settings"
              className="min-h-[44px] px-1 inline-flex items-center gap-1 text-[14px] font-medium text-white/60 hover:text-white transition-colors cursor-pointer"
            >
              <span>App settings</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Pinned Bottom Actions above Safe Area & Gesture Bar */}
        <div
          className="px-6 pt-2 flex flex-col items-center gap-1.5 z-10 relative shrink-0 bg-[#0A0A0B]"
          style={{ paddingBottom: 'max(env(safe-area-inset-bottom, 16px), 16px)' }}
        >
          <button
            type="button"
            onClick={() => {
              void triggerHaptic('light');
              dismissOnce();
            }}
            className="w-full h-[56px] rounded-[16px] font-hud font-bold text-base text-[#141005] active:scale-[0.99] transition-transform duration-150 cursor-pointer shadow-lg"
            style={{
              background: 'linear-gradient(135deg, #F4D87A 0%, #E6C15A 55%, #C9A035 100%)',
            }}
          >
            Done
          </button>
          <button
            type="button"
            onClick={dismissOnce}
            className="min-h-[44px] px-4 text-[15px] text-white/55 hover:text-white/80 font-medium transition-colors cursor-pointer"
          >
            Skip for now
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
