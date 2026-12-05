'use client';

import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  X,
  Palette,
  Calendar,
  BadgeCheck,
  CircleDot,
  User,
  Loader2,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { ProCrown } from '../common/ProCrown';
import { PREMIUM_GOLD_GRADIENT } from '../../lib/premium';
import { isHapticsEnabled } from '../../lib/haptics';
import { isNativeApp, registerBackButtonHandler } from '../../lib/native-feel';
import {
  REAL_PRO_PERKS,
  ProPerkItem,
  ProPlanId,
  FormattedProReceipt,
  formatProReceipt,
} from '../../lib/proWelcome';
import type { ProWelcomePhase, PlansReceiptData } from '../../hooks/useProWelcomeFlow';

export interface PremiumWelcomeModalProps {
  phase: ProWelcomePhase;
  displayName?: string | null;
  plan?: ProPlanId | null;
  plansData?: PlansReceiptData | null;
  premiumUntil?: string | null;
  provider?: string | null;
  providerSubscriptionId?: string | null;
  cancelAtCycleEnd?: boolean;
  isManualRefreshing?: boolean;
  onManualRefresh?: () => void;
  onClose: () => void;
  onStartStudying: () => void;
  onPickPremiumTheme?: () => void;
}

interface GoldParticleSpec {
  id: number;
  startX: number;
  endX: number;
  endY: number;
  size: number;
  delay: number;
  peakOpacity: number;
}

// 20 deterministic subtle gold particles rising once behind the crown over 1.2s (transform & opacity only)
const GOLD_BURST_PARTICLES: readonly GoldParticleSpec[] = [
  { id: 0, startX: -18, endX: -54, endY: -52, size: 3, delay: 0.0, peakOpacity: 0.85 },
  { id: 1, startX: -12, endX: -36, endY: -68, size: 2.5, delay: 0.04, peakOpacity: 0.75 },
  { id: 2, startX: -6, endX: -22, endY: -78, size: 3.5, delay: 0.02, peakOpacity: 0.9 },
  { id: 3, startX: 0, endX: -4, endY: -84, size: 3, delay: 0.06, peakOpacity: 0.8 },
  { id: 4, startX: 6, endX: 20, endY: -76, size: 2.5, delay: 0.03, peakOpacity: 0.85 },
  { id: 5, startX: 12, endX: 38, endY: -66, size: 3.5, delay: 0.05, peakOpacity: 0.9 },
  { id: 6, startX: 18, endX: 56, endY: -50, size: 3, delay: 0.01, peakOpacity: 0.75 },
  { id: 7, startX: -24, endX: -66, endY: -36, size: 2, delay: 0.08, peakOpacity: 0.7 },
  { id: 8, startX: 24, endX: 64, endY: -38, size: 2, delay: 0.09, peakOpacity: 0.7 },
  { id: 9, startX: -10, endX: -28, endY: -56, size: 2, delay: 0.12, peakOpacity: 0.65 },
  { id: 10, startX: 10, endX: 28, endY: -54, size: 2, delay: 0.14, peakOpacity: 0.65 },
  { id: 11, startX: -16, endX: -44, endY: -62, size: 2.5, delay: 0.1, peakOpacity: 0.8 },
  { id: 12, startX: 16, endX: 44, endY: -60, size: 2.5, delay: 0.11, peakOpacity: 0.8 },
  { id: 13, startX: -2, endX: -12, endY: -64, size: 2, delay: 0.15, peakOpacity: 0.7 },
  { id: 14, startX: 2, endX: 14, endY: -66, size: 2, delay: 0.13, peakOpacity: 0.7 },
  { id: 15, startX: -20, endX: -48, endY: -44, size: 3, delay: 0.07, peakOpacity: 0.75 },
  { id: 16, startX: 20, endX: 50, endY: -42, size: 3, delay: 0.08, peakOpacity: 0.75 },
  { id: 17, startX: -8, endX: -18, endY: -46, size: 2.5, delay: 0.16, peakOpacity: 0.65 },
  { id: 18, startX: 8, endX: 18, endY: -48, size: 2.5, delay: 0.17, peakOpacity: 0.65 },
  { id: 19, startX: 0, endX: 4, endY: -72, size: 3, delay: 0.09, peakOpacity: 0.85 },
];

