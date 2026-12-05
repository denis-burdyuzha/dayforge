import { describe, expect, it } from "vitest";

import {
  formName,
  frameAvatarParams,
  frameCaption,
  isTierChange,
  mapEvolution,
  newRelicKeys,
  storyDurations,
} from "./evolution";

const RAW = {
  name: "Альфа",
  class: "explorer",
  summary: { days: 9, forms: 2, relics: 1, hours: 12, level: 10 },
  frames: [
    {
      day: 1,
      level: 1,
      tier: 1,
      attributes: { strength: 1, intelligence: 3 },
      aspect: null,
      relics: [],
      caption: "Начало пути",
      events: [{ kind: "start", text: "Начало пути" }],
    },
    {
      day: 9,
      level: 10,
      tier: 2,
      attributes: { strength: 12, intelligence: 30 },
      aspect: "intelligence",
      relics: [
        { skill_name: "Английский", icon: "language", primary_attribute: "intelligence", tier: 2 },
      ],
      caption: "Новая форма",
      events: [
        { kind: "tier", text: "Новая форма" },
        { kind: "bogus", text: "x" },
        { kind: "relic", text: "Реликвия: Английский II" },
      ],
    },
  ],
};

describe("evolution", () => {
  it("maps the payload: class, frames, relics, known events only", () => {
    const e = mapEvolution(RAW);
    expect(e?.name).toBe("Альфа");
    expect(e?.classId).toBe("explorer");
    expect(e?.frames).toHaveLength(2);
    const f = e!.frames[1]!;
    expect(f.day).toBe(9);
    expect(f.attributes).toEqual({ strength: 12, intelligence: 30 });
    expect(f.relics[0]).toMatchObject({ skillName: "Английский", tier: 2 });
    expect(f.events.map((x) => x.kind)).toEqual(["tier", "relic"]);
    expect(isTierChange(f)).toBe(true);
    expect(isTierChange(e!.frames[0]!)).toBe(false);
  });

  it("null / garbage → null; unknown class → null class; no frames → []", () => {
    expect(mapEvolution(null)).toBeNull();
    expect(mapEvolution("x")).toBeNull();
    expect(mapEvolution({ name: "Б", class: "robot" })).toEqual({
      name: "Б",
      classId: null,
      frames: [],
      summary: null,
    });
  });

  it("story pace: opening 2.4 s, a new form 2.4 s, other frames 1.4 s", () => {
    const e = mapEvolution(RAW)!;
    expect(storyDurations(e.frames)).toEqual([2400, 2400]);
    expect(storyDurations([e.frames[0]!, { ...e.frames[1]!, events: [] }])).toEqual([2400, 1400]);
  });

  it("summary, form names, captions, new relics", () => {
    const e = mapEvolution(RAW)!;
    expect(e.summary).toEqual({ days: 9, forms: 2, relics: 1, hours: 12, level: 10 });
    expect(mapEvolution({ name: "x", frames: [] })!.summary).toBeNull();
    expect(formName("warrior", 1)).toBe("Волчонок");
    expect(formName("warrior", 5)).toBe("Ульфхеднар");
    expect(formName("explorer", 5)).toBe("Кицунэ");
    expect(frameCaption("warrior", e.frames[1]!)).toBe("Новая форма: Молодой волк");
    expect(frameCaption("warrior", e.frames[0]!)).toBe("Начало пути");
    expect([...newRelicKeys(e.frames[0], e.frames[1]!)]).toEqual(["Английский:2"]);
    expect(newRelicKeys(undefined, e.frames[1]!).size).toBe(0);
  });

  it("frame avatar follows the frame's level and attributes", () => {
    const e = mapEvolution(RAW)!;
    const p = frameAvatarParams(e.name, e.classId, e.frames[1]!);
    expect(p.evolution.level).toBe(10);
    expect(p.attributeValues.intelligence).toBe(30);
  });
});
