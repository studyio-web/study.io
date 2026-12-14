'use client';

import React from 'react';
import { FlairFrame } from '../../lib/flair';
import { VerifiedScholarBadge } from './VerifiedScholarBadge';

export function AvatarFlairRing({
  children,
}: {
  frame?: FlairFrame | null;
  children: React.ReactNode;
  className?: string;
  size?: number;
}) {
  return <>{children}</>;
}

export function FlairCrown({
  frame,
  className = '',
  size = 14,
  strokeWidth = 3.85,
}: {
  frame?: FlairFrame | null;
  className?: string;
  size?: number;
  strokeWidth?: number;
}) {
  if (!frame) return null;

  return (
    <VerifiedScholarBadge
      size={size}
      className={`-ml-0.5 ${className}`}
    />
  );
}

// Backwards compatibility aliases for components importing FlairStar or FlairVerifiedBadge
export const FlairStar = FlairCrown;
export const FlairVerifiedBadge = FlairCrown;
export const FlairVerifiedTick = FlairCrown;