function renderPerkIcon(id: ProPerkItem['id']) {
  const iconClass = 'w-4 h-4 text-[#E6C15A] shrink-0';
  switch (id) {
    case 'themes_scenes':
      return <Palette className={iconClass} strokeWidth={1.75} aria-hidden="true" />;
    case 'analytics_history':
      return <Calendar className={iconClass} strokeWidth={1.75} aria-hidden="true" />;
    case 'verified_crest':
      return <BadgeCheck className={iconClass} strokeWidth={1.75} aria-hidden="true" />;
    case 'room_aura':
      return <CircleDot className={iconClass} strokeWidth={1.75} aria-hidden="true" />;
    case 'avatars':
      return <User className={iconClass} strokeWidth={1.75} aria-hidden="true" />;
  }
}

export function PremiumWelcomeModal({
  phase,
  displayName,
  plan = null,
  plansData = null,
  premiumUntil = null,
  provider = null,
  providerSubscriptionId = null,
  cancelAtCycleEnd = false,
  isManualRefreshing = false,
  onManualRefresh,
  onClose,
  onStartStudying,
  onPickPremiumTheme,
}: PremiumWelcomeModalProps) {
  const shouldReduceMotion = useReducedMotion();
  const isOpen = phase !== 'idle';

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const hapticFiredForOpenRef = useRef<boolean>(false);

  const [isAndroidNative, setIsAndroidNative] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsAndroidNative(
      isNativeApp() ||
        document.documentElement.classList.contains('native-android')
    );
  }, []);

  // Light haptic tap ONLY on native Android when the confirmed Thank You screen appears (zero sound)
  useEffect(() => {
    if (phase !== 'thank_you') {
      hapticFiredForOpenRef.current = false;
      return;
    }
    if (hapticFiredForOpenRef.current) return;
    hapticFiredForOpenRef.current = true;

    if (typeof window === 'undefined' || !isHapticsEnabled()) return;
    if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Haptics')) {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    }
  }, [phase]);

  // Body scroll lock & restore focus when overlay opens/closes
  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Focus the dialog container or primary CTA after mount
    const rafId = requestAnimationFrame(() => {
      const container = dialogRef.current;
      if (!container) return;
      const preferred =
        container.querySelector<HTMLElement>('[data-primary-action="true"]') ||
        container;
      preferred.focus();
    });

    return () => {
      cancelAnimationFrame(rafId);
      document.body.style.overflow = prevOverflow;
      if (previousFocusRef.current && previousFocusRef.current.isConnected) {
        previousFocusRef.current.focus();
      }
    };
  }, [isOpen]);

  // Re-focus primary button when transitioning from confirming -> timeout / thank_you
  useEffect(() => {
    if (!isOpen) return;
    const rafId = requestAnimationFrame(() => {
      const container = dialogRef.current;
      if (!container) return;
      if (!container.contains(document.activeElement) || phase === 'thank_you' || phase === 'timeout') {
        const preferred =
          container.querySelector<HTMLElement>('[data-primary-action="true"]') ||
          container;
        preferred.focus();
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [isOpen, phase]);

  // Focus trap + Escape key dismissal
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);

        if (focusable.length === 0) {
          e.preventDefault();
          dialogRef.current.focus();
          return;
        }

        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (e.shiftKey) {
          if (
            document.activeElement === first ||
            document.activeElement === dialogRef.current ||
            !dialogRef.current.contains(document.activeElement)
          ) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (
            document.activeElement === last ||
            !dialogRef.current.contains(document.activeElement)
          ) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  // Android hardware back button closes overlay
  useEffect(() => {
    if (!isOpen) return;
    return registerBackButtonHandler(() => {
      onClose();
      return true;
    });
  }, [isOpen, onClose]);

  const titleId =
    phase === 'confirming'
      ? 'pro-confirming-title'
      : phase === 'timeout'
      ? 'pro-timeout-title'
      : 'pro-welcome-title';

  const cleanDisplayName =
    displayName &&
    displayName.trim().length > 0 &&
    displayName.trim().toLowerCase() !== 'scholar'
      ? displayName.trim()
      : null;

  const receipt: FormattedProReceipt = formatProReceipt({
    plan,
    plansData,
    premiumUntil,
    provider,
    providerSubscriptionId,
    cancelAtCycleEnd,
  });

  // Full-screen overlay on mobile (<640px) & Android app; centered 520px sheet on desktop web
  const sheetContainerClasses = isAndroidNative
    ? 'relative w-full h-full max-w-none max-h-none rounded-none border-0'
    : 'relative w-full h-full sm:h-auto sm:max-w-[520px] sm:max-h-[90vh] sm:rounded-[24px] sm:border sm:border-white/[0.1] sm:shadow-2xl';

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-pro-welcome-phase={phase}
          className={`fixed inset-0 z-[200] flex items-center justify-center ${
            isAndroidNative ? 'p-0' : 'p-0 sm:p-4'
          } overflow-hidden pointer-events-auto`}
        >
          {/* Dimmed and blurred backdrop (desktop sheet backdrop & screen reader barrier) */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            onClick={onClose}
            className="fixed inset-0 bg-black/75 backdrop-blur-md"
            aria-hidden="true"
          />

          {/* Overlay / Sheet */}
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            style={{
              background:
                'radial-gradient(ellipse 75% 42% at 50% 14%, rgba(230, 193, 90, 0.16) 0%, rgba(230, 193, 90, 0.04) 50%, transparent 100%), #0A0A0B',
            }}
            className={`${sheetContainerClasses} overflow-y-auto overscroll-contain flex flex-col justify-between outline-none z-10 text-white`}
          >
            {/* Close Button (>=44px touch target) */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="fixed sm:absolute top-[max(env(safe-area-inset-top,0px)+12px,14px)] right-4 sm:top-4 sm:right-4 z-30 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>

            <div className="w-full min-h-full flex flex-col justify-center px-6 pt-[max(env(safe-area-inset-top,0px)+56px,64px)] pb-[max(env(safe-area-inset-bottom,0px)+28px,32px)] sm:px-9 sm:pt-10 sm:pb-9">
              {phase === 'confirming' && (
                <div className="flex flex-col items-center text-center py-8 max-w-sm mx-auto">
                  <div className="mb-6 flex items-center justify-center">
                    <ProCrown size={48} variant="gold" aria-label="study.io Pro crown" />
                  </div>

                  <div className="mb-5 flex items-center justify-center" aria-hidden="true">
                    <Loader2
                      className={`w-6 h-6 text-[#E6C15A] ${
                        shouldReduceMotion ? '' : 'animate-spin'
                      }`}
                    />
                  </div>

                  <h2
                    id={titleId}
                    className="font-hud text-2xl sm:text-[26px] font-bold tracking-tight text-white leading-tight"
                  >
                    Confirming your payment...
                  </h2>
                  <p className="mt-2.5 text-[15px] text-[#A1A1AA] leading-relaxed">
                    Waiting for server confirmation of your Pro upgrade.
                  </p>
                </div>
              )}

              {phase === 'timeout' && (
                <div className="flex flex-col items-center text-center py-6 max-w-sm mx-auto w-full">
                  <div className="mb-6 flex items-center justify-center">
                    <ProCrown
                      size={48}
                      variant="outline"
                      className="text-[#E6C15A]"
                      aria-label="study.io Pro crown outline"
                    />
                  </div>

                  <h2
                    id={titleId}
                    className="font-hud text-2xl sm:text-[26px] font-bold tracking-tight text-white leading-tight"
                  >
                    Payment received, your Pro will activate shortly
                  </h2>
                  <p className="mt-3 text-[15px] text-[#A1A1AA] leading-relaxed">
                    Server confirmation is taking longer than expected. Tap Refresh to check your status.
                  </p>

                  <div className="mt-8 w-full flex flex-col items-center gap-2">
                    <button
                      type="button"
                      data-primary-action="true"
                      onClick={onManualRefresh}
                      disabled={isManualRefreshing}
                      className="w-full min-h-[48px] px-6 py-3 rounded-full font-semibold text-sm text-[#141005] hover:brightness-105 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]"
                      style={{ background: PREMIUM_GOLD_GRADIENT }}
                    >
                      {isManualRefreshing && (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      )}
                      <span>{isManualRefreshing ? 'Checking...' : 'Refresh'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={onClose}
                      className="w-full min-h-[44px] px-4 py-2 rounded-full text-sm font-medium text-[#E4E4E7] hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]"
                    >
                      Close
                    </button>
                  </div>
                </div>
              )}

              {phase === 'thank_you' && (
                <div className="flex flex-col items-center text-center w-full">
                  {/* Top: Static 56px ProCrown + soft opacity glow fade-in + 1.2s single gold particle burst */}
                  <div className="relative flex items-center justify-center mb-5 w-28 h-20 overflow-visible">
                    {/* Soft one-time gold glow behind crown (opacity only) */}
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.75, ease: 'easeOut' }}
                      aria-hidden="true"
                      className="pointer-events-none absolute w-24 h-24 rounded-full blur-2xl"
                      style={{ backgroundColor: 'rgba(230, 193, 90, 0.28)' }}
                    />

                    {/* 20 small gold particles rising once for 1.2s behind crown (skip on reduced motion) */}
                    {!shouldReduceMotion && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 flex items-center justify-center z-0 overflow-visible"
                      >
                        {GOLD_BURST_PARTICLES.map((p) => (
                          <motion.span
                            key={p.id}
                            initial={{
                              opacity: 0,
                              transform: `translate3d(${p.startX}px, 10px, 0) scale(0.7)`,
                            }}
                            animate={{
                              opacity: [0, p.peakOpacity, 0],
                              transform: `translate3d(${p.endX}px, ${p.endY}px, 0) scale(1)`,
                            }}
                            transition={{
                              duration: 1.2,
                              delay: p.delay,
                              ease: 'easeOut',
                              times: [0, 0.28, 1],
                            }}
                            style={{
                              position: 'absolute',
                              width: `${p.size}px`,
                              height: `${p.size}px`,
                              borderRadius: '9999px',
                              backgroundColor: p.id % 2 === 0 ? '#F5E6A8' : '#E6C15A',
                              willChange: 'transform, opacity',
                            }}
                          />
                        ))}
                      </div>
                    )}

                    {/* Strictly static ProCrown at 56px */}
                    <div className="relative z-10">
                      <ProCrown size={56} variant="gold" aria-label="study.io Pro crown" />
                    </div>
                  </div>

                  {/* Display Headline & Personal Thank-You Line */}
                  <h2
                    id={titleId}
                    className="font-hud text-3xl sm:text-[34px] font-bold tracking-tight text-white leading-tight"
                  >
                    Welcome to Pro
                  </h2>

                  <p className="mt-2 text-[15px] text-[#E4E4E7] leading-relaxed">
                    {cleanDisplayName
                      ? `Thank you, ${cleanDisplayName}.`
                      : 'Thank you for supporting study.io.'}
                  </p>

                  {/* Middle: Short, plain "What's unlocked" list with hairline dividers */}
                  <div className="mt-6 w-full text-left">
                    <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#E6C15A] mb-2">
                      What&apos;s unlocked
                    </div>
                    <ul className="w-full divide-y divide-white/[0.08] border-y border-white/[0.08]">
                      {REAL_PRO_PERKS.map((perk) => (
                        <li
                          key={perk.id}
                          className="flex items-center gap-3 py-2.5 text-sm text-[#E4E4E7] leading-snug"
                        >
                          {renderPerkIcon(perk.id)}
                          <span>{perk.label}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Small receipt line from real server data */}
                  {receipt.line && (
                    <p
                      data-testid="pro-receipt-line"
                      className="mt-5 text-xs font-mono text-[#A1A1AA] text-center leading-relaxed"
                    >
                      {receipt.line}
                    </p>
                  )}

                  {/* Primary CTA + Secondary quiet text action */}
                  <div className="mt-6 w-full flex flex-col items-center gap-2">
                    <button
                      type="button"
                      data-primary-action="true"
                      onClick={onStartStudying}
                      className="w-full min-h-[48px] px-6 py-3 rounded-full font-semibold text-sm text-[#141005] hover:brightness-105 active:scale-[0.98] transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]"
                      style={{ background: PREMIUM_GOLD_GRADIENT }}
                    >
                      Start studying
                    </button>

                    {onPickPremiumTheme && (
                      <button
                        type="button"
                        onClick={onPickPremiumTheme}
                        className="w-full min-h-[44px] px-4 py-2 rounded-full text-sm font-medium text-[#E4E4E7] hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]"
                      >
                        Pick a premium theme
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
