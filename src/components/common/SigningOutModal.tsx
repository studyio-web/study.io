'use client';

import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { Logo } from '../Logo';

export function SigningOutModal() {
  const { isSigningOut } = useAuth();

  if (!isSigningOut) return null;

  return (
    <div
      role="status"
      aria-live="assertive"
      aria-modal="true"
      aria-label="Signing out"
      className="fixed inset-0 z-[999990] flex flex-col items-center justify-center p-6 bg-[#050507] text-white select-none overflow-hidden"
    >
      {/* Subtle dot-grid texture matching app canvas */}
      <div aria-hidden="true" className="fixed inset-0 pointer-events-none bg-dot-grid opacity-25" />

      <div className="relative z-10 flex flex-col items-center text-center gap-6">
        {/* Minimalist Timer Ring + Centered Brand Logo */}
        <div className="relative w-24 h-24 flex items-center justify-center">
          <svg
            viewBox="0 0 100 100"
            className="w-full h-full -rotate-90 animate-spin motion-reduce:animate-none"
            style={{ animationDuration: '1.6s' }}
          >
            <circle
              cx="50"
              cy="50"
              r="42"
              fill="none"
              stroke="rgba(255,255,255,0.07)"
              strokeWidth="2.5"
            />
            <circle
              cx="50"
              cy="50"
              r="42"
              fill="none"
              stroke="rgba(255,255,255,0.85)"
              strokeWidth="2.5"
              strokeDasharray="263.89"
              strokeDashoffset="198"
              strokeLinecap="round"
            />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center">
            <Logo className="w-8 h-8 opacity-95" />
          </div>
        </div>

        <div className="space-y-1.5">
          <h2 className="font-hud text-xl font-bold tracking-tight text-white">
            Signing out
          </h2>
          <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-white/45">
            Clearing session
          </p>
        </div>
      </div>
    </div>
  );
}
