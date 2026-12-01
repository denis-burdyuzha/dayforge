import { describe, expect, it } from "vitest";

import { streakHint } from "./streakTypes";

describe("streakHint", () => {
  it("by the state of today", () => {
    expect(streakHint({ current: 4, todayDone: true })).toBe("Сегодня засчитано");
    expect(streakHint({ current: 4, todayDone: false })).toBe(
      "Сдай вечерний отчёт, чтобы продолжить серию",
    );
    expect(streakHint({ current: 0, todayDone: false })).toBe(
      "Сдай вечерний отчёт — и серия начнётся",
    );
  });
});
