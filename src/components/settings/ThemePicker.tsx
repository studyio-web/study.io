'use client';

import React, { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import { useTheme, ThemeOption } from '../../context/ThemeContext';
import { usePremium } from '../../context/PremiumContext';
import { Check, Palette, RotateCcw, Lock, ChevronRight } from 'lucide-react';
import { ProCrown } from '../common/ProCrown';
import { hapticTick } from '@/lib/haptics';
import { registerBackButtonHandler } from '@/lib/native-feel';

export function ThemePicker() {
  const { theme, setTheme, themes, isMounted } = useTheme();
  const { isPremium, openPremiumModal } = usePremium();
  const [isFreeExpanded, setIsFreeExpanded] = useState(false);
  const [isPremiumExpanded, setIsPremiumExpanded] = useState(false);

  const freeCardRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const premiumCardRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const premiumSectionRef = useRef<HTMLElement | null>(null);

  // Open Premium Themes automatically when routed from Pro Welcome CTA
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const expandAndScroll = () => {
      setIsPremiumExpanded(true);
      setTimeout(() => {
        premiumSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
    };

    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('picker') === 'themes') {
        expandAndScroll();
        const url = new URL(window.location.href);
        url.searchParams.delete('picker');
        window.history.replaceState(window.history.state, '', url.toString());
      }
    } catch {}

    window.addEventListener('studyio:open-premium-themes', expandAndScroll);
    return () => window.removeEventListener('studyio:open-premium-themes', expandAndScroll);
  }, []);

  const currentTheme = useMemo(() => {
    return themes.find((t) => t.id === theme) || themes[0];
  }, [themes, theme]);

  // Split into free themes and premium themes
  const freeThemes = useMemo(() => themes.filter((t) => !t.isPremium), [themes]);
  const premiumThemes = useMemo(() => themes.filter((t) => t.isPremium), [themes]);

  const isFreeThemeActive = useMemo(() => {
    return freeThemes.some((t) => t.id === theme);
  }, [freeThemes, theme]);

  const isPremiumThemeActive = useMemo(() => {
    return premiumThemes.some((t) => t.id === theme);
  }, [premiumThemes, theme]);

  // Hardware Android back button collapses any open theme section before leaving settings
  useEffect(() => {
    if (!isFreeExpanded && !isPremiumExpanded) return;
    return registerBackButtonHandler(() => {
      setIsFreeExpanded(false);
      setIsPremiumExpanded(false);
      return true;
    });
  }, [isFreeExpanded, isPremiumExpanded]);

  const toggleSection = (section: 'free' | 'premium') => {
    hapticTick();
    if (section === 'free') {
      setIsFreeExpanded((prev) => !prev);
    } else {
      setIsPremiumExpanded((prev) => !prev);
    }
  };

  // Arrow key navigation between responsive theme cards within a section
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent, index: number, section: 'free' | 'premium') => {
      const list = section === 'free' ? freeThemes : premiumThemes;
      const refs = section === 'free' ? freeCardRefs : premiumCardRefs;
      let targetIndex = index;
      const total = list.length;

      let cols = 3;
      if (refs.current[0] && refs.current[1]) {
        const firstTop = refs.current[0].offsetTop;
        const count = refs.current.filter((c) => c && Math.abs(c.offsetTop - firstTop) < 5).length;
        if (count > 0) cols = count;
      }

      switch (e.key) {
        case 'ArrowRight':
          e.preventDefault();
          targetIndex = (index + 1) % total;
          break;
        case 'ArrowLeft':
          e.preventDefault();
          targetIndex = (index - 1 + total) % total;
          break;
        case 'ArrowDown':
          e.preventDefault();
          targetIndex = (index + cols) % total;
          break;
        case 'ArrowUp':
          e.preventDefault();
          targetIndex = (index - cols + total) % total;
          break;
        case 'Home':
          e.preventDefault();
          targetIndex = 0;
          break;
        case 'End':
          e.preventDefault();
          targetIndex = total - 1;
          break;
        default:
          return;
      }

      if (targetIndex !== index) {
        const nextBtn = refs.current[targetIndex];
        if (nextBtn) {
          nextBtn.focus();
          const targetTheme = list[targetIndex];
          if (targetTheme.isPremium && !isPremium) {
            openPremiumModal();
          } else {
            setTheme(targetTheme.id);
          }
        }
      }
    },
    [freeThemes, premiumThemes, setTheme, isPremium, openPremiumModal]
  );

  const renderThemeCard = (t: ThemeOption, section: 'free' | 'premium') => {
    const list = section === 'free' ? freeThemes : premiumThemes;
    const refs = section === 'free' ? freeCardRefs : premiumCardRefs;
    const index = list.findIndex((item) => item.id === t.id);
    const isSelected = isMounted && theme === t.id;
    const isRank = t.id === 'rank';
    const [bgCol, surfaceCol, accentCol] = t.previewColors;

    return (
      <button
        key={t.id}
        ref={(el) => {
          refs.current[index] = el;
        }}
        type="button"
        role="radio"
        aria-checked={isSelected}
        aria-pressed={isSelected}
        tabIndex={isSelected || (!isMounted && index === 0) ? 0 : -1}
        title={`${t.name}: ${t.description}${t.isPremium ? ' (Premium)' : ''}`}
        onClick={() => {
          hapticTick();
          if (t.isPremium && !isPremium) {
            openPremiumModal();
            return;
          }
          setTheme(t.id);
        }}
        onKeyDown={(e) => handleKeyDown(e, index, section)}
        className={`relative rounded-[14px] p-3 text-left transition-all duration-200 cursor-pointer h-full flex flex-col justify-between overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] active:scale-[0.98] ${
          isSelected
            ? 'border-2 border-[var(--accent)] shadow-[0_0_16px_var(--glow)] bg-[var(--surface-2)]'
            : 'border border-[var(--border)] hover:border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-2)]'
        }`}
        style={{ borderRadius: '14px' }}
      >
        {/* Selected Check Badge */}
        {isSelected && (
          <div
            className="absolute top-2.5 right-2.5 w-5 h-5 rounded-full flex items-center justify-center shadow-md z-20 animate-in zoom-in-75 duration-150"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--accent-contrast)',
            }}
            aria-hidden="true"
          >
            <Check className="w-3 h-3 stroke-[3]" />
          </div>
        )}

        {/* Mini Preview Box */}
        <div
          className="w-full h-16 rounded-[10px] p-2 relative overflow-hidden flex flex-col justify-between mb-2.5 border flex-shrink-0"
          style={{
            backgroundColor: bgCol,
            borderColor: t.isLight ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.08)',
          }}
          aria-hidden="true"
        >
          {/* Surface Bar */}
          <div
            className="w-full h-4 rounded-[6px] px-1.5 flex items-center gap-1.5 border"
            style={{
              backgroundColor: surfaceCol,
              borderColor: t.isLight ? 'rgba(0, 0, 0, 0.06)' : 'rgba(255, 255, 255, 0.06)',
            }}
          >
            {isRank ? (
              <div
                className="w-full h-1.5 rounded-full"
                style={{
                  background:
                    'linear-gradient(90deg, #C98A4B 0%, #A8B4C2 16%, #D4A017 32%, #CBD5E1 48%, #6FA8DC 64%, #B24FE8 80%, #E11D48 100%)',
                }}
              />
            ) : (
              <>
                <div
                  className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                  style={{ backgroundColor: accentCol }}
                />
                <div
                  className="h-1.5 rounded-full flex-1 max-w-[42px]"
                  style={{ backgroundColor: accentCol }}
                />
              </>
            )}
          </div>

          {/* Accent Highlight Bar */}
          <div
            className="h-1.5 rounded-full"
            style={{
              width: isRank ? '75%' : '45%',
              background: isRank
                ? 'linear-gradient(90deg, #C98A4B, #D4A017, #CBD5E1, #B24FE8)'
                : accentCol,
            }}
          />
        </div>

        {/* Theme Name, Premium tag, & Description */}
        <div className="w-full min-w-0 flex-1 flex flex-col justify-start">
          <div className="flex items-center justify-between gap-1.5">
            <div className="font-hud font-semibold text-[14px] leading-tight text-[var(--text)] tracking-wide truncate">
              {t.name}
            </div>
            {t.isPremium && (
              <div className="flex items-center gap-1 shrink-0">
                {!isPremium && <Lock className="w-3 h-3 text-amber-400" />}
                <span className="text-[9px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  PRO
                </span>
              </div>
            )}
          </div>
          <div className="text-[12px] leading-snug text-[var(--text-dim)] font-sans mt-1">
            {t.description}
          </div>
        </div>
      </button>
    );
  };

  return (
    <div className="w-full border-t border-white/[0.08] divide-y divide-white/[0.08]">
      {/* ─── ROW 1: FREE THEMES ───────────────────────────── */}
      <section aria-labelledby="free-themes-heading" className="w-full">
        <div
          onClick={() => toggleSection('free')}
          className="py-4 min-h-[56px] flex items-center justify-between gap-4 cursor-pointer select-none group hover:bg-white/[0.02] transition-colors duration-150 motion-reduce:transition-none"
        >
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <Palette className="w-[18px] h-[18px] stroke-[1.75] text-white/65 shrink-0 mt-0.5 sm:mt-0" />
            <div className="min-w-0">
              <h3
                id="free-themes-heading"
                className="text-[16px] font-medium text-white font-sans tracking-normal"
              >
                Free themes
              </h3>
              <p className="text-[14px] text-white/65 mt-0.5 font-sans leading-snug">
                {isFreeExpanded
                  ? 'Select a standard palette.'
                  : `${freeThemes.length} standard palettes included.`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleSection('free');
            }}
            className="min-h-[44px] inline-flex items-center gap-1.5 text-[14px] font-medium font-sans text-white/70 group-hover:text-white transition-colors duration-150 motion-reduce:transition-none cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] rounded-lg px-1.5"
            aria-expanded={isFreeExpanded}
            title={isFreeExpanded ? 'Hide free themes' : 'Browse free themes'}
          >
            <span>{isFreeExpanded ? 'Hide' : isFreeThemeActive ? currentTheme.name : 'Change'}</span>
            <ChevronRight
              className={`w-4 h-4 text-white/50 transition-transform duration-150 ${isFreeExpanded ? 'rotate-90' : ''}`}
            />
          </button>
        </div>

        {/* Expanded Themes Grid */}
        {isFreeExpanded && (
          <div className="space-y-4 pb-5 pt-3 border-t border-white/[0.06] animate-in fade-in duration-150 motion-reduce:animate-none">
            <div className="flex items-center justify-between gap-2 pb-0.5">
              <span className="text-[13px] text-white/55 font-sans">
                <span className="font-mono tabular-nums">{freeThemes.length}</span> free palettes included
              </span>
              <button
                type="button"
                onClick={() => {
                  hapticTick();
                  setTheme('rank');
                }}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-lg border border-white/[0.1] bg-transparent hover:bg-white/[0.05] text-[13px] font-sans font-medium text-white/70 hover:text-white transition-colors cursor-pointer shrink-0"
                title="Reset theme to Rank colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset to default</span>
              </button>
            </div>

            <div
              role="radiogroup"
              aria-label="Free Themes"
              className="grid gap-3"
              style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}
            >
              {freeThemes.map((t) => renderThemeCard(t, 'free'))}
            </div>
          </div>
        )}
      </section>

      {/* ─── ROW 2: PREMIUM THEMES ────────────────────────── */}
      <section ref={premiumSectionRef} aria-labelledby="premium-themes-heading" className="w-full">
        <div
          onClick={() => toggleSection('premium')}
          className="py-4 min-h-[56px] flex items-center justify-between gap-4 cursor-pointer select-none group hover:bg-white/[0.02] transition-colors duration-150 motion-reduce:transition-none"
        >
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div className="w-[18px] h-[18px] flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
              <ProCrown size={17} variant="gold" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3
                  id="premium-themes-heading"
                  className="text-[16px] font-medium text-white font-sans tracking-normal"
                >
                  Premium themes
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[12px] font-medium font-sans bg-[#E8C46A]/10 text-[#E8C46A] border border-[#E8C46A]/30 shrink-0">
                  Pro
                </span>
              </div>
              <p className="text-[14px] text-white/65 mt-0.5 font-sans leading-snug">
                {isPremiumExpanded
                  ? isPremium
                    ? 'Unlocked with study.io Pro.'
                    : 'Exclusive palettes — tap any theme to preview.'
                  : `${premiumThemes.length} exclusive palettes with custom glows.`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleSection('premium');
            }}
            className="min-h-[44px] inline-flex items-center gap-1.5 text-[14px] font-medium font-sans text-[#E8C46A] group-hover:brightness-110 transition-colors duration-150 motion-reduce:transition-none cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] rounded-lg px-1.5"
            aria-expanded={isPremiumExpanded}
            title={isPremiumExpanded ? 'Hide premium themes' : 'Browse premium themes'}
          >
            <span>
              {isPremiumExpanded ? 'Hide' : isPremiumThemeActive ? currentTheme.name : isPremium ? 'Change' : 'Browse'}
            </span>
            <ChevronRight
              className={`w-4 h-4 text-[#E8C46A]/75 transition-transform duration-150 ${isPremiumExpanded ? 'rotate-90' : ''}`}
            />
          </button>
        </div>

        {/* Expanded Themes Grid */}
        {isPremiumExpanded && (
          <div className="space-y-4 pb-5 pt-3 border-t border-white/[0.06] animate-in fade-in duration-150 motion-reduce:animate-none">
            <div className="flex items-center justify-between gap-2 pb-0.5">
              <span className="text-[13px] text-white/55 font-sans">
                <span className="font-mono tabular-nums">{premiumThemes.length}</span> exclusive palettes
              </span>
              {!isPremium && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    hapticTick();
                    openPremiumModal();
                  }}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 rounded-lg border border-[#E8C46A]/55 bg-white/[0.04] hover:bg-[#E8C46A]/10 text-[13px] font-sans font-medium text-[#E8C46A] transition-colors cursor-pointer shrink-0"
                >
                  <ProCrown size={14} variant="gold" />
                  <span>Upgrade</span>
                </button>
              )}
            </div>

            <div
              role="radiogroup"
              aria-label="Premium Themes"
              className="grid gap-3"
              style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}
            >
              {premiumThemes.map((t) => renderThemeCard(t, 'premium'))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
