'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Flame, Clock, RotateCcw, CalendarCheck, ShieldCheck, Loader2 } from 'lucide-react';
import { buildStreakPopupCopy, type MonthStreakCalendar } from '@/lib/streakInfo';
import { MAX_PRO_STREAK_RESTORES, type RestorableStreakInfo } from '@/lib/mockData';
import { registerBackButtonHandler } from '@/lib/native-feel';
import { hapticTick } from '@/lib/haptics';

interface StreakInfoPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  onStartSession: () => void;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  streak: number;
  isTodayCounted: boolean;
  monthCalendar: MonthStreakCalendar | null;
  isPremium?: boolean;
  restoresRemaining?: number;
  restoresTotal?: number;
  restorableStreak?: RestorableStreakInfo | null;
  isRestoringStreak?: boolean;
  onRestoreStreak?: () => void;
  onUpgradePro?: () => void;
}

const RULE_ICONS = {
  'daily-session': CalendarCheck,
  'local-reset': Clock,
  'miss-day': RotateCcw,
} as const;

export function StreakInfoPopover({
  isOpen,
  onClose,
  onStartSession,
  anchorRef,
  streak,
  isTodayCounted,
  monthCalendar,
  isPremium = false,
  restoresRemaining = 0,
  restoresTotal = MAX_PRO_STREAK_RESTORES,
  restorableStreak = null,
  isRestoringStreak = false,
  onRestoreStreak,
  onUpgradePro,
}: StreakInfoPopoverProps) {
  const [mounted, setMounted] = useState(false);
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [visible, setVisible] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const [anchorPos, setAnchorPos] = useState<{ top: number; left: number; arrowLeft: number }>({
    top: 64,
    left: 16,
    arrowLeft: 170,
  });
  const [dragDownY, setDragDownY] = useState(0);

  const panelRef = useRef<HTMLDivElement>(null);
  const dragStartYRef = useRef<number | null>(null);
  const wasOpenRef = useRef(false);

  const copy = buildStreakPopupCopy({ streak, isTodayCounted });

  useEffect(() => {
    setMounted(true);
  }, []);

  // Track desktop (>= 768px) vs mobile/native (< 768px)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Compute clamped desktop popover coordinates under the streak chip
  const updateAnchorPos = useCallback(() => {
    if (typeof window === 'undefined' || !anchorRef.current) return;
    const rect = anchorRef.current.getBoundingClientRect();
    const width = 340;
    const margin = 12;
    const chipCenter = rect.left + rect.width / 2;
    const rawLeft = chipCenter - width / 2;
    const left = Math.max(margin, Math.min(rawLeft, window.innerWidth - width - margin));
    const arrowLeft = Math.max(20, Math.min(chipCenter - left, width - 20));
    setAnchorPos({
      top: rect.bottom + 10,
      left,
      arrowLeft,
    });
  }, [anchorRef]);

  // 200ms open/close transition + focus management + light haptic on open
  useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      setDragDownY(0);
      updateAnchorPos();
      setShouldRender(true);
      hapticTick();

      const raf = requestAnimationFrame(() => {
        setVisible(true);
        panelRef.current?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(raf);
    }

    setVisible(false);
    const timer = setTimeout(() => {
      setShouldRender(false);
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        anchorRef.current?.focus({ preventScroll: true });
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [isOpen, updateAnchorPos, anchorRef]);

  // Keep desktop popover aligned on resize/scroll
  useEffect(() => {
    if (!isOpen || !isDesktop) return;
    window.addEventListener('resize', updateAnchorPos);
    window.addEventListener('scroll', updateAnchorPos, true);
    return () => {
      window.removeEventListener('resize', updateAnchorPos);
      window.removeEventListener('scroll', updateAnchorPos, true);
    };
  }, [isOpen, isDesktop, updateAnchorPos]);

  // Outside click, Escape, and Android hardware Back
  useEffect(() => {
    if (!isOpen) return;

    const unsubBack = registerBackButtonHandler(() => {
      onClose();
      return true;
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };

    const onPointerDownOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDownOutside);
    document.addEventListener('touchstart', onPointerDownOutside);
    return () => {
      unsubBack();
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDownOutside);
      document.removeEventListener('touchstart', onPointerDownOutside);
    };
  }, [isOpen, onClose, anchorRef]);

  // Swipe-down gesture for mobile bottom sheet
  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDesktop) return;
    dragStartYRef.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDesktop || dragStartYRef.current === null) return;
    const delta = e.clientY - dragStartYRef.current;
    if (delta > 0) setDragDownY(delta);
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDesktop || dragStartYRef.current === null) return;
    const delta = e.clientY - dragStartYRef.current;
    dragStartYRef.current = null;
    if (delta > 80) {
      onClose();
    } else {
      setDragDownY(0);
    }
  };

  if (!mounted || typeof document === 'undefined' || !shouldRender) return null;

  const content = (
    <>
      {/* Subtle grain texture matching LockdownSheet */}
      <div
        className="pointer-events-none fixed inset-0 opacity-[0.035] mix-blend-overlay"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='1'/%3E%3C/svg%3E")`,
        }}
        aria-hidden="true"
      />

      {/* Top warm radial glow behind the flame */}
      <div
        className="pointer-events-none absolute top-0 inset-x-0 h-40"
        style={{
          background: copy.isActive
            ? 'radial-gradient(ellipse 65% 70% at 50% 0%, rgba(249, 115, 22, 0.16) 0%, rgba(230, 193, 90, 0.08) 45%, transparent 75%)'
            : 'radial-gradient(ellipse 65% 70% at 50% 0%, rgba(255, 255, 255, 0.06) 0%, transparent 72%)',
        }}
        aria-hidden="true"
      />

      {/* Invisible swipe-down zone on mobile */}
      {!isDesktop && (
        <div
          className="h-5 w-full shrink-0 touch-none cursor-grab active:cursor-grabbing relative z-10"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          aria-hidden="true"
        />
      )}

      {/* Scrollable Body */}
      <div className={`flex-1 min-h-0 overflow-y-auto px-6 ${isDesktop ? 'pt-6 pb-5' : 'pt-1 pb-4'} relative z-10`}>
        {/* Hero Streak Count + Flame */}
        <div className="flex items-center gap-3.5">
          <div className="relative flex items-center justify-center shrink-0">
            <Flame
              className={`w-9 h-9 transition-opacity duration-200 ${
                copy.isActive ? 'text-orange-500' : 'text-zinc-500 opacity-50'
              }`}
              fill="currentColor"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </div>
          <div className="flex items-baseline gap-2.5 min-w-0">
            <span
              id="streak-popover-title"
              className="font-hud text-[44px] font-bold leading-none tracking-tight text-white tabular-nums"
            >
              {copy.streak}
            </span>
            <span className="text-[16px] font-medium text-white/70">
              {copy.streak === 1 ? 'day streak' : 'day streak'}
            </span>
          </div>
        </div>

        {/* Full-Month Calendar Grid (Mon-Sun) */}
        {monthCalendar && monthCalendar.days.length > 0 && (
          <div className="mt-5" aria-label={monthCalendar.monthLabel}>
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-semibold text-[var(--text)] tracking-wide">
                {monthCalendar.monthLabel}
              </span>
            </div>
            <div className="grid grid-cols-7 gap-1.5 mb-1.5 text-center">
              {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((lbl, idx) => (
                <span key={idx} className="text-[11px] font-medium text-[var(--text-faint)]">
                  {lbl}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {Array.from({ length: monthCalendar.leadingEmptyDays }).map((_, idx) => (
                <div key={`empty-${idx}`} className="w-7 h-7 mx-auto" aria-hidden="true" />
              ))}
              {monthCalendar.days.map((day) => (
                <div
                  key={day.dateKey}
                  className={`w-7 h-7 mx-auto rounded-full flex items-center justify-center text-[11px] font-semibold tabular-nums transition-colors duration-200 ${
                    day.isRestored
                      ? 'bg-[#E6C15A]/20 border border-[#E6C15A]/65 text-[#E6C15A]'
                      : day.isCounted
                        ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : day.isToday
                          ? 'border-2 border-[var(--accent)] text-[var(--accent)] bg-transparent'
                          : day.isFuture
                            ? 'bg-[var(--surface-2)]/60 text-[var(--text-faint)]'
                            : 'bg-[var(--surface-2)] text-[var(--text-muted)]'
                  }`}
                  title={`${day.dateKey}${day.isRestored ? ' (restored)' : day.isCounted ? ' (counted)' : ''}`}
                >
                  {day.dayNumber}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Today Status Line */}
        <p className="mt-4 text-[15px] text-[var(--text)] leading-snug font-medium">
          {copy.statusLine}
        </p>

        {/* Pro 2 Free Streak Restores */}
        {restorableStreak?.canRestore ? (
          isPremium ? (
            <div className="mt-4 rounded-xl border border-[#E6C15A]/35 bg-[#E6C15A]/[0.07] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#E6C15A]">
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Restore {restorableStreak.previousStreak}-day streak</span>
                </div>
                <span className="text-[11px] font-mono font-semibold text-[#E6C15A]/90 shrink-0">
                  {restoresRemaining}/{restoresTotal} this month
                </span>
              </div>
              <p className="mt-1 text-[12px] text-[var(--text-muted)] leading-snug">
                {restorableStreak.missedDates.length === 1
                  ? 'Bridge yesterday’s missed day'
                  : `Bridge ${restorableStreak.missedDates.length} missed days`}{' '}
                to restore your streak to{' '}
                <span className="font-semibold text-[var(--text)]">
                  {restorableStreak.restoredStreak} days
                </span>
                .
              </p>
              {restoresRemaining >= restorableStreak.restoresNeeded ? (
                <button
                  type="button"
                  disabled={isRestoringStreak}
                  onClick={() => onRestoreStreak?.()}
                  className="mt-3 w-full h-9 rounded-lg bg-gradient-to-b from-[#F4D57B] to-[#D4A738] text-[#0A0A0B] text-[13px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer hover:brightness-105 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed transition-[filter,transform] duration-150"
                >
                  {isRestoringStreak ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Restoring...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Restore Streak ({restorableStreak.restoresNeeded === 1 ? '1 restore' : `${restorableStreak.restoresNeeded} restores`})
                    </>
                  )}
                </button>
              ) : (
                <p className="mt-2.5 text-[11px] font-medium text-amber-400/90">
                  {restoresRemaining === 0
                    ? `All ${restoresTotal} Pro streak restores for this month have been used.`
                    : `Needs ${restorableStreak.restoresNeeded} restores (${restoresRemaining}/${restoresTotal} left this month).`}
                </p>
              )}
            </div>
          ) : (
            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--text)]">
                  Lost your {restorableStreak.previousStreak}-day streak?
                </span>
                <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#E6C15A]/15 text-[#E6C15A]">
                  PRO
                </span>
              </div>
              <p className="mt-1 text-[12px] text-[var(--text-muted)] leading-snug">
                Pro includes 2 streak restores per month so a missed day never wipes your progress.
              </p>
              {onUpgradePro && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onUpgradePro();
                  }}
                  className="mt-2.5 w-full h-8 rounded-lg border border-[#E6C15A]/40 bg-[#E6C15A]/10 text-[#E6C15A] text-[12px] font-semibold cursor-pointer hover:bg-[#E6C15A]/15 transition-colors"
                >
                  Unlock 2 Monthly Restores with Pro
                </button>
              )}
            </div>
          )
        ) : isPremium ? (
          <div className="mt-3 flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2">
            <span className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-muted)]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#E6C15A]" aria-hidden="true" />
              Pro Streak Restores
            </span>
            <span className="text-[12px] font-mono font-semibold text-[#E6C15A]">
              {restoresRemaining}/{restoresTotal} this month
            </span>
          </div>
        ) : null}

        {/* How it works — 3 hairline-separated rows */}
        <div className="mt-5 border-t border-[var(--border)] divide-y divide-[var(--border)]">
          {copy.rules.map((rule) => {
            const Icon = RULE_ICONS[rule.id];
            return (
              <div key={rule.id} className="py-3 flex items-start gap-3">
                <Icon className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-[14px] font-semibold text-[var(--text)] leading-snug">
                    {rule.title}
                  </div>
                  <p className="text-[13px] text-[var(--text-muted)] leading-snug mt-0.5">
                    {rule.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Pinned CTA when today isn't counted yet */}
      {copy.showStartButton && (
        <div
          className={`px-6 pt-2 relative z-10 shrink-0 ${
            isDesktop ? 'pb-5' : 'pb-[max(24px,env(safe-area-inset-bottom))]'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              onClose();
              onStartSession();
            }}
            className="w-full h-11 rounded-[14px] bg-gradient-to-b from-[#F4D57B] to-[#D4A738] text-[#0A0A0B] text-[15px] font-semibold cursor-pointer hover:brightness-105 active:scale-[0.98] transition-[filter,transform] duration-150 shadow-[0_6px_20px_rgba(230,193,90,0.2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]"
          >
            Start a session
          </button>
        </div>
      )}

      {/* Safe bottom padding on mobile when Start button is hidden */}
      {!copy.showStartButton && !isDesktop && (
        <div className="h-[max(20px,env(safe-area-inset-bottom))] shrink-0" aria-hidden="true" />
      )}
    </>
  );

  if (isDesktop) {
    return createPortal(
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby="streak-popover-title"
        tabIndex={-1}
        style={{
          top: `${anchorPos.top}px`,
          left: `${anchorPos.left}px`,
          opacity: visible ? 1 : 0,
          transform: visible ? 'translateY(0)' : 'translateY(-8px)',
        }}
        className="fixed z-[110] w-[340px] max-h-[82vh] flex flex-col rounded-2xl bg-[var(--surface)] border border-[var(--border)] shadow-[var(--shadow-card)] overflow-hidden transition-[opacity,transform] duration-200 motion-reduce:transition-opacity motion-reduce:transform-none focus:outline-none"
      >
        {/* Top pointer arrow */}
        <div
          aria-hidden="true"
          style={{ left: `${anchorPos.arrowLeft - 6}px` }}
          className="absolute -top-1.5 w-3 h-3 rotate-45 bg-[var(--surface)] border-l border-t border-[var(--border)]"
        />
        {content}
      </div>,
      document.body
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-end justify-center">
      {/* Dimmed blurred backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        style={{ opacity: visible ? 1 : 0 }}
        className="fixed inset-0 bg-black/75 backdrop-blur-md transition-opacity duration-200"
      />

      {/* Mobile Bottom Sheet */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="streak-popover-title"
        tabIndex={-1}
        style={{
          opacity: visible ? 1 : 0,
          transform: visible ? `translateY(${dragDownY}px)` : 'translateY(16px)',
          transition: dragStartYRef.current !== null ? 'none' : 'opacity 200ms ease, transform 200ms ease',
        }}
        className="relative z-10 w-full max-w-[440px] max-h-[88dvh] flex flex-col rounded-t-[28px] bg-[var(--surface)] border-t border-[var(--border)] shadow-[var(--shadow-card)] overflow-hidden motion-reduce:transition-opacity motion-reduce:transform-none focus:outline-none"
      >
        {content}
      </div>
    </div>,
    document.body
  );
}
