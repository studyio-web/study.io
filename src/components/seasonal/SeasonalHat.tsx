'use client';

import React from 'react';

interface SeasonalHatProps {
  avatarSize?: number;
}

/**
 * Classic flat Santa hat tilted 18deg on the top-right of the header avatar.
 * Scaled to ~55% of avatar width with zero layout impact.
 */
export function SeasonalHat({ avatarSize = 40 }: SeasonalHatProps) {
  const hatWidth = Math.round(avatarSize * 0.55);
  return (
    <svg
      aria-hidden="true"
      width={hatWidth}
      height={hatWidth}
      viewBox="0 0 24 24"
      fill="none"
      className="pointer-events-none select-none absolute -top-[6px] -right-[5px] z-30"
      style={{ transform: 'rotate(18deg)' }}
    >
      {/* Muted classic red crown */}
      <path
        d="M4 17C5.2 10.5 9.8 5.2 16.5 4.8C17.8 4.7 18.8 5.6 19.2 6.8C16.2 7.2 14.5 9.5 16.5 13.5L18.5 17H4Z"
        fill="#B3262E"
      />
      {/* White pom-pom */}
      <circle cx="19.5" cy="7.2" r="2.3" fill="#F5F3EE" />
      {/* White brim */}
      <rect x="2.8" y="16" width="16.4" height="3.6" rx="1.8" fill="#F5F3EE" />
    </svg>
  );
}
