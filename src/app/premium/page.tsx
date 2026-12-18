'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Lock,
  Check,
  ArrowRight,
  ArrowLeft,
  Loader2,
  Calendar,
  Flame,
  TrendingUp,
  Sparkles,
  Clock,
  Target,
  BarChart3,
  ChevronLeft,
  Crown,
  ShieldCheck,
} from 'lucide-react';
import { ProCrown } from '../../components/common/ProCrown';
import { motion, useReducedMotion } from 'framer-motion';
import { Logo } from '../../components/Logo';
import { useAuth } from '../../context/AuthContext';
import { usePremium } from '../../context/PremiumContext';
import { useRankTheme } from '../../hooks/useRankTheme';
import { RankCrestBadge } from '../../components/common/RankCrestBadge';
import { RankBadge } from '../../components/common/RankBadge';
import { RankTierName, getRankBadgePath } from '../../lib/rankedSystem';
import { useRazorpayCheckout } from '../../hooks/useRazorpayCheckout';
import { PAYMENTS_ENABLED, TRIAL_DAYS } from '../../config/billing';
import { updateNativeStatusBar, registerBackButtonHandler, isNativeApp } from '../../lib/native-feel';
import { ProAvatarRing } from '../../components/ui/ProAvatarRing';
import { UserAvatar } from '../../components/common/UserAvatar';
import { FlairCrown } from '../../components/common/FlairBadge';
import { RestorePurchaseButton } from '../../components/billing/RestorePurchaseButton';

const AndroidPremiumView = dynamic(
  () => import('../../components/premium/AndroidPremiumView').then((mod) => mod.AndroidPremiumView),
  { ssr: false }
);

/* ═══════════════════════════════════════════════════════════════════════════
   PREMIUM CONSTANTS & TOKENS
   ═══════════════════════════════════════════════════════════════════════════ */
const PREMIUM_GOLD_GRADIENT =
  'linear-gradient(135deg, #F5E6A8 0%, #E6C15A 50%, #B8892B 100%)';
const PREMIUM_HAIRLINE = 'rgba(230, 193, 90, 0.14)';
const PREMIUM_GOLD_ACCENT = '#E6C15A';

/* Hook for observing visibility so animations only run while on-screen */
function useTileVisibility(threshold = 0.15) {
  const ref = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === 'undefined') return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsVisible(entry.isIntersecting);
      },
      { threshold }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [threshold]);

  return { ref, isVisible };
}

/* ═══════════════════════════════════════════════════════════════════════════
   SPOTLIGHT BENTO CARD WRAPPER
   ═══════════════════════════════════════════════════════════════════════════ */
interface BentoCardProps {
  children: React.ReactNode;
  title: string;
  caption: string;
  className?: string;
  isPremium: boolean;
  href?: string;
  delayIndex?: number;
}

