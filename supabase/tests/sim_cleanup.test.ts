/**
 * sim_cleanup_future (20261204170000): the one-off cleanup after the live check with the virtual time in the
 * future — plan without changes, then bots' league rows, owner-test reset, later league weeks, the current week
 * un-finalized, divisions restored; other users' future quests are listed, never deleted.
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

async function authUser(email: string): Promise<string> {
  seq += 1;
  const id = `63000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  await db.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('username', $3::text))",
    [id, email, `simcl_${seq}`],
  );
  await db.query("update public.profiles set timezone = 'Europe/Chisinau' where id = $1", [id]);
  return id;
}

const act = (user: string, action: string, payload: unknown, at: string) =>
  svc<Record<string, unknown>>("public.sim_act_as($1, $2, $3::jsonb, $4)", [
    user,
    action,
    JSON.stringify(payload),
    at,
  ]);

/** an hour ago — «today» by the real clock (the cleanup runs only on it) */
const recent = () => new Date(Date.now() - 3_600_000).toISOString();

async function onboard(user: string, name: string) {
  await act(
    user,
    "complete_onboarding",
    {
      username: `cl_${user.slice(-6)}`,
      character_name: name,
      class_id: "warrior",
      starting_directions: ["fitness"],
    },
    recent(),
  );
}

async function liveQuest(user: string) {
  const skill = await act(
    user,
    "create_skill",
    { name: "Бег", attributes: ["endurance"] },
    recent(),
  );
  const today = await one<string>("public._user_today($1)::text", [user]);
  const q = await act(
    user,
    "create_quest",
    {
      date: today,
      title: "Пробежка",
      start_time: "06:00",
      duration_minutes: 60,
      skill_id: skill.id,
    },
    recent(),
  );
  await act(user, "complete_quest", { quest_id: q.id }, recent());
}

interface Plan {
  executed: boolean;
  bot_ids?: string[];
  bots: { users: number };
  owner: { quests: number };
  others: { future_league_memberships: number; current_week_unfinalize: number };
  divisions: unknown[];
  real_future: unknown[];
}

const charOf = (user: string) =>
  one<string>("(select id from public.characters where profile_id = $1)", [user]);

