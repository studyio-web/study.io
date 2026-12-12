'use client';

import React, { useEffect, useRef, useState } from 'react';

const TIER_COLORS = [
  '#C98A4B', // Bronze
  '#A8B4C2', // Silver
  '#D4A017', // Gold
  '#38BFC4', // Platinum
  '#6FA8DC', // Diamond
  '#8B5CF6', // Champion
  '#5B4FE8', // Master
  '#FF3366', // Grandmaster
] as const;

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

const TIER_RGB = TIER_COLORS.map(hexToRgb);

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

interface ArcSegment {
  ringIdx: number;
  startAngle: number;
  span: number;
  speed: number;
  alpha: number;
  width: number;
  hasNode: boolean;
}

interface MeridianPulse {
  lane: number;
  progress: number;
  speed: number;
  size: number;
  colorIdx: number;
  side: -1 | 1;
}

export function ChronoAscentBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const rand = mulberry32(20261212);
    const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finePointerMq = window.matchMedia('(pointer: fine)');

    // Build deterministic chronometer arc segments across 8 rank rings
    const arcs: ArcSegment[] = [];
    for (let r = 0; r < 8; r++) {
      const segCount = 2 + (r % 3);
      const dir = r % 2 === 0 ? 1 : -1;
      const baseSpeed = dir * (0.045 + (7 - r) * 0.012);
      for (let s = 0; s < segCount; s++) {
        const startAngle = (s * Math.PI * 2) / segCount + rand() * 0.6;
        const span = 0.45 + rand() * 0.85;
        arcs.push({
          ringIdx: r,
          startAngle,
          span,
          speed: baseSpeed,
          alpha: 0.14 + rand() * 0.16,
          width: r === 2 || r === 7 ? 1.5 : 1,
          hasNode: rand() > 0.4,
        });
      }
    }

    // Build ascending meridian pulses along curved rank-climb trajectories
    const pulseCount = 26;
    const pulses: MeridianPulse[] = [];
    for (let i = 0; i < pulseCount; i++) {
      pulses.push({
        lane: i % 6,
        progress: rand(),
        speed: 0.035 + rand() * 0.045,
        size: 1.4 + rand() * 1.4,
        colorIdx: Math.floor(rand() * TIER_RGB.length),
        side: i % 2 === 0 ? -1 : 1,
      });
    }

    let width = 0;
    let height = 0;
    let dpr = 1;
    let isMobile = false;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      isMobile = width < 640;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const onResize = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resize, 180);
    };
    window.addEventListener('resize', onResize, { passive: true });

    let pointerX = -9999;
    let pointerY = -9999;
    let pointerActive = false;

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || isMobile || !finePointerMq.matches) return;
      pointerX = e.clientX;
      pointerY = e.clientY;
      pointerActive = true;
    };
    const onPointerLeave = () => {
      pointerActive = false;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('mouseleave', onPointerLeave);

    let isOnScreen = true;
    let isTabVisible = !document.hidden;
    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const drawFrame = (dt: number) => {
      elapsed += dt;
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = isMobile ? height * 0.56 : height * 0.6;
      const baseRadius = isMobile
        ? Math.min(width, height) * 0.34
        : Math.min(width, height) * 0.28;
      const ringStep = isMobile ? 20 : 28;

      // 1. Subtle 60-tick precision chronometer outer ring + rotating sweep
      const outerRadius = baseRadius + 7 * ringStep + 18;
      const sweepAngle = (elapsed * 0.22) % (Math.PI * 2);

      for (let t = 0; t < 60; t++) {
        const angle = (t / 60) * Math.PI * 2 - Math.PI / 2;
        let diff = Math.abs(angle - sweepAngle);
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        const sweepBoost = Math.max(0, 1 - diff / 0.55);

        const isMajor = t % 5 === 0;
        const r1 = outerRadius;
        const r2 = outerRadius + (isMajor ? 9 : 4.5);
        const x1 = cx + Math.cos(angle) * r1;
        const y1 = cy + Math.sin(angle) * r1;
        const x2 = cx + Math.cos(angle) * r2;
        const y2 = cy + Math.sin(angle) * r2;

        const colorIdx = Math.min(7, Math.floor((t / 60) * 8));
        const rgb = TIER_RGB[colorIdx];
        const alpha = (isMajor ? 0.14 : 0.06) + sweepBoost * 0.42;

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha.toFixed(3)})`;
        ctx.lineWidth = isMajor ? 1.4 : 1;
        ctx.stroke();
      }

      // 2. Concentric 8-tier astronomical / chronometer arcs
      const maxRings = isMobile ? 6 : 8;
      for (let i = 0; i < arcs.length; i++) {
        const arc = arcs[i];
        if (arc.ringIdx >= maxRings) continue;

        const radius = baseRadius + arc.ringIdx * ringStep;
        const start = arc.startAngle + elapsed * arc.speed;
        const end = start + arc.span;
        const rgb = TIER_RGB[arc.ringIdx];

        let hoverBoost = 0;
        if (pointerActive) {
          const midAngle = start + arc.span * 0.5;
          const mx = cx + Math.cos(midAngle) * radius;
          const my = cy + Math.sin(midAngle) * radius;
          const dist = Math.hypot(mx - pointerX, my - pointerY);
          if (dist < 190) {
            hoverBoost = (1 - dist / 190) * 0.35;
          }
        }

        const alpha = Math.min(0.65, arc.alpha + hoverBoost);
        ctx.beginPath();
        ctx.arc(cx, cy, radius, start, end);
        ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha.toFixed(3)})`;
        ctx.lineWidth = arc.width + hoverBoost * 1.2;
        ctx.stroke();

        // Tiny leading jewel node at arc tip
        if (arc.hasNode) {
          const nx = cx + Math.cos(end) * radius;
          const ny = cy + Math.sin(end) * radius;
          ctx.beginPath();
          ctx.arc(nx, ny, 1.8 + hoverBoost * 1.5, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${Math.min(0.85, alpha * 2.1).toFixed(3)})`;
          ctx.fill();
        }
      }

      // 3. Ascending rank meridian curves & light pulses (left & right flanks)
      const laneCount = isMobile ? 3 : 6;
      for (let side of [-1, 1] as const) {
        for (let l = 0; l < laneCount; l++) {
          const spread = (l + 1) / laneCount;
          const x0 = cx + side * (width * (0.14 + spread * 0.38));
          const y0 = height + 20;
          const cpx = cx + side * (width * (0.08 + spread * 0.22));
          const cpy = height * (0.58 - spread * 0.16);
          const x1 = cx + side * (baseRadius * 0.55 + spread * ringStep * 5);
          const y1 = height * (0.28 - spread * 0.18);

          const rgb = TIER_RGB[Math.min(7, l + (side === 1 ? 2 : 0))];
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.quadraticCurveTo(cpx, cpy, x1, y1);
          ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.065)`;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      // Draw moving pulses along the meridian curves
      const activePulses = isMobile ? 12 : pulses.length;
      for (let i = 0; i < activePulses; i++) {
        const p = pulses[i];
        p.progress = (p.progress + dt * p.speed) % 1;
        const l = p.lane % laneCount;
        const spread = (l + 1) / laneCount;

        const x0 = cx + p.side * (width * (0.14 + spread * 0.38));
        const y0 = height + 20;
        const cpx = cx + p.side * (width * (0.08 + spread * 0.22));
        const cpy = height * (0.58 - spread * 0.16);
        const x1 = cx + p.side * (baseRadius * 0.55 + spread * ringStep * 5);
        const y1 = height * (0.28 - spread * 0.18);

        const t = p.progress;
        const inv = 1 - t;
        const px = inv * inv * x0 + 2 * inv * t * cpx + t * t * x1;
        const py = inv * inv * y0 + 2 * inv * t * cpy + t * t * y1;

        // Trailing point slightly behind
        const tTail = Math.max(0, t - 0.035);
        const invTail = 1 - tTail;
        const tx = invTail * invTail * x0 + 2 * invTail * tTail * cpx + tTail * tTail * x1;
        const ty = invTail * invTail * y0 + 2 * invTail * tTail * cpy + tTail * tTail * y1;

        const fade = Math.sin(t * Math.PI);
        const rgb = TIER_RGB[p.colorIdx];

        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(px, py);
        ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${(fade * 0.45).toFixed(3)})`;
        ctx.lineWidth = p.size;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(px, py, p.size * 0.9, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${(fade * 0.78).toFixed(3)})`;
        ctx.fill();
      }
    };

    if (reducedMq.matches) {
      drawFrame(0);
      setVisible(true);
      return () => {
        if (resizeTimer) clearTimeout(resizeTimer);
        window.removeEventListener('resize', onResize);
        window.removeEventListener('pointermove', onPointerMove);
        document.removeEventListener('mouseleave', onPointerLeave);
      };
    }

    const loop = (now: number) => {
      if (!isOnScreen || !isTabVisible) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      drawFrame(dt);
      rafId = requestAnimationFrame(loop);
    };

    const syncPlay = () => {
      if (isOnScreen && isTabVisible) {
        if (!rafId) {
          lastTime = performance.now();
          rafId = requestAnimationFrame(loop);
        }
      } else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        isOnScreen = entries[0]?.isIntersecting ?? true;
        syncPlay();
      },
      { threshold: 0 }
    );
    const onVisibility = () => {
      isTabVisible = !document.hidden;
      syncPlay();
    };

    observer.observe(canvas);
    document.addEventListener('visibilitychange', onVisibility);
    syncPlay();
    const fadeRaf = requestAnimationFrame(() => setVisible(true));

    return () => {
      cancelAnimationFrame(fadeRaf);
      if (rafId) cancelAnimationFrame(rafId);
      if (resizeTimer) clearTimeout(resizeTimer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('mouseleave', onPointerLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-0 transition-opacity duration-700"
      style={{
        opacity: visible ? 0.85 : 0,
        WebkitMaskImage:
          'radial-gradient(ellipse 85% 75% at 50% 55%, rgba(0,0,0,0.45) 0%, #000 58%, transparent 100%)',
        maskImage:
          'radial-gradient(ellipse 85% 75% at 50% 55%, rgba(0,0,0,0.45) 0%, #000 58%, transparent 100%)',
      }}
    />
  );
}
