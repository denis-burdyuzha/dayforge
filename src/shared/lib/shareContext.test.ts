import { afterEach, describe, expect, it, vi } from "vitest";

import { isMobileShareContext } from "./shareContext";

function setup({ coarse, width, share }: { coarse: boolean; width: number; share: boolean }) {
  vi.stubGlobal("window", {
    matchMedia: (q: string) => ({ matches: q === "(pointer: coarse)" ? coarse : false }),
    innerWidth: width,
    screen: { width },
  });
  vi.stubGlobal("navigator", share ? { share: () => Promise.resolve() } : {});
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isMobileShareContext", () => {
  it("a phone: touch, narrow, Web Share -> true", () => {
    setup({ coarse: true, width: 390, share: true });
    expect(isMobileShareContext()).toBe(true);
  });

  it("a desktop with Web Share (the Windows share window) -> false", () => {
    setup({ coarse: false, width: 1280, share: true });
    expect(isMobileShareContext()).toBe(false);
  });

  it("a wide touch screen -> false; a phone without Web Share -> false", () => {
    setup({ coarse: true, width: 1024, share: true });
    expect(isMobileShareContext()).toBe(false);
    setup({ coarse: true, width: 390, share: false });
    expect(isMobileShareContext()).toBe(false);
  });

  it("exactly 820 px is still mobile", () => {
    setup({ coarse: true, width: 820, share: true });
    expect(isMobileShareContext()).toBe(true);
  });
});
