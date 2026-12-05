import { describe, expect, it } from "vitest";

import { skillFormStatus } from "./skillForm";

describe("skillFormStatus", () => {
  it("thresholds 80 / 40", () => {
    expect(skillFormStatus(100)).toEqual({ label: "В форме", tone: "good" });
    expect(skillFormStatus(80).label).toBe("В форме");
    expect(skillFormStatus(79).label).toBe("Остывает");
    expect(skillFormStatus(40).label).toBe("Остывает");
    expect(skillFormStatus(39).label).toBe("Давно не практиковал");
    expect(skillFormStatus(20).tone).toBe("idle");
  });
});
