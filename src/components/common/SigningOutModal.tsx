'use client';

import React from 'react';
import { LogOut, Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export function SigningOutModal() {
  const { isSigningOut } = useAuth();

  if (!isSigningOut) return null;

  return (
    <div
      role="status"
      aria-live="assertive"
      aria-modal="true"
      aria-label="Signing out"
      className="fixed inset-0 z-[999990] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md select-none"
    >
      <div className="w-full max-w-xs rounded-2xl bg-[var(--surface,#0E1015)] border border-[var(--border,rgba(255,255,255,0.12))] p-6 shadow-2xl flex flex-col items-center text-center gap-3.5">
        <div className="relative w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
          <LogOut className="w-5 h-5" />
          <Loader2 className="w-11 h-11 text-amber-400/50 animate-spin absolute inset-0 m-auto" />
        </div>

        <div className="space-y-1">
          <h2 className="font-hud font-bold text-base tracking-wide text-[var(--text,#ffffff)]">
            Signing out...
          </h2>
          <p className="text-xs text-[var(--text-dim,#a1a1aa)] leading-relaxed">
            Clearing your session and cached device data cleanly.
          </p>
        </div>
      </div>
    </div>
  );
}
