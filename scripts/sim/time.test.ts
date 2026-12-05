/** The autopilot windows and the date a phase lives (docs/ai-context/simulator.md → «Автопилот») */
import { describe, expect, it } from "vitest";

import { atChisinau, inAutopilotWindow, phaseDate } from "./time";

const at = (date: string, time: string) => new Date(atChisinau(date, time));
const min = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
};

describe("autopilot windows", () => {
  it("morning 09:00–12:59 (main 09:30, backup 11:30)", () => {
    for (const t of ["09:00", "09:30", "11:30", "12:59"])
      expect(inAutopilotWindow("morning", min(t)), t).toBe(true);
    for (const t of ["08:59", "13:00", "22:30", "00:30"])
      expect(inAutopilotWindow("morning", min(t)), t).toBe(false);
  });

  it("evening 22:00–03:59 (main 22:30, backup 00:30)", () => {
    for (const t of ["22:00", "22:30", "23:59", "00:00", "00:30", "03:59"])
      expect(inAutopilotWindow("evening", min(t)), t).toBe(true);
    for (const t of ["21:59", "21:30", "04:00", "09:30", "12:00"])
      expect(inAutopilotWindow("evening", min(t)), t).toBe(false);
  });

  it("the off-season cron of each pair lands outside the windows or on an idempotent rerun", () => {
    // winter (UTC+2): the summer crons 06:30 / 19:30 UTC → 08:30 / 21:30 local — outside
    expect(inAutopilotWindow("morning", min("08:30"))).toBe(false);
    expect(inAutopilotWindow("evening", min("21:30"))).toBe(false);
  });
});

describe("phaseDate", () => {
  it("the evening after midnight closes yesterday, until 04:00", () => {
    expect(phaseDate("evening", at("2026-12-06", "00:30"))).toBe("2026-12-05");
    expect(phaseDate("evening", at("2026-12-06", "03:59"))).toBe("2026-12-05");
    expect(phaseDate("evening", at("2026-12-05", "22:30"))).toBe("2026-12-05");
    expect(phaseDate("evening", at("2026-12-06", "04:00"))).toBe("2026-12-06");
  });

  it("the morning is always today's; summer time too", () => {
    expect(phaseDate("morning", at("2026-12-05", "11:30"))).toBe("2026-12-05");
    expect(phaseDate("evening", at("2026-07-02", "00:30"))).toBe("2026-07-01");
  });
});
