import { describe, expect, it } from "vitest";

import { getAvatarAssetInfo } from "./avatarAssetInfo";

describe("getAvatarAssetInfo", () => {
  it("asset file, tier and aspect accent count per class and level", () => {
    expect(getAvatarAssetInfo("creator", 1)).toMatchObject({
      source: "bearL1.svg",
      tier: 1,
      fallbackFrom: null,
    });
    expect(getAvatarAssetInfo("creator", 1).aspectAccentCount).toBeGreaterThan(0);
    expect(getAvatarAssetInfo("warrior", 50)).toMatchObject({
      source: "wolfL5.svg",
      aspectAccentCount: 0,
    });
    // forms at 1 / 3 / 10 / 20 / 35; the deer has no L4–L5 yet → its L3
    expect(getAvatarAssetInfo("wanderer", 25)).toMatchObject({
      source: "deerL3.svg",
      tier: 4,
      fallbackFrom: 3,
    });
    expect(getAvatarAssetInfo("warrior", 20)).toMatchObject({ source: "wolfL4.svg", tier: 4 });
    expect(getAvatarAssetInfo("warrior", 35)).toMatchObject({ source: "wolfL5.svg", tier: 5 });
    const fox = getAvatarAssetInfo("explorer", 50);
    expect(fox).toMatchObject({ source: "foxL5.svg", tier: 5, fallbackFrom: null });
    expect(fox.aspectAccentCount).toBeGreaterThan(0);
  });
});
