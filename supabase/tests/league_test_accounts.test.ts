/**
 * Test accounts out of the league (migration 20261203130000): @example.com is never assigned nor counted; simulator
 * bots (@sim.dayforge.test) play as usual.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { asUser, createTestDb } from "./pglite/db";

let db: PGlite;
let seq = 0;

async function makeUser(domain: string): Promise<string> {
  seq += 1;
  const id = `50000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  await db.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('username', $3::text))",
    [id, `u${seq}@${domain}`, `t_${seq}`],
  );
  await db.query(
    "insert into public.characters (profile_id, name, class) values ($1, $2, 'explorer')",
    [id, `Игрок ${seq}`],
  );
  return id;
}

const members = async (week: string) =>
  (
    await db.query<{ user_id: string }>(
      "select user_id from public.league_memberships where week_start = $1",
      [week],
    )
  ).rows.map((r) => r.user_id);

beforeAll(async () => {
  db = await createTestDb();
}, 60_000);

describe("test accounts and the league", () => {
  it("_is_test_account: @example.com yes (any case), bots and others no", async () => {
    const t = await makeUser("Example.com");
    const bot = await makeUser("sim.dayforge.test");
    const real = await makeUser("gmail.com");
    const is = async (u: string) =>
      (await db.query<{ r: boolean }>("select public._is_test_account($1) as r", [u])).rows[0]!.r;
    expect(await is(t)).toBe(true);
    expect(await is(bot)).toBe(false);
    expect(await is(real)).toBe(false);
  });

  it("a test account is not assigned (also lazily via get_my_league); a bot is", async () => {
    const week = "2026-09-07";
    const t = await makeUser("example.com");
    const bot = await makeUser("sim.dayforge.test");
    const g = await db.query<{ r: string | null }>(
      "select public._assign_league_member($1, $2) as r",
      [t, week],
    );
    expect(g.rows[0]!.r).toBeNull();
    await db.query("select public._assign_league_member($1, $2)", [bot, week]);
    expect(await members(week)).toEqual([bot]);

    const league = await asUser<{ r: { group_size: number; members: unknown[] } }>(
      db,
      t,
      "select public.get_my_league() as r",
    );
    expect(league.rows[0]!.r).toMatchObject({ group_size: 0, members: [] });
  });

  it("test accounts don't count toward the 30: 29 real + any test accounts → still one group", async () => {
    const week = "2026-09-14";
    for (let i = 0; i < 29; i++) {
      await db.query("select public._assign_league_member($1, $2)", [
        await makeUser("gmail.com"),
        week,
      ]);
      // a test account between them changes nothing
      await db.query("select public._assign_league_member($1, $2)", [
        await makeUser("example.com"),
        week,
      ]);
    }
    const groups = await db.query<{ n: number }>(
      "select count(*)::int as n from public.league_groups where week_start = $1",
      [week],
    );
    expect(groups.rows[0]!.n).toBe(1);
    expect(await members(week)).toHaveLength(29);
  });

  it("a late 30th joiner (a new account) fills the common group instead of a group of one", async () => {
    const week = "2026-09-21";
    for (let i = 0; i < 29; i++) {
      await db.query("select public._assign_league_member($1, $2)", [
        await makeUser("gmail.com"),
        week,
      ]);
    }
    const late = await makeUser("gmail.com"); // created now → a newcomer
    await db.query("select public._assign_league_member($1, $2)", [late, week]);
    const groups = await db.query<{ n: number }>(
      `select count(m.user_id)::int as n from public.league_groups g
       left join public.league_memberships m on m.group_id = g.id where g.week_start = $1 group by g.id`,
      [week],
    );
    expect(groups.rows).toEqual([{ n: 30 }]);
    // the 31st: the common group is full → a new group
    await db.query("select public._assign_league_member($1, $2)", [
      await makeUser("gmail.com"),
      week,
    ]);
    const after = await db.query<{ n: number }>(
      "select count(*)::int as n from public.league_groups where week_start = $1",
      [week],
    );
    expect(after.rows[0]!.n).toBe(2);
  });

  it("_league_week_open skips recently registered test accounts", async () => {
    // the real current week: a week ahead of it takes simulator accounts only (20261204180000)
    const week = (
      await db.query<{ w: string }>("select public._league_week_start(now())::text as w")
    ).rows[0]!.w;
    const t = await makeUser("example.com");
    const real = await makeUser("gmail.com");
    await db.query("select public._league_week_open($1)", [week]);
    const ids = await members(week);
    expect(ids).toContain(real);
    expect(ids).not.toContain(t);
  });
});
