import { describe, expect, it } from "vitest";

import { handleErrorMessage, handleFormError, normalizeHandle, publicCharacterUrl } from "./handle";
import {
  mapPublicCharacter,
  publicAvatarParams,
  publicStats,
  publicTitleSkill,
} from "./publicCharacter";

const RAW = {
  name: "Альфа",
  class: "explorer",
  level: 12,
  tier: 3,
  aspect: "strength",
  attributes: {
    strength: 30,
    endurance: 12,
    intelligence: 4,
    focus: 1,
    discipline: 1,
    social: 1,
    creativity: 1,
  },
  title: { rank: "Адепт", skill_name: "бег", icon: "running" },
  relics: [
    { skill_name: "Бег", icon: "running", primary_attribute: "endurance", tier: 2 },
    { skill_name: "Код", icon: null, primary_attribute: "intelligence", tier: 1 },
  ],
  days_in_path: 21,
  total_hours: 48,
  skills_count: 5,
  streak: 7,
  division: 3,
  seals: { duel_win: 2, alliance: 1 },
  league_awards_count: 4,
};

describe("handle rules (client copy of _handle_error's form check)", () => {
  it("form", () => {
    expect(handleFormError("alfa_one")).toBeNull();
    expect(handleFormError("  ALFA ")).toBeNull();
    expect(handleFormError("ab")).toMatch(/от 3/);
    expect(handleFormError("a".repeat(21))).toMatch(/не длиннее 20/);
    expect(handleFormError("ив_ан")).toMatch(/латинские/);
    expect(handleFormError("_abc")).toMatch(/начинаться/);
    expect(handleFormError("abc_")).toMatch(/заканчиваться/);
    expect(handleFormError("a__b")).toMatch(/подряд/);
    expect(normalizeHandle("  Hero_1 ")).toBe("hero_1");
  });

  it("server errors read naturally", () => {
    expect(handleErrorMessage(new Error("HANDLE_TAKEN"))).toBe("Этот ник уже занят");
    expect(handleErrorMessage(new Error("HANDLE_NOT_ALLOWED"))).toMatch(/нельзя/);
    expect(handleErrorMessage(new Error("HANDLE_COOLDOWN"))).toMatch(/раз в 7 дней/);
    expect(handleErrorMessage(new Error("fetch failed"))).toMatch(/связь/);
    expect(publicCharacterUrl("hero", "https://dayforge.app")).toBe("https://dayforge.app/c/hero");
  });
});

describe("public character", () => {
  it("null / not an object → null (private or unknown)", () => {
    expect(mapPublicCharacter(null)).toBeNull();
    expect(mapPublicCharacter("x")).toBeNull();
  });

  it("maps the fields; relics get stable keys", () => {
    const c = mapPublicCharacter(RAW)!;
    expect(c.classId).toBe("explorer");
    expect(c.division).toBe(3);
    expect(c.seals).toEqual({ duelWin: 2, alliance: 1 });
    expect(c.relics.map((r) => [r.skillId, r.skillName, r.tier])).toEqual([
      ["public-0", "Бег", 2],
      ["public-1", "Код", 1],
    ]);
    expect(c.title).toEqual({ rank: "Адепт", skillName: "бег", icon: "running" });
  });

  it("the avatar follows class, level and attributes (aspect from 10)", () => {
    const p = publicAvatarParams(mapPublicCharacter(RAW)!);
    expect(p.evolution.classArchetype).toBe("explorer");
    expect(p.attributeValues.strength).toBe(30);
    expect(p.aspect?.attribute).toBe("strength");
  });

  it("title plate and the numbers line", () => {
    const c = mapPublicCharacter(RAW)!;
    expect(publicTitleSkill(c)).toMatchObject({ name: "Бег", rank: "Адепт", iconKey: "running" });
    expect(publicStats(c)).toEqual(["21 день в пути", "48 часов", "5 навыков", "серия 7"]);
    expect(
      publicStats({ ...c, streak: 1, daysInPath: 1, totalHours: 1.4, skillsCount: 1 }),
    ).toEqual(["1 день в пути", "1 час", "1 навык"]);
    expect(publicTitleSkill({ ...c, title: null })).toBeNull();
  });
});
