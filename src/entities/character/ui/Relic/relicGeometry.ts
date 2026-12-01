/**
 * The shared low-poly cut of every relic: a pointy-top hexagon (viewBox 0…100) split into 12 triangular facets
 * around an inner hexagon — the dark «table» that holds the skill icon. Vertices are fixed (Zero Mesh Mutation):
 * tiers differ only by material. Light comes from the top left; a facet's brightness follows its outward direction.
 */
import type { RelicTier } from "../../model/relics";

export interface Facet {
  points: string;
  /** −1 (in shadow) … 1 (facing the light) */
  light: number;
}

const C = 50;
const OUTER = 47;
const INNER = 24;
const LIGHT_ANGLE = (-135 * Math.PI) / 180; // top left

const vertex = (r: number, i: number): [number, number] => {
  const a = ((-90 + 60 * i) * Math.PI) / 180;
  return [C + r * Math.cos(a), C + r * Math.sin(a)];
};

const fmt = (p: [number, number]) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;

function facetLight(points: [number, number][]): number {
  const cx = points.reduce((s, p) => s + p[0], 0) / points.length - C;
  const cy = points.reduce((s, p) => s + p[1], 0) / points.length - C;
  return Math.cos(Math.atan2(cy, cx) - LIGHT_ANGLE);
}

export const RELIC_FACETS: readonly Facet[] = (() => {
  const out: Facet[] = [];
  for (let i = 0; i < 6; i += 1) {
    const o1 = vertex(OUTER, i);
    const o2 = vertex(OUTER, i + 1);
    const i1 = vertex(INNER, i);
    const i2 = vertex(INNER, i + 1);
    // the outer triangle leans a bit more to the light than the inner one → two tones per side
    const a: [number, number][] = [o1, o2, i1];
    const b: [number, number][] = [o2, i2, i1];
    out.push({ points: a.map(fmt).join(" "), light: facetLight(a) });
    out.push({ points: b.map(fmt).join(" "), light: facetLight(b) * 0.7 - 0.15 });
  }
  return out;
})();

export const RELIC_OUTLINE = Array.from({ length: 6 }, (_, i) => fmt(vertex(OUTER, i))).join(" ");
export const RELIC_TABLE = Array.from({ length: 6 }, (_, i) => fmt(vertex(INNER - 1, i))).join(" ");
/** share of the relic box the table (icon area) takes */
export const RELIC_TABLE_SHARE = (INNER * 2) / 100;

/** base colours of tiers I–III (IV — the attribute colour) */
export const RELIC_MATERIAL: Readonly<Record<Exclude<RelicTier, 4>, string>> = {
  1: "#b08d57",
  2: "#c7ced8",
  3: "#f5c542",
};

const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** a facet tone: lighter towards white in the light, darker towards black in shadow */
export function shadeFacet(base: string, light: number): string {
  const [r, g, b] = hexToRgb(base);
  const k = Math.max(-1, Math.min(1, light));
  const mix = (c: number) => Math.round(k >= 0 ? c + (255 - c) * k * 0.45 : c * (1 + k * 0.55));
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

/** The main colour of a relic's material: I–III metals, IV the skill's main attribute colour */
export function relicMaterialColor(tier: RelicTier, attributeColor: string): string {
  return tier === 4 ? attributeColor : RELIC_MATERIAL[tier];
}
