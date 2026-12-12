import React from 'react';

export interface LogoProps {
  className?: string;
  pure?: boolean;
  withContainer?: boolean;
}

export function Logo({
  className = "w-7 h-7",
  pure = true,
  withContainer = false,
}: LogoProps) {
  const showContainer = !pure || withContainer;

  return (
    <svg
      className={className}
      width="40"
      height="40"
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      {showContainer && (
        <rect
          width="64"
          height="64"
          rx="16"
          fill="#0F172A"
          stroke="#1E293B"
          strokeWidth="2"
        />
      )}
      <path
        d="M32 20C27 16 19 16.5 16 18V44C19 42.5 27 42 32 46C37 42 45 42.5 48 44V18C45 16.5 37 16 32 20Z"
        stroke={showContainer ? "#94A3B8" : "currentColor"}
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        x1="32"
        y1="20"
        x2="32"
        y2="46"
        stroke="var(--success, #10B981)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <circle cx="32" cy="14" r="3.5" fill="var(--success, #10B981)" />
    </svg>
  );
}
