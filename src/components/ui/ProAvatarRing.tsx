'use client';

import React, { useId } from 'react';
import { cn } from '@/lib/utils';

export interface ProAvatarRingProps {
  isPro: boolean;
  isStudying?: boolean;
  size?: 'sm' | 'md' | 'lg' | number;
  children: React.ReactNode;
  className?: string;
  defaultBorder?: boolean;
}

export const ProAvatarRing = React.memo(function ProAvatarRing({
  isPro,
  isStudying = false,
  children,
  className,
  defaultBorder = false,
}: ProAvatarRingProps) {
  const rawId = useId();
  const uniqueId = rawId.replace(/[^a-zA-Z0-9-_]/g, '_');
  const ringRadius = 37.5;

  // Non-Pro state in rooms: render standard clean border
  if (!isPro) {
    if (defaultBorder) {
      return (
        <div className={cn('relative inline-flex items-center justify-center rounded-full shrink-0', className)}>
          <div
            className={cn(
              'rounded-full p-[2px] bg-[#09090b] transition-colors duration-300 flex items-center justify-center',
              isStudying
                ? 'border-2 border-emerald-500/70 shadow-[0_0_10px_rgba(16,185,129,0.25)]'
                : 'border border-white/10'
            )}
          >
            {children}
          </div>
        </div>
      );
    }
    return (
      <div className={cn('relative inline-flex items-center justify-center shrink-0 rounded-full', className)}>
        {children}
      </div>
    );
  }

  // Pro State (Rooms only): Signature Animated Focus Ring
  return (
    <div
      className={cn(
        'relative inline-flex items-center justify-center shrink-0 select-none',
        className
      )}
    >
      {/* Layer 1: Ambient Background Radial Glow (no expensive filter: blur pass) */}
      <div
        className={cn(
          'absolute inset-[-12px] rounded-full pointer-events-none -z-10',
          isStudying ? 'animate-pro-glow-studying' : 'animate-pro-glow-idle'
        )}
        style={{
          background: isStudying
            ? 'radial-gradient(circle, rgba(16,185,129,0.42) 0%, rgba(16,185,129,0.14) 45%, transparent 72%)'
            : 'radial-gradient(circle, rgba(245,158,11,0.2) 0%, rgba(245,158,11,0.06) 45%, transparent 70%)',
        }}
      />

      {/* Layer 2: Compositor-driven CSS Animated SVG Focus Rings (no SVG drop-shadow or permanent will-change) */}
      <svg
        viewBox="0 0 100 100"
        className="absolute inset-[-14px] w-[calc(100%+28px)] h-[calc(100%+28px)] pointer-events-none select-none overflow-visible z-0"
      >
        <defs>
          <linearGradient id={`cyberCyan_${uniqueId}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#06B6D4" />
            <stop offset="100%" stopColor="#3B82F6" />
          </linearGradient>

          <linearGradient id={`defaultGrad_${uniqueId}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#10B981" />
            <stop offset="50%" stopColor="#06B6D4" />
            <stop offset="100%" stopColor="#3B82F6" />
          </linearGradient>
        </defs>

        {!isStudying ? (
          /* STATE: PAUSED / IDLE IN ROOMS (Subtle breathing amber dashed focus ring) */
          <g className="animate-pro-ring-idle">
            <circle
              cx="50"
              cy="50"
              r={ringRadius}
              fill="none"
              stroke="#F59E0B"
              strokeWidth="1.75"
              strokeDasharray="4.5 4.5"
              strokeLinecap="round"
              opacity="0.85"
            />
          </g>
        ) : (
          /* STATE: ACTIVELY STUDYING IN ROOMS (Signature Dual Pulse Focus Ring Matrix) */
          <g>
            {/* Outer Neon Cyan Tech Ring (Rotating Counter-Clockwise) with 2 Nodes */}
            <g className="animate-pro-ring-ccw">
              <circle
                cx="50"
                cy="50"
                r={ringRadius + 2.5}
                fill="none"
                stroke={`url(#cyberCyan_${uniqueId})`}
                strokeWidth="1.6"
                strokeDasharray="18 6 4 6"
              />
              {/* Outer Tech Nodes at 90° and 270° */}
              <circle cx={50 + (ringRadius + 2.5)} cy="50" r="2.4" fill="#06B6D4" />
              <circle cx={50 + (ringRadius + 2.5)} cy="50" r="1.2" fill="#FFFFFF" />
              <circle cx={50 - (ringRadius + 2.5)} cy="50" r="2.4" fill="#06B6D4" />
              <circle cx={50 - (ringRadius + 2.5)} cy="50" r="1.2" fill="#FFFFFF" />
            </g>

            {/* Inner Emerald Pulse Ring (Rotating Clockwise) with 2 Nodes */}
            <g className="animate-pro-ring-cw">
              <circle
                cx="50"
                cy="50"
                r={ringRadius - 1.5}
                fill="none"
                stroke={`url(#defaultGrad_${uniqueId})`}
                strokeWidth="1.8"
                strokeDasharray="14 4 4 4"
              />
              {/* Inner Emerald Nodes at 0° and 180° */}
              <circle cx="50" cy={50 - (ringRadius - 1.5)} r="2.2" fill="#10B981" />
              <circle cx="50" cy={50 - (ringRadius - 1.5)} r="1.1" fill="#FFFFFF" />
              <circle cx="50" cy={50 + (ringRadius - 1.5)} r="2.2" fill="#10B981" />
              <circle cx="50" cy={50 + (ringRadius - 1.5)} r="1.1" fill="#FFFFFF" />
            </g>

            {/* 4 Cardinal Tech Micro-Accents */}
            <line x1="50" y1="6" x2="50" y2="10" stroke="#06B6D4" strokeWidth="1.5" opacity="0.85" />
            <line x1="50" y1="90" x2="50" y2="94" stroke="#06B6D4" strokeWidth="1.5" opacity="0.85" />
            <line x1="6" y1="50" x2="10" y2="50" stroke="#06B6D4" strokeWidth="1.5" opacity="0.85" />
            <line x1="90" y1="50" x2="94" y2="50" stroke="#06B6D4" strokeWidth="1.5" opacity="0.85" />
          </g>
        )}
      </svg>

      {/* Layer 3: Central Avatar Node */}
      <div className="relative z-10 flex items-center justify-center rounded-full overflow-hidden">
        {children}
      </div>
    </div>
  );
});

ProAvatarRing.displayName = 'ProAvatarRing';
