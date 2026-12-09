'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { useStudyMode } from '../../context/StudyModeContext';
import { useIntro } from '../../context/IntroContext';
import { StudyMode } from '../../types';
import { Check, ArrowRight, Loader2 } from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';
import { registerBackButtonHandler, triggerHaptic } from '@/lib/native-feel';

export function StudyModeOnboarding() {
  const { setMode } = useStudyMode();
  const { completeStudyModeStep, goBackOnboardingStep } = useIntro();
  const [selected, setSelected] = useState<StudyMode | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    return registerBackButtonHandler(() => {
      goBackOnboardingStep('study_mode');
      return true;
    });
  }, [goBackOnboardingStep]);

  const handleSelect = (mode: StudyMode) => {
    if (isSubmitting) return;
    setSelected(mode);
    void triggerHaptic('light');
  };

  const handleKeyDown = (e: React.KeyboardEvent, mode: StudyMode) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      handleSelect(mode);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      handleSelect('subject');
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      handleSelect('focus');
    }
  };

  const commitMode = useCallback(
    async (chosen: StudyMode) => {
      if (isSubmitting) return;
      setIsSubmitting(true);
      try {
        await setMode(chosen);
      } catch {
        // Proceed cleanly offline or on transient RPC error; local state + retry handle sync
      } finally {
        completeStudyModeStep(chosen);
        setIsSubmitting(false);
      }
    },
    [isSubmitting, setMode, completeStudyModeStep]
  );

  const handleContinue = useCallback(() => {
    if (!selected) return;
    void commitMode(selected);
  }, [selected, commitMode]);

  const handleSkip = useCallback(() => {
    void commitMode('focus');
  }, [commitMode]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-heading"
      data-no-swipe="true"
      className="fixed inset-0 z-[120] flex flex-col bg-[#050507] bg-dot-grid text-white select-none overflow-y-auto overflow-x-hidden"
      style={{
        paddingTop: 'max(env(safe-area-inset-top, 16px), 16px)',
        paddingBottom: 'max(env(safe-area-inset-bottom, 20px), 20px)',
        paddingLeft: 'max(env(safe-area-inset-left, 16px), 16px)',
        paddingRight: 'max(env(safe-area-inset-right, 16px), 16px)',
      }}
    >
      {/* Top Skip Bar */}
      <header className="w-full max-w-2xl mx-auto flex items-center justify-end min-h-[44px] shrink-0">
        <button
          type="button"
          onClick={handleSkip}
          disabled={isSubmitting}
          className="min-w-[44px] min-h-[44px] px-3 inline-flex items-center justify-center text-sm font-semibold text-white/75 hover:text-white active:opacity-70 transition-opacity cursor-pointer"
        >
          Skip
        </button>
      </header>

      <motion.div
        initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, transform: 'translateY(10px)' }}
        animate={{ opacity: 1, transform: 'translateY(0px)' }}
        transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.25, ease: 'easeOut' }}
        className="w-full max-w-2xl mx-auto flex-1 flex flex-col justify-between min-h-0 py-3"
      >
        <div className="flex flex-col items-center text-center my-auto">
          {/* Heading & Subtitle */}
          <div className="space-y-2 mb-6 sm:mb-8">
            <h1
              id="onboarding-heading"
              className="text-2xl sm:text-3xl md:text-4xl font-hud font-bold tracking-wider text-white uppercase"
            >
              How do you like to study?
            </h1>
            <p className="text-sm text-white/70 font-sans max-w-md mx-auto">
              You can change this anytime in Settings.
            </p>
          </div>

          {/* Options RadioGroup: vertically stacked on phones, side-by-side from 768px (md) */}
          <div
            role="radiogroup"
            aria-label="Choose your preferred study mode"
            className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6 w-full mb-6"
          >
            {/* Option 1: Focus Mode Card */}
            <div
              role="radio"
              aria-checked={selected === 'focus'}
              tabIndex={0}
              onClick={() => handleSelect('focus')}
              onKeyDown={(e) => handleKeyDown(e, 'focus')}
              className={`relative flex flex-col items-center p-5 sm:p-7 rounded-2xl border transition-all duration-200 cursor-pointer text-center outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                selected === 'focus'
                  ? 'bg-[var(--surface-2)] border-[var(--accent)] shadow-[0_0_25px_var(--glow)] ring-1 ring-[var(--accent)]/40'
                  : 'bg-[var(--surface)] hover:bg-[var(--surface-2)] border-white/10 hover:border-white/25'
              }`}
            >
              <div
                className={`absolute top-3.5 right-3.5 w-6 h-6 rounded-full flex items-center justify-center transition-all ${
                  selected === 'focus'
                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-sm'
                    : 'border border-white/20 text-transparent bg-white/[0.02]'
                }`}
              >
                <Check className="w-3.5 h-3.5 stroke-[3]" />
              </div>

              {/* Mini-visual: 25:00 Focus ring */}
              <div className="w-24 h-24 mb-4 rounded-full border-2 border-white/15 bg-black/20 flex flex-col items-center justify-center relative shadow-inner">
                <div
                  className="absolute inset-1 rounded-full border-2 border-transparent transition-colors duration-300"
                  style={{
                    borderTopColor: selected === 'focus' ? 'var(--accent)' : 'rgba(255,255,255,0.35)',
                    borderRightColor: selected === 'focus' ? 'var(--accent)' : 'rgba(255,255,255,0.35)',
                  }}
                />
                <span className="font-mono text-base font-bold text-white tracking-wider">25:00</span>
                <span className="text-[8px] font-mono uppercase tracking-widest text-white/60 mt-0.5">
                  Focus
                </span>
              </div>

              <h2 className="text-base sm:text-lg font-hud font-bold tracking-wider text-white uppercase mb-1.5">
                Focus mode
              </h2>
              <p className="text-sm text-white/70 font-sans leading-relaxed">
                Just press start. See your total focus time.
              </p>
            </div>

            {/* Option 2: Subject Mode Card */}
            <div
              role="radio"
              aria-checked={selected === 'subject'}
              tabIndex={0}
              onClick={() => handleSelect('subject')}
              onKeyDown={(e) => handleKeyDown(e, 'subject')}
              className={`relative flex flex-col items-center p-5 sm:p-7 rounded-2xl border transition-all duration-200 cursor-pointer text-center outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                selected === 'subject'
                  ? 'bg-[var(--surface-2)] border-[var(--accent)] shadow-[0_0_25px_var(--glow)] ring-1 ring-[var(--accent)]/40'
                  : 'bg-[var(--surface)] hover:bg-[var(--surface-2)] border-white/10 hover:border-white/25'
              }`}
            >
              <div
                className={`absolute top-3.5 right-3.5 w-6 h-6 rounded-full flex items-center justify-center transition-all ${
                  selected === 'subject'
                    ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-sm'
                    : 'border border-white/20 text-transparent bg-white/[0.02]'
                }`}
              >
                <Check className="w-3.5 h-3.5 stroke-[3]" />
              </div>

              {/* Mini-visual: Subject ring + donut + subject chip */}
              <div className="w-24 h-24 mb-4 flex flex-col items-center justify-center relative">
                <div className="flex items-center gap-2">
                  <div className="w-12 h-12 rounded-full border-2 border-white/15 bg-black/20 flex items-center justify-center relative shadow-inner">
                    <div
                      className="absolute inset-0.5 rounded-full border-2 border-transparent"
                      style={{
                        borderTopColor: 'var(--accent)',
                        borderRightColor: 'var(--accent)',
                      }}
                    />
                    <span className="font-mono text-[9px] font-bold text-white">25m</span>
                  </div>

                  <div
                    className="w-10 h-10 rounded-full border-2 border-white/15 flex items-center justify-center relative shadow-inner"
                    style={{
                      background:
                        'conic-gradient(#10B981 0deg 140deg, #8B5CF6 140deg 260deg, #F59E0B 260deg 360deg)',
                    }}
                  >
                    <div className="w-5 h-5 rounded-full bg-[var(--surface)]" />
                  </div>
                </div>

                <div className="mt-2.5 px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/10 flex items-center gap-1.5 shadow-sm">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span className="text-[9px] font-mono font-medium text-white">Physics</span>
                </div>
              </div>

              <h2 className="text-base sm:text-lg font-hud font-bold tracking-wider text-white uppercase mb-1.5">
                Subject mode
              </h2>
              <p className="text-sm text-white/70 font-sans leading-relaxed">
                Track each subject. See where your time goes.
              </p>
            </div>
          </div>
        </div>

        {/* Sticky Bottom Continue Button */}
        <footer className="w-full max-w-md mx-auto pt-3 shrink-0 bg-[#050507]">
          <button
            type="button"
            disabled={!selected || isSubmitting}
            onClick={handleContinue}
            className={`w-full min-h-[52px] rounded-full font-semibold text-base transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer shadow-lg ${
              selected && !isSubmitting
                ? 'bg-white text-black hover:opacity-95 active:scale-[0.98]'
                : 'bg-white/10 text-white/40 cursor-not-allowed'
            }`}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <span>Continue</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </footer>
      </motion.div>
    </div>
  );
}
