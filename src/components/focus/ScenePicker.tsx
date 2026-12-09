import React, { useEffect, useRef, useCallback, useState } from 'react';
import { AVAILABLE_SCENES, FocusScene } from './scenes/registry';
import {
  Check,
  X,
  Sparkles,
  Music,
  CloudRain,
  Flame,
  Headphones,
  Radio,
  VolumeX,
} from 'lucide-react';
import { ProCrown } from '../common/ProCrown';
import { useAtmosphere, AtmosphereOption, AtmosphereSoundId } from './useAtmosphere';
import { registerBackButtonHandler } from '@/lib/native-feel';

interface ScenePickerProps {
  isOpen: boolean;
  onClose: () => void;
  activeSceneId: string;
  onSelectScene: (id: string) => void;
  dim: number;
  onDimChange: (newDim: number) => void;
  isPremium: boolean;
  triggerButtonRef?: React.RefObject<HTMLButtonElement | null>;
  initialTab?: 'scenes' | 'atmosphere';
  isAnimated?: boolean;
  onToggleAnimation?: () => void;
}

export function ScenePicker({
  isOpen,
  onClose,
  activeSceneId,
  onSelectScene,
  dim,
  onDimChange,
  isPremium,
  triggerButtonRef,
  initialTab = 'scenes',
  isAnimated = true,
  onToggleAnimation,
}: ScenePickerProps) {
  const [activeTab, setActiveTab] = useState<'scenes' | 'atmosphere'>(initialTab);
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const dimSliderRef = useRef<HTMLInputElement | null>(null);
  const dimPercentRef = useRef<HTMLSpanElement | null>(null);
  const dimRafRef = useRef<number | null>(null);
  const pendingDimRef = useRef<number>(dim);

  const {
    ambientSound,
    ambientVolume,
    selectAtmosphere,
    setVolume: setAtmosphereVolume,
    preloadAll,
    options: atmosphereOptions,
  } = useAtmosphere();

  // Reset tab, sync dim slider DOM value, and warm up atmosphere sounds when reopened
  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      preloadAll();
      pendingDimRef.current = dim;
      if (dimSliderRef.current) dimSliderRef.current.value = String(dim);
      if (dimPercentRef.current) dimPercentRef.current.textContent = `${dim}%`;
    }
  }, [isOpen, initialTab, preloadAll, dim]);

  // Cancel pending rAF on unmount
  useEffect(() => {
    return () => {
      if (dimRafRef.current !== null) cancelAnimationFrame(dimRafRef.current);
    };
  }, []);

  // Return focus to trigger button when picker closes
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

      const total = activeTab === 'scenes' ? AVAILABLE_SCENES.length : atmosphereOptions.length;
      let nextIndex = -1;

      switch (e.key) {
        case 'ArrowRight':
          e.preventDefault();
          nextIndex = (currentIndex + 1) % total;
          break;
        case 'ArrowLeft':
          e.preventDefault();
          nextIndex = (currentIndex - 1 + total) % total;
          break;
        case 'ArrowDown':
          e.preventDefault();
          nextIndex = currentIndex + 2 < total ? currentIndex + 2 : currentIndex;
          break;
        case 'ArrowUp':
          e.preventDefault();
          nextIndex = currentIndex - 2 >= 0 ? currentIndex - 2 : currentIndex;
          break;
        default:
          break;
      }

      if (nextIndex !== -1 && cardRefs.current[nextIndex]) {
        cardRefs.current[nextIndex]?.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleClose, activeTab, atmosphereOptions.length]);

  const handleDimInput = useCallback((e: React.FormEvent<HTMLInputElement>) => {
    const val = parseInt(e.currentTarget.value, 10);
    pendingDimRef.current = val;
    if (dimRafRef.current !== null) return;
    dimRafRef.current = requestAnimationFrame(() => {
      dimRafRef.current = null;
      const v = pendingDimRef.current;
      document.documentElement.style.setProperty('--focus-scene-dim', String(v / 100));
      if (dimPercentRef.current) {
        dimPercentRef.current.textContent = `${v}%`;
      }
    });
  }, []);

  const commitDim = useCallback(() => {
    const v = pendingDimRef.current;
    document.documentElement.style.setProperty('--focus-scene-dim', String(v / 100));
    if (v !== dim) {
      onDimChange(v);
    }
  }, [dim, onDimChange]);

  if (!isOpen) return null;

  const renderAtmosphereIcon = (id: AtmosphereSoundId, isSelected: boolean) => {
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
          aria-label="Focus scenes and atmosphere"
          className="pointer-events-auto relative w-full sm:max-w-[560px] max-h-[85dvh] sm:max-h-[min(88dvh,580px)] flex flex-col rounded-t-[24px] sm:rounded-[20px] bg-[#0E0E10] border border-white/[0.08] text-white overflow-hidden p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 animate-in fade-in slide-in-from-bottom-3 sm:slide-in-from-bottom-0 duration-150 motion-reduce:animate-none"
        >
          {/* Header: Plain two-option text switch + Quiet Close X */}
          <div className="shrink-0 flex items-center justify-between border-b border-white/[0.08] pb-3 mb-5">
            <div className="flex items-center gap-6" role="tablist" aria-label="Focus options">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'scenes'}
                onClick={() => setActiveTab('scenes')}
                className={`min-h-[44px] text-[15px] font-sans font-medium tracking-normal transition-colors duration-150 motion-reduce:transition-none cursor-pointer border-b-2 -mb-[13px] pb-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] rounded-t ${
                  activeTab === 'scenes'
                    ? 'text-[#E8C46A] border-[#E8C46A]'
                    : 'text-white/60 hover:text-white border-transparent'
                }`}
              >
                Scenes
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'atmosphere'}
                onClick={() => setActiveTab('atmosphere')}
                className={`min-h-[44px] inline-flex items-center gap-2 text-[15px] font-sans font-medium tracking-normal transition-colors duration-150 motion-reduce:transition-none cursor-pointer border-b-2 -mb-[13px] pb-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] rounded-t ${
                  activeTab === 'atmosphere'
                    ? 'text-[#E8C46A] border-[#E8C46A]'
                    : 'text-white/60 hover:text-white border-transparent'
                }`}
              >
                <span>Atmosphere</span>
                {ambientSound !== 'none' && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#E8C46A]" aria-hidden="true" />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={handleClose}
              className="min-w-[44px] min-h-[44px] -mr-2 rounded-full text-white/55 hover:text-white hover:bg-white/[0.06] transition-colors duration-150 motion-reduce:transition-none flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
              aria-label="Close panel"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {activeTab === 'scenes' ? (
            <div className="flex-1 overflow-y-auto space-y-5 overscroll-contain pr-0.5">
              {/* Static Pre-Rendered Thumbnail Grid: 2 cols mobile, 3 cols desktop */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                {AVAILABLE_SCENES.map((scene: FocusScene, index: number) => {
                  const isSelected = activeSceneId === scene.id;
                  const isLocked = scene.premium && !isPremium;

                  return (
                    <button
                      key={scene.id}
                      ref={(el) => {
                        cardRefs.current[index] = el;
                      }}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => onSelectScene(scene.id)}
                      className="group flex flex-col text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] rounded-[12px]"
                    >
                      <div
                        className={`relative w-full aspect-video rounded-[12px] overflow-hidden bg-black transition-opacity duration-150 motion-reduce:transition-none ${
                          isSelected
                            ? 'ring-[1.5px] ring-[#E8C46A]'
                            : 'ring-1 ring-white/[0.08] group-hover:ring-white/25'
                        } ${isLocked ? 'opacity-70' : 'opacity-100'}`}
                        style={{ background: scene.thumbnail }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/images/scenes/${scene.id}.webp`}
                          alt={scene.name}
                          width={320}
                          height={180}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover block"
                        />

                        {isSelected && (
                          <div className="absolute top-2 right-2 w-5 h-5 rounded-full bg-[#E8C46A] text-[#0A0A0B] flex items-center justify-center">
                            <Check className="w-3 h-3 stroke-[3]" />
                          </div>
                        )}
                      </div>

                      <div className="mt-2 flex items-center gap-1.5 min-w-0">
                        <span className="text-[14px] font-sans font-medium text-white truncate tracking-normal">
                          {scene.name}
                        </span>
                        {scene.premium && (
                          <ProCrown size={14} variant="gold" className="shrink-0" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Background Dim slider (CSS var throttled via rAF, no panel re-render) */}
              <div className="pt-4 border-t border-white/[0.08]">
                <div className="flex items-center justify-between mb-2.5">
                  <label
                    htmlFor="focus-bg-dim-slider"
                    className="text-[14px] font-sans font-medium text-white/85 tracking-normal"
                  >
                    Background Dim
                  </label>
                  <span
                    ref={dimPercentRef}
                    className="font-mono tabular-nums text-[13px] font-medium text-white/65"
                  >
                    {dim}%
                  </span>
                </div>
                <input
                  id="focus-bg-dim-slider"
                  ref={dimSliderRef}
                  type="range"
                  min="0"
                  max="60"
                  step="1"
                  defaultValue={dim}
                  onInput={handleDimInput}
                  onPointerUp={commitDim}
                  onKeyUp={commitDim}
                  onBlur={commitDim}
                  className="w-full h-1 bg-white/15 rounded-full appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#E8C46A] [&::-webkit-slider-thumb]:cursor-pointer [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[#E8C46A] [&::-moz-range-thumb]:cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                  aria-label="Background Dim"
                />
              </div>

              {/* Background Animation Toggle */}
              {onToggleAnimation && (
                <div className="flex items-center justify-between pt-4 border-t border-white/[0.08]">
                  <span className="text-[14px] font-sans font-medium text-white/85 tracking-normal">
                    Background Animation
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isAnimated}
                    onClick={onToggleAnimation}
                    className={`relative inline-flex h-[30px] w-[52px] shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] ${
                      isAnimated ? 'bg-[#E8C46A]' : 'bg-white/[0.14]'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-[22px] w-[22px] rounded-full transition-transform duration-150 motion-reduce:transition-none ${
                        isAnimated ? 'translate-x-[26px] bg-[#0A0A0B]' : 'translate-x-[4px] bg-white'
                      }`}
                    />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto overscroll-contain pr-0.5">
              {/* Plain hairline-separated list, volume slider only for active sound */}
              <div className="border-t border-white/[0.08] divide-y divide-white/[0.08]">
                {atmosphereOptions.map((opt: AtmosphereOption, index: number) => {
                  const isSelected = ambientSound === opt.id;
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
                          {renderAtmosphereIcon(opt.id, isSelected)}
                          <span
                            className={`text-[15px] font-sans tracking-normal truncate ${
                              isSelected ? 'text-[#E8C46A] font-medium' : 'text-white/90 font-normal'
                            }`}
                          >
                            {opt.label}
                          </span>
                        </div>

                        {isSelected && (
                          <Check className="w-4 h-4 text-[#E8C46A] shrink-0" />
                        )}
                      </button>

                      {showVolume && (
                        <div className="pb-3 pt-1 px-1 pl-8 flex items-center gap-3">
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.01"
                            value={ambientVolume}
                            onChange={(e) => setAtmosphereVolume(parseFloat(e.target.value))}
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
          )}
        </div>
      </div>
    </>
  );
}

export function ScenePreviewPill({
  secondsLeft,
  onUnlockClick,
}: {
  secondsLeft: number;
  onUnlockClick: () => void;
}) {
  return (
    <div className="fixed top-8 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2 rounded-full bg-[#0E0E10] border border-[#E8C46A]/40 text-[13px] text-white/85 animate-in fade-in duration-150 motion-reduce:animate-none">
      <span className="flex items-center gap-1.5 text-[#E8C46A] font-medium">
        <Sparkles className="w-3.5 h-3.5" />
        <span>Previewing (<span className="font-mono tabular-nums">{secondsLeft}s</span>)</span>
      </span>
      <span className="text-white/30">·</span>
      <button
        type="button"
        onClick={onUnlockClick}
        className="text-[#E8C46A] hover:underline underline-offset-2 font-medium cursor-pointer"
      >
        Unlock with Premium
      </button>
    </div>
  );
}
