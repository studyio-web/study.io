'use client';

import React, { useEffect, useRef } from 'react';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  baseAlpha: number;
  hue: 'white' | 'emerald' | 'amber';
}

interface TrailMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  radius: number;
}

/**
 * Interactive cursor-reactive constellation + spotlight aura for the desktop landing page.
 * Runs entirely in requestAnimationFrame with zero React state updates during pointer moves.
 */
export function LandingCursorEffect() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const glowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const hasFinePointer = window.matchMedia?.('(pointer: fine)').matches;
    if (prefersReducedMotion || !hasFinePointer) return;

    const canvas = canvasRef.current;
    const glow = glowRef.current;
    if (!canvas || !glow) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const particleCount = Math.min(65, Math.max(32, Math.floor((width * height) / 26000)));
    const hues: Particle['hue'][] = ['white', 'white', 'emerald', 'amber'];
    const particles: Particle[] = Array.from({ length: particleCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.35,
      vy: (Math.random() - 0.5) * 0.35,
      radius: Math.random() * 1.4 + 0.8,
      baseAlpha: Math.random() * 0.22 + 0.08,
      hue: hues[i % hues.length],
    }));

    const trailMotes: TrailMote[] = [];
    const pointer = {
      targetX: width * 0.5,
      targetY: height * 0.35,
      x: width * 0.5,
      y: height * 0.35,
      lastX: width * 0.5,
      lastY: height * 0.35,
      active: false,
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      pointer.targetX = e.clientX;
      pointer.targetY = e.clientY;
      if (!pointer.active) {
        pointer.x = e.clientX;
        pointer.y = e.clientY;
        pointer.lastX = e.clientX;
        pointer.lastY = e.clientY;
        pointer.active = true;
        glow.style.opacity = '1';
      }

      const dx = e.clientX - pointer.lastX;
      const dy = e.clientY - pointer.lastY;
      const dist = Math.hypot(dx, dy);
      if (dist > 6 && trailMotes.length < 48) {
        trailMotes.push({
          x: e.clientX + (Math.random() - 0.5) * 8,
          y: e.clientY + (Math.random() - 0.5) * 8,
          vx: dx * 0.04 + (Math.random() - 0.5) * 0.4,
          vy: dy * 0.04 + (Math.random() - 0.5) * 0.4,
          life: 1,
          maxLife: 24 + Math.random() * 14,
          radius: Math.random() * 1.8 + 1.0,
        });
        pointer.lastX = e.clientX;
        pointer.lastY = e.clientY;
      }
    };

    const onPointerLeave = () => {
      pointer.active = false;
      glow.style.opacity = '0';
    };

    let rafId = 0;
    let isVisible = !document.hidden;

    const tick = () => {
      if (!isVisible) return;

      pointer.x += (pointer.targetX - pointer.x) * 0.14;
      pointer.y += (pointer.targetY - pointer.y) * 0.14;

      if (pointer.active) {
        glow.style.transform = `translate3d(${pointer.x - 240}px, ${pointer.y - 240}px, 0)`;
      }

      ctx.clearRect(0, 0, width, height);

      const linkRadius = 155;

      // Update & draw drifting focus particles + cursor constellation links
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;

        if (p.x < -10) p.x = width + 10;
        else if (p.x > width + 10) p.x = -10;
        if (p.y < -10) p.y = height + 10;
        else if (p.y > height + 10) p.y = -10;

        let alpha = p.baseAlpha;

        if (pointer.active) {
          const dx = pointer.x - p.x;
          const dy = pointer.y - p.y;
          const dist = Math.hypot(dx, dy);

          if (dist < linkRadius) {
            const strength = 1 - dist / linkRadius;
            alpha = Math.min(0.85, p.baseAlpha + strength * 0.65);

            // Subtle magnetic attraction toward cursor
            p.x += dx * 0.0045 * strength;
            p.y += dy * 0.0045 * strength;

            // Constellation line from cursor to particle
            ctx.beginPath();
            ctx.moveTo(pointer.x, pointer.y);
            ctx.lineTo(p.x, p.y);
            ctx.strokeStyle =
              p.hue === 'emerald'
                ? `rgba(16, 185, 129, ${(strength * 0.28).toFixed(3)})`
                : `rgba(255, 255, 255, ${(strength * 0.22).toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }

        // Subtle particle-to-particle links near cursor
        if (pointer.active) {
          const distToCursor = Math.hypot(pointer.x - p.x, pointer.y - p.y);
          if (distToCursor < linkRadius * 1.15) {
            for (let j = i + 1; j < particles.length; j++) {
              const q = particles[j];
              const pairDist = Math.hypot(p.x - q.x, p.y - q.y);
              if (pairDist < 95) {
                const lineAlpha = (1 - pairDist / 95) * (1 - distToCursor / (linkRadius * 1.15)) * 0.22;
                if (lineAlpha > 0.01) {
                  ctx.beginPath();
                  ctx.moveTo(p.x, p.y);
                  ctx.lineTo(q.x, q.y);
                  ctx.strokeStyle = `rgba(255, 255, 255, ${lineAlpha.toFixed(3)})`;
                  ctx.lineWidth = 0.8;
                  ctx.stroke();
                }
              }
            }
          }
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        if (p.hue === 'emerald') {
          ctx.fillStyle = `rgba(52, 211, 153, ${alpha.toFixed(3)})`;
        } else if (p.hue === 'amber') {
          ctx.fillStyle = `rgba(251, 191, 36, ${alpha.toFixed(3)})`;
        } else {
          ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
        }
        ctx.fill();
      }

      // Render fading comet motes along pointer movement
      for (let i = trailMotes.length - 1; i >= 0; i--) {
        const m = trailMotes[i];
        m.x += m.vx;
        m.y += m.vy;
        m.vx *= 0.96;
        m.vy *= 0.96;
        m.life += 1;

        const progress = m.life / m.maxLife;
        if (progress >= 1) {
          trailMotes.splice(i, 1);
          continue;
        }

        const fade = (1 - progress) * 0.65;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.radius * (1 - progress * 0.45), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${fade.toFixed(3)})`;
        ctx.fill();
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const onVisibilityChange = () => {
      isVisible = !document.hidden;
      if (isVisible) {
        rafId = window.requestAnimationFrame(tick);
      } else if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('mouseleave', onPointerLeave);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibilityChange);

    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('mouseleave', onPointerLeave);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return (
    <div aria-hidden="true" className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
      {/* Smooth ambient cursor spotlight */}
      <div
        ref={glowRef}
        className="w-[480px] h-[480px] rounded-full opacity-0 transition-opacity duration-500 will-change-transform"
        style={{
          background:
            'radial-gradient(circle, rgba(255,255,255,0.08) 0%, rgba(16,185,129,0.05) 35%, rgba(0,0,0,0) 70%)',
        }}
      />
      {/* Interactive constellation + particle trail canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
    </div>
  );
}
