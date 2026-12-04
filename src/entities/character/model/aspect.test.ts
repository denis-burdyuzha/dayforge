import { describe, expect, it } from "vitest";

import {
  applyAspectGlow,
  ATTRIBUTE_COLORS,
  getAspect,
  getAspectIntensity,
  isWarmAccent,
  NEUTRAL_GLOW_COLOR,
  NEUTRAL_GLOW_INTENSITY,
  resolveAvatarAspect,
} from "./aspect";

const base = {
  strength: 2,
  endurance: 2,
  intelligence: 2,
  focus: 2,
  discipline: 2,
  social: 2,
  creativity: 2,
};

describe("aspect", () => {
  it("picks the maximum attribute when it is ≥ 10 and strictly above the second", () => {
    expect(getAspect({ ...base, strength: 70, endurance: 55, discipline: 40 })).toBe("strength");
    expect(getAspect({ ...base, intelligence: 75, focus: 55, creativity: 30 })).toBe(
      "intelligence",
    );
    expect(getAspect({ ...base, social: 75, creativity: 50 })).toBe("social");
    expect(getAspect({ ...base, creativity: 10 })).toBe("creativity");
  });

  it("returns null when the maximum is < 10", () => {
    expect(getAspect(base)).toBeNull();
    expect(getAspect({ ...base, strength: 9 })).toBeNull();
    expect(getAspect({})).toBeNull();
  });

  it("any tie at the top → null (no order-based tie-break)", () => {
    const all = (v: number) => Object.fromEntries(Object.keys(base).map((k) => [k, v]));
    expect(getAspect(all(9))).toBeNull();
    expect(getAspect(all(100))).toBeNull();
    expect(getAspect({ ...base, social: 17, creativity: 17 })).toBeNull();
    expect(getAspect({ ...base, strength: 42, focus: 42, social: 13 })).toBeNull();
    expect(getAspect({ ...base, strength: 42, focus: 41 })).toBe("strength");
  });

  it("intensity: 10 → 0.35, 100 → 1, linear", () => {
    expect(getAspectIntensity(10)).toBeCloseTo(0.35);
    expect(getAspectIntensity(100)).toBeCloseTo(1);
    expect(getAspectIntensity(55)).toBeCloseTo(0.675);
  });

  it("focus is teal; intelligence keeps the only cyan", () => {
    expect(ATTRIBUTE_COLORS.focus).toBe("#2dd4bf");
    expect(Object.values(ATTRIBUTE_COLORS).filter((c) => c === "#38bdf8")).toHaveLength(1);
  });

  it("glow: no aspect → neutral soft white at 0.5; aspect recolours, floors and scales", () => {
    const tier = { rimOpacity: 0, rimStrokeWidth: 0, auraOpacity: 0, auraRadius: 0 };
    const neutral = applyAspectGlow(tier, null);
    expect(neutral.color).toBe(NEUTRAL_GLOW_COLOR);
    expect(neutral.rimOpacity).toBeCloseTo(0.85 * NEUTRAL_GLOW_INTENSITY);
    const aspect = resolveAvatarAspect({ ...base, social: 100 });
    const g = applyAspectGlow(tier, aspect);
    expect(g.color).toBe(ATTRIBUTE_COLORS.social);
    expect(g.rimOpacity).toBeGreaterThan(neutral.rimOpacity);
    const weak = applyAspectGlow(tier, resolveAvatarAspect({ ...base, social: 10 }));
    expect(weak.rimOpacity).toBeCloseTo(g.rimOpacity * 0.35);
  });

  it("warm accents (fox tail tips) are detected", () => {
    expect(isWarmAccent("#fc762d")).toBe(true);
    expect(isWarmAccent("#3a4a6e")).toBe(false);
  });
});
