'use client';

import React from 'react';

export const GOLD_OUTLINE_BTN_CLASS =
  'w-auto h-11 md:h-10 px-5 rounded-[12px] bg-white/[0.04] border border-[#E8C46A]/55 text-[#E8C46A] text-[14px] font-medium font-sans tracking-normal normal-case inline-flex items-center justify-center gap-2 cursor-pointer hover:bg-[#E8C46A]/10 hover:border-[#E8C46A]/80 active:bg-[#E8C46A]/10 active:border-[#E8C46A]/80 transition-[background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]';

export const GHOST_ICON_BTN_CLASS =
  'w-11 h-11 shrink-0 rounded-[14px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-white/70 hover:text-white transition-colors duration-150 motion-reduce:transition-none cursor-pointer active:scale-95 disabled:opacity-50 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]';

export const HAIRLINE_LIST_CLASS = 'border-t border-white/[0.08] divide-y divide-white/[0.08]';

export const HAIRLINE_ROW_CLASS =
  'hover:bg-white/[0.04] active:bg-white/[0.06] transition-colors duration-150 motion-reduce:transition-none';

interface PageFrameProps {
  children: React.ReactNode;
  className?: string;
}

export function PageFrame({ children, className = '' }: PageFrameProps) {
  return (
    <div
      className={`w-full h-full flex-1 min-h-0 overflow-y-auto bg-[#0A0A0B] px-6 md:px-8 pt-8 md:pt-9 pb-28 text-white relative ${className}`}
    >
      {/* Soft gold radial glow behind page header */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[min(780px,100%)] h-[220px] opacity-60"
        style={{
          background:
            'radial-gradient(ellipse 65% 60% at 50% 0%, rgba(230, 193, 90, 0.14), transparent 72%)',
        }}
      />
      <div className="w-full max-w-[960px] mx-auto flex flex-col gap-6 relative z-10">
        {children}
      </div>
    </div>
  );
}

interface PageHeaderProps {
  title: string;
  subtitle?: React.ReactNode;
  mobileAction?: React.ReactNode;
  actions?: React.ReactNode;
  topSlot?: React.ReactNode;
}

export function PageHeader({
  title,
  subtitle,
  mobileAction,
  actions,
  topSlot,
}: PageHeaderProps) {
  return (
    <div className="flex flex-col gap-4">
      {topSlot}
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h1 className="font-hud text-[34px] sm:text-[48px] lg:text-[52px] font-bold leading-[1.08] tracking-tight text-white">
              {title}
            </h1>
            {mobileAction}
          </div>
          {subtitle && (
            <p className="text-[15px] md:text-[16px] text-white/65 mt-2 leading-relaxed font-sans tracking-normal">
              {subtitle}
            </p>
          )}
        </div>
        {actions && <div className="flex items-center gap-2.5 shrink-0">{actions}</div>}
      </div>
    </div>
  );
}

interface PageEmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}

export function PageEmptyState({
  icon,
  title,
  description,
  action,
}: PageEmptyStateProps) {
  return (
    <div className="py-14 md:py-20 flex flex-col items-center justify-center text-center relative">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-10 left-1/2 -translate-x-1/2 w-56 h-56 rounded-full opacity-70"
        style={{
          background:
            'radial-gradient(circle, rgba(230, 193, 90, 0.16) 0%, transparent 70%)',
        }}
      />
      <div className="relative z-10 mb-5 text-[#E6C15A]">{icon}</div>
      <h2 className="font-hud text-[24px] md:text-[28px] font-bold text-white relative z-10">
        {title}
      </h2>
      <p className="text-[15px] md:text-[16px] text-white/65 max-w-sm mt-2 leading-relaxed relative z-10 font-sans">
        {description}
      </p>
      {action && <div className="mt-7 w-auto relative z-10">{action}</div>}
    </div>
  );
}