describe("sim_cleanup_future", () => {
  let real: string;
  let owner: string;
  let bot: string;
  let week: string;
  let next: string;

  beforeAll(async () => {
    db = await createTestDb();
    expect(await svc<boolean>("public.sim_enable()")).toBe(true);
    real = await authUser("real1@example.test");
    owner = await authUser("owner-test@sim.dayforge.test");
    bot = await authUser("bot-1@sim.dayforge.test");
    await onboard(real, "Настоящий");
    await onboard(owner, "Владелец Тест");
    await onboard(bot, "Бот");
    await liveQuest(owner);
    await liveQuest(bot);

    week = await one<string>("public._league_week_start(now())::text");
    next = await one<string>("($1::date + 7)::text", [week]);
    // the virtual future: the current week closed ahead of time (real: 2 → 3), a later week, awards
    // (activity already put everyone into the current week lazily — the scenario is built from scratch)
    await db.exec("delete from public.league_memberships; delete from public.league_groups;");
    const g1 = (
      await db.query<{ id: string }>(
        "insert into public.league_groups (week_start, division) values ($1, 2) returning id",
        [week],
      )
    ).rows[0]!.id;
    const g2 = (
      await db.query<{ id: string }>(
        "insert into public.league_groups (week_start, division) values ($1, 3) returning id",
        [next],
      )
    ).rows[0]!.id;
    for (const u of [real, owner, bot]) {
      await db.query(
        `insert into public.league_memberships
           (group_id, user_id, week_start, final_points, final_rank, result, old_division, new_division)
         values ($1, $2, $3, 40, 1, 'promoted', 2, 3)`,
        [g1, u, week],
      );
      await db.query(
        "insert into public.league_memberships (group_id, user_id, week_start) values ($1, $2, $3)",
        [g2, u, next],
      );
      await db.query(
        "insert into public.league_awards (user_id, week_start, place) values ($1, $2, 1)",
        [u, week],
      );
    }
    await db.query("update public.profiles set league_division = 3 where id = any($1)", [
      [real, owner, bot],
    ]);
    // a real user's quest planned for a later day — listed, never deleted
    const realChar = await charOf(real);
    await db.query(
      "insert into public.daily_plans (character_id, date) values ($1, public._user_today($2) + 3)",
      [realChar, real],
    );
  }, 60_000);

  it("refuses while the virtual time is on", async () => {
    // the setting directly: sim_set_virtual_now(null) would purge the scenario on the way back (20261204180000)
    await db.query(
      "insert into public.app_settings (key, value) values ('sim_virtual_now', '2027-01-08 10:00:00+02')",
    );
    await expect(svc("public.sim_cleanup_future(false)")).rejects.toThrow(/SIM_VIRTUAL_TIME_ON/);
    await db.query("delete from public.app_settings where key = 'sim_virtual_now'");
  });

  it("service_role only", async () => {
    await expect(asUser(db, real, "select public.sim_cleanup_future(false)")).rejects.toThrow(
      /permission denied/,
    );
  });

  it("the plan changes nothing", async () => {
    const plan = await svc<Plan>("public.sim_cleanup_future(false)");
    expect(plan.executed).toBe(false);
    expect(plan.bots.users).toBe(1);
    expect(plan.owner.quests).toBe(1);
    expect(plan.others.future_league_memberships).toBe(1);
    expect(plan.others.current_week_unfinalize).toBe(1);
    expect(plan.divisions).toEqual([{ user_id: real, name: "Настоящий", before: 3, after: 2 }]);
    expect(plan.real_future).toHaveLength(1);
    expect(await one<number>("(select count(*)::int from public.league_memberships)")).toBe(6);
  });

  it("executes: owner reset, league repaired, real future kept, bot ids returned", async () => {
    const r = await svc<Plan>("public.sim_cleanup_future(true)");
    expect(r.executed).toBe(true);
    expect(r.bot_ids).toEqual([bot]);

    // owner-test: the account and the character stay, the game data is gone
    const ownerChar = await charOf(owner);
    expect(ownerChar).toBeTruthy();
    expect(
      await one<{ level: number; total_xp: number }>(
        "(select jsonb_build_object('level', level, 'total_xp', total_xp) from public.characters where id = $1)",
        [ownerChar],
      ),
    ).toEqual({ level: 1, total_xp: 0 });
    expect(
      await one<number>(
        "(select max(value) from public.character_attributes where character_id = $1)",
        [ownerChar],
      ),
    ).toBe(1);
    for (const table of ["daily_plans", "xp_transactions", "character_skills", "daily_reports"]) {
      expect(
        await one<number>(`(select count(*)::int from public.${table} where character_id = $1)`, [
          ownerChar,
        ]),
      ).toBe(0);
    }

    // the league: later weeks gone, the current one open again, no awards, divisions back
    expect(
      await one<number>(
        "(select count(*)::int from public.league_memberships where week_start > $1)",
        [week],
      ),
    ).toBe(0);
    expect(
      await one<number>("(select count(*)::int from public.league_groups where week_start > $1)", [
        week,
      ]),
    ).toBe(0);
    expect(
      await one<Record<string, unknown>>(
        "(select to_jsonb(m) - 'group_id' - 'joined_at' - 'user_id' - 'week_start' from public.league_memberships m where user_id = $1)",
        [real],
      ),
    ).toMatchObject({ final_rank: null, final_points: null, result: null, new_division: null });
    expect(await one<number>("(select count(*)::int from public.league_awards)")).toBe(0);
    expect(
      await one<number>("(select league_division from public.profiles where id = $1)", [real]),
    ).toBe(2);
    expect(
      await one<number>("(select league_division from public.profiles where id = $1)", [owner]),
    ).toBe(1);
    // bots: their league rows are gone (the auth users go through the admin API in the script)
    expect(
      await one<number>(
        "(select count(*)::int from public.league_memberships where user_id = $1)",
        [bot],
      ),
    ).toBe(0);

    // a real user's future plan stays
    expect(
      await one<number>("(select count(*)::int from public.daily_plans where character_id = $1)", [
        await charOf(real),
      ]),
    ).toBe(1);
  });
});
