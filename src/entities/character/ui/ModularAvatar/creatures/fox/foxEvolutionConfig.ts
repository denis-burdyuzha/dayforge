import { assetTierForLevel } from "../../tierFx";
import type { FoxTierIndex } from "./foxZones";

export interface FoxTierConfigItem {
  /** 1..5 - asset tier (L1 curled .. L5 mythic); used to pick zones */
  tierIndex: FoxTierIndex;
  scale: number;
  tx: number;
  ty: number;
  viewBox: string;
  polygonCount: number;
  name: string;
  /** number of aspect accent polygons (eyes + warm tail tips); a test checks it against the data */
  aspectAccentCount: number;
}

/**
 * Canvas fit per tier = shared rule (shared/creatureFit.ts): height 86 % of the 208 field unless the 168 width
 * limits; centred on x = 100, bottom on the ground line y = 212. A test recomputes it from the polygon data.
 */
export const FOX_TIER_CONFIG: Record<1 | 3 | 10 | 35 | 50, FoxTierConfigItem> = {
  1: {
    tierIndex: 1,
    aspectAccentCount: 25,
    scale: 0.4541,
    tx: -3.9784,
    ty: -26.8324,
    viewBox: "0 0 468 767",
    polygonCount: 238,
    name: "Spark / Larval",
  },
  3: {
    tierIndex: 2,
    aspectAccentCount: 61,
    scale: 0.228,
    tx: 5.7422,
    ty: 36.2497,
    viewBox: "0 0 832 818",
    polygonCount: 438,
    name: "Hatchling",
  },
  10: {
    tierIndex: 3,
    aspectAccentCount: 19,
    scale: 0.4038,
    tx: 12.7692,
    ty: 61.7692,
    viewBox: "0 0 445 402",
    polygonCount: 277,
    name: "Young / Awakened",
  },
  35: {
    tierIndex: 4,
    aspectAccentCount: 47,
    scale: 0.3037,
    tx: 32.882,
    ty: 28.8682,
    viewBox: "0 0 443 624",
    polygonCount: 383,
    name: "Ascended",
  },
  50: {
    tierIndex: 5,
    aspectAccentCount: 348,
    scale: 0.151,
    tx: 31.1652,
    ty: 17.8737,
    viewBox: "0 0 912 1312",
    polygonCount: 935,
    name: "Mythic",
  },
};

/** The fox tier config of a level — the shared asset tier thresholds (tierFx.ts assetTierForLevel) */
export function getFoxTierConfigForLevel(level: number): FoxTierConfigItem {
  return getFoxTierConfigByIndex(assetTierForLevel(level));
}

/**
 * Unified resolver for fox tier config accepting either a level number or object { level?, tier? }
 */
export function getFoxTierConfig(
  input?: { level?: number; tier?: number } | number,
): FoxTierConfigItem {
  if (typeof input === "number") {
    return getFoxTierConfigForLevel(input);
  }
  const level = input?.level;
  if (typeof level === "number") {
    return getFoxTierConfigForLevel(level);
  }
  // no level: the 7-step evolution tier (thresholds 1, 3, 5, 10, 20, 35, 50) → its first level
  const tier = input?.tier ?? 1;
  const firstLevel = [1, 1, 3, 5, 10, 20, 35, 50][Math.max(1, Math.min(7, tier))] ?? 1;
  return getFoxTierConfigForLevel(firstLevel);
}

/** Tier config by asset tier index 1..5 */
export function getFoxTierConfigByIndex(tier: FoxTierIndex): FoxTierConfigItem {
  const config = Object.values(FOX_TIER_CONFIG).find((c) => c.tierIndex === tier);
  if (!config) throw new Error(`no fox tier ${tier}`);
  return config;
}
