/**
 * What the og images show, as one line, and its hash — the images are re-rendered only when it changes
 * (docs/ai-context/public.md). FNV-1a (two 32-bit passes → 16 hex): synchronous, no secure context needed (a phone
 * opening the dev server over plain HTTP has no crypto.subtle).
 */
export interface OgContent {
  name: string;
  classId: string | null;
  level: number;
  tier: number;
  aspect: string | null;
  /** top relics: skill name + tier */
  relics: ReadonlyArray<{ skillName: string; tier: number }>;
  /** «Ранг · Навык» or null */
  title: string | null;
}

/** Bump to re-render everyone's images after a layout change */
export const OG_LAYOUT_VERSION = 1;
export const OG_REFRESH_MS = 24 * 60 * 60 * 1000;

export function ogContentLine(c: OgContent): string {
  return JSON.stringify([
    OG_LAYOUT_VERSION,
    c.name,
    c.classId,
    c.level,
    c.tier,
    c.aspect,
    c.relics.map((r) => `${r.skillName}:${r.tier}`),
    c.title,
  ]);
}

function fnv1a(text: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function ogHash(c: OgContent): string {
  const line = ogContentLine(c);
  return fnv1a(line, 0x811c9dc5) + fnv1a(line, 0x050c5d1f);
}

/**
 * Re-render when there are no images yet, or the content changed and the last upload is ≥ 24 h old
 * (a level-up storm must not re-upload every few minutes).
 */
export function ogNeedsRefresh(input: {
  hash: string;
  storedHash: string | null;
  updatedAt: string | null;
  now: Date;
}): boolean {
  if (!input.updatedAt || !input.storedHash) return true;
  if (input.hash === input.storedHash) return false;
  const last = new Date(input.updatedAt).getTime();
  if (Number.isNaN(last)) return true;
  return input.now.getTime() - last >= OG_REFRESH_MS;
}
