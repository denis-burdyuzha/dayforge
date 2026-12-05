import { describe, expect, it } from "vitest";

import { WOLF_FX_MATRIX } from "./creatures/wolf/wolfFxMatrix";
import { assetTierForLevel, pickTierFx, tierHalfwaySteps } from "./tierFx";

describe("tier FX", () => {
  it("halfway steps: tier 2 ≥ 6, tier 3 ≥ 15, tier 4 ≥ 27, tier 5 ≥ 50 and ≥ 75", () => {
    const at = (l: number) => tierHalfwaySteps(l);
    expect([1, 2, 5, 6, 9, 10, 14, 15, 19, 20, 26, 27, 34, 35, 49, 50, 74, 75, 99].map(at)).toEqual(
      [0, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 2, 2],
    );
  });

  it("each asset tier uses its own base entry; halfway: rim +0.1, +2 particles, aura ×1.15", () => {
    expect(pickTierFx(WOLF_FX_MATRIX, 20)).toEqual(WOLF_FX_MATRIX[35]); // tier 4 = the L4 asset config
    expect(pickTierFx(WOLF_FX_MATRIX, 35)).toEqual(WOLF_FX_MATRIX[50]);
    const base = WOLF_FX_MATRIX[10];
    const half = pickTierFx(WOLF_FX_MATRIX, 15);
    expect(half.rimGlowOpacity).toBeCloseTo(base.rimGlowOpacity + 0.1);
    expect(half.particles.count).toBe(base.particles.count + 2);
    expect(half.auraOpacity).toBeCloseTo(base.auraOpacity * 1.15);
    const top = pickTierFx(WOLF_FX_MATRIX, 75);
    expect(top.particles.count).toBe(WOLF_FX_MATRIX[50].particles.count + 4);
    expect(top.rimGlowOpacity).toBeLessThanOrEqual(1);
    expect(top.auraOpacity).toBeLessThanOrEqual(1);
  });

  it("FX never weakens when the level goes up inside a tier", () => {
    for (let l = 1; l < 100; l++) {
      if (assetTierForLevel(l) !== assetTierForLevel(l + 1)) continue;
      const a = pickTierFx(WOLF_FX_MATRIX, l);
      const b = pickTierFx(WOLF_FX_MATRIX, l + 1);
      expect(b.particles.count).toBeGreaterThanOrEqual(a.particles.count);
      expect(b.rimGlowOpacity).toBeGreaterThanOrEqual(a.rimGlowOpacity);
    }
  });
});
