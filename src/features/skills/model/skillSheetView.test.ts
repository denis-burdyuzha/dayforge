import { describe, expect, it } from "vitest";

import { lastPracticeLabel, lastSevenDays } from "./skillSheetView";

describe("lastPracticeLabel", () => {
  const today = "2026-12-05";
  const at = (iso: string) => new Date(iso).toISOString();

  it("no practice", () => {
    expect(lastPracticeLabel(null, today, "04:00")).toBe("ещё не занимался");
  });

  it("today / yesterday / N days by the user's day boundary", () => {
    expect(lastPracticeLabel(at("2026-12-05T12:00:00"), today, "04:00")).toBe("сегодня");
    // 02:00 belongs to the previous user day
    expect(lastPracticeLabel(at("2026-12-05T02:00:00"), today, "04:00")).toBe("вчера");
    expect(lastPracticeLabel(at("2026-12-04T15:00:00"), today, "04:00")).toBe("вчера");
    expect(lastPracticeLabel(at("2026-12-02T15:00:00"), today, "04:00")).toBe("3 дня назад");
    expect(lastPracticeLabel(at("2026-11-30T15:00:00"), today, "04:00")).toBe("5 дней назад");
    expect(lastPracticeLabel(at("2026-11-24T15:00:00"), today, "04:00")).toBe("11 дней назад");
    expect(lastPracticeLabel(at("2026-11-14T15:00:00"), today, "04:00")).toBe("21 день назад");
  });
});

describe("lastSevenDays", () => {
  it("ends today, 7 entries", () => {
    const d = lastSevenDays("2026-12-05");
    expect(d).toHaveLength(7);
    expect(d[6]).toEqual({ date: "2026-12-05", weekday: "Сб" });
    expect(d[0]!.date).toBe("2026-11-29");
  });
});
