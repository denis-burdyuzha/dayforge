import { describe, expect, it } from "vitest";

import { OG_REFRESH_MS, type OgContent, ogHash, ogNeedsRefresh } from "./ogHash";

const BASE: OgContent = {
  name: "Альфа",
  classId: "explorer",
  level: 12,
  tier: 3,
  aspect: "strength",
  relics: [{ skillName: "Бег", tier: 2 }],
  title: "Адепт · Бег",
};

describe("og hash", () => {
  it("16 hex, stable, changes with any shown field", () => {
    const h = ogHash(BASE);
    expect(h).toMatch(/^[a-f0-9]{16}$/);
    expect(ogHash({ ...BASE })).toBe(h);
    for (const changed of [
      { ...BASE, name: "Бета" },
      { ...BASE, level: 13 },
      { ...BASE, aspect: null },
      { ...BASE, relics: [{ skillName: "Бег", tier: 3 }] },
      { ...BASE, title: "Мастер · Бег" },
    ]) {
      expect(ogHash(changed)).not.toBe(h);
    }
  });

  it("refresh: no images → yes; same hash → no; changed → only after 24 h", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    const hash = ogHash(BASE);
    expect(ogNeedsRefresh({ hash, storedHash: null, updatedAt: null, now })).toBe(true);
    const recent = new Date(now.getTime() - 60_000).toISOString();
    const old = new Date(now.getTime() - OG_REFRESH_MS).toISOString();
    expect(ogNeedsRefresh({ hash, storedHash: hash, updatedAt: old, now })).toBe(false);
    expect(ogNeedsRefresh({ hash, storedHash: "0000", updatedAt: recent, now })).toBe(false);
    expect(ogNeedsRefresh({ hash, storedHash: "0000", updatedAt: old, now })).toBe(true);
  });
});
