/** The bot's morning plan: no identical quests (same title or start slot) in one day — 8 such pairs before the fix */
import { describe, expect, it, vi } from "vitest";

const calls: { action: string; payload: Record<string, unknown> }[] = [];

vi.mock("./client", () => {
  const empty = { data: [], error: null };
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "select", "eq"]) chain[m] = () => chain;
  chain.limit = () => Promise.resolve(empty);
  return {
    sim: () => chain,
    actAs: (_user: string, action: string, payload: Record<string, unknown>) => {
      calls.push({ action, payload });
      return Promise.resolve({ id: `q${calls.length}` });
    },
  };
});

const { PERSONAS, SKILLS } = await import("./personas");
const { simulateMorning } = await import("./simulateDay");
const { addDays } = await import("./time");

describe("simulateMorning", () => {
  it("never repeats a title or a start time within one plan", async () => {
    // one skill with two titles + the busiest persona → random picks would collide often
    const reading = SKILLS.find((s) => s.titles.length === 2)!;
    const player = {
      userId: "u",
      characterId: "c",
      key: "bot-dup@sim.dayforge.test",
      persona: PERSONAS.sprint,
      botIndex: 0,
      skills: [{ id: "s1", def: reading }],
      registeredOn: "2026-01-01",
    };
    let days = 0;
    for (let d = "2026-01-01"; d < "2026-07-01"; d = addDays(d, 1)) {
      calls.length = 0;
      await simulateMorning(player, d);
      const quests = calls.filter((c) => c.action === "create_quest");
      if (quests.length > 0) days++;
      const titles = quests.map((q) => q.payload.title);
      const starts = quests.map((q) => q.payload.start_time);
      expect(new Set(titles).size).toBe(titles.length);
      expect(new Set(starts).size).toBe(starts.length);
      expect(quests.length).toBeLessThanOrEqual(reading.titles.length);
    }
    expect(days).toBeGreaterThan(50);
  });
});
