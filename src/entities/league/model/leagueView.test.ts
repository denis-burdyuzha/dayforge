import { describe, expect, it } from "vitest";

import { mapLeagueResult, mapMyLeague } from "./leagueTypes";
import { formatCountdown, memberZone, weekRangeLabel } from "./leagueView";

describe("leagueView", () => {
  it("zones: only with zonesActive; top-5 up, last 5 down", () => {
    expect(memberZone(1, 25, true)).toBe("up");
    expect(memberZone(5, 25, true)).toBe("up");
    expect(memberZone(6, 25, true)).toBeNull();
    expect(memberZone(20, 25, true)).toBeNull();
    expect(memberZone(21, 25, true)).toBe("down");
    expect(memberZone(1, 8, false)).toBeNull();
  });

  it("countdown: days + hours, hours + minutes, minutes, past → 0 мин", () => {
    const now = new Date("2026-12-02T10:00:00Z");
    expect(formatCountdown("2026-12-05T15:30:00Z", now)).toBe("3 дн 5 ч");
    expect(formatCountdown("2026-12-02T15:12:00Z", now)).toBe("5 ч 12 мин");
    expect(formatCountdown("2026-12-02T10:12:30Z", now)).toBe("12 мин");
    expect(formatCountdown("2026-12-01T10:00:00Z", now)).toBe("0 мин");
  });

  it("week label: one month / across months", () => {
    expect(weekRangeLabel("2026-11-23")).toBe("23–29 нояб.");
    expect(weekRangeLabel("2026-11-30")).toBe("30 нояб. – 6 дек.");
  });

  it("maps the RPC payloads (unknown values → safe defaults)", () => {
    const league = mapMyLeague({
      week_start: "2026-11-30",
      division: 9,
      group_size: 2,
      zones_active: false,
      me: { rank: 2, points: 7, today: { report: 5, plan: 2, total: 7 } },
      members: [{ user_id: "a", class: "dragon", rank: 1, points: 9, is_me: false }],
    });
    expect(league.division).toBe(1);
    expect(league.me.today.total).toBe(7);
    expect(league.members[0]).toMatchObject({ userId: "a", classId: null, isFriend: false });
    expect(mapLeagueResult(null)).toBeNull();
    expect(
      mapLeagueResult({
        week_start: "2026-11-23",
        result: "promoted",
        old_division: 2,
        new_division: 3,
        award_place: 4,
      }),
    ).toMatchObject({ result: "promoted", newDivision: 3, awardPlace: null });
  });
});
