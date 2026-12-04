'use client';

import React, { useEffect, useRef } from 'react';
import { RANK_TIERS } from '../../lib/rankedSystem';

export const FORGE_FIELD_CONSTANTS = {
  STAR_COUNT_DESKTOP: 140,
  STAR_COUNT_MOBILE: 60,
  SPARK_LERP: 0.12,
  SPARK_GLOW_RADIUS: 220,
  SPARK_RADIUS: 200,
  LINE_DISTANCE: 110,
  MAX_LINES_PER_STAR: 3,
  LINE_MAX_OPACITY: 0.25,
  LINE_FADE_MS: 300,
  SPRING_STRENGTH: 0.045,
  SPRING_DAMPING: 0.84,
  TRAIL_LENGTH: 12,
  IDLE_DELAY_MS: 2000,
  LOAD_WAVE_MS: 1200,
  SHOCKWAVE_DURATION_MS: 700,
  SHOCK_PARTICLE_DURATION_MS: 600,
} as const;

interface RgbColor {
  r: number;
  g: number;
  b: number;
  css: string;
}

function parseHex(hex: string): RgbColor {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return { r, g, b, css: `${r},${g},${b}` };
}

function buildRankPalette(): { colors: RgbColor[]; blendedCss: string[] } {
  const tierNames = [
    'Bronze',
    'Silver',
    'Gold',
    'Platinum',
    'Diamond',
    'Champion',
    'Master',
    'Grandmaster',
  ];
  const colors: RgbColor[] = [];
  for (const name of tierNames) {
    const tier = RANK_TIERS.find((t) => t.tier === name);
    if (tier) {
      colors.push(parseHex(tier.badgeAccent));
    }
  }
  const count = colors.length;
  const blendedCss = new Array<string>(count * count);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      const a = colors[i];
      const b = colors[j];
      blendedCss[i * count + j] = `${(a.r + b.r) >> 1},${(a.g + b.g) >> 1},${(a.b + b.b) >> 1}`;
    }
  }
  return { colors, blendedCss };
}

const RANK_PALETTE = buildRankPalette();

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

interface HeroForgeFieldProps {
  heroRef: React.RefObject<HTMLElement | null>;
  headlineRef: React.RefObject<HTMLHeadingElement | null>;
}

const MAX_STARS = FORGE_FIELD_CONSTANTS.STAR_COUNT_DESKTOP;
const MAX_EDGES = 512;
const MAX_WAVES = 4;
const MAX_PARTICLES = 40;
const STAR_SIZES = [1, 1.5, 2.5];

