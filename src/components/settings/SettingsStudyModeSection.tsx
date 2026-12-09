'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useStudyMode } from '../../context/StudyModeContext';
import { useStudy } from '../../context/StudyContext';
import { StudyMode } from '../../types';
import { Check, Compass, AlertCircle, Loader2 } from 'lucide-react';
import { registerBackButtonHandler } from '../../lib/native-feel';

export function SettingsStudyModeSection() {
  const { mode, setMode } = useStudyMode();
  const { isStudying, isPaused, isRunning } = useStudy();

  const isSessionActive = Boolean(isStudying || isPaused || isRunning);

  const [mounted, setMounted] = useState(false);
  const [pendingMode, setPendingMode] = useState<StudyMode | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Android Hardware Back Button: dismiss confirmation modal if open
  useEffect(() => {
    if (!pendingMode) return;
    return registerBackButtonHandler(() => {
      handleCancelSwitch();
      return true;
    });
  }, [pendingMode, isUpdating]);

  const handleSelectMode = (targetMode: StudyMode) => {
    if (isSessionActive || targetMode === mode || isUpdating) return;
    setPendingMode(targetMode);
  };

  const handleConfirmSwitch = async () => {
    if (!pendingMode || isUpdating) return;
    setIsUpdating(true);
    try {
      await setMode(pendingMode);
      setPendingMode(null);
    } catch {
      // Toast is handled in setMode
    } finally {
      setIsUpdating(false);
    }
  };

  const handleCancelSwitch = () => {
    if (isUpdating) return;
    setPendingMode(null);
  };

  return (
    <div className="border-t border-white/[0.08] divide-y divide-white/[0.08]">
      <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 min-h-[56px]">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <Compass className="w-[18px] h-[18px] stroke-[1.75] text-white/65 shrink-0 mt-0.5 sm:mt-0" />
          <div className="min-w-0">
            <div className="text-[16px] font-medium text-white font-sans tracking-normal">
              Study mode
            </div>
            <p className="text-[14px] text-white/65 mt-0.5 font-sans leading-snug">
              {mode === 'focus'
                ? 'Focus mode tracks total time with a single timer.'
                : 'Subject mode tracks time by each subject.'}
            </p>
            {isSessionActive && (
              <p className="inline-flex items-center gap-1.5 text-[13px] text-[#E8C46A] mt-1 font-sans">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Finish your current session to switch modes.</span>
              </p>
            )}
          </div>
        </div>

        {/* Two-option Segmented Control */}
        <div
          role="radiogroup"
          aria-label="Study mode"
          className="inline-flex items-center p-1 rounded-xl bg-white/[0.04] border border-white/[0.08] self-start sm:self-auto shrink-0 ml-8 sm:ml-0"
        >
          {(['focus', 'subject'] as const).map((option) => {
            const isSelected = mode === option;
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={isSelected}
                disabled={isSessionActive}
                onClick={() => handleSelectMode(option)}
                className={`min-h-[36px] px-3.5 rounded-lg text-[14px] font-medium font-sans tracking-normal transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] ${
                  isSelected
                    ? 'bg-[#E8C46A]/15 text-[#E8C46A] border border-[#E8C46A]/40'
                    : 'text-white/65 hover:text-white border border-transparent'
                } ${isSessionActive ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
              >
                {option === 'focus' ? 'Focus' : 'Subject'}
              </button>
            );
          })}
        </div>
      </div>

      {/* Fullscreen Confirmation Dialog Modal (Portaled to document.body to break free of transformed containers) */}
      {mounted && typeof document !== 'undefined' && pendingMode && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isUpdating) {
              handleCancelSwitch();
            }
          }}
          className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200"
        >
          <div className="w-full max-w-sm sm:max-w-md p-6 rounded-3xl bg-[#0A0A0B] border border-white/15 shadow-2xl space-y-4 animate-in zoom-in-95 duration-200 relative select-none">
            <div className="flex items-center gap-3">
              <Compass className="w-5 h-5 text-[#E8C46A] shrink-0" />
              <h3 className="font-hud text-xl font-bold text-white">
                Switch to {pendingMode === 'focus' ? 'Focus mode' : 'Subject mode'}?
              </h3>
            </div>

            <p className="text-[14px] text-white/70 font-sans leading-relaxed">
              {pendingMode === 'focus'
                ? 'Focus mode hides subjects and displays your total focus time in a clean, distraction-free view.'
                : 'Subject mode brings back subjects and detailed study breakdowns. Sessions from Focus mode will appear under General Focus.'}
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-white/[0.08]">
              <button
                type="button"
                disabled={isUpdating}
                onClick={handleCancelSwitch}
                className="min-h-[44px] px-4 rounded-xl border border-white/[0.1] text-[14px] font-medium font-sans text-white/70 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isUpdating}
                onClick={handleConfirmSwitch}
                className="min-h-[44px] px-5 rounded-xl bg-white/[0.04] border border-[#E8C46A]/55 text-[#E8C46A] hover:bg-[#E8C46A]/10 hover:border-[#E8C46A]/80 text-[14px] font-medium font-sans transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isUpdating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Switching...</span>
                  </>
                ) : (
                  <span>Confirm</span>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
