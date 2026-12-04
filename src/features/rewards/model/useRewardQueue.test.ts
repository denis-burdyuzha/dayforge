import { describe, expect, it } from "vitest";

import { rewardsOf } from "./useRewardQueue";

describe("rewardsOf", () => {
  it("the level first, then relics in order", () => {
    const r = rewardsOf({
      oldLevel: 3,
      newLevel: 4,
      newRelics: [
        { skill_id: "s", skill_name: "Бег", icon: null, primary_attribute: "endurance", tier: 1 },
        { skill_id: "s", skill_name: "Бег", icon: null, primary_attribute: "endurance", tier: 2 },
      ],
    });
    expect(
      r.map((x) =>
        x.kind === "level" ? `L${x.level}` : x.kind === "relic" ? `R${x.relic.tier}` : "A",
      ),
    ).toEqual(["L4", "R1", "R2"]);
  });

  it("nothing new → no rewards", () => {
    expect(rewardsOf({ oldLevel: 3, newLevel: 3, newRelics: [] })).toEqual([]);
    expect(rewardsOf({ oldLevel: 3, newLevel: 3 })).toEqual([]);
  });

  it("attributes: one screen with the values that went up, after the level and relics", () => {
    const r = rewardsOf({
      oldLevel: 3,
      newLevel: 4,
      attributeChanges: [
        { code: "strength", hours_added: 1, old_value: 11, new_value: 12 },
        { code: "focus", hours_added: 0.5, old_value: 7, new_value: 7 },
      ],
    });
    expect(r).toEqual([
      { kind: "level", level: 4 },
      { kind: "attributes", growth: [{ attribute: "strength", from: 11, to: 12 }] },
    ]);
    expect(
      rewardsOf({
        oldLevel: 3,
        newLevel: 3,
        attributeChanges: [{ code: "focus", hours_added: 0.5, old_value: 7, new_value: 7 }],
      }),
    ).toEqual([]);
  });
});
