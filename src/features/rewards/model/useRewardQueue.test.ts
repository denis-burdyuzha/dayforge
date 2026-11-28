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
    expect(r.map((x) => (x.kind === "level" ? `L${x.level}` : `R${x.relic.tier}`))).toEqual([
      "L4",
      "R1",
      "R2",
    ]);
  });

  it("nothing new → no rewards", () => {
    expect(rewardsOf({ oldLevel: 3, newLevel: 3, newRelics: [] })).toEqual([]);
    expect(rewardsOf({ oldLevel: 3, newLevel: 3 })).toEqual([]);
  });
});