export function HeroForgeField({ heroRef, headlineRef }: HeroForgeFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const hero = heroRef.current;
    if (!canvas || !hero) return;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const palette = RANK_PALETTE.colors;
    const blended = RANK_PALETTE.blendedCss;
    const paletteLen = palette.length;

    // Seeded star buffers (allocated once, zero GC in animation loop)
    const nx = new Float32Array(MAX_STARS);
    const ny = new Float32Array(MAX_STARS);
    const homeX = new Float32Array(MAX_STARS);
    const homeY = new Float32Array(MAX_STARS);
    const sx = new Float32Array(MAX_STARS);
    const sy = new Float32Array(MAX_STARS);
    const svx = new Float32Array(MAX_STARS);
    const svy = new Float32Array(MAX_STARS);
    const starSize = new Float32Array(MAX_STARS);
    const baseAlpha = new Float32Array(MAX_STARS);
    const twinklePhase = new Float32Array(MAX_STARS);
    const twinkleSpeed = new Float32Array(MAX_STARS);
    const driftAngle = new Float32Array(MAX_STARS);
    const driftSpeed = new Float32Array(MAX_STARS);
    const driftRadius = new Float32Array(MAX_STARS);
    const loadDelay = new Float32Array(MAX_STARS);
    const starColor = new Uint8Array(MAX_STARS);
    const starAlphaCache = new Float32Array(MAX_STARS);
    const starLineCount = new Uint8Array(MAX_STARS);

    const rand = mulberry32(20260420);
    for (let i = 0; i < MAX_STARS; i++) {
      const px = 0.02 + rand() * 0.96;
      const py = 0.03 + rand() * 0.94;
      nx[i] = px;
      ny[i] = py;
      const sizeRoll = rand();
      starSize[i] =
        sizeRoll < 0.55 ? STAR_SIZES[0] : sizeRoll < 0.88 ? STAR_SIZES[1] : STAR_SIZES[2];
      baseAlpha[i] = 0.15 + rand() * 0.2;
      twinklePhase[i] = rand() * Math.PI * 2;
      twinkleSpeed[i] = 0.6 + rand() * 1.1;
      driftAngle[i] = rand() * Math.PI * 2;
      driftSpeed[i] = 0.15 + rand() * 0.25;
      driftRadius[i] = 3 + rand() * 6;
      starColor[i] = Math.floor(rand() * paletteLen);
      const dx = px - 0.5;
      const dy = py - 0.35;
      const distNorm = Math.min(1, Math.hypot(dx, dy) / 0.72);
      loadDelay[i] = distNorm * 0.65;
    }

    // Spatial hash grid buffers
    let gridCols = 1;
    let gridRows = 1;
    let gridHead = new Int16Array(256);
    const gridNext = new Int16Array(MAX_STARS);
    const nearStars = new Int16Array(MAX_STARS);

    // Active constellation edge pool (smooth 300ms fade)
    const edgeKey = new Int32Array(MAX_EDGES);
    const edgeAlpha = new Float32Array(MAX_EDGES);
    const edgeSeen = new Uint8Array(MAX_EDGES);
    let edgeCount = 0;

    // Comet trail circular buffer
    const trailLen = FORGE_FIELD_CONSTANTS.TRAIL_LENGTH;
    const trailX = new Float32Array(trailLen);
    const trailY = new Float32Array(trailLen);
    let trailHead = 0;
    let trailCount = 0;

    // Shockwave pool
    const waveX = new Float32Array(MAX_WAVES);
    const waveY = new Float32Array(MAX_WAVES);
    const waveAge = new Float32Array(MAX_WAVES);
    const waveActive = new Uint8Array(MAX_WAVES);

    // Shock particle pool
    const partX = new Float32Array(MAX_PARTICLES);
    const partY = new Float32Array(MAX_PARTICLES);
    const partVx = new Float32Array(MAX_PARTICLES);
    const partVy = new Float32Array(MAX_PARTICLES);
    const partAge = new Float32Array(MAX_PARTICLES);
    const partColor = new Uint8Array(MAX_PARTICLES);
    const partActive = new Uint8Array(MAX_PARTICLES);

    let width = 0;
    let height = 0;
    let dpr = 1;
    let activeStars: number = MAX_STARS;
    let isMobileOrCoarse = false;

    const reducedMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const coarsePointerMq = window.matchMedia('(pointer: coarse)');
    let prefersReducedMotion = reducedMotionMq.matches;

    let pointerInside = false;
    let touchActive = false;
    let pointerX = 0;
    let pointerY = 0;
    let lastMoveAt = 0;
    let sparkX = 0;
    let sparkY = 0;
    let sparkInitialized = false;
    let sparkIntensity = 0.55;

    let inView = true;
    let tabVisible = !document.hidden;
    let rafId = 0;
    let startTime = performance.now();
    let prevTime = startTime;

    function syncStarHomes(resetPositions: boolean) {
      for (let i = 0; i < MAX_STARS; i++) {
        const hx = nx[i] * width;
        const hy = ny[i] * height;
        homeX[i] = hx;
        homeY[i] = hy;
        if (resetPositions) {
          sx[i] = hx;
          sy[i] = hy;
          svx[i] = 0;
          svy[i] = 0;
        }
      }
    }

    function measureAndResize(initial: boolean) {
      const rect = hero!.getBoundingClientRect();
      const nextW = Math.max(1, Math.round(rect.width));
      const nextH = Math.max(1, Math.round(rect.height));
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);

      isMobileOrCoarse = window.innerWidth < 768 || coarsePointerMq.matches;
      activeStars = isMobileOrCoarse
        ? FORGE_FIELD_CONSTANTS.STAR_COUNT_MOBILE
        : FORGE_FIELD_CONSTANTS.STAR_COUNT_DESKTOP;

      width = nextW;
      height = nextH;
      dpr = nextDpr;

      canvas!.width = Math.round(width * dpr);
      canvas!.height = Math.round(height * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);

      gridCols = Math.max(1, Math.ceil(width / FORGE_FIELD_CONSTANTS.LINE_DISTANCE));
      gridRows = Math.max(1, Math.ceil(height / FORGE_FIELD_CONSTANTS.LINE_DISTANCE));
      const neededCells = gridCols * gridRows;
      if (gridHead.length < neededCells) {
        gridHead = new Int16Array(neededCells);
      }

      syncStarHomes(initial);
      if (!sparkInitialized) {
        sparkX = width * 0.5;
        sparkY = height * 0.34;
        sparkInitialized = true;
      }
    }

    function drawStaticReducedFrame() {
      ctx!.clearRect(0, 0, width, height);
      for (let i = 0; i < activeStars; i++) {
        const c = palette[starColor[i]];
        ctx!.fillStyle = `rgba(${c.css},${baseAlpha[i]})`;
        ctx!.beginPath();
        ctx!.arc(homeX[i], homeY[i], starSize[i], 0, Math.PI * 2);
        ctx!.fill();
      }
    }

    function spawnShockwave(cx: number, cy: number, now: number) {
      for (let w = 0; w < MAX_WAVES; w++) {
        if (!waveActive[w]) {
          waveX[w] = cx;
          waveY[w] = cy;
          waveAge[w] = 0;
          waveActive[w] = 1;
          break;
        }
      }

      // Push nearby stars outward
      const pushRadius = 190;
      const pushRadiusSq = pushRadius * pushRadius;
      for (let i = 0; i < activeStars; i++) {
        const dx = sx[i] - cx;
        const dy = sy[i] - cy;
        const dSq = dx * dx + dy * dy;
        if (dSq > 1 && dSq < pushRadiusSq) {
          const d = Math.sqrt(dSq);
          const falloff = 1 - d / pushRadius;
          const force = 5.5 * falloff;
          svx[i] += (dx / d) * force;
          svy[i] += (dy / d) * force;
        }
      }

      // Spawn 9 tiny spark particles
      let spawned = 0;
      for (let p = 0; p < MAX_PARTICLES && spawned < 9; p++) {
        if (!partActive[p]) {
          const angle = (spawned / 9) * Math.PI * 2 + ((now % 100) / 100) * 0.5;
          const speed = 1.6 + ((p * 37) % 10) * 0.22;
          partX[p] = cx;
          partY[p] = cy;
          partVx[p] = Math.cos(angle) * speed;
          partVy[p] = Math.sin(angle) * speed;
          partAge[p] = 0;
          partColor[p] = spawned % paletteLen;
          partActive[p] = 1;
          spawned++;
        }
      }
    }

    function updateHeadlineLight(clientX: number, clientY: number, active: boolean) {
      const h1 = headlineRef.current;
      if (!h1) return;
      if (!active) {
        h1.style.setProperty('--hl-op', '0');
        return;
      }
      const rect = h1.getBoundingClientRect();
      h1.style.setProperty('--hx', `${(clientX - rect.left).toFixed(1)}px`);
      h1.style.setProperty('--hy', `${(clientY - rect.top).toFixed(1)}px`);
      h1.style.setProperty('--hl-op', '1');
    }

    function findOrAddEdge(key: number): number {
      for (let e = 0; e < edgeCount; e++) {
        if (edgeKey[e] === key) return e;
      }
      if (edgeCount < MAX_EDGES) {
        const idx = edgeCount++;
        edgeKey[idx] = key;
        edgeAlpha[idx] = 0;
        edgeSeen[idx] = 0;
        return idx;
      }
      return -1;
    }

    function frame(now: number) {
      rafId = 0;
      if (!inView || !tabVisible || prefersReducedMotion) return;

      const dtMs = Math.min(48, Math.max(4, now - prevTime));
      prevTime = now;
      const dtFactor = dtMs / 16.6667;
      const elapsedSec = (now - startTime) * 0.001;
      const elapsedMs = now - startTime;

      const isActiveCursor =
        (!isMobileOrCoarse && pointerInside && now - lastMoveAt < FORGE_FIELD_CONSTANTS.IDLE_DELAY_MS) ||
        (isMobileOrCoarse && touchActive);

      let targetX: number;
      let targetY: number;
      let targetIntensity: number;

      if (isActiveCursor) {
        targetX = pointerX;
        targetY = pointerY;
        targetIntensity = 1;
      } else {
        targetX = width * 0.5 + Math.sin(elapsedSec * 0.37) * width * 0.27;
        targetY = height * 0.35 + Math.sin(elapsedSec * 0.61 + 0.9) * height * 0.2;
        targetIntensity = 0.52;
      }

      const lerpStep = 1 - Math.pow(1 - FORGE_FIELD_CONSTANTS.SPARK_LERP, dtFactor);
      sparkX += (targetX - sparkX) * lerpStep;
      sparkY += (targetY - sparkY) * lerpStep;
      sparkIntensity += (targetIntensity - sparkIntensity) * Math.min(1, 0.08 * dtFactor);

      // Push comet trail
      if (isActiveCursor && (trailCount === 0 || Math.hypot(sparkX - trailX[(trailHead - 1 + trailLen) % trailLen], sparkY - trailY[(trailHead - 1 + trailLen) % trailLen]) > 1.5)) {
        trailX[trailHead] = sparkX;
        trailY[trailHead] = sparkY;
        trailHead = (trailHead + 1) % trailLen;
        if (trailCount < trailLen) trailCount++;
      } else if (!isActiveCursor && trailCount > 0) {
        trailCount = Math.max(0, trailCount - 1);
      }

      ctx!.clearRect(0, 0, width, height);

      // Clear spatial grid
      const totalCells = gridCols * gridRows;
      gridHead.fill(-1, 0, totalCells);

      const sparkRad = FORGE_FIELD_CONSTANTS.SPARK_RADIUS;
      const sparkRadSq = sparkRad * sparkRad;
      const lineDist = FORGE_FIELD_CONSTANTS.LINE_DISTANCE;
      const lineDistSq = lineDist * lineDist;
      const springK = FORGE_FIELD_CONSTANTS.SPRING_STRENGTH * dtFactor;
      const damping = Math.pow(FORGE_FIELD_CONSTANTS.SPRING_DAMPING, dtFactor);
      const cellSize = lineDist;

      let nearCount = 0;

      // 1. Update stars, populate spatial grid for near-spark stars, draw stars
      for (let i = 0; i < activeStars; i++) {
        // Center-outward 1.2s load wave
        const loadProgress = Math.min(
          1,
          Math.max(0, (elapsedMs / FORGE_FIELD_CONSTANTS.LOAD_WAVE_MS - loadDelay[i]) / 0.35)
        );
        if (loadProgress <= 0.005) continue;

        // Slow idle drift around home
        const dAng = driftAngle[i] + elapsedSec * driftSpeed[i];
        const idleX = homeX[i] + Math.cos(dAng) * driftRadius[i];
        const idleY = homeY[i] + Math.sin(dAng * 0.8) * driftRadius[i];

        const dx = sparkX - sx[i];
        const dy = sparkY - sy[i];
        const distSq = dx * dx + dy * dy;

        let proximity = 0;
        if (distSq < sparkRadSq) {
          const dist = Math.sqrt(distSq);
          proximity = (1 - dist / sparkRad) * sparkIntensity;

          // Gentle attraction without clumping (stops pulling inside 24px)
          if (dist > 24) {
            const pull = proximity * 0.36 * dtFactor;
            svx[i] += (dx / dist) * pull;
            svy[i] += (dy / dist) * pull;
          }

          nearStars[nearCount++] = i;
          const gx = Math.min(gridCols - 1, Math.max(0, (sx[i] / cellSize) | 0));
          const gy = Math.min(gridRows - 1, Math.max(0, (sy[i] / cellSize) | 0));
          const cell = gy * gridCols + gx;
          gridNext[i] = gridHead[cell];
          gridHead[cell] = i;
        }

        // Spring back toward idle home position
        svx[i] = (svx[i] + (idleX - sx[i]) * springK) * damping;
        svy[i] = (svy[i] + (idleY - sy[i]) * springK) * damping;
        sx[i] += svx[i] * dtFactor;
        sy[i] += svy[i] * dtFactor;

        const twinkle = 0.85 + 0.15 * Math.sin(elapsedSec * twinkleSpeed[i] + twinklePhase[i]);
        const alpha = Math.min(
          1,
          (baseAlpha[i] * twinkle + proximity * (1 - baseAlpha[i])) * loadProgress
        );
        starAlphaCache[i] = alpha;

        const col = palette[starColor[i]];
        const r = starSize[i];

        // Soft rank-colored glow when energized by spark
        if (proximity > 0.15) {
          ctx!.fillStyle = `rgba(${col.css},${(proximity * 0.22 * loadProgress).toFixed(3)})`;
          ctx!.beginPath();
          ctx!.arc(sx[i], sy[i], r * (2.6 + proximity * 2.2), 0, Math.PI * 2);
          ctx!.fill();
        }

        ctx!.fillStyle = `rgba(${col.css},${alpha.toFixed(3)})`;
        ctx!.beginPath();
        ctx!.arc(sx[i], sy[i], r, 0, Math.PI * 2);
        ctx!.fill();
      }

      // 2. Constellation edges via spatial grid with 300ms fade
      edgeSeen.fill(0, 0, edgeCount);
      starLineCount.fill(0, 0, activeStars);

      for (let n = 0; n < nearCount; n++) {
        const a = nearStars[n];
        if (starLineCount[a] >= FORGE_FIELD_CONSTANTS.MAX_LINES_PER_STAR) continue;

        const gx = Math.min(gridCols - 1, Math.max(0, (sx[a] / cellSize) | 0));
        const gy = Math.min(gridRows - 1, Math.max(0, (sy[a] / cellSize) | 0));

        const minY = gy > 0 ? gy - 1 : 0;
        const maxY = gy + 1 < gridRows ? gy + 1 : gridRows - 1;
        const minX = gx > 0 ? gx - 1 : 0;
        const maxX = gx + 1 < gridCols ? gx + 1 : gridCols - 1;

        for (let cy = minY; cy <= maxY; cy++) {
          for (let cx = minX; cx <= maxX; cx++) {
            let b = gridHead[cy * gridCols + cx];
            while (b !== -1) {
              if (
                b > a &&
                starLineCount[a] < FORGE_FIELD_CONSTANTS.MAX_LINES_PER_STAR &&
                starLineCount[b] < FORGE_FIELD_CONSTANTS.MAX_LINES_PER_STAR
              ) {
                const dx = sx[a] - sx[b];
                const dy = sy[a] - sy[b];
                const dSq = dx * dx + dy * dy;
                if (dSq < lineDistSq) {
                  const idx = findOrAddEdge((a << 8) | b);
                  if (idx !== -1) {
                    edgeSeen[idx] = 1;
                    starLineCount[a]++;
                    starLineCount[b]++;
                  }
                }
              }
              b = gridNext[b];
            }
          }
        }
      }

      const fadeStep = dtMs / FORGE_FIELD_CONSTANTS.LINE_FADE_MS;
      ctx!.lineWidth = 0.6;
      for (let e = edgeCount - 1; e >= 0; e--) {
        if (edgeSeen[e]) {
          edgeAlpha[e] = Math.min(1, edgeAlpha[e] + fadeStep);
        } else {
          edgeAlpha[e] = Math.max(0, edgeAlpha[e] - fadeStep);
        }

        if (edgeAlpha[e] <= 0.005) {
          const last = edgeCount - 1;
          if (e !== last) {
            edgeKey[e] = edgeKey[last];
            edgeAlpha[e] = edgeAlpha[last];
            edgeSeen[e] = edgeSeen[last];
          }
          edgeCount--;
          continue;
        }

        const key = edgeKey[e];
        const a = key >> 8;
        const b = key & 0xff;
        const dist = Math.hypot(sx[a] - sx[b], sy[a] - sy[b]);
        const distFade = Math.max(0, 1 - dist / lineDist);
        const alpha =
          FORGE_FIELD_CONSTANTS.LINE_MAX_OPACITY *
          edgeAlpha[e] *
          distFade *
          sparkIntensity;
        if (alpha <= 0.004) continue;

        const blendCss = blended[starColor[a] * paletteLen + starColor[b]];
        ctx!.strokeStyle = `rgba(${blendCss},${alpha.toFixed(3)})`;
        ctx!.beginPath();
        ctx!.moveTo(sx[a], sy[a]);
        ctx!.lineTo(sx[b], sy[b]);
        ctx!.stroke();
      }

      // 3. Comet trail (warm gold tapered segments)
      if (trailCount > 1) {
        ctx!.lineCap = 'round';
        for (let t = 1; t < trailCount; t++) {
          const i0 = (trailHead - trailCount + t - 1 + trailLen) % trailLen;
          const i1 = (trailHead - trailCount + t + trailLen) % trailLen;
          const progress = t / trailCount;
          ctx!.strokeStyle = `rgba(251,191,36,${(progress * 0.28 * sparkIntensity).toFixed(3)})`;
          ctx!.lineWidth = progress * 2.2;
          ctx!.beginPath();
          ctx!.moveTo(trailX[i0], trailY[i0]);
          ctx!.lineTo(trailX[i1], trailY[i1]);
          ctx!.stroke();
        }
      }

      // 4. Cursor spark glow + bright core
      const glowR = FORGE_FIELD_CONSTANTS.SPARK_GLOW_RADIUS;
      const grad = ctx!.createRadialGradient(sparkX, sparkY, 0, sparkX, sparkY, glowR);
      grad.addColorStop(0, `rgba(255,248,225,${(0.15 * sparkIntensity).toFixed(3)})`);
      grad.addColorStop(0.35, `rgba(251,191,36,${(0.07 * sparkIntensity).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(251,191,36,0)');
      ctx!.fillStyle = grad;
      ctx!.beginPath();
      ctx!.arc(sparkX, sparkY, glowR, 0, Math.PI * 2);
      ctx!.fill();

      ctx!.fillStyle = `rgba(255,251,235,${(0.85 * sparkIntensity).toFixed(3)})`;
      ctx!.beginPath();
      ctx!.arc(sparkX, sparkY, 2.2, 0, Math.PI * 2);
      ctx!.fill();

      // 5. Click/tap shockwaves
      for (let w = 0; w < MAX_WAVES; w++) {
        if (!waveActive[w]) continue;
        waveAge[w] += dtMs;
        const p = waveAge[w] / FORGE_FIELD_CONSTANTS.SHOCKWAVE_DURATION_MS;
        if (p >= 1) {
          waveActive[w] = 0;
          continue;
        }
        const eased = 1 - (1 - p) * (1 - p);
        const radius = 8 + eased * 220;
        const alpha = 0.4 * (1 - p);
        ctx!.strokeStyle = `rgba(253,230,138,${alpha.toFixed(3)})`;
        ctx!.lineWidth = 1.25;
        ctx!.beginPath();
        ctx!.arc(waveX[w], waveY[w], radius, 0, Math.PI * 2);
        ctx!.stroke();
      }

      // 6. Shockwave spark particles
      for (let p = 0; p < MAX_PARTICLES; p++) {
        if (!partActive[p]) continue;
        partAge[p] += dtMs;
        const prog = partAge[p] / FORGE_FIELD_CONSTANTS.SHOCK_PARTICLE_DURATION_MS;
        if (prog >= 1) {
          partActive[p] = 0;
          continue;
        }
        partVx[p] *= Math.pow(0.94, dtFactor);
        partVy[p] *= Math.pow(0.94, dtFactor);
        partX[p] += partVx[p] * dtFactor;
        partY[p] += partVy[p] * dtFactor;

        const col = palette[partColor[p]];
        ctx!.fillStyle = `rgba(${col.css},${(0.9 * (1 - prog)).toFixed(3)})`;
        ctx!.beginPath();
        ctx!.arc(partX[p], partY[p], 1.5 * (1 - prog * 0.4), 0, Math.PI * 2);
        ctx!.fill();
      }

      rafId = requestAnimationFrame(frame);
    }

    function startLoop() {
      if (prefersReducedMotion) {
        drawStaticReducedFrame();
        return;
      }
      if (!rafId && inView && tabVisible) {
        prevTime = performance.now();
        rafId = requestAnimationFrame(frame);
      }
    }

    function stopLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    measureAndResize(true);
    startLoop();

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        measureAndResize(false);
        if (prefersReducedMotion) {
          drawStaticReducedFrame();
        }
      }, 120);
    });
    resizeObserver.observe(hero);

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        inView = Boolean(entry && entry.isIntersecting);
        if (inView) {
          startLoop();
        } else {
          stopLoop();
        }
      },
      { threshold: 0 }
    );
    intersectionObserver.observe(hero);

    const onVisibilityChange = () => {
      tabVisible = !document.hidden;
      if (tabVisible) {
        startLoop();
      } else {
        stopLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const onReducedMotionChange = () => {
      prefersReducedMotion = reducedMotionMq.matches;
      if (prefersReducedMotion) {
        stopLoop();
        drawStaticReducedFrame();
      } else {
        startLoop();
      }
    };
    reducedMotionMq.addEventListener('change', onReducedMotionChange);

    const updateFromPointer = (clientX: number, clientY: number) => {
      const rect = hero.getBoundingClientRect();
      pointerX = clientX - rect.left;
      pointerY = clientY - rect.top;
      lastMoveAt = performance.now();
      if (!isMobileOrCoarse) {
        updateHeadlineLight(clientX, clientY, true);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      pointerInside = true;
      updateFromPointer(e.clientX, e.clientY);
    };

    const onPointerLeave = () => {
      pointerInside = false;
      updateHeadlineLight(0, 0, false);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (prefersReducedMotion) return;
      const target = e.target as Element | null;
      if (target && target.closest('a, button, [role="button"], input, select, textarea')) {
        return;
      }
      const rect = hero.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      if (e.pointerType === 'touch') {
        touchActive = true;
        pointerX = cx;
        pointerY = cy;
        lastMoveAt = performance.now();
      }
      spawnShockwave(cx, cy, performance.now());
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        const t = e.touches[0];
        const rect = hero.getBoundingClientRect();
        touchActive = true;
        pointerX = t.clientX - rect.left;
        pointerY = t.clientY - rect.top;
        lastMoveAt = performance.now();
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        const t = e.touches[0];
        const rect = hero.getBoundingClientRect();
        pointerX = t.clientX - rect.left;
        pointerY = t.clientY - rect.top;
        lastMoveAt = performance.now();
      }
    };

    const onTouchEnd = () => {
      touchActive = false;
    };

    hero.addEventListener('pointermove', onPointerMove, { passive: true });
    hero.addEventListener('pointerleave', onPointerLeave, { passive: true });
    hero.addEventListener('pointerdown', onPointerDown, { passive: true });
    hero.addEventListener('touchstart', onTouchStart, { passive: true });
    hero.addEventListener('touchmove', onTouchMove, { passive: true });
    hero.addEventListener('touchend', onTouchEnd, { passive: true });
    hero.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      stopLoop();
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reducedMotionMq.removeEventListener('change', onReducedMotionChange);
      hero.removeEventListener('pointermove', onPointerMove);
      hero.removeEventListener('pointerleave', onPointerLeave);
      hero.removeEventListener('pointerdown', onPointerDown);
      hero.removeEventListener('touchstart', onTouchStart);
      hero.removeEventListener('touchmove', onTouchMove);
      hero.removeEventListener('touchend', onTouchEnd);
      hero.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [heroRef, headlineRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full z-0"
    />
  );
}
