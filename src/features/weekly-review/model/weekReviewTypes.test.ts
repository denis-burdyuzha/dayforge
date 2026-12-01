import { describe, expect, it } from "vitest";

import {
  formatChange,
  formatHours,
  hasWeekData,
  mapWeekReview,
  previousWeekStart,
} from "./weekReviewTypes";

describe("weekly review helpers", () => {
  it("change vs the previous week: percent only when there was something before", () => {
    expect(formatChange(18.5, 15.2)).toBe("+22% к прошлой");
    expect(formatChange(9, 10)).toBe("−10% к прошлой");
    expect(formatChange(10, 10)).toBe("как на прошлой");
    expect(formatChange(3, 0)).toBe("новое");
    expect(formatChange(0, 0)).toBeNull();
  });

  it("hours with a comma", () => {
    expect(formatHours(18.5)).toBe("18,5 ч");
    expect(formatHours(3)).toBe("3 ч");
  });

  it("previous week's Monday for any day of the week", () => {
    expect(previousWeekStart("2026-11-30")).toBe("2026-11-23"); // Monday
    expect(previousWeekStart("2026-12-02")).toBe("2026-11-23"); // Wednesday
    expect(previousWeekStart("2026-12-06")).toBe("2026-11-23"); // Sunday
  });

  it("an empty week has no data; a report alone is data", () => {
    const empty = mapWeekReview({ week_start: "2026-10-05", plan_completion_pct: null });
    expect(hasWeekData(empty)).toBe(false);
    expect(hasWeekData({ ...empty, reportsCount: 1 })).toBe(true);
    expect(
      mapWeekReview({ league: { rank: 2, group_size: 5, result: "x", division: 3 } }).league,
    ).toEqual({
      rank: 2,
      groupSize: 5,
      result: null,
      division: 3,
    });
  });
});
