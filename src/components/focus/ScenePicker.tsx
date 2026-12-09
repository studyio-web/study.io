import React, { useEffect, useRef, useCallback, useState, useMemo } from 'react';
import { AVAILABLE_SCENES, FocusScene } from './scenes/registry';
import { Check } from 'lucide-react';
import { ProCrown } from '../common/ProCrown';
import { registerBackButtonHandler } from '@/lib/native-feel';
import { useSeason } from '@/lib/seasonConfig';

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
  isAnimated = true,
  onToggleAnimation,
}: ScenePickerProps) {
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const { active: seasonActive } = useSeason();
  const visibleScenes = useMemo(
    () => (seasonActive ? AVAILABLE_SCENES : AVAILABLE_SCENES.filter((s) => !s.seasonal)),
    [seasonActive]
  );
  const dimSliderRef = useRef<HTMLInputElement | null>(null);
  const dimPercentRef = useRef<HTMLSpanElement | null>(null);
  const dimRafRef = useRef<number | null>(null);
  const pendingDimRef = useRef<number>(dim);
  const [anchorStyle, setAnchorStyle] = useState<React.CSSProperties>({});

  // Sync dim slider & compute drop-up anchor above trigger button
  useEffect(() => {
    if (!isOpen) return;
    pendingDimRef.current = dim;
    if (dimSliderRef.current) dimSliderRef.current.value = String(dim);
    if (dimPercentRef.current) dimPercentRef.current.textContent = `${dim}%`;

    const updateAnchor = () => {
      const rect = triggerButtonRef?.current?.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(264, vw - 24);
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
  }, [isOpen, dim, triggerButtonRef]);

  useEffect(() => {
    return () => {
      if (dimRafRef.current !== null) cancelAnimationFrame(dimRafRef.current);
    };
  }, []);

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

  // Keyboard navigation & Escape key listener (stopPropagation prevents FocusModeModal arrow-key scene switching)
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.stopPropagation();
      }
      const activeElement = document.activeElement;
      const currentIndex = rowRefs.current.findIndex((el) => el === activeElement);
      if (currentIndex === -1) return;

      const total = visibleScenes.length;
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
  }, [isOpen, handleClose, visibleScenes.length]);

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

  return (
    <>
      {/* Transparent outside-click catcher */}
      <div className="fixed inset-0 z-40" onClick={handleClose} />

      {/* Compact Drop-up List */}
      <div
        role="dialog"
        aria-label="Focus scenes"
        style={anchorStyle}
        className="fixed z-50 rounded-2xl bg-[#0E0E10] border border-white/[0.1] shadow-2xl p-2 text-white max-h-[min(70dvh,420px)] overflow-y-auto overscroll-contain animate-in fade-in slide-in-from-bottom-2 duration-150 motion-reduce:animate-none"
      >
        <div className="flex flex-col gap-0.5">
          {visibleScenes.map((scene: FocusScene, index: number) => {
            const isSelected = activeSceneId === scene.id;
            const isLocked = scene.premium && !isPremium;

            return (
              <button
                key={scene.id}
                ref={(el) => {
                  rowRefs.current[index] = el;
                }}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectScene(scene.id)}
                className={`w-full min-h-[40px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2.5 text-left transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] ${
                  isSelected
                    ? 'bg-white/[0.08] text-white font-medium'
                    : 'text-white/75 hover:text-white hover:bg-white/[0.04]'
                } ${isLocked ? 'opacity-70' : ''}`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-8 h-5 rounded-md overflow-hidden shrink-0 border border-white/10 bg-black"
                    style={{ background: scene.thumbnail }}
                  >
                    {!scene.seasonal && (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={`/images/scenes/${scene.id}.webp`}
                        alt=""
                        width={32}
                        height={20}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover block"
                      />
                    )}
                  </div>
                  <span className="text-[13px] font-sans truncate">{scene.name}</span>
                  {scene.seasonal && (
                    <span className="text-[9px] font-medium px-1.5 py-0.5 rounded bg-[#123524] text-[#C9A86A] border border-[#C9A86A]/30 shrink-0">
                      Seasonal
                    </span>
                  )}
                  {scene.premium && (
                    <ProCrown size={12} variant="gold" className="shrink-0" />
                  )}
                </div>

                {isSelected && (
                  <Check className="w-3.5 h-3.5 text-[#E8C46A] shrink-0" />
                )}
              </button>
            );
          })}
        </div>

        {/* Background Dim slider */}
        <div className="mt-2 pt-2.5 px-2 pb-1 border-t border-white/[0.08]">
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="focus-bg-dim-slider"
              className="text-[12px] font-sans text-white/70"
            >
              Background Dim
            </label>
            <span
              ref={dimPercentRef}
              className="font-mono tabular-nums text-[12px] text-white/60"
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
            className="w-full h-1 bg-white/15 rounded-full appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#E8C46A] [&::-webkit-slider-thumb]:cursor-pointer [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[#E8C46A] [&::-moz-range-thumb]:cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
            aria-label="Background Dim"
          />
        </div>

        {/* Background Animation toggle */}
        {onToggleAnimation && (
          <div className="mt-1.5 pt-2 px-2 pb-1 border-t border-white/[0.08] flex items-center justify-between">
            <span className="text-[12px] font-sans text-white/70">Animation</span>
            <button
              type="button"
              role="switch"
              aria-checked={isAnimated}
              onClick={onToggleAnimation}
              className={`relative inline-flex h-[24px] w-[42px] shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] ${
                isAnimated ? 'bg-[#E8C46A]' : 'bg-white/[0.14]'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-[18px] w-[18px] rounded-full transition-transform duration-150 ${
                  isAnimated ? 'translate-x-[21px] bg-[#0A0A0B]' : 'translate-x-[3px] bg-white'
                }`}
              />
            </button>
          </div>
        )}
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
      <span className="text-[#E8C46A] font-medium">
        Previewing (<span className="font-mono tabular-nums">{secondsLeft}s</span>)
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
