import { describe, expect, it } from "vitest";

import type { Alliance, Challenge } from "./challengeTypes";
import { mapChallenge, mapChallengeInvite, mapSeals } from "./challengeTypes";
import {
  allianceDefaultTitle,
  attentionCount,
  challengePhrase,
  challengeShareText,
  challengeUrl,
  conditionText,
  daysLeft,
  daysLeftLabel,
  daysWord,
  formatScore,
  genitive,
  isAllianceInvite,
  lateJoinLabel,
  suggestedTarget,
} from "./challengeView";

describe("genitive", () => {
  it.each([
    ["Английский", "Английского"],
    ["Бег", "Бега"],
    ["Йога", "Йоги"],
    ["Гитара", "Гитары"],
    ["Чтение", "Чтения"],
    ["Медитация", "Медитации"],
    ["Программирование", "Программирования"],
    ["Английский язык", "Английский язык"],
    ["English", "English"],
    ["C++", "C++"],
  ])("%s → %s", (input, expected) => {
    expect(genitive(input)).toBe(expected);
  });
});

describe("texts", () => {
  it("days", () => {
    expect([1, 3, 7, 11, 21, 22].map(daysWord)).toEqual([
      "1 день",
      "3 дня",
      "7 дней",
      "11 дней",
      "21 день",
      "22 дня",
    ]);
  });

  it("the phrase of the sheet", () => {
    expect(challengePhrase("Лиса", "Волк", "skill_hours", "Английский", 7)).toBe(
      "Лиса против Волк: кто больше часов «Английского» за 7 дней",
    );
    expect(challengePhrase("Лиса", null, "plan_days", null, 3)).toBe(
      "Лиса против соперника: кто больше дней с выполненным планом за 3 дня",
    );
    expect(conditionText("league_points", null, 7)).toBe("кто наберёт больше очков лиги за 7 дней");
  });

  it("the share text: class animal, conditions, url", () => {
    const url = challengeUrl("https://dayforge.app", "ABCDEFGHJKMN");
    expect(url).toBe("https://dayforge.app/challenge/ABCDEFGHJKMN");
    expect(challengeShareText("explorer", "skill_hours", "Английский", 7, url)).toBe(
      "Бросаю тебе вызов в Dayforge 🦊: кто больше часов «Английского» за 7 дней? Принимай 👇 " +
        "https://dayforge.app/challenge/ABCDEFGHJKMN",
    );
    expect(challengeShareText(null, "plan_days", null, 3, url)).toMatch(
      /^Бросаю тебе вызов в Dayforge: /,
    );
  });

  it("scores and days left", () => {
    expect(formatScore("skill_hours", 7.46)).toBe("7,5 ч");
    expect(formatScore("league_points", 44.6)).toBe("45");
    expect(daysLeft("2026-12-10", "2026-12-04")).toBe(7);
    expect(daysLeft("2026-12-04", "2026-12-04")).toBe(1);
    expect(daysLeft("2026-12-03", "2026-12-04")).toBe(0);
    expect(daysLeftLabel(1)).toBe("Последний день");
    expect(daysLeftLabel(0)).toBe("Подводим итоги");
    expect(daysLeftLabel(5)).toBe("Осталось 5 дней");
  });

  it("alliance defaults", () => {
    expect(allianceDefaultTitle("attribute_hours", null, "endurance")).toBe("Союз Выносливости");
    expect(allianceDefaultTitle("skill_hours", "Английский", null)).toBe("Союз «Английского»");
    expect(suggestedTarget(3)).toBe(15);
    expect(suggestedTarget(100)).toBe(300);
  });
});

describe("attention", () => {
  const ch = (over: Partial<Challenge>): Challenge =>
    ({ ...mapChallenge({ id: "x", role: "creator", status: "active" }), ...over }) as Challenge;
  const al = (over: Partial<Alliance>): Alliance =>
    ({ status: "active", myStatus: "joined", resultSeen: false, members: [], ...over }) as Alliance;

  it("counts incoming, invitations and unseen results only", () => {
    expect(
      attentionCount(
        [
          ch({ role: "opponent", status: "pending" }),
          ch({ role: "creator", status: "pending" }),
          ch({ status: "finished", resultSeen: false }),
          ch({ status: "finished", resultSeen: true }),
        ],
        [
          al({ status: "forming", myStatus: "invited" }),
          al({ status: "succeeded", resultSeen: false }),
          al({ status: "failed", resultSeen: true }),
          al({ status: "active" }),
        ],
      ),
    ).toBe(4);
  });

  it("a late join: an active alliance counts as an invitation while days are left", () => {
    expect(isAllianceInvite(al({ status: "active", myStatus: "invited", joinDaysLeft: 2 }))).toBe(
      true,
    );
    expect(isAllianceInvite(al({ status: "active", myStatus: "invited", joinDaysLeft: 0 }))).toBe(
      false,
    );
    expect(isAllianceInvite(al({ status: "forming", myStatus: "invited", joinDaysLeft: 0 }))).toBe(
      true,
    );
    expect(isAllianceInvite(al({ status: "active", myStatus: "joined", joinDaysLeft: 0 }))).toBe(
      false,
    );
    expect(
      attentionCount([], [al({ status: "active", myStatus: "invited", joinDaysLeft: 1 })]),
    ).toBe(1);
    expect(lateJoinLabel(2)).toBe("Ещё может присоединиться (2 дн.)");
  });
});

describe("mappers", () => {
  it("invite: only the public fields", () => {
    const inv = mapChallengeInvite({
      creator_name: "Лиса",
      creator_class: "explorer",
      creator_level: 12,
      creator_tier: 2,
      metric: "skill_hours",
      skill_name: "Английский",
      duration_days: 7,
      status: "pending",
    });
    expect(inv).toEqual({
      creatorName: "Лиса",
      creatorClass: "explorer",
      creatorLevel: 12,
      creatorTier: 2,
      metric: "skill_hours",
      skill: "Английский",
      durationDays: 7,
      status: "pending",
    });
    expect(mapChallengeInvite(null)).toBeNull();
  });

  it("seals", () => {
    expect(mapSeals({ duel_win: 2, alliance: 1 })).toEqual({ duelWin: 2, alliance: 1 });
    expect(mapSeals(null)).toEqual({ duelWin: 0, alliance: 0 });
  });
});
