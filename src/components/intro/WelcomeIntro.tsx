'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { useIntro } from '@/context/IntroContext';
import { Logo } from '@/components/Logo';
import { RANK_TIERS } from '@/lib/rankedSystem';
import { registerBackButtonHandler } from '@/lib/native-feel';

export interface WelcomeIntroProps {
  isOpen?: boolean;
  isReplay?: boolean;
  forcedMode?: 'focus' | 'subject';
  onClose?: () => void;
}

const SHOWCASE_TITLES = [
  'Bronze I',
  'Silver I',
  'Gold I',
  'Platinum I',
  'Diamond I',
  'Champion',
  'Master',
  'Grandmaster',
];

export function WelcomeIntro({
  isOpen = true,
  isReplay = false,
  onClose,
}: WelcomeIntroProps) {
  const { completeIntro, closeReplay } = useIntro();
  const shouldReduceMotion = useReducedMotion();
  const [currentSlide, setCurrentSlide] = useState(0);
  const totalSlides = 3;

  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const showcaseRanks = useMemo(() => {
    return SHOWCASE_TITLES.map((title) =>
      RANK_TIERS.find((t) => t.fullTitle.toLowerCase() === title.toLowerCase())
    ).filter((t): t is NonNullable<typeof t> => Boolean(t));
  }, []);

  const handleSkip = useCallback(() => {
    if (isReplay) {
      if (onClose) onClose();
      else closeReplay();
    } else {
      void completeIntro(true);
      if (onClose) onClose();
    }
  }, [isReplay, onClose, closeReplay, completeIntro]);

  const handleFinish = useCallback(() => {
    if (isReplay) {
      if (onClose) onClose();
      else closeReplay();
    } else {
      void completeIntro(false);
      if (onClose) onClose();
    }
  }, [isReplay, onClose, closeReplay, completeIntro]);

  const handleNext = useCallback(() => {
    if (currentSlide < totalSlides - 1) {
      setCurrentSlide((prev) => prev + 1);
    } else {
      handleFinish();
    }
  }, [currentSlide, handleFinish]);

  const handleBack = useCallback(() => {
    if (currentSlide > 0) {
      setCurrentSlide((prev) => prev - 1);
    }
  }, [currentSlide]);

  // Keyboard navigation + Android/browser back handling within slides
  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleBack();
      } else if (e.key === 'Escape' && isReplay) {
        e.preventDefault();
        handleSkip();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isReplay, handleNext, handleBack, handleSkip]);

  // Hardware Android back button: step back through slides, never back into sign-in
  useEffect(() => {
    if (!isOpen) return;
    return registerBackButtonHandler(() => {
      if (currentSlide > 0) {
        setCurrentSlide((prev) => Math.max(0, prev - 1));
      } else if (isReplay) {
        handleSkip();
      }
      return true;
    });
  }, [isOpen, currentSlide, isReplay, handleSkip]);

  if (!isOpen) return null;

  const transition = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.25, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to study.io"
      data-no-swipe="true"
      onTouchStart={(e) => {
        touchStartXRef.current = e.touches[0].clientX;
        touchStartYRef.current = e.touches[0].clientY;
      }}
      onTouchEnd={(e) => {
        if (touchStartXRef.current === null || touchStartYRef.current === null) return;
        const dx = e.changedTouches[0].clientX - touchStartXRef.current;
        const dy = e.changedTouches[0].clientY - touchStartYRef.current;
        touchStartXRef.current = null;
        touchStartYRef.current = null;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          if (dx < 0) handleNext();
          else handleBack();
        }
      }}
      className="fixed inset-0 z-[120] bg-[#050507] text-white flex flex-col overflow-y-auto select-none"
      style={{
        paddingTop: 'max(env(safe-area-inset-top, 16px), 16px)',
        paddingBottom: 'max(env(safe-area-inset-bottom, 20px), 20px)',
        paddingLeft: 'max(env(safe-area-inset-left, 20px), 20px)',
        paddingRight: 'max(env(safe-area-inset-right, 20px), 20px)',
      }}
    >
      {/* Top Bar: Logo + 44px Skip Touch Target */}
      <header className="w-full max-w-lg mx-auto flex items-center justify-between min-h-[44px] shrink-0">
        <div className="flex items-center gap-2.5">
          <Logo className="w-7 h-7 shrink-0" />
          <span className="text-base font-bold tracking-tight text-white">study.io</span>
        </div>

        <button
          type="button"
          onClick={handleSkip}
          className="min-w-[44px] min-h-[44px] px-3 inline-flex items-center justify-center text-sm font-semibold text-white/75 hover:text-white active:opacity-70 transition-opacity cursor-pointer"
        >
          Skip
        </button>
      </header>

      {/* Center Slide Viewport */}
      <main className="w-full max-w-lg mx-auto flex-1 flex flex-col justify-center py-4 min-h-0 overflow-y-auto">
        <AnimatePresence mode="wait" initial={false}>
          {currentSlide === 0 && (
            <motion.section
              key="intro-slide-0"
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, transform: 'translateY(8px)' }}
              animate={{ opacity: 1, transform: 'translateY(0px)' }}
              exit={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, transform: 'translateY(-8px)' }}
              transition={transition}
              className="flex flex-col items-center text-center my-auto"
            >
              <div className="w-full max-w-[280px] sm:max-w-[340px] mb-5">
                <img
                  src="/landing-shots/hero-timer.webp"
                  alt="study.io focus timer"
                  className="w-full max-h-[34dvh] h-auto rounded-2xl border border-white/10 shadow-2xl object-contain mx-auto"
                />
              </div>
              <h1 className="text-[32px] sm:text-[40px] font-bold tracking-tight leading-[1.08] text-white">
                Built for deep focus
              </h1>
              <p className="mt-3 text-[16px] leading-relaxed text-white/70 max-w-sm">
                Lock out distractions, time every session, and turn daily study into measurable progress.
              </p>
            </motion.section>
          )}

          {currentSlide === 1 && (
            <motion.section
              key="intro-slide-1"
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, transform: 'translateY(8px)' }}
              animate={{ opacity: 1, transform: 'translateY(0px)' }}
              exit={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, transform: 'translateY(-8px)' }}
              transition={transition}
              className="flex flex-col items-center text-center my-auto"
            >
              <div className="w-full max-w-[280px] sm:max-w-[340px] mb-5">
                <img
                  src="/landing-shots/blocked-app.webp"
                  alt="Distraction blocking in study.io"
                  className="w-full max-h-[34dvh] h-auto rounded-2xl border border-white/10 shadow-2xl object-contain mx-auto"
                />
              </div>
              <h1 className="text-[32px] sm:text-[40px] font-bold tracking-tight leading-[1.08] text-white">
                Block distractions, track every second
              </h1>
              <p className="mt-3 text-[16px] leading-relaxed text-white/70 max-w-sm">
                Keep distracting apps locked while you study with precision stopwatch, countdown, and Pomodoro timers.
              </p>
            </motion.section>
          )}

          {currentSlide === 2 && (
            <motion.section
              key="intro-slide-2"
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, transform: 'translateY(8px)' }}
              animate={{ opacity: 1, transform: 'translateY(0px)' }}
              exit={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, transform: 'translateY(-8px)' }}
              transition={transition}
              className="flex flex-col items-center text-center my-auto"
            >
              <div className="w-full max-w-sm mb-6 grid grid-cols-4 gap-3 sm:gap-4 items-center justify-items-center">
                {showcaseRanks.map((tier) => (
                  <div key={tier.fullTitle} className="flex flex-col items-center gap-1.5">
                    <img
                      src={tier.imagePath}
                      alt={tier.fullTitle}
                      className="w-14 h-14 sm:w-16 sm:h-16 object-contain drop-shadow-[0_6px_16px_rgba(0,0,0,0.6)]"
                    />
                    <span className="text-[11px] font-medium text-white/60 tracking-wide">
                      {tier.tier}
                    </span>
                  </div>
                ))}
              </div>
              <h1 className="text-[32px] sm:text-[40px] font-bold tracking-tight leading-[1.08] text-white">
                Climb 23 ranks
              </h1>
              <p className="mt-3 text-[16px] leading-relaxed text-white/70 max-w-sm">
                Earn 100 RP for every hour of verified focus and rise from Bronze I to Grandmaster each season.
              </p>
            </motion.section>
          )}
        </AnimatePresence>
      </main>

      {/* Bottom Controls: Progress Dots + Single Primary CTA */}
      <footer className="w-full max-w-lg mx-auto flex flex-col items-center gap-4 shrink-0 pt-3 relative z-10 bg-[#050507]">
        <div className="flex items-center gap-2" role="tablist" aria-label="Intro progress">
          {Array.from({ length: totalSlides }).map((_, idx) => {
            const active = idx === currentSlide;
            return (
              <button
                key={idx}
                type="button"
                aria-label={`Slide ${idx + 1} of ${totalSlides}`}
                aria-selected={active}
                onClick={() => setCurrentSlide(idx)}
                className="min-w-[28px] min-h-[28px] flex items-center justify-center cursor-pointer"
              >
                <span
                  className={`block h-2 rounded-full transition-all duration-250 ${
                    active ? 'w-6 bg-white' : 'w-2 bg-white/25'
                  }`}
                />
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleNext}
          className="w-full min-h-[52px] rounded-full bg-white text-black font-semibold text-base flex items-center justify-center gap-2 active:scale-[0.98] transition-transform duration-150 cursor-pointer shadow-lg"
        >
          <span>{currentSlide === totalSlides - 1 ? (isReplay ? 'Done' : 'Continue') : 'Continue'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </footer>
    </div>
  );
}
