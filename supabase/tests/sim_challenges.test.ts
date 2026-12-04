/**
 * Simulator support for challenges and alliances (migration 20261204150000): bots befriend by code, accept a
 * challenge, join an alliance through sim_act_as; sim_finalize_challenges finalizes at the virtual time.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { asUser, createTestDb } from "./pglite/db";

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
  const id = `61000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  await db.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('username', $3::text))",
    [id, `${prefix}${seq}@${domain}`, `simc_${seq}`],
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

async function onboard(user: string, at: string, name: string) {
  await db.query("update public.profiles set timezone = 'Europe/Chisinau' where id = $1", [user]);
  await act(
    user,
    "complete_onboarding",
    {
      username: `c_${user.slice(-6)}`,
      character_name: name,
      class_id: "warrior",
      starting_directions: ["fitness"],
    },
    at,
  );
}

const setNow = (at: string) => svc<string>("public.sim_set_virtual_now($1)", [at]);

describe("bots in challenges and alliances", () => {
  let owner: string;
  let bot: string;

  beforeAll(async () => {
    db = await createTestDb();
    expect(await svc<boolean>("public.sim_enable()")).toBe(true);
    await setNow("2026-10-05 10:00:00+03");
    owner = await authUser("owner-", "example.test");
    bot = await authUser("bot-", "sim.dayforge.test");
    await onboard(owner, "2026-10-05 08:00:00+03", "Владелец");
    await onboard(bot, "2026-10-05 08:00:00+03", "Бот Бегун");
  }, 60_000);

  it("add_friend: the bot befriends the owner by the owner's code", async () => {
    const code = await one<string>("(select friend_code from public.profiles where id = $1)", [
      owner,
    ]);
    await act(bot, "add_friend", { code }, "2026-10-05 10:00:00+03");
    expect(await one<boolean>("public._are_friends($1, $2)", [owner, bot])).toBe(true);
  });

  it("create_challenge / accept_challenge → active from the bot's tomorrow; finalize → winner + seal", async () => {
    const c = await act(
      owner,
      "create_challenge",
      { opponent_id: bot, metric: "skill_hours", skill_name: "Бег", duration_days: 3 },
      "2026-10-05 10:00:00+03",
    );
    const accepted = await act(
      bot,
      "accept_challenge",
      { challenge_id: c.id },
      "2026-10-05 21:00:00+03",
    );
    expect(accepted.status).toBe("active");
    expect(accepted.start_date).toBe("2026-10-06");
    expect(accepted.end_date).toBe("2026-10-08");

    // the bot runs an hour on day 1 (the clock moves first: sim_act_as refuses moments ahead of it)
    await setNow("2026-10-06 08:00:00+03");
    const skill = await act(
      bot,
      "create_skill",
      { name: "Бег", attributes: ["endurance"] },
      "2026-10-06 08:00:00+03",
    );
    const q = await act(
      bot,
      "create_quest",
      {
        date: "2026-10-06",
        title: "Пробежка",
        start_time: "19:00",
        duration_minutes: 60,
        skill_id: skill.id,
      },
      "2026-10-06 08:05:00+03",
    );
    await act(bot, "complete_quest", { quest_id: q.id }, "2026-10-06 20:00:00+03");

    // not yet: the last day is still editable
    await setNow("2026-10-09 10:00:00+03");
    expect(await svc<{ challenges: number }>("public.sim_finalize_challenges()")).toMatchObject({
      challenges: 0,
    });
    await setNow("2026-10-10 10:00:00+03");
    expect(await svc<{ challenges: number }>("public.sim_finalize_challenges()")).toMatchObject({
      challenges: 1,
    });
    const row = await db.query<{ status: string; winner_id: string }>(
      "select status, winner_id from public.challenges where id = $1",
      [c.id],
    );
    expect(row.rows[0]).toEqual({ status: "finished", winner_id: bot });
    expect(
      await one<number>(
        "(select count(*)::int from public.challenge_seals where user_id = $1 and kind = 'duel_win')",
        [bot],
      ),
    ).toBe(1);
  });

  it("join_alliance: the invited bot joins → the alliance is active", async () => {
    const created = await asUser<{ r: { id: string } }>(
      db,
      owner,
      "select public.create_alliance('Союз Выносливости', 'attribute_hours', null, 'endurance', 10, array[$1::uuid]) as r",
      [bot],
    );
    const id = created.rows[0]!.r.id;
    await act(bot, "join_alliance", { alliance_id: id }, "2026-10-10 21:00:00+03");
    expect(await one<string>("(select status from public.alliances where id = $1)", [id])).toBe(
      "active",
    );
  });

  it("sim_finalize_challenges: service_role only", async () => {
    await expect(asUser(db, owner, "select public.sim_finalize_challenges()")).rejects.toThrow(
      /permission denied/,
    );
  });
});
