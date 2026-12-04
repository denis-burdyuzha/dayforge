import { describe, expect, it } from "vitest";

import {
  attributeProgress,
  attributeValueForHours,
  formatHoursLeft,
  hoursForAttributeValue,
} from "./attributeScale";

describe("attribute scale 1–100 from hours", () => {
  it("boundaries", () => {
    expect(attributeValueForHours(0)).toBe(1);
    expect(attributeValueForHours(1)).toBe(4);
    expect(attributeValueForHours(10)).toBe(11);
    expect(attributeValueForHours(240)).toBe(49);
    expect(attributeValueForHours(240.1)).toBe(50);
    expect(attributeValueForHours(980.1)).toBe(100);
    expect(attributeValueForHours(2000)).toBe(100);
    expect(attributeValueForHours(-5)).toBe(1);
  });

  it("the inverse: the value n is reached exactly at (n − 1)² / 10 hours", () => {
    for (let n = 1; n <= 100; n++) {
      const h = hoursForAttributeValue(n);
      expect(attributeValueForHours(h), `n=${n}`).toBe(n);
      if (n > 1) expect(attributeValueForHours(h - 0.001), `n=${n}`).toBe(n - 1);
    }
  });

  it("progress to the next value", () => {
    expect(attributeProgress(0)).toEqual({ value: 1, fraction: 0, hoursToNext: 0.1 });
    const p = attributeProgress(10.5); // 11 at 10 h, 12 at 12.1 h
    expect(p.value).toBe(11);
    expect(p.fraction).toBeCloseTo(0.5 / 2.1);
    expect(p.hoursToNext).toBeCloseTo(1.6);
    expect(attributeProgress(1500)).toEqual({ value: 100, fraction: 1, hoursToNext: 0 });
  });

  it("the time left reads naturally", () => {
    expect(formatHoursLeft(0.1)).toBe("6 мин");
    expect(formatHoursLeft(1.6 - 1)).toBe("36 мин");
    expect(formatHoursLeft(attributeProgress(1).hoursToNext)).toBe("36 мин");
    expect(formatHoursLeft(1.5)).toBe("1 ч 30 мин");
    expect(formatHoursLeft(2)).toBe("2 ч");
    expect(formatHoursLeft(19.7)).toBe("20 ч");
  });
});
