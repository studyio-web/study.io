'use client';

import React, { useEffect } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';
import { ProCrown } from '../common/ProCrown';
import { PREMIUM_GOLD_GRADIENT } from '../../lib/premium';

interface PremiumWelcomeModalProps {
  isOpen: boolean;
  onClose: () => void;
  plan?: string | null;
}

export function PremiumWelcomeModal({
  isOpen,
  onClose,
  plan,
}: PremiumWelcomeModalProps) {
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const planLabel =
    plan === 'yearly'
      ? 'Yearly Plan'
      : plan === 'monthly'
      ? 'Monthly Plan'
      : 'Premium';

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="premium-welcome-title"
          className="fixed inset-0 z-[120] flex items-center justify-center p-4 overflow-hidden pointer-events-auto"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: 'easeInOut' }}
            onClick={onClose}
            className="fixed inset-0 bg-black/75 backdrop-blur-md"
            aria-hidden="true"
          />

          <motion.div
            onClick={(e) => e.stopPropagation()}
            initial={
              shouldReduceMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.95, y: 8 }
            }
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              shouldReduceMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.95, y: 8 }
            }
            transition={{ type: 'spring', damping: 25, stiffness: 300 }}
            className="relative w-full max-w-[380px] bg-[var(--surface)] border border-[var(--border)] rounded-[24px] shadow-2xl p-6 sm:p-7 text-center flex flex-col items-center z-10"
          >
            <button
              type="button"
              onClick={onClose}
              className="absolute top-4 right-4 p-2 rounded-xl text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors cursor-pointer"
              aria-label="Close welcome popup"
            >
              <X className="w-4 h-4" />
            </button>

            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center text-[#1A1405] shadow-md mb-4"
              style={{ background: PREMIUM_GOLD_GRADIENT }}
            >
              <ProCrown size={24} variant="mono" />
            </div>

            <span className="text-[11px] font-mono tracking-[0.16em] text-[#E6C15A] mb-1.5">
              study.io <span className="uppercase">{planLabel}</span>
            </span>

            <h2
              id="premium-welcome-title"
              className="text-2xl font-bold tracking-tight text-[var(--text)]"
            >
              Welcome
            </h2>

            <p className="text-sm text-[var(--text-dim)] mt-2 leading-relaxed">
              Your Premium subscription is now active.
            </p>

            <button
              type="button"
              onClick={onClose}
              className="mt-6 w-full h-11 rounded-full font-semibold text-sm text-[#1A1405] hover:brightness-105 active:scale-[0.98] transition-all cursor-pointer shadow-sm"
              style={{ background: PREMIUM_GOLD_GRADIENT }}
            >
              Continue
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
