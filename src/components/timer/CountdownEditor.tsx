'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { X, Bell, BellOff } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { loadTimerAlarmEnabled, saveTimerAlarmEnabled } from '../../lib/timerAlarm';
import { triggerHaptic, registerBackButtonHandler } from '../../lib/native-feel';

interface CountdownEditorProps {
  initialSeconds: number;
  onSave: (seconds: number) => void;
  onCancel: () => void;
}

const ITEM_HEIGHT = 48; // 3 visible rows = 144px

function formatReadableDuration(totalSec: number): string {
  if (totalSec <= 0) return '0 min';
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;

  if (h > 0 && m === 0 && s === 0) return `${h}h`;
  if (h > 0 && s === 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0 && s === 0) return `${m} min`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s} sec`;
}

interface WheelColumnProps {
  value: number;
  maxVal: number;
  label: string;
  wrap?: boolean;
  onChange: (val: number) => void;
  onMoveToPrev?: () => void;
  onMoveToNext?: () => void;
  autoFocusOnMount?: boolean;
  columnRef?: React.RefObject<HTMLDivElement | null>;
  ariaLabel: string;
}

function WheelColumn({
  value,
  maxVal,
  label,
  wrap = false,
  onChange,
  onMoveToPrev,
  onMoveToNext,
  autoFocusOnMount = false,
  columnRef,
  ariaLabel,
}: WheelColumnProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const isInteractingRef = useRef(false);
  const isProgrammaticScrollRef = useRef(false);
  const scrollDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTickIndexRef = useRef(value);
  const wheelAccumRef = useRef(0);
  const lastWheelAtRef = useRef(0);
  const valueRef = useRef(value);
  valueRef.current = value;
  const mouseDragRef = useRef<{ startY: number; startScrollTop: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  // In-line typing state
  const [isTyping, setIsTyping] = useState(false);
  const [typedValue, setTypedValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const items = useMemo(() => Array.from({ length: maxVal + 1 }, (_, i) => i), [maxVal]);

  // Initial scroll positioning and auto-focus
  useEffect(() => {
    const el = containerRef.current;
    if (el) {
      el.scrollTop = value * ITEM_HEIGHT;
      el.style.setProperty('--wheel-active', String(value));
    }
    if (autoFocusOnMount && columnRef?.current) {
      columnRef.current.focus();
    }
  }, []);

  // Programmatic scroll when value changes externally
  useEffect(() => {
    lastTickIndexRef.current = value;
    const el = containerRef.current;
    if (!el || isTyping || isInteractingRef.current) return;
    el.style.setProperty('--wheel-active', String(value));
    const target = value * ITEM_HEIGHT;
    if (Math.abs(el.scrollTop - target) > 1) {
      isProgrammaticScrollRef.current = true;
      el.scrollTo({ top: target, behavior: 'smooth' });
      const timer = setTimeout(() => {
        isProgrammaticScrollRef.current = false;
      }, 220);
      return () => clearTimeout(timer);
    }
  }, [value, isTyping]);

  const settleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el || isTyping) return;
    const rawIndex = el.scrollTop / ITEM_HEIGHT;
    const targetIndex = Math.max(0, Math.min(maxVal, Math.round(rawIndex)));
    const targetTop = targetIndex * ITEM_HEIGHT;

    if (Math.abs(el.scrollTop - targetTop) > 1) {
      isProgrammaticScrollRef.current = true;
      el.scrollTo({ top: targetTop, behavior: 'smooth' });
      setTimeout(() => {
        isProgrammaticScrollRef.current = false;
      }, 180);
    }

    if (targetIndex !== value) {
      onChange(targetIndex);
    }
  }, [maxVal, value, onChange, isTyping]);

  // Update CSS variable & tactile tick without re-rendering dialog per scroll tick
  const handleScroll = () => {
    if (isProgrammaticScrollRef.current || isTyping) return;
    const el = containerRef.current;
    if (!el) return;

    const liveIndex = Math.max(0, Math.min(maxVal, Math.round(el.scrollTop / ITEM_HEIGHT)));
    if (liveIndex !== lastTickIndexRef.current) {
      lastTickIndexRef.current = liveIndex;
      el.style.setProperty('--wheel-active', String(liveIndex));
      triggerHaptic('selection');
    }

    if (scrollDebounceRef.current) clearTimeout(scrollDebounceRef.current);
    scrollDebounceRef.current = setTimeout(() => {
      if (!isInteractingRef.current) {
        settleScroll();
      }
    }, 90);
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onScrollEnd = () => {
      if (!isInteractingRef.current) {
        settleScroll();
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (isTyping || Math.abs(e.deltaY) < 1) return;
      e.preventDefault();
      const now = Date.now();
      if (now - lastWheelAtRef.current > 140) {
        wheelAccumRef.current = 0;
      }
      lastWheelAtRef.current = now;
      wheelAccumRef.current += e.deltaY;

      // One mouse-wheel notch (~100px) steps exactly 1 item instead of jumping 2 rows
      if (Math.abs(wheelAccumRef.current) >= 40) {
        const dir = wheelAccumRef.current > 0 ? 1 : -1;
        wheelAccumRef.current = 0;
        const cur = valueRef.current;
        const next =
          dir > 0
            ? cur < maxVal
              ? cur + 1
              : wrap
                ? 0
                : maxVal
            : cur > 0
              ? cur - 1
              : wrap
                ? maxVal
                : 0;
        if (next !== cur) {
          triggerHaptic('selection');
          onChange(next);
        }
      }
    };
    el.addEventListener('scrollend', onScrollEnd);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('scrollend', onScrollEnd);
      el.removeEventListener('wheel', onWheel);
    };
  }, [settleScroll, isTyping, maxVal, wrap, onChange]);

  // Mouse left-click + drag scrolling
  useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      const drag = mouseDragRef.current;
      const el = containerRef.current;
      if (!drag || !el) return;
      const deltaY = e.clientY - drag.startY;
      if (Math.abs(deltaY) > 4) {
        drag.moved = true;
        el.style.scrollSnapType = 'none';
      }
      if (drag.moved) {
        el.scrollTop = drag.startScrollTop - deltaY;
      }
    };

    const handleWindowPointerUp = () => {
      const drag = mouseDragRef.current;
      const el = containerRef.current;
      if (!drag) return;
      mouseDragRef.current = null;
      isInteractingRef.current = false;
      if (el) {
        el.style.scrollSnapType = 'y mandatory';
      }
      if (drag.moved) {
        suppressClickRef.current = true;
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 60);
        settleScroll();
      }
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [settleScroll]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isTyping) return;

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      triggerHaptic('selection');
      const next = value > 0 ? value - 1 : wrap ? maxVal : 0;
      onChange(next);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      triggerHaptic('selection');
      const next = value < maxVal ? value + 1 : wrap ? 0 : maxVal;
      onChange(next);
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      onChange(Math.max(0, value - 5));
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      onChange(Math.min(maxVal, value + 5));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChange(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onChange(maxVal);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onMoveToPrev?.();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onMoveToNext?.();
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/\D/g, '');
    setTypedValue(raw);

    if (raw.length >= 2) {
      const num = parseInt(raw, 10);
      if (!isNaN(num)) {
        onChange(Math.max(0, Math.min(maxVal, num)));
      }
      setIsTyping(false);
      onMoveToNext?.();
    }
  };

  const handleInputBlur = () => {
    if (typedValue.length > 0) {
      const num = parseInt(typedValue, 10);
      if (!isNaN(num)) {
        onChange(Math.max(0, Math.min(maxVal, num)));
      }
    }
    setIsTyping(false);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleInputBlur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setIsTyping(false);
    }
  };

  return (
    <div className="flex flex-col items-center">
      <div
        ref={columnRef as React.RefObject<HTMLDivElement>}
        tabIndex={0}
        role="spinbutton"
        aria-label={ariaLabel}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={maxVal}
        onKeyDown={handleKeyDown}
        className="relative w-20 sm:w-24 h-[144px] overflow-hidden rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] touch-pan-y"
      >
        {/* Centered highlight band */}
        <div className="absolute top-[48px] left-0 right-0 h-[48px] bg-fg/[0.06] border border-fg/[0.08] rounded-xl pointer-events-none z-0" />

        {/* Scroll-Snap Wheel Container */}
        <div
          ref={containerRef}
          onScroll={handleScroll}
          onTouchStart={() => {
            isInteractingRef.current = true;
            if (scrollDebounceRef.current) clearTimeout(scrollDebounceRef.current);
          }}
          onTouchEnd={() => {
            isInteractingRef.current = false;
            if (scrollDebounceRef.current) clearTimeout(scrollDebounceRef.current);
            scrollDebounceRef.current = setTimeout(settleScroll, 75);
          }}
          onPointerDown={(e) => {
            isInteractingRef.current = true;
            if (e.pointerType === 'mouse' && e.button === 0 && !isTyping && containerRef.current) {
              mouseDragRef.current = {
                startY: e.clientY,
                startScrollTop: containerRef.current.scrollTop,
                moved: false,
              };
            }
          }}
          onPointerUp={() => {
            if (mouseDragRef.current) return;
            isInteractingRef.current = false;
            if (scrollDebounceRef.current) clearTimeout(scrollDebounceRef.current);
            scrollDebounceRef.current = setTimeout(settleScroll, 75);
          }}
          className="relative z-10 w-full h-full overflow-y-scroll snap-y snap-mandatory no-scrollbar select-none overscroll-contain [&::-webkit-scrollbar]:hidden [&::-webkit-scrollbar]:w-0 [&::-webkit-scrollbar]:h-0"
          style={{
            scrollSnapType: 'y mandatory',
            WebkitOverflowScrolling: 'touch',
            scrollbarWidth: 'none',
            msOverflowStyle: 'none',
          }}
        >
          <div style={{ height: ITEM_HEIGHT }} className="shrink-0 pointer-events-none" />

          {items.map((itemVal) => {
            const isSelected = itemVal === value;

            return (
              <div
                key={itemVal}
                style={{ height: ITEM_HEIGHT }}
                onClick={() => {
                  if (suppressClickRef.current) return;
                  if (isSelected) {
                    setIsTyping(true);
                    setTypedValue('');
                    setTimeout(() => {
                      inputRef.current?.focus();
                      inputRef.current?.select();
                    }, 20);
                  } else {
                    triggerHaptic('light');
                    onChange(itemVal);
                  }
                }}
                className={`snap-center flex items-center justify-center font-hud tabular-nums text-[36px] leading-none font-bold cursor-pointer transition-opacity duration-150 ${
                  isSelected
                    ? 'text-[var(--text)] opacity-100'
                    : 'text-[var(--text)] opacity-35 hover:opacity-60 scale-[0.82]'
                }`}
              >
                {isSelected && isTyping ? (
                  <input
                    ref={inputRef}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={2}
                    value={typedValue}
                    placeholder={value.toString().padStart(2, '0')}
                    onChange={handleInputChange}
                    onBlur={handleInputBlur}
                    onKeyDown={handleInputKeyDown}
                    aria-label={`Type ${ariaLabel}`}
                    className="w-16 h-10 bg-fg/[0.10] border border-fg/20 rounded-lg text-center font-hud tabular-nums text-[28px] font-bold text-[var(--text)] outline-none focus:ring-2 focus:ring-[#D4AF37] placeholder-[var(--text-faint)]"
                    autoFocus
                  />
                ) : (
                  <span>{itemVal.toString().padStart(2, '0')}</span>
                )}
              </div>
            );
          })}

          <div style={{ height: ITEM_HEIGHT }} className="shrink-0 pointer-events-none" />
        </div>

        {/* Calm top and bottom fades */}
        <div className="absolute inset-x-0 top-0 h-10 bg-gradient-to-b from-[var(--surface-2)] via-[var(--surface-2)]/75 to-transparent pointer-events-none z-20" />
        <div className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[var(--surface-2)] via-[var(--surface-2)]/75 to-transparent pointer-events-none z-20" />
      </div>

      {/* Column Unit Label: body font, 12px, normal case, 55% opacity */}
      <span className="text-[12px] font-sans text-[var(--text)] opacity-55 mt-1.5 select-none">
        {label}
      </span>
    </div>
  );
}

const PRESETS = [
  { label: '5m', sec: 5 * 60 },
  { label: '15m', sec: 15 * 60 },
  { label: '25m', sec: 25 * 60 },
  { label: '30m', sec: 30 * 60 },
  { label: '45m', sec: 45 * 60 },
  { label: '1h', sec: 60 * 60 },
];

export function CountdownEditor({ initialSeconds, onSave, onCancel }: CountdownEditorProps) {
  const clampedInitial = Math.max(0, Math.min(24 * 3600, initialSeconds));
  const [hours, setHours] = useState(Math.floor(clampedInitial / 3600));
  const [minutes, setMinutes] = useState(Math.floor((clampedInitial % 3600) / 60));
  const [seconds, setSeconds] = useState(clampedInitial % 60);

  const rawTotalSeconds = hours * 3600 + minutes * 60 + seconds;
  const totalSeconds = Math.min(24 * 3600, rawTotalSeconds);
  const isSaveDisabled = totalSeconds < 1;

  const [alarmEnabled, setAlarmEnabled] = useState(() => loadTimerAlarmEnabled());
  const shouldReduceMotion = useReducedMotion() ?? false;
  const [mounted, setMounted] = useState(false);

  const hoursColRef = useRef<HTMLDivElement>(null);
  const minutesColRef = useRef<HTMLDivElement>(null);
  const secondsColRef = useRef<HTMLDivElement>(null);
  const modalCardRef = useRef<HTMLDivElement>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);
  const swipeStartYRef = useRef<number | null>(null);

  useEffect(() => {
    setMounted(true);
    previousActiveElement.current = document.activeElement as HTMLElement | null;

    return () => {
      if (previousActiveElement.current) {
        previousActiveElement.current.focus();
      }
    };
  }, []);

  // Android hardware back button closes the sheet
  useEffect(() => {
    const unregister = registerBackButtonHandler(() => {
      onCancel();
      return true;
    });
    return unregister;
  }, [onCancel]);

  const handleHoursChange = useCallback((nextHr: number) => {
    setHours(nextHr);
    if (nextHr >= 24) {
      setMinutes(0);
      setSeconds(0);
    }
  }, []);

  const handleMinutesChange = useCallback((nextMin: number) => {
    setMinutes(nextMin);
    if (hours >= 24 && nextMin > 0) {
      setHours(23);
    }
  }, [hours]);

  const handleSecondsChange = useCallback((nextSec: number) => {
    setSeconds(nextSec);
    if (hours >= 24 && nextSec > 0) {
      setHours(23);
    }
  }, [hours]);

  const handleSave = useCallback(() => {
    if (totalSeconds >= 1) {
      onSave(Math.min(24 * 3600, Math.max(1, totalSeconds)));
    }
  }, [totalSeconds, onSave]);

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      } else if (e.key === 'Enter') {
        const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
        if (tag !== 'input') {
          e.preventDefault();
          if (totalSeconds >= 1) {
            onSave(Math.min(24 * 3600, Math.max(1, totalSeconds)));
          }
        }
      } else if (e.key === 'Tab') {
        if (!modalCardRef.current) return;
        const focusable = modalCardRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [tabindex="0"]:not([disabled]), input:not([disabled])'
        );
        if (focusable.length === 0) return;

        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleGlobalKeyDown);
    return () => document.removeEventListener('keydown', handleGlobalKeyDown);
  }, [totalSeconds, onSave, onCancel]);

  // Swipe-down to close on mobile grab handle / header
  const handleSheetTouchStart = (e: React.TouchEvent) => {
    swipeStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleSheetTouchMove = (e: React.TouchEvent) => {
    if (swipeStartYRef.current === null || !modalCardRef.current) return;
    const currentY = e.touches[0]?.clientY ?? swipeStartYRef.current;
    const delta = Math.max(0, currentY - swipeStartYRef.current);
    if (!shouldReduceMotion) {
      modalCardRef.current.style.transform = `translateY(${delta}px)`;
      modalCardRef.current.style.opacity = String(Math.max(0.4, 1 - delta / 320));
    }
  };

  const handleSheetTouchEnd = (e: React.TouchEvent) => {
    if (swipeStartYRef.current === null || !modalCardRef.current) return;
    const endY = e.changedTouches[0]?.clientY ?? swipeStartYRef.current;
    const delta = endY - swipeStartYRef.current;
    swipeStartYRef.current = null;

    if (delta > 72) {
      onCancel();
    } else {
      modalCardRef.current.style.transform = '';
      modalCardRef.current.style.opacity = '';
    }
  };

  if (!mounted) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="countdown-modal-title"
      className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-md transition-opacity duration-150"
      onClick={onCancel}
    >
      <motion.div
        ref={modalCardRef}
        onClick={(e) => e.stopPropagation()}
        initial={
          shouldReduceMotion
            ? { opacity: 0 }
            : { opacity: 0, y: 28 }
        }
        animate={{ opacity: 1, y: 0 }}
        exit={
          shouldReduceMotion
            ? { opacity: 0 }
            : { opacity: 0, y: 28 }
        }
        transition={{ duration: shouldReduceMotion ? 0.01 : 0.25, ease: [0.22, 1, 0.36, 1] }}
        className="relative w-full max-w-[440px] max-h-[92dvh] bg-[var(--surface)] border border-fg/[0.08] rounded-t-[28px] sm:rounded-[24px] shadow-card overflow-hidden flex flex-col"
      >
        {/* Mobile Swipe-down Header & Grab Handle */}
        <div
          onTouchStart={handleSheetTouchStart}
          onTouchMove={handleSheetTouchMove}
          onTouchEnd={handleSheetTouchEnd}
          className="px-5 pt-3 sm:px-6 sm:pt-6 pb-3 touch-none sm:touch-auto"
        >
          <div className="w-10 h-1 bg-fg/20 rounded-full mx-auto sm:hidden mb-3" />

          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2
                id="countdown-modal-title"
                className="font-hud text-[24px] font-bold text-[var(--text)] tracking-tight leading-tight"
              >
                Set focus time
              </h2>
              <div className="mt-1 min-h-[44px] flex items-center">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={formatReadableDuration(totalSeconds)}
                    initial={shouldReduceMotion ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={shouldReduceMotion ? undefined : { opacity: 0 }}
                    transition={{ duration: shouldReduceMotion ? 0.01 : 0.15, ease: 'easeOut' }}
                    className="font-hud text-[40px] font-bold leading-none tracking-tight text-[var(--text)]"
                  >
                    {formatReadableDuration(totalSeconds)}
                  </motion.span>
                </AnimatePresence>
              </div>
            </div>

            {/* Quiet X on desktop only */}
            <button
              type="button"
              onClick={onCancel}
              aria-label="Close dialog"
              className="hidden sm:inline-flex items-center justify-center w-11 h-11 rounded-full text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.06] transition-opacity duration-150 cursor-pointer -mr-2 -mt-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="px-5 sm:px-6 overflow-y-auto flex-1">
          {/* Quick Duration Preset Pills */}
          <div className="flex items-center gap-2 mb-4 overflow-x-auto no-scrollbar py-1">
            {PRESETS.map((preset) => {
              const isCurrent = totalSeconds === preset.sec;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setHours(Math.floor(preset.sec / 3600));
                    setMinutes(Math.floor((preset.sec % 3600) / 60));
                    setSeconds(preset.sec % 60);
                  }}
                  className={`h-9 min-h-[36px] px-3.5 rounded-full text-xs font-sans font-semibold shrink-0 transition-[opacity,transform] duration-150 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] ${
                    isCurrent
                      ? 'border border-[#D4AF37]/75 bg-[#D4AF37]/12 text-[#E6C15A] [html[data-theme="paper"]_&]:border-[#9A6B1F]/70 [html[data-theme="paper"]_&]:bg-[#9A6B1F]/10 [html[data-theme="paper"]_&]:text-[#7A5212]'
                      : 'border border-transparent bg-fg/[0.04] hover:bg-fg/[0.08] text-[var(--text-dim)] hover:text-[var(--text)]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Wheel Picker */}
          <div className="relative py-3 px-3 bg-[var(--surface-2)] rounded-2xl border border-fg/[0.08] mb-4 flex items-center justify-center gap-2 sm:gap-3">
            <WheelColumn
              value={hours}
              maxVal={24}
              label="hr"
              onChange={handleHoursChange}
              onMoveToNext={() => minutesColRef.current?.focus()}
              columnRef={hoursColRef}
              ariaLabel="Hours"
            />

            <span className="text-2xl font-hud font-bold text-[var(--text-faint)] pb-6 select-none">
              :
            </span>

            <WheelColumn
              value={minutes}
              maxVal={59}
              label="min"
              wrap
              onChange={handleMinutesChange}
              onMoveToPrev={() => hoursColRef.current?.focus()}
              onMoveToNext={() => secondsColRef.current?.focus()}
              autoFocusOnMount
              columnRef={minutesColRef}
              ariaLabel="Minutes"
            />

            <span className="text-2xl font-hud font-bold text-[var(--text-faint)] pb-6 select-none">
              :
            </span>

            <WheelColumn
              value={seconds}
              maxVal={59}
              label="sec"
              wrap
              onChange={handleSecondsChange}
              onMoveToPrev={() => minutesColRef.current?.focus()}
              columnRef={secondsColRef}
              ariaLabel="Seconds"
            />
          </div>

          {/* Alarm Row: plain row separated by 1px hairline */}
          <div className="border-t border-fg/[0.08] py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-left min-w-0">
              {alarmEnabled ? (
                <Bell className="w-[18px] h-[18px] stroke-[1.5] text-[#D4AF37] [html[data-theme='paper']_&]:text-[#9A6B1F] shrink-0" />
              ) : (
                <BellOff className="w-[18px] h-[18px] stroke-[1.5] text-[var(--text-dim)] shrink-0" />
              )}
              <div className="min-w-0">
                <p className="font-semibold text-sm text-[var(--text)] leading-snug">Timer alarm</p>
                <p className="text-xs text-[var(--text-dim)] leading-snug">
                  Rings for up to 5 minutes when the countdown ends.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={alarmEnabled}
              aria-label="Toggle timer alarm"
              onClick={() => {
                triggerHaptic('light');
                const next = !alarmEnabled;
                setAlarmEnabled(next);
                saveTimerAlarmEnabled(next);
              }}
              className="relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] -mr-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] rounded-full shrink-0"
              title={alarmEnabled ? 'Alarm enabled' : 'Alarm disabled'}
            >
              <span
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-150 ${
                  alarmEnabled
                    ? 'bg-[#D4AF37] [html[data-theme="paper"]_&]:bg-[#9A6B1F]'
                    : 'bg-fg/15'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 rounded-full shadow-sm transition-transform duration-150 ${
                    alarmEnabled
                      ? 'translate-x-6 bg-[#14110A] [html[data-theme="paper"]_&]:bg-[#FBF8F2]'
                      : 'translate-x-1 bg-[var(--text)] opacity-75'
                  }`}
                />
              </span>
            </button>
          </div>
        </div>

        {/* Pinned Footer Actions */}
        <div className="px-5 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-6 sm:pt-3 border-t border-fg/[0.08] bg-[var(--surface)]">
          {isSaveDisabled && (
            <p className="text-xs text-amber-500 mb-2 text-center sm:text-left">
              Choose at least 1 second to save.
            </p>
          )}

          <div className="flex flex-col sm:flex-row-reverse sm:items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaveDisabled}
              className={`w-full sm:w-auto sm:min-w-[116px] h-12 rounded-[14px] px-5 text-sm font-bold transition-[opacity,transform] duration-150 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)] ${
                isSaveDisabled
                  ? 'bg-fg/10 text-[var(--text-faint)] cursor-not-allowed'
                  : 'bg-[#D4AF37] text-[#14110A] hover:brightness-105 active:scale-[0.98] cursor-pointer'
              }`}
            >
              Save
            </button>

            <button
              type="button"
              onClick={onCancel}
              className="w-full sm:w-auto min-h-[44px] px-4 rounded-[14px] text-sm font-medium text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.05] transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              Cancel
            </button>
          </div>
        </div>
      </motion.div>
    </div>,
    document.body
  );
}
