import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";

import { prefersReducedMotion } from "./impactCore";
import styles from "./ImpactLayer.module.scss";

export interface BurstOptions {
  /** particles (32 for the showcase hit, 24 for level up / relic, 8 for a rune) */
  count?: number;
  colors?: readonly string[];
  /** flight distance, px */
  minDistance?: number;
  maxDistance?: number;
  /** triangle size (width), px — 10–16 by default */
  minSize?: number;
  maxSize?: number;
}

/** Imperative effects in viewport coordinates (getBoundingClientRect) */
export interface ImpactHandle {
  flash: (color: string, peak?: number) => void;
  burst: (x: number, y: number, options?: BurstOptions) => void;
  shockwave: (x: number, y: number, color: string, diameter?: number) => void;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  size: number;
  color: string;
  born: number;
}

const LIFE_MS = 900;
const GRAVITY = 900; // px/s²

/**
 * A full-screen overlay for the reward «boom»: one canvas for particle bursts (requestAnimationFrame, no React
 * re-render per frame), plus a flash and shockwave rings drawn with Web Animations. With reduced motion every call
 * does nothing.
 */
export const ImpactLayer = forwardRef<ImpactHandle>(function ImpactLayer(_props, ref) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const particles = useRef<Particle[]>([]);
  const frame = useRef<number | null>(null);

  const draw = useCallback(function step() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      frame.current = null;
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const now = performance.now();
    particles.current = particles.current.filter((p) => now - p.born < LIFE_MS);
    for (const p of particles.current) {
      const t = (now - p.born) / 1000;
      const x = p.x + p.vx * t;
      const y = p.y + p.vy * t + 0.5 * GRAVITY * t * t;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - (now - p.born) / LIFE_MS);
      ctx.translate(x, y);
      ctx.rotate(p.rot + p.vr * t);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.moveTo(0, -p.size);
      ctx.lineTo(p.size * 0.87, p.size * 0.5);
      ctx.lineTo(-p.size * 0.87, p.size * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    frame.current = particles.current.length > 0 ? requestAnimationFrame(step) : null;
  }, []);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  useImperativeHandle(
    ref,
    () => ({
      flash(color, peak = 0.7) {
        const root = rootRef.current;
        if (!root || prefersReducedMotion()) return;
        const el = document.createElement("div");
        el.className = styles.flash ?? "";
        el.style.background = color;
        root.appendChild(el);
        el.animate([{ opacity: 0 }, { opacity: peak }, { opacity: 0 }], {
          duration: 250,
          easing: "ease-out",
        }).onfinish = () => el.remove();
      },
      burst(x, y, options = {}) {
        if (prefersReducedMotion()) return;
        const {
          count = 24,
          colors = ["#ffffff"],
          minDistance = 120,
          maxDistance = 260,
          minSize = 10,
          maxSize = 16,
        } = options;
        const now = performance.now();
        for (let i = 0; i < count; i += 1) {
          const angle = Math.random() * Math.PI * 2;
          const dist = minDistance + Math.random() * (maxDistance - minDistance);
          const speed = dist / 0.55; // most of the distance in the first ~0.55 s
          particles.current.push({
            x,
            y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 120,
            rot: Math.random() * Math.PI,
            vr: (Math.random() - 0.5) * 12,
            size: (minSize + Math.random() * (maxSize - minSize)) / 2,
            color: colors[i % colors.length] ?? "#ffffff",
            born: now,
          });
        }
        if (frame.current === null) frame.current = requestAnimationFrame(draw);
      },
      shockwave(x, y, color, diameter = 220) {
        const root = rootRef.current;
        if (!root || prefersReducedMotion()) return;
        const el = document.createElement("div");
        el.className = styles.ring ?? "";
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
        el.style.width = `${diameter}px`;
        el.style.height = `${diameter}px`;
        el.style.borderColor = color;
        el.style.boxShadow = `0 0 24px ${color}`;
        root.appendChild(el);
        el.animate(
          [
            { transform: "translate(-50%, -50%) scale(0.2)", opacity: 0.8 },
            { transform: "translate(-50%, -50%) scale(2.2)", opacity: 0 },
          ],
          { duration: 600, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
        ).onfinish = () => el.remove();
      },
    }),
    [draw],
  );

  return (
    <div ref={rootRef} className={styles.layer} aria-hidden="true" data-testid="impact-layer">
      <canvas ref={canvasRef} className={styles.canvas} />
    </div>
  );
});
