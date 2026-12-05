import { describe, expect, it } from "vitest";

import { formatGainHours, gainLines, mapRecentGains } from "./gainsTypes";

describe("gains", () => {
  it("formats hours with one decimal", () => {
    expect(formatGainHours(1)).toBe("1 ч");
    expect(formatGainHours(1.5)).toBe("1,5 ч");
    expect(formatGainHours(0.75)).toBe("0,8 ч");
    expect(formatGainHours(2.04)).toBe("2 ч");
  });

  it("lists only the non-zero days", () => {
    expect(gainLines(undefined)).toEqual([]);
    expect(gainLines({ today: 0, yesterday: 0 })).toEqual([]);
    expect(gainLines({ today: 0.02, yesterday: 0 })).toEqual([]);
    expect(gainLines({ today: 1.5, yesterday: 0 }).map((l) => l.text)).toEqual(["+1,5 ч сегодня"]);
    expect(gainLines({ today: 1, yesterday: 2 }).map((l) => l.text)).toEqual([
      "+1 ч сегодня",
      "+2 ч вчера",
    ]);
  });

  it("maps the RPC answer", () => {
    expect(mapRecentGains(null)).toEqual({ attributes: {}, skills: {} });
    const g = mapRecentGains({
      today: "2026-12-05",
      yesterday: "2026-12-04",
      attributes: { strength: { today: 1.5, yesterday: null } },
      skills: { s1: { today: 1, yesterday: 0, week: [0, 0, 1] } },
    });
    expect(g.attributes.strength).toEqual({ today: 1.5, yesterday: 0 });
    expect(g.skills.s1!.week).toEqual([0, 0, 0, 0, 0, 0, 1]);
  });
});
