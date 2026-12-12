'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';

const CLIMB_STOPS: readonly [number, number, number][] = [
  [0xc9, 0x8a, 0x4b], // #C98A4B Bronze
  [0xa8, 0xb4, 0xc2], // #A8B4C2 Silver
  [0xd4, 0xa0, 0x17], // #D4A017 Gold
  [0x38, 0xbf, 0xc4], // #38BFC4 Platinum
  [0x6f, 0xa8, 0xdc], // #6FA8DC Diamond
  [0x8b, 0x5c, 0xf6], // #8B5CF6 Champion
  [0x5b, 0x4f, 0xe8], // #5B4FE8 Master
  [0xff, 0x33, 0x66], // #FF3366 Grandmaster
];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function interpolateStop(t: number): { hex: string; bot: string; top: string } {
  const scaled = Math.max(0, Math.min(1, t)) * (CLIMB_STOPS.length - 1);
  const idx = Math.min(CLIMB_STOPS.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = CLIMB_STOPS[idx];
  const b = CLIMB_STOPS[idx + 1];
  const r = Math.round(a[0] + (b[0] - a[0]) * frac);
  const g = Math.round(a[1] + (b[1] - a[1]) * frac);
  const bl = Math.round(a[2] + (b[2] - a[2]) * frac);
  const toHex = (v: number) => v.toString(16).padStart(2, '0');
  return {
    hex: `#${toHex(r)}${toHex(g)}${toHex(bl)}`,
    bot: `rgba(${r}, ${g}, ${bl}, 0.3)`,
    top: `rgba(${r}, ${g}, ${bl}, 0.95)`,
  };
}

interface ColumnSpec {
  index: number;
  leftPct: number;
  heightPct: number;
  hex: string;
  bot: string;
  top: string;
  capDur: number;
  capDelay: number;
}

interface SparkSpec {
  id: number;
  leftPct: number;
  hex: string;
  heightVh: number;
  dur: number;
  delay: number;
}

function buildSkyline(width: number): { columns: ColumnSpec[]; sparks: SparkSpec[] } {
  const isMobile = width < 640;
  const rawCols = Math.floor(width / 20);
  const n = isMobile
    ? Math.min(36, Math.max(24, rawCols))
    : Math.min(90, Math.max(24, rawCols));
  const sparkCount = isMobile ? 8 : 14;

  const rand = mulberry32(20261212);
  const columns: ColumnSpec[] = new Array(n);

  for (let i = 0; i < n; i++) {
    const wave1 = Math.sin(i * 0.21 + 1.3) * 0.5 + 0.5;
    const wave2 = Math.sin(i * 0.07 + 0.4) * 0.5 + 0.5;
    const jitter = (rand() * 2 - 1) * 0.08;
    const baseRatio = 0.35 + 0.65 * (0.55 * wave1 + 0.45 * wave2);
    const heightPct = Math.max(14, Math.min(100, baseRatio * 100 * (1 + jitter)));
    const { hex, bot, top } = interpolateStop(n <= 1 ? 0 : i / (n - 1));

    columns[i] = {
      index: i,
      leftPct: ((i + 0.5) / n) * 100,
      heightPct,
      hex,
      bot,
      top,
      capDur: 3 + rand() * 3,
      capDelay: -(rand() * 6),
    };
  }

  const sparks: SparkSpec[] = new Array(sparkCount);
  for (let s = 0; s < sparkCount; s++) {
    const colIdx = Math.min(n - 1, Math.floor(rand() * n));
    const col = columns[colIdx];
    const dur = 4 + rand() * 3;
    sparks[s] = {
      id: s,
      leftPct: col.leftPct,
      hex: col.hex,
      heightVh: col.heightPct * 0.46,
      dur,
      delay: -(rand() * dur),
    };
  }

  return { columns, sparks };
}

export function ClimbBackground() {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const colRefs = useRef<(HTMLDivElement | null)[]>([]);
  const activeLiftedRef = useRef<number[]>([]);

  const [viewportWidth, setViewportWidth] = useState<number | null>(null);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);

  // Client-only mount + 600ms fade-in + debounced 200ms resize
  useEffect(() => {
    setViewportWidth(window.innerWidth);
    const raf = requestAnimationFrame(() => setVisible(true));

    let timer: ReturnType<typeof setTimeout> | null = null;
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setViewportWidth(window.innerWidth);
      }, 200);
    };

    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const skyline = useMemo(() => {
    if (viewportWidth === null) return null;
    return buildSkyline(viewportWidth);
  }, [viewportWidth]);

  // Pause animations when tab is hidden or layer is offscreen
  useEffect(() => {
    if (viewportWidth === null) return;
    const layer = layerRef.current;
    if (!layer) return;

    let isIntersecting = true;
    let isTabHidden = document.hidden;

    const syncPaused = () => {
      setPaused(isTabHidden || !isIntersecting);
    };

    const onVisibility = () => {
      isTabHidden = document.hidden;
      syncPaused();
    };

    const observer = new IntersectionObserver(
      (entries) => {
        isIntersecting = entries[0]?.isIntersecting ?? true;
        syncPaused();
      },
      { threshold: 0 }
    );

    observer.observe(layer);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [viewportWidth]);

  // Passive rAF-throttled scroll progress -> --climb-p on inner wrapper
  useEffect(() => {
    if (viewportWidth === null) return;
    const inner = innerRef.current;
    if (!inner) return;

    const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reducedMq.matches) {
      inner.style.setProperty('--climb-p', '0');
      return;
    }

    let rafId = 0;
    const updateScroll = () => {
      rafId = 0;
      const maxScroll = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight
      );
      const p = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      inner.style.setProperty('--climb-p', p.toFixed(4));
    };

    const onScroll = () => {
      if (!rafId) {
        rafId = requestAnimationFrame(updateScroll);
      }
    };

    updateScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
    };
  }, [viewportWidth]);

  // Desktop fine-pointer lift on nearest <= 12 columns within 180px
  useEffect(() => {
    if (!skyline || viewportWidth === null || viewportWidth < 640) return;

    const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fineMq = window.matchMedia('(pointer: fine)');
    if (reducedMq.matches || !fineMq.matches) return;

    const colCount = skyline.columns.length;
    let rafId = 0;
    let pointerX = -9999;
    let pointerActive = false;

    const resetLifted = () => {
      for (const idx of activeLiftedRef.current) {
        const el = colRefs.current[idx];
        if (el) el.style.setProperty('--lift', '1');
      }
      activeLiftedRef.current = [];
    };

    const applyPointer = () => {
      rafId = 0;
      if (!pointerActive) {
        resetLifted();
        return;
      }

      const w = window.innerWidth;
      const candidates: { idx: number; dist: number }[] = [];

      for (let i = 0; i < colCount; i++) {
        const colX = ((i + 0.5) / colCount) * w;
        const dist = Math.abs(colX - pointerX);
        if (dist <= 180) {
          candidates.push({ idx: i, dist });
        }
      }

      candidates.sort((a, b) => a.dist - b.dist);
      const nearest = candidates.slice(0, 12);
      const nextSet = new Set(nearest.map((c) => c.idx));

      for (const prevIdx of activeLiftedRef.current) {
        if (!nextSet.has(prevIdx)) {
          const el = colRefs.current[prevIdx];
          if (el) el.style.setProperty('--lift', '1');
        }
      }

      for (const item of nearest) {
        const el = colRefs.current[item.idx];
        if (el) {
          const strength = 1 - item.dist / 180;
          const lift = 1 + 0.15 * strength * strength;
          el.style.setProperty('--lift', lift.toFixed(4));
        }
      }

      activeLiftedRef.current = nearest.map((c) => c.idx);
    };

    const schedule = () => {
      if (!rafId) rafId = requestAnimationFrame(applyPointer);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      pointerX = e.clientX;
      pointerActive = true;
      schedule();
    };

    const onLeave = () => {
      pointerActive = false;
      schedule();
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('mouseleave', onLeave);
      resetLifted();
    };
  }, [skyline, viewportWidth]);

  if (!skyline) return null;

  return (
    <div
      ref={layerRef}
      aria-hidden="true"
      className={`climb-layer ${paused ? 'climb-paused' : ''}`}
      style={{ opacity: visible ? 0.55 : 0 }}
    >
      <div ref={innerRef} className="climb-inner">
        {skyline.columns.map((col) => (
          <div
            key={col.index}
            ref={(el) => {
              colRefs.current[col.index] = el;
            }}
            className="climb-col"
            style={
              {
                left: `calc(${col.leftPct.toFixed(4)}% - 5px)`,
                height: `${col.heightPct.toFixed(2)}%`,
                animationDelay: `${col.index * 70}ms`,
                '--c': col.hex,
                '--c-bot': col.bot,
                '--c-top': col.top,
                '--cap-dur': `${col.capDur.toFixed(2)}s`,
                '--cap-delay': `${col.capDelay.toFixed(2)}s`,
              } as React.CSSProperties
            }
          />
        ))}
        {skyline.sparks.map((spark) => (
          <span
            key={`s-${spark.id}`}
            className="climb-spark"
            style={
              {
                left: `calc(${spark.leftPct.toFixed(4)}% - 1.5px)`,
                animationDuration: `${spark.dur.toFixed(2)}s`,
                animationDelay: `${spark.delay.toFixed(2)}s`,
                '--c': spark.hex,
                '--h': `${spark.heightVh.toFixed(2)}vh`,
              } as React.CSSProperties
            }
          />
        ))}
      </div>
    </div>
  );
}
