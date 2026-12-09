'use client';

import React from 'react';

interface SeasonalGarlandProps {
  paused?: boolean;
}

/**
 * Thin holly & berry garland along the top edge of the timer screen under the header.
 * 24px tall on desktop, 18px on phones, pointer-events none, very slow 4s light twinkle.
 */
export function SeasonalGarland({ paused = false }: SeasonalGarlandProps) {
  return (
    <div
      aria-hidden="true"
      className={`w-full h-[18px] sm:h-6 pointer-events-none select-none overflow-hidden shrink-0 ${
        paused ? 'seasonal-garland-paused' : ''
      }`}
    >
      <style>{`
        @keyframes seasonalTwinkle {
          0%, 100% { opacity: 0.6; }
          50% { opacity: 1; }
        }
        .seasonal-light-a { animation: seasonalTwinkle 4s ease-in-out infinite; }
        .seasonal-light-b { animation: seasonalTwinkle 4s ease-in-out 2s infinite; }
        .seasonal-garland-paused .seasonal-light-a,
        .seasonal-garland-paused .seasonal-light-b {
          animation-play-state: paused;
        }
        @media (prefers-reduced-motion: reduce) {
          .seasonal-light-a, .seasonal-light-b { animation: none; opacity: 0.85; }
        }
      `}</style>
      <svg
        viewBox="0 0 520 24"
        preserveAspectRatio="xMidYMin slice"
        className="w-full h-full"
        fill="none"
      >
        {/* Soft draped vine */}
        <path
          d="M0 3 Q130 15 260 4 Q390 15 520 3"
          stroke="#1F4E37"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        {/* Holly leaf pairs */}
        <g fill="#23573E" opacity="0.9">
          <ellipse cx="64" cy="7" rx="6" ry="2.4" transform="rotate(-18 64 7)" />
          <ellipse cx="74" cy="8" rx="6" ry="2.4" transform="rotate(20 74 8)" />
          <ellipse cx="165" cy="9" rx="6" ry="2.4" transform="rotate(-15 165 9)" />
          <ellipse cx="175" cy="9" rx="6" ry="2.4" transform="rotate(18 175 9)" />
          <ellipse cx="255" cy="5" rx="6" ry="2.4" transform="rotate(-12 255 5)" />
          <ellipse cx="265" cy="5" rx="6" ry="2.4" transform="rotate(12 265 5)" />
          <ellipse cx="345" cy="9" rx="6" ry="2.4" transform="rotate(-18 345 9)" />
          <ellipse cx="355" cy="9" rx="6" ry="2.4" transform="rotate(15 355 9)" />
          <ellipse cx="446" cy="8" rx="6" ry="2.4" transform="rotate(-20 446 8)" />
          <ellipse cx="456" cy="7" rx="6" ry="2.4" transform="rotate(18 456 7)" />
        </g>
        {/* Tiny muted gold & red lights */}
        <circle cx="69" cy="9" r="2.1" fill="#C9A86A" className="seasonal-light-a" />
        <circle cx="120" cy="10" r="1.9" fill="#B3262E" className="seasonal-light-b" />
        <circle cx="170" cy="10" r="2.1" fill="#C9A86A" className="seasonal-light-a" />
        <circle cx="215" cy="7" r="1.9" fill="#B3262E" className="seasonal-light-b" />
        <circle cx="260" cy="6" r="2.2" fill="#C9A86A" className="seasonal-light-a" />
        <circle cx="305" cy="7" r="1.9" fill="#B3262E" className="seasonal-light-b" />
        <circle cx="350" cy="10" r="2.1" fill="#C9A86A" className="seasonal-light-a" />
        <circle cx="400" cy="10" r="1.9" fill="#B3262E" className="seasonal-light-b" />
        <circle cx="451" cy="9" r="2.1" fill="#C9A86A" className="seasonal-light-a" />
      </svg>
    </div>
  );
}
