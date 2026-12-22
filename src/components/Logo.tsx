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
  const pageFill = showContainer ? "#FFFFFF" : "currentColor";

  return (
    <svg
      className={className}
      width="40"
      height="40"
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      {showContainer && (
        <rect
          width="100"
          height="100"
          rx="25"
          fill="#000000"
          stroke="#1E293B"
          strokeWidth="2.5"
        />
      )}
      <g transform={showContainer ? undefined : "translate(50 50) scale(1.28) translate(-50 -49.15)"}>
        {/* Top Green Ring (O) */}
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M 50 24.575 A 8.325 8.325 0 1 0 50 41.225 A 8.325 8.325 0 1 0 50 24.575 Z M 50 27.925 A 4.975 4.975 0 1 1 50 37.875 A 4.975 4.975 0 1 1 50 27.925 Z"
          fill="#0CE08B"
        />
        {/* Center Green Pill (i stem) */}
        <path
          d="M 47.25 46.65 A 2.75 2.75 0 0 1 52.75 46.65 V 63.6 A 2.75 2.75 0 0 1 47.25 63.6 Z"
          fill="#0CE08B"
        />
        {/* Left Inner Page */}
        <path
          d="M 26.5 37.8 C 34.8 37.9 41.3 40.9 44.75 47.7 V 63.0 C 40.6 58.6 32.8 57.2 25.05 58.6 L 26.5 37.8 Z"
          fill={pageFill}
        />
        {/* Right Inner Page */}
        <path
          d="M 73.5 37.8 C 65.2 37.9 58.7 40.9 55.25 47.7 V 63.0 C 59.4 58.6 67.2 57.2 74.95 58.6 L 73.5 37.8 Z"
          fill={pageFill}
        />
        {/* Outer Book Cover Wings */}
        <path
          d="M 20.57 43.14 H 24.32 L 22.3 59.8 Q 22.05 61.55 23.8 61.35 C 33.4 59.8 43.2 62.9 50 72.7 C 56.8 62.9 66.6 59.8 76.2 61.35 Q 77.95 61.55 77.7 59.8 L 75.68 43.14 H 79.43 L 83.33 66.85 C 71.0 63.2 56.5 65.5 50 73.7 C 43.5 65.5 29.0 63.2 16.67 66.85 L 20.57 43.14 Z"
          fill={pageFill}
        />
      </g>
    </svg>
  );
}
