/**
 * Pure logic of the rune ring: rune visual state by value and ring geometry.
 */

import { ATTRIBUTE_ORDER } from "../../model/aspect";
import type { AttributeKey } from "../../model/types";

export const RUNE_SIZE = 28;
export const ASPECT_RUNE_SCALE = 1.15;
export const RING_RADIUS_FACTOR = 0.46;
export const RUNE_INACTIVE_COLOR = "#64748b";

/**
 * The 1–100 scale (docs/ai-context/attributes.md): 0: 1 grey · 1: 2–24 lit (opacity 0.7 → 0.85) · 2: 25–49 + frame ·
 * 3: 50–79 + glow 4px · 4: 80–99 + glow 8px · 5: 100 — the maximum with ticks
 */
export type RuneLevel = 0 | 1 | 2 | 3 | 4 | 5;

export function getRuneLevel(v: number): RuneLevel {
  if (v >= 100) return 5;
  if (v >= 80) return 4;
  if (v >= 50) return 3;
  if (v >= 25) return 2;
  if (v >= 2) return 1;
  return 0;
}

export interface RuneVisual {
  level: RuneLevel;
  /** glyph colour (attribute colour, grey when inactive) */
  active: boolean;
  opacity: number;
  frame: boolean;
  frameOpacity: number;
  /** glow radius in px (0 = no glow) */
  glow: number;
  ticks: boolean;
}

export function getRuneVisual(v: number): RuneVisual {
  const level = getRuneLevel(v);
  switch (level) {
    case 0:
      return {
        level,
        active: false,
        opacity: 0.25,
        frame: false,
        frameOpacity: 0,
        glow: 0,
        ticks: false,
      };
    case 1:
      return {
        level,
        active: true,
        opacity: 0.7 + ((Math.min(24, Math.max(2, v)) - 2) / 22) * 0.15,
        frame: false,
        frameOpacity: 0,
        glow: 0,
        ticks: false,
      };
    case 2:
      return {
        level,
        active: true,
        opacity: 0.9,
        frame: true,
        frameOpacity: 0.6,
        glow: 0,
        ticks: false,
      };
    case 3:
      return {
        level,
        active: true,
        opacity: 0.9,
        frame: true,
        frameOpacity: 0.6,
        glow: 4,
        ticks: false,
      };
    case 4:
      return {
        level,
        active: true,
        opacity: 0.95,
        frame: true,
        frameOpacity: 0.8,
        glow: 8,
        ticks: false,
      };
    case 5:
      return {
        level,
        active: true,
        opacity: 1,
        frame: true,
        frameOpacity: 1,
        glow: 8,
        ticks: true,
      };
  }
}

export interface RunePlacement {
  attribute: AttributeKey;
  /** centre offset from the ring centre, px (y down) */
  x: number;
  y: number;
  /** rendered rune box size, px */
  size: number;
}

export interface RingLayout {
  radius: number;
  runes: RunePlacement[];
}

/** Rune box (square, side `s`) centred at (x, y) overlaps the avatar box centred at 0,0 */
function overlapsAvatar(x: number, y: number, s: number, box: { width: number; height: number }) {
  return Math.abs(x) < box.width / 2 + s / 2 && Math.abs(y) < box.height / 2 + s / 2;
}

/**
 * 7 runes evenly on a circle of radius size × 0.46, strength on top, then clockwise in
 * ATTRIBUTE_ORDER. If any rune would overlap the avatar box, the radius grows to the smallest value
 * at which none does.
 */
export function computeRingLayout(
  size: number,
  avatarBox: { width: number; height: number } | null,
  aspect: AttributeKey | null,
): RingLayout {
  const sizes = ATTRIBUTE_ORDER.map((a) =>
    a === aspect ? RUNE_SIZE * ASPECT_RUNE_SCALE : RUNE_SIZE,
  );
  const place = (r: number): RunePlacement[] =>
    ATTRIBUTE_ORDER.map((attribute, k) => {
      const t = (k / ATTRIBUTE_ORDER.length) * Math.PI * 2;
      return { attribute, x: r * Math.sin(t), y: -r * Math.cos(t), size: sizes[k]! };
    });

  let radius = size * RING_RADIUS_FACTOR;
  if (avatarBox) {
    for (let guard = 0; guard < 2000; guard++) {
      const runes = place(radius);
      if (!runes.some((p) => overlapsAvatar(p.x, p.y, p.size, avatarBox))) break;
      radius += 0.5;
    }
  }
  return { radius, runes: place(radius) };
}

/** Aspect sigil diameter relative to the rune-ring area */
export const ASPECT_SIGIL_FACTOR = 0.78;

/** Aspect sigil opacity by the aspect value: 10 → 0.18, 100 → 0.45, linear */
export function getSigilOpacity(value: number): number {
  const t = Math.min(1, Math.max(0, (value - 10) / 90));
  return 0.18 + 0.27 * t;
}

/** Aspect sigil line width, px: 3 at value 10 → 5 at 100, linear */
export function getSigilStrokePx(value: number): number {
  const t = Math.min(1, Math.max(0, (value - 10) / 90));
  return 3 + 2 * t;
}

/** Aspect sigil glow radius, px — the rune steps: none below 50, 6px from 50, 10px from 80 */
export function getSigilGlowPx(value: number): number {
  if (value >= 80) return 10;
  if (value >= 50) return 6;
  return 0;
}
