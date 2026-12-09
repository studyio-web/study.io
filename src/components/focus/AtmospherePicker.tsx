import React, { useEffect, useRef, useCallback } from 'react';
import {
  Check,
  X,
  Music,
  CloudRain,
  Flame,
  Headphones,
  Radio,
  VolumeX,
  Loader2,
} from 'lucide-react';
import { useAtmosphere, AtmosphereOption, AtmosphereSoundId } from './useAtmosphere';
import { registerBackButtonHandler } from '@/lib/native-feel';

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
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);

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

  // Warm up audio files when opened
  useEffect(() => {
    if (isOpen) {
      preloadAll();
    }
  }, [isOpen, preloadAll]);

  // Return focus to trigger button when closed
  const handleClose = useCallback(() => {
    onClose();
    if (triggerButtonRef?.current) {
      triggerButtonRef.current.focus();
    }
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
      const currentIndex = cardRefs.current.findIndex((el) => el === activeElement);
      if (currentIndex === -1) return;

      const total = options.length;
      let nextIndex = -1;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        nextIndex = (currentIndex + 1) % total;
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        nextIndex = (currentIndex - 1 + total) % total;
      }

      if (nextIndex !== -1 && cardRefs.current[nextIndex]) {
        cardRefs.current[nextIndex]?.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleClose, options.length]);

  if (!isOpen) return null;

  const renderIcon = (id: AtmosphereSoundId, isSelected: boolean) => {
    const iconClass = `w-[18px] h-[18px] stroke-[1.75] shrink-0 transition-colors duration-150 motion-reduce:transition-none ${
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
      {/* Plain dimmed scrim without blur */}
      <div
        className="fixed inset-0 z-50 bg-black/60 pointer-events-auto transition-opacity duration-150 motion-reduce:transition-none"
        onClick={handleClose}
      />

      {/* Panel: bottom sheet on phones, centered max-560px on desktop */}
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5 pointer-events-none">
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Atmosphere soundscapes"
          className="pointer-events-auto relative w-full sm:max-w-[560px] max-h-[85dvh] sm:max-h-[min(88dvh,560px)] flex flex-col rounded-t-[24px] sm:rounded-[20px] bg-[#0E0E10] border border-white/[0.08] text-white overflow-hidden p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 animate-in fade-in slide-in-from-bottom-3 sm:slide-in-from-bottom-0 duration-150 motion-reduce:animate-none"
        >
          {/* Header */}
          <div className="shrink-0 flex items-center justify-between pb-3 mb-4 border-b border-white/[0.08]">
            <h3 className="text-[15px] font-sans font-medium text-[#E8C46A] tracking-normal">
              Atmosphere
            </h3>
            <button
              type="button"
              onClick={handleClose}
              className="min-w-[44px] min-h-[44px] -mr-2 rounded-full text-white/55 hover:text-white hover:bg-white/[0.06] transition-colors duration-150 motion-reduce:transition-none flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
              aria-label="Close atmosphere picker"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Hairline-separated sound list */}
          <div className="flex-1 overflow-y-auto overscroll-contain pr-0.5">
            <div className="border-t border-white/[0.08] divide-y divide-white/[0.08]">
              {options.map((opt: AtmosphereOption, index: number) => {
                const isSelected = ambientSound === opt.id;
                const isOptionLoading =
                  isAmbientLoading && (ambientLoadingSound === opt.id || (isSelected && !ambientLoadingSound));
                const showVolume = isSelected && opt.id !== 'none';

                return (
                  <div key={opt.id} className="py-1">
                    <button
                      ref={(el) => {
                        cardRefs.current[index] = el;
                      }}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => selectAtmosphere(opt.id)}
                      className="w-full min-h-[48px] py-2.5 px-1 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-white/[0.03] transition-colors duration-150 motion-reduce:transition-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {renderIcon(opt.id, isSelected)}
                        <span
                          className={`text-[15px] font-sans tracking-normal truncate ${
                            isSelected ? 'text-[#E8C46A] font-medium' : 'text-white/90 font-normal'
                          }`}
                        >
                          {opt.label}
                        </span>
                      </div>

                      {isOptionLoading ? (
                        <Loader2 className="w-4 h-4 text-[#E8C46A] animate-spin shrink-0" />
                      ) : isSelected ? (
                        <Check className="w-4 h-4 text-[#E8C46A] shrink-0" />
                      ) : null}
                    </button>

                    {showVolume && (
                      <div className="pb-3 pt-1 px-1 pl-8 flex items-center gap-3">
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.01"
                          value={ambientVolume}
                          onChange={(e) => setVolume(parseFloat(e.target.value))}
                          className="flex-1 h-1 bg-white/15 rounded-full appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#E8C46A] [&::-webkit-slider-thumb]:cursor-pointer [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[#E8C46A] [&::-moz-range-thumb]:cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                          aria-label={`${opt.label} volume`}
                        />
                        <span className="font-mono tabular-nums text-[13px] text-white/60 w-10 text-right shrink-0">
                          {Math.round(ambientVolume * 100)}%
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
