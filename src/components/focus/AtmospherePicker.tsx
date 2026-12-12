import React, { useEffect, useRef, useCallback, useState } from 'react';
import {
  Check,
  Music,
  CloudRain,
  Flame,
  Headphones,
  Radio,
  Volume2,
  VolumeX,
  Loader2,
} from 'lucide-react';
import { useAtmosphere, AtmosphereOption, AtmosphereSoundId } from './useAtmosphere';
import { registerBackButtonHandler } from '@/lib/native-feel';
import { usePremium } from '../../context/PremiumContext';
import { ProCrown } from '../common/ProCrown';

interface AtmospherePickerProps {
  isOpen: boolean;
  onClose: () => void;
  triggerButtonRef?: React.RefObject<HTMLButtonElement | null>;
}

export function AtmospherePicker({
  isOpen,
  onClose,
  triggerButtonRef,
}: AtmospherePickerProps) {
  const { isPremium, openPremiumModal } = usePremium();
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [anchorStyle, setAnchorStyle] = useState<React.CSSProperties>({});

  const {
    ambientSound,
    ambientVolume,
    isLoading: isAmbientLoading,
    loadingSound: ambientLoadingSound,
    selectAtmosphere,
    setVolume,
    preloadAll,
    options,
  } = useAtmosphere();

  // Warm up audio files and position drop-up above trigger button
  useEffect(() => {
    if (!isOpen) return;
    preloadAll();

    const updateAnchor = () => {
      const rect = triggerButtonRef?.current?.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(248, vw - 24);
      if (rect) {
        const left = Math.max(12, Math.min(vw - width - 12, rect.left + rect.width / 2 - width / 2));
        const bottom = Math.max(16, vh - rect.top + 10);
        setAnchorStyle({ left: `${left}px`, bottom: `${bottom}px`, width: `${width}px` });
      } else {
        setAnchorStyle({
          left: '50%',
          bottom: '76px',
          transform: 'translateX(-50%)',
          width: `${width}px`,
        });
      }
    };

    updateAnchor();
    window.addEventListener('resize', updateAnchor);
    return () => window.removeEventListener('resize', updateAnchor);
  }, [isOpen, preloadAll, triggerButtonRef]);

  const handleClose = useCallback(() => {
    onClose();
    triggerButtonRef?.current?.focus();
  }, [onClose, triggerButtonRef]);

  // Android Hardware Back Button dismissal
  useEffect(() => {
    if (!isOpen) return;
    return registerBackButtonHandler(() => {
      handleClose();
      return true;
    });
  }, [isOpen, handleClose]);

  // Keyboard navigation & Escape key listener
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }

      const activeElement = document.activeElement;
      const currentIndex = rowRefs.current.findIndex((el) => el === activeElement);
      if (currentIndex === -1) return;

      const total = options.length;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        rowRefs.current[(currentIndex + 1) % total]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        rowRefs.current[(currentIndex - 1 + total) % total]?.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, handleClose, options.length]);

  if (!isOpen) return null;

  const renderIcon = (id: AtmosphereSoundId, isSelected: boolean) => {
    const iconClass = `w-4 h-4 shrink-0 transition-colors duration-150 ${
      isSelected ? 'text-[#E8C46A]' : 'text-white/55'
    }`;

    switch (id) {
      case 'none':
        return <VolumeX className={iconClass} />;
      case 'rain':
        return <CloudRain className={iconClass} />;
      case 'campfire':
        return <Flame className={iconClass} />;
      case 'calmnoise':
        return <Music className={iconClass} />;
      case 'brownnoise':
        return <Headphones className={iconClass} />;
      case 'pinknoise':
      case 'whitenoise':
        return <Radio className={iconClass} />;
      default:
        return <Music className={iconClass} />;
    }
  };

  return (
    <>
      {/* Transparent outside-click catcher */}
      <div className="fixed inset-0 z-40" onClick={handleClose} />

      {/* Compact Drop-up List */}
      <div
        role="dialog"
        aria-label="Atmosphere soundscapes"
        style={anchorStyle}
        className="fixed z-50 rounded-2xl bg-[#0E0E10] border border-white/[0.1] shadow-2xl p-2 text-white max-h-[min(70dvh,380px)] overflow-y-auto overscroll-contain animate-in fade-in slide-in-from-bottom-2 duration-150 motion-reduce:animate-none"
      >
        <div className="flex flex-col gap-0.5">
          {options.map((opt: AtmosphereOption, index: number) => {
            const isSelected = ambientSound === opt.id;
            const isOptionLoading =
              isAmbientLoading && (ambientLoadingSound === opt.id || (isSelected && !ambientLoadingSound));

            const isLocked = Boolean(opt.isPro && !isPremium);
            return (
              <button
                key={opt.id}
                ref={(el) => {
                  rowRefs.current[index] = el;
                }}
                type="button"
                aria-pressed={isSelected}
                onClick={() => {
                  if (isLocked) {
                    onClose();
                    openPremiumModal();
                    return;
                  }
                  selectAtmosphere(opt.id);
                }}
                className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] ${
                  isSelected
                    ? 'bg-white/[0.08] text-white font-medium'
                    : 'text-white/75 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {renderIcon(opt.id, isSelected)}
                  <span className="text-[13px] font-sans truncate">{opt.label}</span>
                </div>

                {isLocked ? (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[9px] font-hud font-bold tracking-wider uppercase text-amber-300 shrink-0">
                    <ProCrown size={12} variant="gold" />
                    <span>PRO</span>
                  </span>
                ) : isOptionLoading ? (
                  <Loader2 className="w-3.5 h-3.5 text-[#E8C46A] animate-spin shrink-0" />
                ) : isSelected ? (
                  <Check className="w-3.5 h-3.5 text-[#E8C46A] shrink-0" />
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Volume Slider when a sound is active */}
        {ambientSound !== 'none' && (
          <div className="mt-2 pt-2.5 px-2 pb-1 border-t border-white/[0.08] flex items-center gap-2.5">
            <Volume2 className="w-3.5 h-3.5 text-white/55 shrink-0" />
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={ambientVolume}
              onChange={(e) => setVolume(parseFloat(e.target.value))}
              className="flex-1 h-1 bg-white/15 rounded-full appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#E8C46A] [&::-webkit-slider-thumb]:cursor-pointer [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[#E8C46A] [&::-moz-range-thumb]:cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
              aria-label="Atmosphere Volume"
            />
            <span className="font-mono tabular-nums text-[12px] text-white/60 w-9 text-right shrink-0">
              {Math.round(ambientVolume * 100)}%
            </span>
          </div>
        )}
      </div>
    </>
  );
}
