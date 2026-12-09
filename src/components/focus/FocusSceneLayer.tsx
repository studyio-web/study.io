'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { getSvgScene } from './scenes/svgScenes';

interface FocusSceneLayerProps {
  sceneId: string;
  dim?: number; // 0 to 60 (default 20)
  speedMultiplier?: number;
  isAnimated?: boolean;
  isPaused?: boolean;
}

function resolveSceneKey(id: string): string {
  if (id === 'sea') return 'sakura';
  if (id === 'aurora') return 'campfire';
  if (id === 'rain') return 'neon';
  if (id === 'stars') return 'dusk';
  return id;
}

function renderSceneContent(id: string) {
  const key = resolveSceneKey(id);
  const markup = getSvgScene(key);

  if (markup) {
    return (
      <div
        className="w-full h-full pointer-events-none select-none [&_svg]:w-full [&_svg]:h-full"
        dangerouslySetInnerHTML={{ __html: markup }}
      />
    );
  }

  // Default Scene: Pure solid black AMOLED background
  return (
    <div
      className="w-full h-full pointer-events-none select-none bg-black"
    />
  );
}

function FocusSceneLayerComponent({
  sceneId,
  dim = 20,
  isAnimated = true,
  isPaused = false,
}: FocusSceneLayerProps) {
  const [currentScene, setCurrentScene] = useState<string>(sceneId);
  const [previousScene, setPreviousScene] = useState<string | null>(null);
  const currentSceneRef = React.useRef<string>(sceneId);

  // Pause animations when document tab is hidden to save 100% of GPU/battery
  const [isPageHidden, setIsPageHidden] = useState(false);
  useEffect(() => {
    const handleVisibility = () => {
      setIsPageHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // Smoothly cross-fade when sceneId changes (use ref so timer isn't cleared by currentScene update)
  useEffect(() => {
    if (sceneId === currentSceneRef.current) return;

    const prev = currentSceneRef.current;
    currentSceneRef.current = sceneId;

    if (!isAnimated) {
      setCurrentScene(sceneId);
      setPreviousScene(null);
      return;
    }

    setPreviousScene(prev);
    setCurrentScene(sceneId);

    const timer = setTimeout(() => {
      setPreviousScene(null);
    }, 350);

    return () => clearTimeout(timer);
  }, [sceneId, isAnimated]);

  // Clamp dim between 0 and 60
  const clampedDim = Math.max(0, Math.min(60, dim));
  const dimOpacity = clampedDim / 100;

  return (
    <div
      className={`fixed inset-0 z-0 pointer-events-none select-none overflow-hidden bg-black ${
        isPageHidden || !isAnimated || isPaused
          ? 'scene-hidden [&_svg_*]:![animation-play-state:paused]'
          : ''
      }`}
      style={{
        contain: 'strict',
        transform: 'translate3d(0, 0, 0)',
        isolation: 'isolate',
      }}
    >
      <style>{`
        @keyframes focusSceneFadeIn {
          0% { opacity: 0; }
          100% { opacity: 1; }
        }
        @keyframes focusSceneFadeOut {
          0% { opacity: 1; }
          100% { opacity: 0; }
        }
      `}</style>

      {/* 1. Base canvas (Pure solid black) */}
      <div
        className="absolute inset-0 pointer-events-none select-none bg-black"
        style={{
          contain: 'strict',
          transform: 'translate3d(0, 0, 0)',
        }}
      />

      {/* 2. Previous Scene Layer (fading out smoothly over 350ms) */}
      {previousScene && (
        <div
          key={`prev-${previousScene}`}
          className="absolute inset-0 pointer-events-none select-none"
          style={{
            animation: 'focusSceneFadeOut 350ms cubic-bezier(0.16, 1, 0.3, 1) forwards',
            contain: 'strict',
            transform: 'translate3d(0, 0, 0)',
            willChange: 'opacity',
          }}
        >
          {renderSceneContent(previousScene)}
        </div>
      )}

      {/* 3. Current Active Scene Layer (fading in smoothly over 350ms if transitioning) */}
      <div
        key={`curr-${currentScene}`}
        className="absolute inset-0 pointer-events-none select-none"
        style={{
          animation: previousScene
            ? 'focusSceneFadeIn 350ms cubic-bezier(0.16, 1, 0.3, 1) forwards'
            : 'none',
          contain: 'strict',
          transform: 'translate3d(0, 0, 0)',
          willChange: previousScene ? 'opacity' : 'auto',
        }}
      >
        {renderSceneContent(currentScene)}
      </div>

      {/* 4. Dual Radial Vignette over living scenes */}
      {currentScene !== 'default' && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 65% 50% at center, rgba(0,0,0,0.42) 0%, transparent 65%), radial-gradient(ellipse at center, transparent 45%, rgba(0,0,0,0.65) 100%)',
            contain: 'strict',
            transform: 'translate3d(0, 0, 0)',
          }}
        />
      )}

      {/* 5. Background Dim Layer (0 to 60%) - only for living scenes; default is always pure black */}
      {currentScene !== 'default' && (
        <div
          className="absolute inset-0 bg-black pointer-events-none"
          style={{
            opacity: `var(--focus-scene-dim, ${dimOpacity})`,
            transition: 'opacity 150ms ease',
            contain: 'strict',
            transform: 'translate3d(0, 0, 0)',
          }}
        />
      )}
    </div>
  );
}

// React.memo prevents FocusSceneLayer from re-rendering every second when elapsedSeconds ticks in the parent modal
export const FocusSceneLayer = React.memo(
  FocusSceneLayerComponent,
  (prev, next) =>
    prev.sceneId === next.sceneId &&
    prev.dim === next.dim &&
    prev.isAnimated === next.isAnimated &&
    prev.isPaused === next.isPaused
);
