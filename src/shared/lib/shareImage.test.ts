import { describe, expect, it } from "vitest";

import { shareFileName } from "./shareImage";

describe("shareFileName", () => {
  it("keeps letters of any alphabet and digits, spaces → dashes", () => {
    expect(shareFileName("Рыжий Странник")).toBe("dayforge-Рыжий-Странник.png");
    expect(shareFileName("Ли_42")).toBe("dayforge-Ли_42.png");
    expect(shareFileName("  ?!  ")).toBe("dayforge-персонаж.png");
  });

  it("an optional prefix", () => {
    expect(shareFileName("Рыжая", "invite")).toBe("dayforge-invite-Рыжая.png");
  });
});
