import { describe, expect, it } from "vitest";

import { daysOnTheWay, showcaseStats } from "./showcaseStats";

const now = new Date("2026-11-28T12:00:00Z");

describe("showcase stats", () => {
  it("days on the way: at least 1", () => {
    expect(daysOnTheWay("2026-11-28T08:00:00Z", now)).toBe(1);
    expect(daysOnTheWay("2026-11-26T12:00:00Z", now)).toBe(2);
    expect(daysOnTheWay("garbage", now)).toBe(1);
  });

  it("the line with plurals; hours rounded; streak only from 2", () => {
    expect(
      showcaseStats({ createdAt: "2026-11-07T12:00:00Z", skillHours: [10.4, 2.3], streak: 1, now }),
    ).toEqual(["21 день в пути", "13 часов", "2 навыка"]);
    expect(
      showcaseStats({ createdAt: "2026-11-26T12:00:00Z", skillHours: [0.6], streak: 5, now }),
    ).toEqual(["2 дня в пути", "1 час", "1 навык", "серия 5"]);
    expect(
      showcaseStats({ createdAt: "2026-11-28T00:00:00Z", skillHours: [], streak: 0, now }),
    ).toEqual(["1 день в пути", "0 часов", "0 навыков"]);
  });
});
