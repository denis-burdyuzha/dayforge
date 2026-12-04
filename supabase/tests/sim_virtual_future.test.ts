/**
 * 20261204180000 — the virtual future never leaks into real data:
 * - the league by the real clock: a later week takes simulator accounts only; a week closes before its real results
 *   moment only in groups of simulator accounts (sim:finalize and the virtual time alike);
 * - sim_set_virtual_now(null): the simulator's data dated after today goes, XP / level / attributes / skills are
 *   recomputed, later league weeks go, early results are undone; real users' own data stays.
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
  const id = `64000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  await db.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('username', $3::text))",
    [id, email, `simv_${seq}`],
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

const setNow = (at: string | null) => svc<string>("public.sim_set_virtual_now($1)", [at]);

/** an hour ago — «today» by the real clock */
const recent = () => new Date(Date.now() - 3_600_000).toISOString();

/** `date` at `hhmm` in Chisinau as an ISO moment */
const at = (date: string, hhmm: string) =>
  one<string>("(($1::date + $2::time) at time zone 'Europe/Chisinau')::text", [date, hhmm]);

async function onboard(user: string, name: string) {
  await act(
    user,
    "complete_onboarding",
    {
      username: `v_${user.slice(-6)}`,
      character_name: name,
      class_id: "warrior",
      starting_directions: ["fitness"],
    },
    recent(),
  );
}

/** a skill + an hour of it on `date`, completed at `moment` (sim_act_as) */
async function liveHour(user: string, skillId: unknown, date: string, moment: string) {
  const q = await act(
    user,
    "create_quest",
    { date, title: "Пробежка", start_time: "06:00", duration_minutes: 60, skill_id: skillId },
    moment,
  );
  await act(user, "complete_quest", { quest_id: q.id }, moment);
}

interface State {
  total_xp: number;
  level: number;
  endurance: number;
  hours: number;
  skill_xp: number;
}

const stateOf = (user: string) =>
  one<State>(
    `(select jsonb_build_object(
        'total_xp', c.total_xp, 'level', c.level,
        'endurance', (select a.value from public.character_attributes a
                      join public.attribute_definitions d on d.id = a.attribute_id
                      where a.character_id = c.id and d.code = 'endurance'),
        'hours', (select sum(total_hours)::float8 from public.character_skills where character_id = c.id),
        'skill_xp', (select sum(total_xp)::int from public.character_skills where character_id = c.id))
      from public.characters c where c.profile_id = $1)`,
    [user],
  );

