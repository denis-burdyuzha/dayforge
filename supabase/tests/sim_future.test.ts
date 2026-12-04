/**
 * The simulator never writes the future of its own clock (docs/ai-context/simulator.md).
 * 20261204160000: sim_act_as refuses a moment whose user day is later than the user's today by _now() —
 * the cause of the «future» data after the live check of 03.12.2026 (`sim:week` acted ahead of the clock).
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { createTestDb } from "./pglite/db";

let db: PGlite;
let seq = 0;

async function asService<T>(sql: string, params: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.exec("set local role service_role;");
    return tx.query<T>(sql, params);
  });
}

const svc = async <T>(sql: string, params: unknown[] = []) =>
  (await asService<{ r: T }>(`select ${sql} as r`, params)).rows[0]!.r;

const one = async <T>(sql: string, params: unknown[] = []) =>
  (await db.query<{ r: T }>(`select ${sql} as r`, params)).rows[0]!.r;

async function authUser(prefix: string, domain: string): Promise<string> {
  seq += 1;
  const id = `62000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  await db.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('username', $3::text))",
    [id, `${prefix}${seq}@${domain}`, `simf_${seq}`],
  );
  return id;
}

const act = (user: string, action: string, payload: unknown, at: string) =>
  svc<Record<string, unknown>>("public.sim_act_as($1, $2, $3::jsonb, $4)", [
    user,
    action,
    JSON.stringify(payload),
    at,
  ]);

const setNow = (at: string | null) => svc<string>("public.sim_set_virtual_now($1)", [at]);

const quest = (user: string, skillId: unknown, date: string, at: string) =>
  act(
    user,
    "create_quest",
    { date, title: "Пробежка", start_time: "19:00", duration_minutes: 60, skill_id: skillId },
    at,
  );

describe("sim_act_as: no moments ahead of the clock", () => {
  let bot: string;
  let skillId: unknown;

  beforeAll(async () => {
    db = await createTestDb();
    expect(await svc<boolean>("public.sim_enable()")).toBe(true);
    await setNow("2026-10-05 10:00:00+03");
    bot = await authUser("bot-", "sim.dayforge.test");
    await db.query("update public.profiles set timezone = 'Europe/Chisinau' where id = $1", [bot]);
    await act(
      bot,
      "complete_onboarding",
      {
        username: `f_${bot.slice(-6)}`,
        character_name: "Бот Будущего",
        class_id: "warrior",
        starting_directions: ["fitness"],
      },
      "2026-10-05 08:00:00+03",
    );
    skillId = (
      await act(
        bot,
        "create_skill",
        { name: "Бег", attributes: ["endurance"] },
        "2026-10-05 08:01:00+03",
      )
    ).id;
  }, 60_000);

  it("a later day than the clock's → SIM_FUTURE_MOMENT, nothing written", async () => {
    await expect(quest(bot, skillId, "2026-10-06", "2026-10-06 08:00:00+03")).rejects.toThrow(
      /SIM_FUTURE_MOMENT/,
    );
    // the day boundary is 04:00: 03:30 of the 6th still belongs to the 5th
    await quest(bot, skillId, "2026-10-05", "2026-10-06 03:30:00+03");
    await expect(quest(bot, skillId, "2026-10-06", "2026-10-06 04:30:00+03")).rejects.toThrow(
      /SIM_FUTURE_MOMENT/,
    );
    expect(
      await one<number>(
        "(select count(*)::int from public.daily_plans p join public.characters c on c.id = p.character_id where c.profile_id = $1 and p.date > '2026-10-05')",
        [bot],
      ),
    ).toBe(0);
  });

  it("later today and planning tomorrow at today's moment are allowed", async () => {
    const q = await quest(bot, skillId, "2026-10-05", "2026-10-05 21:00:00+03");
    expect(q.id).toBeTruthy();
    const planned = await quest(bot, skillId, "2026-10-06", "2026-10-05 21:05:00+03");
    expect(planned.id).toBeTruthy();
  });

  it("after the clock moves, the day can be lived", async () => {
    await setNow("2026-10-06 09:00:00+03");
    const q = await quest(bot, skillId, "2026-10-06", "2026-10-06 12:00:00+03");
    const done = await act(bot, "complete_quest", { quest_id: q.id }, "2026-10-06 20:00:00+03");
    expect(done.success).toBe(true);
  });

  it("on the real clock: a moment two days ahead of now() is refused", async () => {
    await setNow(null);
    const ahead = await one<string>("(now() + interval '2 days')::text");
    await expect(
      act(bot, "save_daily_report", { date: "2026-10-06", content: "Сделал всё" }, ahead),
    ).rejects.toThrow(/SIM_FUTURE_MOMENT/);
  });
});
