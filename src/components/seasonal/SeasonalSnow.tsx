'use client';

import React, { useEffect, useRef } from 'react';

interface SeasonalSnowProps {
  paused?: boolean;
}

const FRAME_MS = 1000 / 30;
const MAX_AVG_DRAW_MS = 8;

export function SeasonalSnow({ paused = false }: SeasonalSnowProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return;

    // Skip on reduced motion, low memory (<4GB), or data/battery saver
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (mq?.matches) return;
    const nav = navigator as Navigator & {
      deviceMemory?: number;
      connection?: { saveData?: boolean };
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
    };
    if (typeof nav.deviceMemory === 'number' && nav.deviceMemory < 4) return;
    if (nav.connection?.saveData) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let disabled = false;
    let batterySaver = false;
    let hidden = typeof document !== 'undefined' ? document.hidden : false;
    let width = 0;
    let height = 0;
    let dpr = 1;

    const count = window.innerWidth >= 768 ? 40 : 18;
    // Pre-allocated typed arrays: zero allocations in rAF loop
    const px = new Float32Array(count);
    const py = new Float32Array(count);
    const pr = new Float32Array(count);
    const pvy = new Float32Array(count);
    const pvx = new Float32Array(count);
    const pop = new Float32Array(count);

    const resize = () => {
      const parent = canvas.parentElement;
      width = parent ? parent.clientWidth : window.innerWidth;
      height = parent ? parent.clientHeight : window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    for (let i = 0; i < count; i++) {
      px[i] = Math.random() * width;
      py[i] = Math.random() * height;
      pr[i] = 1 + Math.random() * 2; // 1-3px
      pvy[i] = 0.25 + Math.random() * 0.45;
      pvx[i] = (Math.random() - 0.5) * 0.22;
      pop[i] = 0.25 + Math.random() * 0.35; // 25-60% opacity
    }

    let lastStep = 0;
    let drawSum = 0;
    let drawSamples = 0;

    const tick = (now: number) => {
      if (disabled || batterySaver) return;
      rafId = requestAnimationFrame(tick);
      if (hidden || pausedRef.current) {
        lastStep = now;
        return;
      }
      if (lastStep && now - lastStep < FRAME_MS) return;
      const dt = lastStep ? Math.min((now - lastStep) / 16.67, 3) : 1;
      lastStep = now;

      const t0 = performance.now();
      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < count; i++) {
        py[i] += pvy[i] * dt;
        px[i] += pvx[i] * dt;
        if (py[i] > height + 4) {
          py[i] = -4;
          px[i] = Math.random() * width;
        } else if (px[i] < -4) {
          px[i] = width + 4;
        } else if (px[i] > width + 4) {
          px[i] = -4;
        }
        ctx.fillStyle = `rgba(255,255,255,${pop[i].toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(px[i], py[i], pr[i], 0, Math.PI * 2);
        ctx.fill();
      }
      const drawCost = performance.now() - t0;
      drawSum += drawCost;
      drawSamples += 1;
      if (drawSamples >= 20) {
        const avg = drawSum / drawSamples;
        (window as unknown as { __studyioSnowAvgMs?: number }).__studyioSnowAvgMs = avg;
        if (avg > MAX_AVG_DRAW_MS) {
          disabled = true;
          cancelAnimationFrame(rafId);
          ctx.clearRect(0, 0, width, height);
          return;
        }
        drawSum = 0;
        drawSamples = 0;
      }
    };

    const onVisibility = () => {
      hidden = document.hidden;
    };
    const onMotion = (e: MediaQueryListEvent) => {
      if (e.matches) {
        disabled = true;
        cancelAnimationFrame(rafId);
        ctx.clearRect(0, 0, width, height);
      }
    };

    nav.getBattery?.().then((bat) => {
      if (bat.level <= 0.2 && !bat.charging) {
        batterySaver = true;
        cancelAnimationFrame(rafId);
        ctx.clearRect(0, 0, width, height);
      }
    }).catch(() => {});

    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    mq?.addEventListener?.('change', onMotion);
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      mq?.removeEventListener?.('change', onMotion);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 w-full h-full pointer-events-none z-0"
    />
  );
}