describe("the virtual future: league guards and the purge on the way back", () => {
  let real: string;
  let bot1: string;
  let bot2: string;
  let owner: string;
  let bot1Skill: unknown;
  let today: string;
  let week: string;
  let nextWeek: string;
  let virtualDay: string;
  let before: State;
  let simGroup: string;

  beforeAll(async () => {
    db = await createTestDb();
    expect(await svc<boolean>("public.sim_enable()")).toBe(true);
    real = await authUser("real-v@example.test");
    bot1 = await authUser("bot-1@sim.dayforge.test");
    bot2 = await authUser("bot-2@sim.dayforge.test");
    owner = await authUser("owner-test@sim.dayforge.test");
    for (const [u, name] of [
      [real, "Настоящий"],
      [bot1, "Бот Один"],
      [bot2, "Бот Два"],
      [owner, "Владелец"],
    ] as const) {
      await onboard(u, name);
    }
    today = await one<string>("public._user_today($1)::text", [bot1]);
    week = await one<string>("public._league_week_start(now())::text");
    nextWeek = await one<string>("($1::date + 7)::text", [week]);
    // Tuesday of the next week: past the real results moment of this week (Tuesday 06:00)
    virtualDay = await one<string>("($1::date + 8)::text", [week]);

    // today, really: everyone acts (→ the current week, one small group)
    bot1Skill = (
      await act(bot1, "create_skill", { name: "Бег", attributes: ["endurance"] }, recent())
    ).id;
    await liveHour(bot1, bot1Skill, today, recent());
    for (const u of [real, bot2, owner]) {
      const s = await act(u, "create_skill", { name: "Бег", attributes: ["endurance"] }, recent());
      await liveHour(u, s.id, today, recent());
    }
    before = await stateOf(bot1);

    // bot2 + owner-test → a group of their own in the current week
    simGroup = (
      await db.query<{ id: string }>(
        "insert into public.league_groups (week_start, division) values ($1, 1) returning id",
        [week],
      )
    ).rows[0]!.id;
    await db.query(
      "update public.league_memberships set group_id = $1 where week_start = $2 and user_id = any($3)",
      [simGroup, week, [bot2, owner]],
    );
  }, 60_000);

  it("everyone is in the current week", async () => {
    expect(
      await one<number>(
        "(select count(*)::int from public.league_memberships where week_start = $1)",
        [week],
      ),
    ).toBe(4);
  });

  it("real clock, sim:finalize before the results moment: only the simulator's group closes", async () => {
    await svc("public.sim_finalize_week($1)", [week]);
    const ranked = await db.query<{ user_id: string }>(
      "select user_id from public.league_memberships where week_start = $1 and final_rank is not null",
      [week],
    );
    expect(ranked.rows.map((r) => r.user_id).sort()).toEqual([bot2, owner].sort());
  });

  it("virtual future: the current week closes only in the simulator's group", async () => {
    await setNow(await at(virtualDay, "10:00"));
    await svc("public.sim_finalize_week($1)", [week]);
    const ranks = await db.query<{ user_id: string; final_rank: number | null }>(
      "select user_id, final_rank from public.league_memberships where week_start = $1",
      [week],
    );
    const ranked = ranks.rows.filter((r) => r.final_rank !== null).map((r) => r.user_id);
    expect(ranked.sort()).toEqual([bot2, owner].sort());
  });

  it("virtual future: a later week takes the bots, not the real user", async () => {
    await liveHour(bot1, bot1Skill, virtualDay, await at(virtualDay, "12:00"));
    await act(
      bot1,
      "save_daily_report",
      { date: virtualDay, content: "Пробежался" },
      await at(virtualDay, "21:00"),
    );
    // the real user acts while the clock is virtual — the app stamps the virtual day
    await asUser(db, real, "select public.create_quest($1::date, 'Прогулка', null, 30, null)", [
      virtualDay,
    ]);
    await svc("public.sim_open_week($1)", [nextWeek]);
    const members = await db.query<{ user_id: string }>(
      "select user_id from public.league_memberships where week_start = $1",
      [nextWeek],
    );
    const ids = members.rows.map((r) => r.user_id);
    expect(ids).toContain(bot1);
    expect(ids).not.toContain(real);
    // bot1 got the hour, the XP and the endurance point
    const mid = await stateOf(bot1);
    expect(mid.hours).toBe(before.hours + 1);
    expect(mid.endurance).toBe(before.endurance + 1);
    expect(mid.total_xp).toBeGreaterThan(before.total_xp);
  });

  it("sim_set_virtual_now(null): the simulator's future goes, the state is recomputed", async () => {
    await setNow(null);
    const after = await stateOf(bot1);
    expect(after.total_xp).toBe(before.total_xp);
    expect(after.level).toBe(before.level);
    expect(after.endurance).toBe(before.endurance);
    expect(after.hours).toBe(before.hours);
    // skill XP in proportion to the hours (the form multiplier of a quest is not stored)
    expect(after.skill_xp).toBeGreaterThan(0);
    expect(after.skill_xp).toBeLessThanOrEqual(before.skill_xp);

    const bot1Char = await one<string>("(select id from public.characters where profile_id = $1)", [
      bot1,
    ]);
    for (const [table, col] of [
      ["daily_plans", "date"],
      ["daily_reports", "date"],
      ["character_snapshots", "snapshot_date"],
    ] as const) {
      expect(
        await one<number>(
          `(select count(*)::int from public.${table} where character_id = $1 and ${col} > $2::date)`,
          [bot1Char, today],
        ),
      ).toBe(0);
    }
    expect(
      await one<number>(
        "(select count(*)::int from public.xp_transactions where character_id = $1 and created_at > now())",
        [bot1Char],
      ),
    ).toBe(0);
    expect(
      await one<number>(
        "(select count(*)::int from public.character_skills where character_id = $1 and last_practiced_at > now())",
        [bot1Char],
      ),
    ).toBe(0);
  });

  it("the league: later weeks gone, the early results undone, real data kept", async () => {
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
      await one<number>(
        "(select count(*)::int from public.league_memberships where final_rank is not null)",
      ),
    ).toBe(0);
    expect(await one<number>("(select count(*)::int from public.league_awards)")).toBe(0);
    // the real user's own quest from the virtual day is not the simulator's to delete
    expect(
      await one<number>(
        `(select count(*)::int from public.daily_plans p join public.characters c on c.id = p.character_id
          where c.profile_id = $1 and p.date = $2::date)`,
        [real, virtualDay],
      ),
    ).toBe(1);
    const summary = await one<Record<string, unknown>>(
      "(select value::jsonb from public.app_settings where key = 'sim_last_purge')",
    );
    expect(summary).toMatchObject({ daily_reports: 1, completed_quests: 1, league_reopened: 2 });
  });
  it("sim_reset drops the virtual time → the purge runs too (owner-test's future goes)", async () => {
    await setNow(await at(virtualDay, "10:00"));
    const s = await act(
      owner,
      "create_skill",
      { name: "Чтение", attributes: ["intelligence"] },
      await at(virtualDay, "10:01"),
    );
    await liveHour(owner, s.id, virtualDay, await at(virtualDay, "12:00"));
    await svc("public.sim_reset()");
    expect(
      await one<number>(
        `(select count(*)::int from public.daily_plans p join public.characters c on c.id = p.character_id
          where c.profile_id = $1 and p.date > $2::date)`,
        [owner, today],
      ),
    ).toBe(0);
    expect(
      await one<number>(
        "(select count(*)::int from public.app_settings where key = 'sim_virtual_now')",
      ),
    ).toBe(0);
  });
});
