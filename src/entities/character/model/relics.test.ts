import { describe, expect, it } from "vitest";

import {
  mapRelics,
  nextRelic,
  relicProgressText,
  relicTierForHours,
  relicTooltip,
  romanTier,
  topRelics,
} from "./relics";

describe("relic tiers", () => {
  it("thresholds 10 / 50 / 150 / 500", () => {
    expect([0, 9.9, 10, 49, 50, 149, 150, 499, 500, 900].map(relicTierForHours)).toEqual([
      0, 0, 1, 1, 2, 2, 3, 3, 4, 4,
    ]);
    expect(romanTier(3)).toBe("III");
  });

  it("progress text", () => {
    expect(relicProgressText(7, 0)).toBe("До бронзы 3 ч");
    expect(relicProgressText(43, 1)).toBe("До серебра 7 ч");
    expect(relicProgressText(63, 2)).toBe("До золота 87 ч");
    expect(relicProgressText(612, 4)).toBe("Высшая ступень");
    expect(nextRelic(612, 4)).toBeNull();
  });

  it("tooltip line", () => {
    const r = {
      skillId: "s",
      skillName: "Английский",
      icon: null,
      primaryAttribute: "intelligence",
      tier: 2 as const,
      hours: 63,
    };
    expect(relicTooltip(r)).toBe("Реликвия II · Английский · 63 ч · до золота 87 ч");
    expect(relicTooltip({ ...r, tier: 4, hours: 520 })).toBe(
      "Реликвия IV · Английский · 520 ч · Высшая ступень",
    );
  });

  it("mapping drops junk; top relics: tier desc, hours desc, 3 at most", () => {
    expect(mapRelics([{ skill_id: "a", skill_name: "A", tier: 7 }, null])).toEqual([]);
    const top = topRelics([
      {
        skillId: "1",
        name: "A",
        icon: null,
        primaryAttribute: null,
        hours: 12,
        currentTier: 1,
        nextThreshold: 50,
      },
      {
        skillId: "2",
        name: "B",
        icon: null,
        primaryAttribute: null,
        hours: 160,
        currentTier: 3,
        nextThreshold: 500,
      },
      {
        skillId: "3",
        name: "C",
        icon: null,
        primaryAttribute: null,
        hours: 3,
        currentTier: 0,
        nextThreshold: 10,
      },
      {
        skillId: "4",
        name: "D",
        icon: null,
        primaryAttribute: null,
        hours: 40,
        currentTier: 1,
        nextThreshold: 50,
      },
      {
        skillId: "5",
        name: "E",
        icon: null,
        primaryAttribute: null,
        hours: 55,
        currentTier: 2,
        nextThreshold: 150,
      },
    ]);
    expect(top.map((r) => r.skillName)).toEqual(["B", "E", "D"]);
  });
});
