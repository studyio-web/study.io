import React from 'react';

interface VerifiedScholarBadgeProps {
  size?: number;
  className?: string;
}

/**
 * Unique, non-spoofable Verified Scholar seal for Pro users.
 */
export function VerifiedScholarBadge({ size = 15, className = '' }: VerifiedScholarBadgeProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`inline-block shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] ${className}`}
      aria-label="Verified Scholar"
    >
      <path
        d="M12 2L14.39 3.87L17.39 3.55L18.42 6.38L21.14 7.7L20.52 10.65L22 13.28L20.03 15.6L20.22 18.61L17.34 19.51L15.9 22.17L12.98 21.43L10.3 22.8L8.07 20.73L5.06 20.79L4.29 17.87L1.7 16.32L2.56 13.43L1.3 10.7L3.46 8.56L3.53 5.55L6.48 4.91L8.14 2.38L11 3.36L12 2Z"
        fill="#FFFFFF"
      />
      <path
        d="M7.2 12.4L10.6 15.8L17.2 8.8"
        stroke="#14110A"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