function BentoCard({
  children,
  title,
  caption,
  className = '',
  isPremium,
  href,
  delayIndex = 0,
}: BentoCardProps) {
  const router = useRouter();
  const cardRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ x: number; y: number } | null>(null);
  const { ref: inViewRef, isVisible } = useTileVisibility(0.1);
  const shouldReduceMotion = useReducedMotion();

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (shouldReduceMotion) return;
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    setCoords({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
  };

  const handlePointerLeave = () => {
    setCoords(null);
  };

  const handleClick = () => {
    if (isPremium && href) {
      router.push(href);
    }
  };

  return (
    <div
      ref={(el) => {
        cardRef.current = el;
        // @ts-ignore
        inViewRef.current = el;
      }}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={handleClick}
      className={`group relative flex flex-col justify-between overflow-hidden rounded-3xl bg-white/[0.04] p-5 sm:p-6 transition-all duration-500 shadow-[inset_0_1px_1px_rgba(255,255,255,0.06)] ${isPremium && href ? 'cursor-pointer hover:border-[rgba(230,193,90,0.35)]' : ''
        } ${className}`}
      style={{
        border: `1px solid ${PREMIUM_HAIRLINE}`,
        opacity: isVisible || shouldReduceMotion ? 1 : 0,
        transform:
          isVisible || shouldReduceMotion
            ? 'translateY(0px)'
            : 'translateY(12px)',
        transition: shouldReduceMotion
          ? 'none'
          : `opacity 0.45s ease-out ${delayIndex * 70}ms, transform 0.45s ease-out ${delayIndex * 70}ms, border-color 0.2s ease`,
      }}
    >
      {/* Spotlight highlight driven by pointer coordinates */}
      {coords && (
        <div
          className="pointer-events-none absolute inset-0 z-0 transition-opacity duration-300"
          style={{
            background: `radial-gradient(350px circle at ${coords.x}px ${coords.y}px, rgba(230, 193, 90, 0.08), transparent 80%)`,
          }}
        />
      )}

      {/* Top Bar: Preview tag & Status Badge */}
      <div className="relative z-10 flex items-center justify-between">
        <span className="rounded-full bg-white/[0.05] px-2 py-0.5 text-[9px] font-mono uppercase tracking-widest text-white/50 border border-white/[0.06]">
          Preview
        </span>
        <div
          className={`flex h-6 w-6 items-center justify-center rounded-full border ${isPremium
              ? 'border-[#E6C15A]/40 bg-[#E6C15A]/15 text-[#E6C15A]'
              : 'border-white/10 bg-white/5 text-white/40'
            }`}
          title={isPremium ? 'Unlocked' : 'Requires Premium'}
        >
          {isPremium ? (
            <Check className="h-3 w-3 stroke-[2.5]" />
          ) : (
            <Lock className="h-3 w-3" />
          )}
        </div>
      </div>

      {/* Visual Demo Section (Fills Middle) */}
      <div className="relative z-10 my-auto flex w-full items-center justify-center py-4">
        {children}
      </div>

      {/* Bottom Left Title & Caption */}
      <div className="relative z-10 pt-2 text-left">
        <h3 className="font-hud text-sm font-bold tracking-wide text-white">
          {title}
        </h3>
        <p className="mt-0.5 text-xs text-white/60 line-clamp-1">
          {caption}
        </p>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   LIVE DEMO 1: 7 LUXURY THEMES (All 7 Real Premium Themes with Live Sync)
   ═══════════════════════════════════════════════════════════════════════════ */
export { DEMO_PREMIUM_THEMES } from '../../lib/premiumThemes';
import { DEMO_PREMIUM_THEMES } from '../../lib/premiumThemes';

function ThemesDemo({
  activeThemeId,
  onSelectTheme,
}: {
  activeThemeId: string;
  onSelectTheme: (id: string) => void;
}) {
  const { ref, isVisible } = useTileVisibility(0.2);
  const shouldReduceMotion = useReducedMotion();
  const pauseUntilRef = useRef<number>(0);

  // Auto cross-fade every 3.2s when visible (unless paused by manual user tap)
  useEffect(() => {
    if (!isVisible || shouldReduceMotion) return;
    const interval = setInterval(() => {
      if (Date.now() < pauseUntilRef.current) return;
      const idx = DEMO_PREMIUM_THEMES.findIndex((t) => t.id === activeThemeId);
      const nextIdx = (idx + 1) % DEMO_PREMIUM_THEMES.length;
      onSelectTheme(DEMO_PREMIUM_THEMES[nextIdx].id);
    }, 3200);
    return () => clearInterval(interval);
  }, [isVisible, shouldReduceMotion, activeThemeId, onSelectTheme]);

  const current =
    DEMO_PREMIUM_THEMES.find((t) => t.id === activeThemeId) ||
    DEMO_PREMIUM_THEMES[0];

  const handleManualTabClick = (id: string) => {
    pauseUntilRef.current = Date.now() + 8000; // Hold for 8s on user tap
    onSelectTheme(id);
  };

  return (
    <div ref={ref} className="w-full max-w-sm flex flex-col items-center">
      {/* Mini App Window */}
      <div
        className="w-full relative overflow-hidden rounded-2xl border p-3.5 transition-all duration-700 shadow-md"
        style={{
          backgroundColor: current.bg,
          borderColor: current.border,
          boxShadow: `0 0 24px ${current.accent}20`,
        }}
      >
        <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
          <div className="flex items-center gap-2">
            <div
              className="h-2.5 w-2.5 rounded-full transition-colors duration-700 shadow-sm"
              style={{ backgroundColor: current.accent, boxShadow: `0 0 8px ${current.accent}` }}
            />
            <span
              className="text-[11px] font-hud font-bold tracking-wider uppercase transition-colors duration-700"
              style={{ color: current.accent }}
            >
              {current.name}
            </span>
          </div>
          <span className="text-[10px] font-mono text-white/50">25:00</span>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2.5">
          <div className="h-2 flex-1 rounded-full bg-white/5 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-700"
              style={{
                width: current.progress,
                backgroundColor: current.accent,
                boxShadow: `0 0 10px ${current.accent}80`,
              }}
            />
          </div>
          <span
            className="text-[10px] font-mono font-bold transition-colors duration-700"
            style={{ color: current.text }}
          >
            {current.progress}
          </span>
        </div>

        <p
          className="mt-2 text-[10px] font-sans truncate transition-colors duration-700 opacity-80"
          style={{ color: current.text }}
        >
          {current.desc}
        </p>
      </div>

      {/* Manual Swatch Selector: Fluid horizontal scroll tab bar that never wraps */}
      <div className="mt-3 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 px-1 w-full max-w-full justify-start sm:justify-center">
        {DEMO_PREMIUM_THEMES.map((theme) => {
          const isSelected = activeThemeId === theme.id;
          return (
            <button
              key={theme.id}
              type="button"
              onClick={() => handleManualTabClick(theme.id)}
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-hud uppercase tracking-wider transition-all cursor-pointer shrink-0 ${isSelected
                  ? 'border shadow-sm scale-105 font-bold'
                  : 'border border-transparent text-white/40 hover:text-white/80 bg-white/[0.02]'
                }`}
              style={{
                backgroundColor: isSelected ? `${theme.accent}25` : undefined,
                borderColor: isSelected ? theme.accent : 'transparent',
                color: isSelected ? theme.accent : undefined,
                boxShadow: isSelected ? `0 0 10px ${theme.accent}30` : undefined,
              }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full shrink-0"
                style={{ backgroundColor: theme.accent }}
              />
              <span>{theme.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   LIVE DEMO 2: TIME TRAVEL (Calendar Date Hopping & Month Flip)
   ═══════════════════════════════════════════════════════════════════════════ */
function TimeTravelDemo() {
  const { ref, isVisible } = useTileVisibility(0.2);
  const shouldReduceMotion = useReducedMotion();
  const [step, setStep] = useState(0);

  // Hop between calendar positions every 2s
  useEffect(() => {
    if (!isVisible || shouldReduceMotion) return;
    const interval = setInterval(() => {
      setStep((prev) => (prev + 1) % 4);
    }, 2000);
    return () => clearInterval(interval);
  }, [isVisible, shouldReduceMotion]);

  const monthLabel = step < 2 ? 'OCTOBER' : 'NOVEMBER';
  const activeDay = step === 0 ? 14 : step === 1 ? 28 : step === 2 ? 4 : 18;

  const days = [
    [1, 2, 3, 4],
    [7, 8, 14, 18],
    [21, 22, 28, 29],
  ];

  return (
    <div ref={ref} className="w-full max-w-xs">
      <div className="rounded-2xl border border-white/[0.08] bg-black/40 p-3 shadow-inner">
        {/* Month Header */}
        <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
          <div className="flex items-center gap-1.5 text-[#E6C15A]">
            <Calendar className="h-3.5 w-3.5" />
            <span className="font-hud text-[11px] font-bold tracking-wider">
              {monthLabel}
            </span>
          </div>
          <span className="text-[9px] font-mono text-white/40">2026</span>
        </div>

        {/* Mini Calendar Grid */}
        <div className="mt-2.5 grid grid-cols-4 gap-1.5 text-center font-mono text-[10px]">
          {days.flat().map((d, idx) => {
            const isTarget = d === activeDay;
            return (
              <div
                key={idx}
                className={`flex h-7 items-center justify-center rounded-lg transition-all duration-300 ${isTarget
                    ? 'border border-[#E6C15A] bg-[#E6C15A] font-bold text-[#141006] shadow-[0_0_12px_rgba(230,193,90,0.5)]'
                    : 'text-white/40 hover:text-white/70'
                  }`}
              >
                {d}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   LIVE DEMO 3: WEEKLY REPORT (Growing Bars + "+18%" Chip)
   ═══════════════════════════════════════════════════════════════════════════ */
function WeeklyReportDemo() {
  const { ref, isVisible } = useTileVisibility(0.2);
  const shouldReduceMotion = useReducedMotion();
  const [heightFactor, setHeightFactor] = useState(1);

  useEffect(() => {
    if (!isVisible || shouldReduceMotion) return;
    const interval = setInterval(() => {
      setHeightFactor((prev) => (prev === 1 ? 0.35 : 1));
    }, 2800);
    return () => clearInterval(interval);
  }, [isVisible, shouldReduceMotion]);

  const bars = [40, 65, 30, 85, 55, 95, 75];

  return (
    <div ref={ref} className="w-full max-w-[200px]">
      {/* Metric Chip */}
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[10px] font-mono text-white/40">vs last week</span>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-400">
          <TrendingUp className="h-3 w-3" />
          <span>+18%</span>
        </span>
      </div>

      {/* 7 Bars Container */}
      <div className="flex h-20 items-end justify-between gap-1.5 rounded-xl border border-white/[0.06] bg-black/30 p-2.5">
        {bars.map((pct, idx) => {
          const currentHeight = shouldReduceMotion ? pct : pct * heightFactor;
          return (
            <div key={idx} className="relative flex h-full w-full items-end justify-center">
              {/* Last week's faint bar */}
              <div
                className="absolute w-2 rounded-t-sm bg-white/10"
                style={{ height: `${pct * 0.75}%` }}
              />
              {/* This week's active bar */}
              <div
                className="relative z-10 w-2 rounded-t-sm bg-[#E6C15A] transition-all duration-700 ease-out"
                style={{
                  height: `${currentHeight}%`,
                  boxShadow: '0 0 8px rgba(230,193,90,0.3)',
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   LIVE DEMO 4: ANIMATED FOCUS SCENES (Atmospheric Flow Environments)
   ═══════════════════════════════════════════════════════════════════════════ */
const DEMO_FOCUS_SCENES = [
  {
    id: 'dusk',
    name: 'Dusk Peaks',
    tag: 'Sunset Glow',
    bg: 'linear-gradient(135deg, #171040 0%, #4a2372 40%, #b9487c 75%, #f58a69 100%)',
    glow: 'rgba(245, 138, 105, 0.45)',
    accent: '#f58a69',
  },
  {
    id: 'forest',
    name: 'Moonlit Forest',
    tag: 'Emerald Mist',
    bg: 'linear-gradient(135deg, #030d14 0%, #0a2630 50%, #15494c 100%)',
    glow: 'rgba(16, 185, 129, 0.45)',
    accent: '#10B981',
  },
  {
    id: 'neon',
    name: 'Neon Skyline',
    tag: 'Cyber Rain',
    bg: 'linear-gradient(135deg, #06021a 0%, #1a0945 40%, #5a1a78 75%, #d1307f 100%)',
    glow: 'rgba(217, 70, 239, 0.45)',
    accent: '#d1307f',
  },
  {
    id: 'sakura',
    name: 'Sakura Night',
    tag: 'Cherry Blossom',
    bg: 'linear-gradient(135deg, #0d0a1a 0%, #2a1438 45%, #662249 75%, #cc5577 100%)',
    glow: 'rgba(244, 114, 182, 0.45)',
    accent: '#f472b6',
  },
  {
    id: 'campfire',
    name: 'Campfire Night',
    tag: 'Warm Embers',
    bg: 'linear-gradient(135deg, #0c1527 0%, #1b263b 40%, #5c2410 75%, #ff9800 100%)',
    glow: 'rgba(255, 152, 0, 0.45)',
    accent: '#ff9800',
  },
];

function FocusScenesDemo() {
  const { ref, isVisible } = useTileVisibility(0.2);
  const shouldReduceMotion = useReducedMotion();
  const [activeSceneId, setActiveSceneId] = useState<string>('dusk');

  useEffect(() => {
    if (!isVisible || shouldReduceMotion) return;
    const interval = setInterval(() => {
      setActiveSceneId((prev) => {
        const idx = DEMO_FOCUS_SCENES.findIndex((s) => s.id === prev);
        const nextIdx = (idx + 1) % DEMO_FOCUS_SCENES.length;
        return DEMO_FOCUS_SCENES[nextIdx].id;
      });
    }, 3200);
    return () => clearInterval(interval);
  }, [isVisible, shouldReduceMotion]);

  const current = DEMO_FOCUS_SCENES.find((s) => s.id === activeSceneId) || DEMO_FOCUS_SCENES[0];

  return (
    <div ref={ref} className="w-full max-w-sm flex flex-col items-center">
      {/* Mini Immersive Focus Viewport */}
      <div
        className="w-full relative overflow-hidden rounded-2xl border p-3.5 transition-all duration-700 shadow-lg"
        style={{
          background: current.bg,
          borderColor: 'rgba(255, 255, 255, 0.12)',
          boxShadow: `0 0 20px ${current.glow}`,
        }}
      >
        <div className="flex items-center justify-between pb-2 border-b border-white/10">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-3 h-3 text-white/80" />
            <span className="text-[10px] font-hud font-bold tracking-wider uppercase text-white drop-shadow-sm">
              {current.name}
            </span>
          </div>
          <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-black/30 text-white/70">
            {current.tag}
          </span>
        </div>

        {/* Mini focus clock */}
        <div className="py-3 flex flex-col items-center justify-center">
          <span
            className="font-hud text-2xl font-black text-white tracking-wider"
            style={{ textShadow: `0 0 14px ${current.glow}` }}
          >
            25:00
          </span>
          <span className="text-[9px] font-mono uppercase tracking-widest text-white/60 mt-0.5">
            Deep Focus
          </span>
        </div>
      </div>

      {/* Scene Pill Selector: Fluid horizontal scroll */}
      <div className="mt-3 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 px-1 w-full max-w-full justify-start sm:justify-center">
        {DEMO_FOCUS_SCENES.map((scene) => {
          const isActive = scene.id === activeSceneId;
          return (
            <button
              type="button"
              key={scene.id}
              onClick={() => setActiveSceneId(scene.id)}
              className={`px-2.5 py-1 rounded-full text-[10px] font-hud uppercase tracking-wider transition-all cursor-pointer shrink-0 ${isActive
                  ? 'border shadow-xs scale-105 font-bold'
                  : 'text-white/40 border border-transparent hover:text-white/70 bg-white/[0.02]'
                }`}
              style={
                isActive
                  ? {
                    backgroundColor: 'rgba(255, 255, 255, 0.12)',
                    borderColor: scene.accent,
                    color: scene.accent,
                  }
                  : undefined
              }
            >
              {scene.name.split(' ')[0]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   LIVE DEMO 5: PRO AVATARS & STUDY ROOM FLAIRS
   ═══════════════════════════════════════════════════════════════════════════ */
function ScholarAvatarsDemo() {
  const { ref } = useTileVisibility(0.2);

  return (
    <div ref={ref} className="w-full max-w-sm flex items-center justify-center">
      <div className="w-full rounded-2xl border border-white/[0.08] bg-black/40 p-4 shadow-inner flex items-center gap-4">
        {/* Exact Room Focus Ring & Avatar from Study Rooms */}
        <div className="relative shrink-0 flex items-center justify-center p-1">
          <ProAvatarRing isPro={true} isStudying={true} size="md" defaultBorder>
            <UserAvatar
              src="https://api.dicebear.com/9.x/micah/svg?seed=CyberScholar&backgroundColor=0d1117"
              name="Cyber Scholar"
              size={56}
              className="pointer-events-none"
            />
          </ProAvatarRing>
        </div>

        {/* Room Member Info matching exact room UI */}
        <div className="text-left min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-hud text-sm font-bold text-white tracking-wide">
              Cyber Scholar
            </span>
            <FlairCrown frame="gold" size={13.5} className="-ml-0.5" />
            <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-400 font-bold border border-amber-500/30 uppercase tracking-wider">
              VIP
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-1 font-mono text-xs text-amber-400">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500" />
            </span>
            <span className="font-bold tracking-wider">00:25:00</span>
            <span className="text-[10px] text-amber-300/80 font-sans font-medium">(Focusing)</span>
          </div>
          <p className="text-[10px] text-white/50 mt-1 font-sans">
            Luminous animated focus ring
          </p>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   LIVE DEMO 8: SCHOLAR CROWN (Crown Drop-in + Shimmer)
   ═══════════════════════════════════════════════════════════════════════════ */
function ScholarCrownDemo() {
  const { ref, isVisible } = useTileVisibility(0.2);
  const shouldReduceMotion = useReducedMotion();
  const [hasDropped, setHasDropped] = useState(false);

  useEffect(() => {
    if (!isVisible || shouldReduceMotion) {
      setHasDropped(true);
      return;
    }
    const timer = setTimeout(() => setHasDropped(true), 300);
    return () => clearTimeout(timer);
  }, [isVisible, shouldReduceMotion]);

  return (
    <div ref={ref} className="w-full max-w-sm">
      <div className="rounded-2xl border border-white/[0.08] bg-black/40 p-3 shadow-inner">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="font-mono text-xs font-bold text-[#E6C15A]">#1</span>
            <div className="h-8 w-8 rounded-full border border-[#E6C15A]/40 bg-[#1A1406] flex items-center justify-center font-bold text-xs text-[#E6C15A]">
              S
            </div>
            <div className="text-left">
              <div className="flex items-center gap-1.5">
                <span className="font-hud text-xs font-bold text-white">
                  Scholar
                </span>
                {/* Verified Tick Mark drops in */}
                <span
                  className="inline-flex transition-all duration-500 ease-out"
                  style={{
                    transform: hasDropped ? 'translateY(0)' : 'translateY(-8px)',
                    opacity: hasDropped ? 1 : 0,
                  }}
                >
                  <FlairCrown frame="gold" size={14} className="-ml-0.5" />
                </span>
              </div>
              <span className="text-[9px] font-mono text-white/40">
                128h focused
              </span>
            </div>
          </div>
          <span className="rounded-full bg-[#E6C15A]/15 border border-[#E6C15A]/30 px-2 py-0.5 text-[9px] font-mono font-bold text-[#E6C15A]">
            Top 1%
          </span>
        </div>
      </div>
    </div>
  );
}


/* ═══════════════════════════════════════════════════════════════════════════
   HERO PRODUCT MOCKUP (Right Column on Desktop)
   ═══════════════════════════════════════════════════════════════════════════ */
function HeroProductMockup({
  tier,
  division,
}: {
  tier: RankTierName;
  division?: string;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const shouldReduceMotion = useReducedMotion();

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (shouldReduceMotion) return;
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    // Up to 6 degrees tilt
    setTilt({
      x: -y * 12,
      y: x * 12,
    });
  };

  const handlePointerLeave = () => {
    setTilt({ x: 0, y: 0 });
  };

  return (
    <div
      ref={cardRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative flex items-center justify-center p-4"
    >
      {/* Background Amber Aura */}
      <div
        className="pointer-events-none absolute h-64 w-64 rounded-full blur-[100px] opacity-35"
        style={{ backgroundColor: '#E6C15A' }}
      />

      {/* Floating Mockup Card */}
      <div
        className="relative w-full max-w-[340px] overflow-hidden rounded-3xl border p-6 shadow-2xl transition-transform duration-150 ease-out"
        style={{
          backgroundColor: '#0C0A06',
          borderColor: 'rgba(230, 193, 90, 0.25)',
          boxShadow:
            '0 25px 50px -12px rgba(0,0,0,0.8), 0 0 35px rgba(230,193,90,0.12)',
          transform: shouldReduceMotion
            ? 'none'
            : `perspective(900px) rotateX(${tilt.x}deg) rotateY(${tilt.y}deg)`,
        }}
      >
        {/* Card Header: Scholar Identity with Crown & Crest */}
        <div className="flex items-center justify-between pb-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="relative">
              <RankCrestBadge tier={tier} division={division} size={34} />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-hud text-xs font-bold text-white">
                  Scholar Pro
                </span>
                <Check className="h-3.5 w-3.5 text-white stroke-[3] drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]" />
              </div>
              <span className="text-[9px] font-mono text-[#E6C15A]">
                Gold Leaf Active
              </span>
            </div>
          </div>
          <span className="rounded-full bg-[#E6C15A]/15 border border-[#E6C15A]/30 px-2.5 py-0.5 text-[9px] font-hud font-bold text-[#E6C15A] uppercase tracking-wider">
            Premium
          </span>
        </div>

        {/* Card Center: Timer with Filling Gold Progress Ring */}
        <div className="my-6 flex flex-col items-center justify-center">
          <div className="relative flex h-36 w-36 items-center justify-center">
            <svg className="h-full w-full -rotate-90 transform" viewBox="0 0 100 100">
              <circle
                cx="50"
                cy="50"
                r="42"
                stroke="rgba(255,255,255,0.06)"
                strokeWidth="4"
                fill="transparent"
              />
              <circle
                cx="50"
                cy="50"
                r="42"
                stroke="#E6C15A"
                strokeWidth="4"
                strokeDasharray={264}
                strokeDashoffset={66}
                strokeLinecap="round"
                fill="transparent"
                style={{
                  boxShadow: '0 0 10px rgba(230,193,90,0.5)',
                }}
              />
            </svg>
            <div className="absolute flex flex-col items-center">
              <span className="font-hud text-2xl font-black tracking-tight text-white">
                25:00
              </span>
              <span className="text-[9px] font-mono uppercase tracking-widest text-[#E6C15A]">
                Deep Focus
              </span>
            </div>
          </div>
        </div>

        {/* Card Footer: Live Telemetry Indicator */}
        <div className="flex items-center justify-between gap-4 rounded-xl bg-white/[0.03] border border-white/[0.05] px-3 py-2.5 text-[10px] font-mono text-white/60">
          <span className="flex items-center gap-1.5 text-white shrink-0 whitespace-nowrap">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>Session in flow</span>
          </span>
          <span className="text-[#E6C15A] font-bold shrink-0 whitespace-nowrap">+18% Weekly Growth</span>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   MAIN WEB /PREMIUM PAGE VIEW
   ═══════════════════════════════════════════════════════════════════════════ */
function WebPremiumView() {
  const router = useRouter();
  const shouldReduceMotion = useReducedMotion();
  const { user } = useAuth();
  const { isPremium, premiumUntil, trialUsed, loading: premiumLoading } = usePremium();
  const { userRank } = useRankTheme();
  const [activeThemeId, setActiveThemeId] = useState<string>('goldleaf');
  const [selectedPlan, setSelectedPlan] = useState<'monthly' | 'yearly'>('yearly');
  const [scrolled24, setScrolled24] = useState(false);
  const [trialEndDateText, setTrialEndDateText] = useState<string>('7 days from now');

  // Dynamic Razorpay checkout & live plan rates
  const { plans, isProcessing, startCheckout } = useRazorpayCheckout();

  const monthlyFormatted = plans?.monthly?.formattedAmount || '₹99';
  const yearlyFormatted = plans?.yearly?.formattedAmount || '₹999';
  const monthlyPriceRaw = monthlyFormatted.replace(/^₹\s*/, '');
  const yearlyPriceRaw = yearlyFormatted.replace(/^₹\s*/, '');
  const monthlyAmount = plans?.monthly?.amount ? plans.monthly.amount / 100 : 99;
  const yearlyAmount = plans?.yearly?.amount ? plans.yearly.amount / 100 : 999;
  const yearlyMonthlyEquiv = Math.round(yearlyAmount / 12);
  const isTrialEligible = !isPremium && !trialUsed;

  useEffect(() => {
    setTrialEndDateText(
      new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    );
  }, []);
  const savingPercentage = Math.max(
    0,
    Math.round((1 - yearlyAmount / (monthlyAmount * 12)) * 100)
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onScroll = () => setScrolled24(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Sync native status bar color and back button navigation
  useEffect(() => {
    updateNativeStatusBar('#0C0A06', true);
    return registerBackButtonHandler(() => {
      router.push('/dashboard');
      return true;
    });
  }, [router]);

  // Track if pricing / hero sections are visible on screen
  const heroRef = useRef<HTMLElement>(null);
  const pricingRef = useRef<HTMLDivElement>(null);
  const [isHeroVisible, setIsHeroVisible] = useState(true);
  const [isPricingVisible, setIsPricingVisible] = useState(false);

  useEffect(() => {
    const heroEl = heroRef.current;
    const pricingEl = pricingRef.current;
    if (typeof window === 'undefined') return;

    const heroObs = heroEl
      ? new IntersectionObserver(([entry]) => setIsHeroVisible(entry.isIntersecting), { threshold: 0.1 })
      : null;
    const pricingObs = pricingEl
      ? new IntersectionObserver(([entry]) => setIsPricingVisible(entry.isIntersecting), { threshold: 0.1 })
      : null;

    if (heroEl && heroObs) heroObs.observe(heroEl);
    if (pricingEl && pricingObs) pricingObs.observe(pricingEl);

    return () => {
      heroObs?.disconnect();
      pricingObs?.disconnect();
    };
  }, []);

  // Smooth scroll helpers
  const handleScrollToPricing = () => {
    const el = document.getElementById(isPremium ? 'premium-status-section' : 'pricing');
    if (el) {
      el.scrollIntoView({ behavior: shouldReduceMotion ? 'auto' : 'smooth' });
    }
  };

  const handleScrollToFeatures = () => {
    const el = document.getElementById('features');
    if (el) {
      el.scrollIntoView({ behavior: shouldReduceMotion ? 'auto' : 'smooth' });
    }
  };

  const formattedDate = premiumUntil
    ? new Date(premiumUntil).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
    : null;

  const currentTheme =
    DEMO_PREMIUM_THEMES.find((t) => t.id === activeThemeId) ||
    DEMO_PREMIUM_THEMES[0];

  return (
    <div className="min-h-screen bg-[var(--bg)] lg:bg-[#0A0A0B] text-[var(--text)] selection:bg-[#E6C15A]/30 selection:text-[#F6EFD9] relative overflow-x-clip pb-24 lg:pb-24">
      {/* Barely visible SVG film grain (~3% opacity) */}
      <svg
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[2] h-full w-full opacity-[0.03] lg:opacity-[0.02]"
      >
        <filter id="premium-grain">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.75"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
        <rect width="100%" height="100%" filter="url(#premium-grain)" />
      </svg>

      {/* Dotted grid background (mobile/tablet) */}
      <div className="fixed inset-0 pointer-events-none bg-dot-grid opacity-30 lg:opacity-0 z-0" />

      {/* Warm gold radial glow behind hero */}
      <div
        className="pointer-events-none fixed -top-24 left-1/4 lg:left-2/3 h-[500px] w-[500px] lg:h-[640px] lg:w-[640px] -translate-x-1/2 rounded-full blur-[160px] opacity-20 lg:opacity-25 z-0"
        style={{ backgroundColor: '#E6C15A' }}
      />
      <div
        className="pointer-events-none fixed top-1/2 right-0 h-[450px] w-[450px] rounded-full blur-[160px] opacity-15 lg:opacity-0 z-0"
        style={{ backgroundColor: '#E6C15A' }}
      />

      {/* Top Navigation Bar: transparent on desktop until scrolled 24px; borderless */}
      <header
        className={`sticky top-0 z-40 w-full pt-[max(env(safe-area-inset-top,0px),10px)] lg:pt-4 pb-2.5 lg:pb-4 px-4 sm:px-6 transition-colors duration-250 border-b border-white/[0.08] bg-[#0C0A06]/95 backdrop-blur-xl lg:border-b-0 ${scrolled24 ? 'lg:bg-[#0A0A0B]/80 lg:backdrop-blur-xl' : 'lg:bg-transparent lg:backdrop-blur-none'
          }`}
      >
        <div className="max-w-6xl lg:max-w-[1200px] mx-auto flex items-center justify-between">
          <Link
            href="/dashboard"
            className="flex items-center gap-1.5 px-2.5 py-1.5 lg:px-3 lg:py-2 rounded-xl lg:rounded-full bg-white/[0.05] lg:bg-transparent hover:bg-white/[0.08] border border-white/10 lg:border-transparent text-white/80 hover:text-white transition-all text-xs font-hud font-bold tracking-wider group cursor-pointer active:scale-95 shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5 lg:w-4 lg:h-4 transition-transform group-hover:-translate-x-1" />
            <Logo className="w-4 h-4 lg:hidden" />
            <span className="hidden xs:inline lg:hidden">DASHBOARD</span>
          </Link>

          {/* Centered Brand Title */}
          <div className="flex items-center gap-1.5 font-hud font-black text-xs sm:text-sm lg:text-base tracking-wider uppercase text-white/90">
            <ProCrown size={18} variant="gold" />
            <span>study.io <span className="text-[#E6C15A]">PRO</span></span>
          </div>

          {/* Status chip with skeleton fallback while loading */}
          <div suppressHydrationWarning>
            {premiumLoading ? (
              <div className="h-7 w-20 rounded-full bg-white/10 animate-pulse" />
            ) : isPremium ? (
              <span
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-hud font-bold tracking-wider uppercase text-[#1A1405]"
                style={{
                  background: PREMIUM_GOLD_GRADIENT,
                  boxShadow: '0 0 12px rgba(230,193,90,0.3)',
                }}
              >
                <ProCrown size={13} variant="mono" />
                <span>Active</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={handleScrollToPricing}
                className="inline-flex items-center gap-1.5 px-3 py-1 lg:px-4 lg:py-1.5 rounded-xl lg:rounded-full text-[10px] lg:text-xs font-hud font-bold tracking-wider uppercase text-[#1A1405] hover:opacity-90 active:scale-95 transition-all cursor-pointer shadow-sm shrink-0"
                style={{ background: PREMIUM_GOLD_GRADIENT }}
              >
                <ProCrown size={13} variant="mono" />
                <span>Upgrade</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="relative z-10 max-w-6xl lg:max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-10 pb-28 sm:pb-32 lg:pb-24">
        {/* ═══════════════════════════════════════════════════════════════════
            SECTION 1: ASYMMETRIC HERO
            ═══════════════════════════════════════════════════════════════════ */}
        <section
          ref={heroRef}
          aria-labelledby="hero-heading"
          className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center pt-10 sm:pt-16 lg:pt-16 pb-12 sm:pb-16 lg:pb-[120px]"
        >
          {/* Left Column: Text & Buttons */}
          <div className="lg:col-span-6 flex flex-col items-start text-left">
            {/* Small Gold Pill */}
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[rgba(230,193,90,0.3)] bg-[#E6C15A]/10 text-[10px] font-hud font-bold uppercase tracking-widest text-[#E6C15A] mb-5">
              <ProCrown size={13} variant="gold" />
              <span>Premium</span>
            </div>

            {/* Display Headline */}
            <h1
              id="hero-heading"
              className="text-4xl sm:text-5xl lg:text-[72px] xl:text-[84px] font-hud font-black tracking-tight leading-[1.08] lg:leading-[0.98] text-transparent bg-clip-text"
              style={{
                backgroundImage: PREMIUM_GOLD_GRADIENT,
              }}
            >
              Study with an unfair advantage.
            </h1>

            {/* Subline */}
            <p className="mt-4 lg:mt-6 text-base sm:text-lg lg:text-[18px] text-white/70 max-w-lg leading-snug lg:leading-relaxed">
              Themes, scenes, reports and flair for serious studiers.
            </p>

            {/* Action Buttons: Skeleton while loading to prevent upsell flash */}
            <div className="mt-7 lg:mt-9 flex flex-wrap items-center gap-3" suppressHydrationWarning>
              {premiumLoading ? (
                <div className="h-11 w-36 rounded-2xl bg-white/10 animate-pulse" />
              ) : isPremium ? (
                <button
                  type="button"
                  onClick={handleScrollToPricing}
                  className="px-6 py-3 lg:px-8 lg:py-4 rounded-2xl lg:rounded-full font-hud font-bold text-xs lg:text-sm uppercase tracking-wider text-[#1A1405] hover:opacity-95 active:scale-95 transition-all shadow-lg cursor-pointer flex items-center gap-2"
                  style={{ background: PREMIUM_GOLD_GRADIENT }}
                >
                  <span>View your benefits</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleScrollToPricing}
                    className="px-6 py-3 lg:px-8 lg:py-4 rounded-2xl lg:rounded-full font-hud font-extrabold text-xs lg:text-sm uppercase tracking-wider text-[#1A1405] hover:opacity-95 active:scale-95 transition-all shadow-lg cursor-pointer flex items-center gap-2"
                    style={{ background: PREMIUM_GOLD_GRADIENT }}
                  >
                    <span>Get Premium</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleScrollToFeatures}
                    className="px-5 py-3 lg:px-6 lg:py-4 rounded-2xl lg:rounded-full text-xs lg:text-sm font-hud font-bold tracking-wider uppercase text-white/60 hover:text-white hover:bg-white/5 border border-white/10 transition-all cursor-pointer"
                  >
                    See what&apos;s included
                  </button>
                </>
              )}
            </div>

            {/* True facts line */}
            <p className="mt-4 lg:mt-5 text-[11px] lg:text-xs text-white/40">
              Billed via Razorpay • Cancel renewal anytime in Settings
            </p>
          </div>

          {/* Right Column: Mobile single card vs Desktop Layered Showpiece */}
          <div className="lg:col-span-6 flex justify-center lg:justify-end relative">
            {/* Mobile & Tablet (<1024px) keeps exact existing HeroProductMockup */}
            <div className="lg:hidden">
              <HeroProductMockup
                tier={userRank.tier}
                division={userRank.division}
              />
            </div>

            {/* Desktop (1024px+): Layered Showpiece matching Android Pro hero */}
            <motion.div
              animate={shouldReduceMotion ? undefined : { y: [-6, 6, -6] }}
              transition={shouldReduceMotion ? undefined : { duration: 6, repeat: Infinity, ease: 'easeInOut' }}
              className="hidden lg:flex relative items-center justify-center w-full max-w-[520px] min-h-[420px]"
            >
              {/* Big soft gold glow */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-6 rounded-full blur-[90px] opacity-35"
                style={{ background: 'radial-gradient(circle, #E6C15A 0%, transparent 70%)' }}
              />

              {/* Layered Showpiece: Rank badge floating in front + Scholar Pro / 25:00 card */}
              <div className="relative z-10 flex items-center justify-center">
                <div className="relative z-20 -mr-10 -mt-28 drop-shadow-[0_24px_48px_rgba(0,0,0,0.85)]">
                  <RankBadge
                    src={getRankBadgePath(`${userRank.tier} ${userRank.division}`.trim())}
                    tier={String(userRank.tier || 'gold').toLowerCase()}
                    division={userRank.division}
                    size={136}
                  />
                </div>
                <div className="relative z-10 shadow-[0_32px_80px_rgba(0,0,0,0.8)] rounded-3xl">
                  <HeroProductMockup
                    tier={userRank.tier}
                    division={userRank.division}
                  />
                </div>
              </div>
            </motion.div>
          </div>
        </section>

        {/* ═══════════════════════════════════════════════════════════════════
            SECTION 2: ALL PREMIUM FEATURES
            Mobile/Tablet (<1024px): existing Bento Grid
            Desktop (1024px+): borderless alternating story layout
            ═══════════════════════════════════════════════════════════════════ */}
        <section
          id="features"
          aria-labelledby="bento-heading"
          className="pt-10 sm:pt-14 lg:pt-0 pb-16 sm:pb-20 lg:pb-[120px]"
        >
          <div className="text-center max-w-2xl mx-auto mb-10 lg:mb-16">
            <span className="text-[10px] font-hud font-bold tracking-widest uppercase text-[#E6C15A] px-3 py-1 rounded-full border border-[rgba(230,193,90,0.3)] bg-[#E6C15A]/10">
              Complete Feature Suite
            </span>
            <h2 id="bento-heading" className="mt-3 font-hud text-2xl sm:text-3xl lg:text-[48px] lg:leading-[1.08] font-black text-white tracking-tight">
              Every tool to elevate your discipline.
            </h2>
            <p className="mt-2 lg:mt-4 text-xs sm:text-sm lg:text-[17px] text-white/60 lg:text-white/70">
              Handcrafted luxury themes, atmospheric scenes, AI insights, and prestige recognition.
            </p>
          </div>

          {/* Mobile & Tablet (<1024px) unchanged */}
          <div className="grid grid-cols-1 lg:hidden gap-5">
            <BentoCard
              title={`7 Luxury Themes — ${currentTheme.name}`}
              caption={currentTheme.desc}
              className="min-h-[250px] sm:min-h-[270px]"
              isPremium={isPremium}
              href="/dashboard"
              delayIndex={0}
            >
              <ThemesDemo activeThemeId={activeThemeId} onSelectTheme={setActiveThemeId} />
            </BentoCard>

            <BentoCard
              title="Animated focus scenes"
              caption="Atmospheric living environments for deep flow & serenity."
              className="min-h-[250px] sm:min-h-[270px]"
              isPremium={isPremium}
              href="/dashboard"
              delayIndex={1}
            >
              <FocusScenesDemo />
            </BentoCard>

            <BentoCard
              title="Pro avatars & study room flairs"
              caption="Exclusive Cyber Visor avatar and glowing animated focus rings in study rooms."
              className="min-h-[250px] sm:min-h-[270px]"
              isPremium={isPremium}
              href="/dashboard"
              delayIndex={2}
            >
              <ScholarAvatarsDemo />
            </BentoCard>

            <BentoCard
              title="Verified scholar badge"
              caption="Distinctive gold verified crest beside your name everywhere."
              className="min-h-[250px] sm:min-h-[270px]"
              isPremium={isPremium}
              href="/?tab=leaderboard"
              delayIndex={3}
            >
              <ScholarCrownDemo />
            </BentoCard>

            <BentoCard
              title="Weekly report card"
              caption="This week vs last, subject focus balance at a glance."
              className="min-h-[240px] sm:min-h-[260px]"
              isPremium={isPremium}
              href="/dashboard"
              delayIndex={4}
            >
              <WeeklyReportDemo />
            </BentoCard>

            <BentoCard
              title="2 Streak Restores / Month"
              caption="Missed a day? Bridge up to 2 missed days per month and keep your streak alive."
              className="min-h-[240px] sm:min-h-[260px]"
              isPremium={isPremium}
              href="/dashboard"
              delayIndex={5}
            >
              <div className="w-full max-w-sm rounded-2xl border border-[#E6C15A]/30 bg-black/40 p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#E6C15A]/15 border border-[#E6C15A]/40 flex items-center justify-center text-[#E6C15A]">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div className="text-left">
                    <div className="font-hud text-sm font-bold text-white">Streak Restored</div>
                    <div className="text-[11px] font-mono text-white/55">14-day streak protected</div>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-[#E6C15A]/15 border border-[#E6C15A]/35 text-[10px] font-mono font-bold text-[#E6C15A] shrink-0">
                  2 / MONTH
                </span>
              </div>
            </BentoCard>

            <BentoCard
              title="Historical time travel"
              caption="Browse every past day and month with full session archives."
              className="min-h-[240px] sm:min-h-[260px]"
              isPremium={isPremium}
              href="/dashboard"
              delayIndex={5}
            >
              <TimeTravelDemo />
            </BentoCard>
          </div>

          {/* Desktop (1024px+): Borderless Alternating Story Layout */}
          <div className="hidden lg:block border-t border-white/[0.08] divide-y divide-white/[0.08]">
            {[
              {
                title: `7 Luxury Themes — ${currentTheme.name}`,
                caption: currentTheme.desc,
                visual: <ThemesDemo activeThemeId={activeThemeId} onSelectTheme={setActiveThemeId} />,
              },
              {
                title: 'Animated focus scenes',
                caption: 'Atmospheric living environments for deep flow & serenity.',
                visual: <FocusScenesDemo />,
              },
              {
                title: 'Pro avatars & study room flairs',
                caption: 'Exclusive Cyber Visor avatar and glowing animated focus rings in study rooms.',
                visual: <ScholarAvatarsDemo />,
              },
              {
                title: 'Verified scholar badge',
                caption: 'Distinctive gold verified crest beside your name everywhere.',
                visual: <ScholarCrownDemo />,
              },
              {
                title: 'Weekly report card',
                caption: 'This week vs last, subject focus balance at a glance.',
                visual: <WeeklyReportDemo />,
              },
              {
                title: 'Historical time travel',
                caption: 'Browse every past day and month with full session archives.',
                visual: <TimeTravelDemo />,
              },
              {
                title: '2 Streak Restores / Month',
                caption: 'Missed a day? Restore your lost streak directly from the streak menu—2 restores per month included with Pro.',
                visual: (
                  <div className="w-full max-w-md rounded-2xl border border-[#E6C15A]/30 bg-[#0D1017]/90 p-5 shadow-2xl space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-xs font-hud font-bold uppercase tracking-wider text-[#E6C15A]">
                        <ShieldCheck className="w-4 h-4" />
                        Pro Streak Restore
                      </span>
                      <span className="text-[11px] font-mono font-semibold text-[#E6C15A]">2/2 this month</span>
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <Flame className="w-5 h-5 text-orange-500" fill="currentColor" />
                        <div className="text-left">
                          <div className="text-sm font-bold text-white">14-day streak</div>
                          <div className="text-[11px] text-white/55">Bridge yesterday&apos;s missed day</div>
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-[#E6C15A] text-[#0A0A0B] text-[11px] font-bold">
                        Restore
                      </span>
                    </div>
                  </div>
                ),
              },
            ].map((story, idx) => {
              const visualFirst = idx % 2 === 0;
              return (
                <motion.article
                  key={idx}
                  initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, transform: 'translateY(16px)' }}
                  whileInView={{ opacity: 1, transform: 'translateY(0px)' }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.3, ease: 'easeOut' }}
                  className="grid grid-cols-12 gap-14 items-center py-20"
                >
                  <div className={visualFirst ? 'col-span-7 order-1' : 'col-span-7 order-2'}>
                    <div className="w-full min-h-[280px] flex items-center justify-center">
                      <div className="w-full max-w-[540px]">{story.visual}</div>
                    </div>
                  </div>
                  <div className={visualFirst ? 'col-span-5 order-2 text-left' : 'col-span-5 order-1 text-left'}>
                    <h3 className="font-hud text-[44px] leading-[1.06] font-black text-white tracking-tight">
                      {story.title}
                    </h3>
                    <p className="mt-4 text-[17px] leading-relaxed text-white/70">
                      {story.caption}
                    </p>
                  </div>
                </motion.article>
              );
            })}
          </div>
        </section>

        {/* ═══════════════════════════════════════════════════════════════════
            SECTION 3: PRICING / STATUS (Exact Existing Source Logic)
            ═══════════════════════════════════════════════════════════════════ */}
        <section
          id="pricing"
          ref={pricingRef}
          aria-labelledby="pricing-heading"
          className="pt-8 pb-14 border-t border-white/[0.08]"
        >
          {premiumLoading ? (
            /* Skeleton while entitlements load: Prevents upsell flash! */
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 max-w-2xl mx-auto">
              <div className="h-72 rounded-3xl bg-white/[0.04] border border-[rgba(230,193,90,0.14)] animate-pulse" />
              <div className="h-72 rounded-3xl bg-white/[0.04] border border-[rgba(230,193,90,0.14)] animate-pulse" />
            </div>
          ) : isPremium ? (
            /* Premium User Card */
            <div
              id="premium-status-section"
              className="max-w-xl mx-auto rounded-3xl p-6 sm:p-8 text-center bg-white/[0.03] shadow-xl"
              style={{
                border: `1px solid ${PREMIUM_HAIRLINE}`,
              }}
            >
              <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E6C15A]/15 border border-[#E6C15A]/30 text-[#E6C15A] mb-3">
                <ProCrown size={28} variant="gold" />
              </div>
              <h2 className="font-hud text-xl sm:text-2xl font-bold text-white">
                You&apos;re Premium
              </h2>
              <p className="mt-1.5 text-xs text-white/60">
                {formattedDate
                  ? `Active until ${formattedDate}. All features are unlocked.`
                  : 'Your subscription is active. All features are unlocked.'}
              </p>

              <div className="mt-6 flex justify-center">
                <Link
                  href="/dashboard"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-xs font-hud font-bold uppercase tracking-wider text-white transition-colors"
                >
                  <span>Go to Dashboard</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          ) : (
            /* Free Users: Mobile/Tablet 2 cards vs Desktop Android-style Segmented Toggle */
            <div className="max-w-2xl mx-auto">
              <div className="text-center mb-8 lg:mb-10">
                <h2
                  id="pricing-heading"
                  className="font-hud text-2xl lg:text-[48px] lg:leading-[1.08] font-bold text-white"
                >
                  Membership
                </h2>
                <p className="mt-1 lg:mt-3 text-xs lg:text-[17px] text-white/50 lg:text-white/70">
                  Straightforward plans. All features included.
                </p>
              </div>

              {/* Mobile & Tablet (<1024px) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:hidden gap-5 text-left">
                {/* Monthly Plan */}
                <div
                  className="rounded-3xl bg-white/[0.03] p-6 flex flex-col justify-between"
                  style={{ border: `1px solid ${PREMIUM_HAIRLINE}` }}
                >
                  <div>
                    <span className="font-hud text-xs font-bold uppercase text-white/60">
                      Monthly
                    </span>
                    {isTrialEligible ? (
                      <>
                        <div className="mt-2 text-3xl font-hud font-extrabold text-white">
                          7 Days Free
                        </div>
                        <p className="mt-1.5 text-xs text-white/70 leading-relaxed">
                          Then ₹{monthlyPriceRaw}/month starting {trialEndDateText}
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="mt-2 text-3xl font-hud font-bold text-white">
                          {monthlyFormatted}
                          <span className="text-xs font-mono font-normal text-white/40">
                            {' '}/ mo
                          </span>
                        </div>
                        <p className="mt-2 text-xs text-white/50 leading-relaxed">
                          Billed monthly. Cancel anytime.
                        </p>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => startCheckout('monthly')}
                    disabled={isProcessing || !PAYMENTS_ENABLED}
                    className="mt-5 w-full py-2.5 rounded-xl text-xs font-hud font-bold uppercase tracking-wider bg-white/10 hover:bg-white/15 text-white transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {isProcessing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <>
                        <ProCrown size={14} variant="mono" />
                        <span>{isTrialEligible ? 'TRY FREE FOR 7 DAYS' : 'SUBSCRIBE MONTHLY'}</span>
                      </>
                    )}
                  </button>

                  {isTrialEligible && (
                    <ul className="mt-4 rounded-2xl bg-white/[0.03] border border-white/[0.08] p-3 space-y-1.5 text-[11px] text-white/70 leading-snug">
                      <li><strong className="text-[#E6C15A]">Today:</strong> Unlock all Pro features for ₹0 (₹5 Razorpay check is auto-refunded)</li>
                      <li><strong className="text-white">Anytime before {trialEndDateText}:</strong> Cancel anytime inside Settings and pay nothing</li>
                      <li><strong className="text-white">On {trialEndDateText}:</strong> Your plan starts automatically</li>
                    </ul>
                  )}
                </div>

                {/* Yearly Plan (Highlighted) */}
                <div
                  className="rounded-3xl bg-white/[0.04] p-6 flex flex-col justify-between relative overflow-hidden"
                  style={{
                    border: '1px solid rgba(230, 193, 90, 0.4)',
                    boxShadow: '0 0 25px rgba(230, 193, 90, 0.08)',
                  }}
                >
                  {/* Real Computed Saving Tag */}
                  {savingPercentage > 0 && (
                    <div className="absolute top-4 right-4 rounded-full bg-[#E6C15A]/15 border border-[#E6C15A]/30 px-2.5 py-0.5 text-[9px] font-mono font-bold text-[#E6C15A]">
                      Save {savingPercentage}%
                    </div>
                  )}

                  <div>
                    <span className="font-hud text-xs font-bold uppercase text-[#E6C15A]">
                      Yearly
                    </span>
                    {isTrialEligible ? (
                      <>
                        <div className="mt-2 text-3xl font-hud font-extrabold text-white">
                          7 Days Free
                        </div>
                        <p className="mt-1.5 text-xs text-white/70 leading-relaxed">
                          Then ₹{yearlyPriceRaw}/year (just ₹{yearlyMonthlyEquiv}/mo) starting {trialEndDateText}
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="mt-2 text-3xl font-hud font-bold text-white">
                          {yearlyFormatted}
                          <span className="text-xs font-mono font-normal text-white/40">
                            {' '}/ yr
                          </span>
                        </div>
                        <p className="mt-2 text-xs text-white/50 leading-relaxed">
                          Billed annually. Best value.
                        </p>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => startCheckout('yearly')}
                    disabled={isProcessing || !PAYMENTS_ENABLED}
                    className="mt-5 w-full py-3 rounded-xl text-xs font-hud font-bold uppercase tracking-wider text-[#1A1405] transition-all cursor-pointer hover:opacity-95 active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-md"
                    style={{ background: PREMIUM_GOLD_GRADIENT }}
                  >
                    {isProcessing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : isTrialEligible ? (
                      <>
                        <ProCrown size={14} variant="mono" />
                        <span>TRY FREE FOR 7 DAYS</span>
                      </>
                    ) : (
                      <>
                        <ProCrown size={14} variant="mono" />
                        <span>SUBSCRIBE YEARLY</span>
                      </>
                    )}
                  </button>

                  {isTrialEligible && (
                    <ul className="mt-4 rounded-2xl bg-white/[0.03] border border-[#E6C15A]/20 p-3 space-y-1.5 text-[11px] text-white/70 leading-snug">
                      <li><strong className="text-[#E6C15A]">Today:</strong> Unlock all Pro features for ₹0 (₹5 Razorpay check is auto-refunded)</li>
                      <li><strong className="text-white">Anytime before {trialEndDateText}:</strong> Cancel anytime inside Settings and pay nothing</li>
                      <li><strong className="text-white">On {trialEndDateText}:</strong> Your plan starts automatically</li>
                    </ul>
                  )}
                </div>
              </div>

              {/* Desktop (1024px+): Android-style Segmented Monthly | Yearly Toggle */}
              <div className="hidden lg:flex flex-col items-center gap-6 max-w-lg mx-auto">
                <div className="relative w-full h-14 rounded-2xl bg-white/[0.04] border border-white/10 p-1.5 flex items-center select-none">
                  <div
                    className="absolute top-1.5 bottom-1.5 w-[calc(50%-6px)] rounded-xl transition-transform duration-250 ease-out"
                    style={{
                      background: PREMIUM_GOLD_GRADIENT,
                      transform:
                        selectedPlan === 'yearly'
                          ? 'translateX(calc(100% + 6px))'
                          : 'translateX(0px)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setSelectedPlan('monthly')}
                    className={`relative z-10 flex-1 h-full rounded-xl font-mono text-sm font-bold transition-colors flex items-center justify-center cursor-pointer ${selectedPlan === 'monthly' ? 'text-[#1A1405]' : 'text-white/65 hover:text-white'
                      }`}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedPlan('yearly')}
                    className={`relative z-10 flex-1 h-full rounded-xl font-mono text-sm font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer ${selectedPlan === 'yearly' ? 'text-[#1A1405]' : 'text-white/65 hover:text-white'
                      }`}
                  >
                    <span>Yearly</span>
                    {savingPercentage > 0 && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${selectedPlan === 'yearly'
                            ? 'bg-black/20 text-[#1A1405]'
                            : 'bg-[#E6C15A]/20 text-[#E6C15A]'
                          }`}
                      >
                        Save {savingPercentage}%
                      </span>
                    )}
                  </button>
                </div>

                {isTrialEligible ? (
                  <div className="flex flex-col items-center text-center gap-2">
                    <div className="font-hud text-5xl font-extrabold text-white tracking-tight">
                      7 Days Free
                    </div>
                    <p className="text-sm text-white/75 max-w-md leading-relaxed">
                      {selectedPlan === 'yearly'
                        ? `Then ₹${yearlyPriceRaw}/year (just ₹${yearlyMonthlyEquiv}/mo) starting ${trialEndDateText}`
                        : `Then ₹${monthlyPriceRaw}/month starting ${trialEndDateText}`}
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center text-center gap-2">
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-6xl font-extrabold text-white tracking-tight">
                        {selectedPlan === 'yearly' ? yearlyFormatted : monthlyFormatted}
                      </span>
                      <span className="text-base font-mono text-white/60">
                        {selectedPlan === 'yearly' ? '/ yr' : '/ mo'}
                      </span>
                    </div>
                    <p className="text-sm text-white/60 max-w-md leading-relaxed">
                      {selectedPlan === 'yearly'
                        ? 'Billed annually. Best value.'
                        : 'Billed monthly. Cancel anytime.'}
                    </p>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => startCheckout(selectedPlan)}
                  disabled={isProcessing || !PAYMENTS_ENABLED}
                  className="w-full min-h-[54px] rounded-full text-sm font-hud font-bold uppercase tracking-wider text-[#1A1405] transition-all cursor-pointer hover:opacity-95 active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-xl"
                  style={{ background: PREMIUM_GOLD_GRADIENT }}
                >
                  {isProcessing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : isTrialEligible ? (
                    <>
                      <ProCrown size={16} variant="mono" />
                      <span>TRY FREE FOR 7 DAYS</span>
                    </>
                  ) : selectedPlan === 'yearly' ? (
                    <>
                      <ProCrown size={16} variant="mono" />
                      <span>SUBSCRIBE YEARLY</span>
                    </>
                  ) : (
                    <>
                      <ProCrown size={16} variant="mono" />
                      <span>SUBSCRIBE MONTHLY</span>
                    </>
                  )}
                </button>

                {isTrialEligible && (
                  <div className="w-full rounded-2xl bg-white/[0.03] border border-[#E6C15A]/20 p-4 text-left space-y-2 text-xs text-white/75 leading-relaxed">
                    <div>
                      <span className="font-semibold text-[#E6C15A]">Today:</span>{' '}
                      Unlock all Pro features for ₹0 (₹5 Razorpay check is auto-refunded)
                    </div>
                    <div>
                      <span className="font-semibold text-white">Anytime before {trialEndDateText}:</span>{' '}
                      Cancel anytime inside Settings and pay nothing
                    </div>
                    <div>
                      <span className="font-semibold text-white">On {trialEndDateText}:</span>{' '}
                      Your plan starts automatically
                    </div>
                  </div>
                )}

                <p className="text-xs text-white/40">
                  Billed via Razorpay • Cancel renewal anytime in Settings
                </p>
              </div>

              <RestorePurchaseButton className="mt-6" />
            </div>
          )}
        </section>
      </main>

      {/* Mobile Sticky Bottom Bar (<1024px) */}
      {!isPremium && !premiumLoading && !isPricingVisible && (
        <div className="fixed bottom-0 left-0 right-0 z-50 pt-3 px-4 pb-[max(env(safe-area-inset-bottom,0px)+12px,28px)] bg-[var(--bg)]/95 backdrop-blur-xl border-t border-white/10 lg:hidden shadow-[0_-8px_24px_rgba(0,0,0,0.5)]">
          <button
            type="button"
            onClick={handleScrollToPricing}
            className="w-full py-3.5 rounded-xl font-hud font-bold text-xs uppercase tracking-wider text-[#1A1405] shadow-lg cursor-pointer flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
            style={{ background: PREMIUM_GOLD_GRADIENT }}
          >
            <span>Get Premium</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Desktop Floating Glass Bottom CTA Bar (1024px+, visible after hero scrolls out of view) */}
      {!isPremium && !premiumLoading && !isHeroVisible && !isPricingVisible && (
        <div className="hidden lg:flex fixed bottom-5 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,720px)] rounded-full bg-[#0A0A0B]/85 backdrop-blur-xl border border-white/15 pl-6 pr-2.5 py-2.5 items-center justify-between shadow-[0_20px_50px_rgba(0,0,0,0.8)]">
          <div className="flex items-center gap-2.5">
            <ProCrown size={18} variant="gold" />
            <span className="font-hud text-sm font-bold text-white">
              study.io <span className="text-[#E6C15A]">PRO</span>
            </span>
            <span className="text-xs text-white/50">•</span>
            <span className="text-xs text-white/70 font-mono">
              {selectedPlan === 'yearly' ? `${yearlyFormatted} / yr` : `${monthlyFormatted} / mo`}
            </span>
          </div>
          <button
            type="button"
            onClick={handleScrollToPricing}
            className="px-6 py-2.5 rounded-full font-hud font-extrabold text-xs uppercase tracking-wider text-[#1A1405] shadow-md cursor-pointer flex items-center gap-2 hover:opacity-95 active:scale-[0.98] transition-all"
            style={{ background: PREMIUM_GOLD_GRADIENT }}
          >
            <span>Get Premium</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   ANDROID PRO SHELL WRAPPER
   ═══════════════════════════════════════════════════════════════════════════ */
function AndroidPremiumWrapper() {
  const { isPremium, premiumUntil, trialUsed, loading: premiumLoading } = usePremium();
  const { userRank } = useRankTheme();
  const { plans, isProcessing, startCheckout } = useRazorpayCheckout();

  return (
    <AndroidPremiumView
      isPremium={isPremium}
      premiumUntil={premiumUntil}
      trialUsed={trialUsed}
      loading={premiumLoading}
      plans={plans}
      isProcessing={isProcessing}
      startCheckout={startCheckout}
      userRank={userRank}
    />
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   EXPORTED PREMIUM PAGE (PLATFORM ROUTER)
   ═══════════════════════════════════════════════════════════════════════════ */
export default function PremiumPage() {
  const [isNative, setIsNative] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const search = typeof window !== 'undefined' ? window.location.search : '';
    const hash = typeof window !== 'undefined' ? window.location.hash : '';
    const isNativeCheck =
      isNativeApp() ||
      search.includes('native') ||
      hash.includes('native') ||
      (typeof document !== 'undefined' && document.documentElement.classList.contains('native-android'));
    setIsNative(isNativeCheck);
    setMounted(true);
  }, []);

  if (mounted && isNative) {
    return <AndroidPremiumWrapper />;
  }

  return <WebPremiumView />;
}
