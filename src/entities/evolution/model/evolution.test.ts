import { describe, expect, it } from "vitest";

import {
  frameAvatarParams,
  frameDurationMs,
  isTierChange,
  mapEvolution,
  REPLAY_MAX_MS,
  REPLAY_MIN_MS,
} from "./evolution";

const RAW = {
  name: "Альфа",
  class: "explorer",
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
    });
  });

  it("the whole replay is 10–15 s", () => {
    expect(frameDurationMs(0)).toBe(0);
    for (const n of [2, 3, 5, 8, 10, 12]) {
      const total = frameDurationMs(n) * n;
      expect(total).toBeGreaterThanOrEqual(REPLAY_MIN_MS - n);
      expect(total).toBeLessThanOrEqual(REPLAY_MAX_MS + n);
    }
    expect(frameDurationMs(2)).toBe(5000);
    expect(frameDurationMs(12)).toBe(1250);
  });

  it("frame avatar follows the frame's level and attributes", () => {
    const e = mapEvolution(RAW)!;
    const p = frameAvatarParams(e.name, e.classId, e.frames[1]!);
    expect(p.evolution.level).toBe(10);
    expect(p.attributeValues.intelligence).toBe(30);
  });
});
