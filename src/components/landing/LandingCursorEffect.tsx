'use client';

import React, { useEffect, useRef } from 'react';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  baseAlpha: number;
  hue: 'white' | 'emerald' | 'amber' | 'cyan';
  phase: number;
}

interface TrailPoint {
  x: number;
  y: number;
  age: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  radius: number;
  hue: 'white' | 'emerald' | 'amber' | 'cyan';
}

interface PulseRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
}

const HUE_RGB: Record<Particle['hue'], string> = {
  white: '255, 255, 255',
  emerald: '52, 211, 153',
  cyan: '56, 189, 248',
  amber: '251, 191, 36',
};

/**
 * High-contrast cursor-reactive spotlight, glowing fluid ribbon, magnetic constellation,
 * spark emitters, and click shockwave rings for the desktop landing experience.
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

    const particleCount = Math.min(95, Math.max(50, Math.floor((width * height) / 16000)));
    const hues: Particle['hue'][] = ['emerald', 'cyan', 'white', 'amber', 'emerald'];
    const particles: Particle[] = Array.from({ length: particleCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.45,
      vy: (Math.random() - 0.5) * 0.45,
      radius: Math.random() * 1.8 + 1.1,
      baseAlpha: Math.random() * 0.28 + 0.14,
      hue: hues[i % hues.length],
      phase: Math.random() * Math.PI * 2,
    }));

    const trail: TrailPoint[] = [];
    const sparks: Spark[] = [];
    const rings: PulseRing[] = [];

    const pointer = {
      targetX: width * 0.5,
      targetY: height * 0.35,
      x: width * 0.5,
      y: height * 0.35,
      lastX: width * 0.5,
      lastY: height * 0.35,
      speed: 0,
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
      pointer.speed = Math.min(40, dist);

      if (dist > 3) {
        trail.unshift({ x: e.clientX, y: e.clientY, age: 0 });
        if (trail.length > 22) trail.pop();

        // Spawn glowing sparks proportional to cursor sweep speed
        const sparkCount = dist > 22 ? 3 : dist > 10 ? 2 : 1;
        for (let s = 0; s < sparkCount && sparks.length < 90; s++) {
          const angle = Math.atan2(dy, dx) + Math.PI + (Math.random() - 0.5) * 1.4;
          const spd = Math.random() * 1.8 + 0.5;
          sparks.push({
            x: e.clientX + (Math.random() - 0.5) * 6,
            y: e.clientY + (Math.random() - 0.5) * 6,
            vx: Math.cos(angle) * spd,
            vy: Math.sin(angle) * spd,
            life: 0,
            maxLife: 24 + Math.random() * 18,
            radius: Math.random() * 2.2 + 1.1,
            hue: hues[Math.floor(Math.random() * hues.length)],
          });
        }

        pointer.lastX = e.clientX;
        pointer.lastY = e.clientY;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      rings.push({
        x: e.clientX,
        y: e.clientY,
        radius: 6,
        maxRadius: 115,
        alpha: 0.75,
      });
      for (let i = 0; i < 12 && sparks.length < 110; i++) {
        const angle = (Math.PI * 2 * i) / 12 + (Math.random() - 0.5) * 0.3;
        const spd = 1.6 + Math.random() * 2.2;
        sparks.push({
          x: e.clientX,
          y: e.clientY,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd,
          life: 0,
          maxLife: 28 + Math.random() * 14,
          radius: 1.6 + Math.random() * 1.6,
          hue: hues[i % hues.length],
        });
      }
    };

    const onPointerLeave = () => {
      pointer.active = false;
      glow.style.opacity = '0';
    };

    let rafId = 0;
    let isVisible = !document.hidden;
    let frame = 0;

    const tick = () => {
      if (!isVisible) return;
      frame += 1;

      pointer.x += (pointer.targetX - pointer.x) * 0.18;
      pointer.y += (pointer.targetY - pointer.y) * 0.18;
      pointer.speed *= 0.9;

      if (pointer.active) {
        glow.style.transform = `translate3d(${pointer.x - 280}px, ${pointer.y - 280}px, 0)`;
      }

      ctx.clearRect(0, 0, width, height);

      const linkRadius = 195;

      // 1. Update & draw constellation nodes + bright magnetic links
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;

        if (p.x < -12) p.x = width + 12;
        else if (p.x > width + 12) p.x = -12;
        if (p.y < -12) p.y = height + 12;
        else if (p.y > height + 12) p.y = -12;

        const twinkle = 0.06 * Math.sin(frame * 0.03 + p.phase);
        let alpha = Math.max(0.08, p.baseAlpha + twinkle);
        let drawRadius = p.radius;

        if (pointer.active) {
          const dx = pointer.x - p.x;
          const dy = pointer.y - p.y;
          const dist = Math.hypot(dx, dy);

          if (dist < linkRadius) {
            const strength = 1 - dist / linkRadius;
            alpha = Math.min(0.95, p.baseAlpha + strength * 0.72);
            drawRadius = p.radius + strength * 1.6;

            // Gentle swirl/pull around active cursor
            p.x += dx * 0.008 * strength;
            p.y += dy * 0.008 * strength;

            ctx.beginPath();
            ctx.moveTo(pointer.x, pointer.y);
            ctx.lineTo(p.x, p.y);
            ctx.strokeStyle = `rgba(${HUE_RGB[p.hue]}, ${(strength * 0.45).toFixed(3)})`;
            ctx.lineWidth = 0.7 + strength * 0.9;
            ctx.stroke();

            // Neighbor-to-neighbor constellation web inside cursor zone
            for (let j = i + 1; j < particles.length; j++) {
              const q = particles[j];
              const pairDist = Math.hypot(p.x - q.x, p.y - q.y);
              if (pairDist < 120) {
                const webAlpha = (1 - pairDist / 120) * strength * 0.42;
                if (webAlpha > 0.02) {
                  ctx.beginPath();
                  ctx.moveTo(p.x, p.y);
                  ctx.lineTo(q.x, q.y);
                  ctx.strokeStyle = `rgba(255, 255, 255, ${webAlpha.toFixed(3)})`;
                  ctx.lineWidth = 0.85;
                  ctx.stroke();
                }
              }
            }
          }
        }

        // Particle glow halo when energized
        if (alpha > 0.4) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, drawRadius * 2.6, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${HUE_RGB[p.hue]}, ${(alpha * 0.16).toFixed(3)})`;
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, drawRadius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${HUE_RGB[p.hue]}, ${alpha.toFixed(3)})`;
        ctx.fill();
      }

      // 2. Glowing tapered ribbon trail following mouse path
      for (let i = trail.length - 1; i >= 0; i--) {
        trail[i].age += 1;
        if (trail[i].age > 18) trail.splice(i, 1);
      }

      if (trail.length >= 2) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 0; i < trail.length - 1; i++) {
          const t0 = trail[i];
          const t1 = trail[i + 1];
          const progress = i / (trail.length - 1);
          const fade = Math.max(0, (1 - progress) * (1 - t0.age / 18));
          if (fade <= 0.02) continue;

          ctx.beginPath();
          ctx.moveTo(t0.x, t0.y);
          ctx.lineTo(t1.x, t1.y);
          ctx.strokeStyle =
            i < 5
              ? `rgba(255, 255, 255, ${(fade * 0.8).toFixed(3)})`
              : `rgba(52, 211, 153, ${(fade * 0.65).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.8, (1 - progress) * 4.5);
          ctx.shadowColor = i < 6 ? 'rgba(56, 189, 248, 0.75)' : 'rgba(16, 185, 129, 0.6)';
          ctx.shadowBlur = 12;
          ctx.stroke();
        }
        ctx.restore();
      }

      // 3. Dynamic focus reticle ring around smoothed cursor
      if (pointer.active) {
        const ringRadius = 15 + Math.min(18, pointer.speed * 0.45);
        ctx.save();
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, ringRadius, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = 1.25;
        ctx.shadowColor = 'rgba(52, 211, 153, 0.7)';
        ctx.shadowBlur = 14;
        ctx.stroke();

        // Inner crisp cursor core
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.fill();
        ctx.restore();
      }

      // 4. Luminous sparks
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.x += s.vx;
        s.y += s.vy;
        s.vx *= 0.95;
        s.vy *= 0.95;
        s.life += 1;

        const p = s.life / s.maxLife;
        if (p >= 1) {
          sparks.splice(i, 1);
          continue;
        }

        const fade = (1 - p) * 0.9;
        const r = s.radius * (1 - p * 0.4);
        ctx.beginPath();
        ctx.arc(s.x, s.y, r * 2.2, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${HUE_RGB[s.hue]}, ${(fade * 0.22).toFixed(3)})`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${HUE_RGB[s.hue]}, ${fade.toFixed(3)})`;
        ctx.fill();
      }

      // 5. Click shockwave rings
      for (let i = rings.length - 1; i >= 0; i--) {
        const ring = rings[i];
        ring.radius += (ring.maxRadius - ring.radius) * 0.14;
        ring.alpha *= 0.91;
        if (ring.alpha < 0.02) {
          rings.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(52, 211, 153, ${ring.alpha.toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.stroke();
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
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('mouseleave', onPointerLeave);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibilityChange);

    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('mouseleave', onPointerLeave);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return (
    <div aria-hidden="true" className="fixed inset-0 pointer-events-none z-20 overflow-hidden mix-blend-screen">
      {/* Vivid multi-stop cursor aura */}
      <div
        ref={glowRef}
        className="w-[560px] h-[560px] rounded-full opacity-0 transition-opacity duration-300 will-change-transform"
        style={{
          background:
            'radial-gradient(circle, rgba(255,255,255,0.16) 0%, rgba(16,185,129,0.14) 28%, rgba(56,189,248,0.06) 52%, rgba(0,0,0,0) 72%)',
        }}
      />
      {/* Interactive constellation, glowing ribbon, sparks & shockwaves */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
    </div>
  );
}
