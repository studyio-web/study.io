'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Check } from 'lucide-react';
import { useStudy } from '@/context/StudyContext';
import { useIntro } from '@/context/IntroContext';
import { registerBackButtonHandler } from '@/lib/native-feel';

const SUBJECT_COLOR_PRESETS = [
  '#10B981',
  '#3B82F6',
  '#8B5CF6',
  '#F59E0B',
  '#EF4444',
  '#EC4899',
  '#06B6D4',
];

export function FirstSubjectStep() {
  const { addSubject, setSelectedSubjectId, subjects } = useStudy();
  const { completeFirstSubjectStep, goBackOnboardingStep } = useIntro();
  const shouldReduceMotion = useReducedMotion();

  const [name, setName] = useState('');
  const [color, setColor] = useState(SUBJECT_COLOR_PRESETS[0]);
  const [keyboardOffset, setKeyboardOffset] = useState(0);

  useEffect(() => {
    return registerBackButtonHandler(() => {
      goBackOnboardingStep('first_subject');
      return true;
    });
  }, [goBackOnboardingStep]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const updateOffset = () => {
      const hiddenBottom = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setKeyboardOffset(hiddenBottom > 60 ? hiddenBottom : 0);
    };
    updateOffset();
    vv.addEventListener('resize', updateOffset);
    vv.addEventListener('scroll', updateOffset);
    return () => {
      vv.removeEventListener('resize', updateOffset);
      vv.removeEventListener('scroll', updateOffset);
    };
  }, []);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = name.trim();
      if (!trimmed) return;

      const existing = subjects.find(
        (s) => !s.is_archived && s.name.trim().toLowerCase() === trimmed.toLowerCase()
      );
      if (existing) {
        setSelectedSubjectId(existing.id);
        completeFirstSubjectStep();
        return;
      }

      // Advance immediately and persist subject via StudyContext
      completeFirstSubjectStep();
      try {
        await addSubject({
          name: trimmed,
          color,
          targetMinutesPerDay: 60,
        });
      } catch {
        // Handled by StudyContext outbox if offline
      }
    },
    [name, color, subjects, addSubject, setSelectedSubjectId, completeFirstSubjectStep]
  );

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby="first-subject-heading"
      data-no-swipe="true"
      initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, transform: 'translateY(10px)' }}
      animate={{ opacity: 1, transform: 'translateY(0px)' }}
      transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.25, ease: 'easeOut' }}
      className="fixed inset-0 z-[120] bg-[#050507] text-white flex flex-col overflow-y-auto overflow-x-hidden"
      style={{
        paddingTop: 'max(env(safe-area-inset-top, 16px), 16px)',
        paddingLeft: 'max(env(safe-area-inset-left, 20px), 20px)',
        paddingRight: 'max(env(safe-area-inset-right, 20px), 20px)',
        paddingBottom: keyboardOffset > 0 ? `${keyboardOffset + 16}px` : 'max(env(safe-area-inset-bottom, 20px), 20px)',
      }}
    >
      <header className="w-full max-w-md mx-auto flex items-center justify-end min-h-[44px] shrink-0">
        <button
          type="button"
          onClick={completeFirstSubjectStep}
          className="min-w-[44px] min-h-[44px] px-3 inline-flex items-center justify-center text-sm font-semibold text-white/75 hover:text-white active:opacity-70 transition-opacity cursor-pointer"
        >
          Skip
        </button>
      </header>

      <form onSubmit={handleSubmit} className="w-full max-w-md mx-auto flex-1 flex flex-col justify-between min-h-0">
        <div className="flex flex-col items-center text-center my-auto py-4">
          <h1
            id="first-subject-heading"
            className="text-[30px] sm:text-[36px] font-bold tracking-tight leading-tight text-white"
          >
            Add your first subject
          </h1>
          <p className="mt-2 text-[16px] text-white/70 max-w-sm">
            Track focus time per subject, or skip and add one later.
          </p>

          <div className="w-full mt-7 text-left">
            <label htmlFor="first-subject-name" className="block text-xs font-medium text-white/60 mb-2">
              Subject name
            </label>
            <input
              id="first-subject-name"
              type="text"
              value={name}
              maxLength={40}
              autoFocus
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Physics, Algorithms, Anatomy"
              className="w-full min-h-[52px] px-4 rounded-2xl bg-white/[0.06] border border-white/15 focus:border-white/50 focus:outline-none text-base text-white placeholder:text-white/35 transition-colors"
            />
          </div>

          <div className="w-full mt-5 text-left">
            <span className="block text-xs font-medium text-white/60 mb-2.5">Color</span>
            <div className="flex items-center gap-3 flex-wrap" role="radiogroup" aria-label="Subject color">
              {SUBJECT_COLOR_PRESETS.map((preset) => {
                const selected = color === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`Color ${preset}`}
                    onClick={() => setColor(preset)}
                    className={`w-11 h-11 rounded-full flex items-center justify-center transition-transform cursor-pointer ${
                      selected ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#050507]' : 'opacity-80 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: preset }}
                  >
                    {selected && <Check className="w-4 h-4 text-black stroke-[3]" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="w-full pt-3 shrink-0 bg-[#050507]">
          <button
            type="submit"
            disabled={name.trim().length === 0}
            className={`w-full min-h-[52px] rounded-full font-semibold text-base flex items-center justify-center gap-2 transition-all duration-150 cursor-pointer shadow-lg ${
              name.trim().length > 0
                ? 'bg-white text-black active:scale-[0.98]'
                : 'bg-white/10 text-white/40 cursor-not-allowed'
            }`}
          >
            <span>Continue</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </form>
    </motion.div>
  );
}
