import { afterEach, describe, expect, it, vi } from "vitest";

import {
  resetServerClock,
  serverNow,
  serverOffsetMs,
  setServerTime,
  subscribeServerClock,
} from "./serverClock";

afterEach(() => resetServerClock());

describe("serverClock", () => {
  it("a real server clock (jitter < 5 s) keeps the offset at 0", () => {
    setServerTime(new Date(Date.now() + 1200).toISOString());
    expect(serverOffsetMs()).toBe(0);
  });

  it("a virtual time shifts serverNow and notifies listeners", () => {
    const listener = vi.fn();
    const off = subscribeServerClock(listener);
    const received = Date.now();
    setServerTime("2026-12-14T07:00:00Z", received);
    expect(serverOffsetMs()).toBe(Date.parse("2026-12-14T07:00:00Z") - received);
    expect(Math.abs(serverNow().getTime() - Date.parse("2026-12-14T07:00:00Z"))).toBeLessThan(1000);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it("garbage is ignored", () => {
    setServerTime("not a date");
    expect(serverOffsetMs()).toBe(0);
  });
});
