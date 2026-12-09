'use client';

import React, { useState } from 'react';
import { Sparkles, X } from 'lucide-react';

interface SeasonalGreetingBannerProps {
  onDismiss: () => void;
}

export function SeasonalGreetingBanner({ onDismiss }: SeasonalGreetingBannerProps) {
  const [exiting, setExiting] = useState(false);

  const handleClose = () => {
    if (exiting) return;
    setExiting(true);
    setTimeout(onDismiss, 220);
  };

  return (
    <div
      className={`relative w-full max-w-7xl mx-auto px-4 sm:px-6 pt-3 z-20 transition-all duration-200 ${
        exiting ? 'opacity-0 -translate-y-2' : 'opacity-100 translate-y-0'
      }`}
    >
      <div className="relative overflow-hidden bg-[#0c0d12]/90 border border-[#C9A86A]/25 rounded-2xl px-4 py-3 backdrop-blur-md shadow-xl flex items-center justify-between gap-3">
        <div className="absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#C9A86A]/70 to-transparent pointer-events-none" />
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#123524]/80 border border-[#C9A86A]/30 flex items-center justify-center text-[#C9A86A] shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white truncate">
              Happy holidays from study.io
            </div>
            <div className="text-xs text-white/65 truncate">
              Wishing you calm, focused sessions this season.
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Dismiss holiday greeting"
          className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
