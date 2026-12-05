/**
 * League groups with a minimum size (migration 20261204120000): a week of ≥ 30 is split by division, small divisions
 * merge with a neighbour, newcomers get a group of their own only when there are ≥ 10, no group < 10; a late joiner
 * fills the least filled group of its division, else any non-full group.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { createTestDb } from "./pglite/db";

let db: PGlite;
let seq = 0;

/** A user with a character; `division` and `ageDays` (account age) set on the profile */
async function makeUser(division = 1, ageDays = 60): Promise<string> {
  seq += 1;
  const id = `41000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  await db.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('username', $3::text))",
    [id, `g${seq}@test.local`, `group_${seq}`],
  );
  await db.query(
    "insert into public.characters (profile_id, name, class) values ($1, $2, 'explorer')",
    [id, `Игрок ${seq}`],
  );
  await db.query(
    `update public.profiles set league_division = $2, created_at = now() - make_interval(days => $3) where id = $1`,
    [id, division, ageDays],
  );
  return id;
}

async function users(n: number, division: number, ageDays = 60): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(await makeUser(division, ageDays));
  return out;
}

let weekSeq = 0;
/** A fresh Monday for each case */
function nextWeek(): string {
  weekSeq += 1;
  const d = new Date(Date.UTC(2025, 0, 6 + 7 * weekSeq));
  return d.toISOString().slice(0, 10);
}

async function form(week: string, ids: string[]) {
  await db.query("select public._league_form_groups($1, $2::uuid[])", [week, ids]);
}

async function groupsOf(week: string) {
  return (
    await db.query<{
      id: string;
      division: number;
      is_newcomer: boolean;
      n: number;
      divs: number[];
    }>(
      `select g.id, g.division, g.is_newcomer, count(m.user_id)::int as n,
              array_agg(distinct p.league_division order by p.league_division) as divs
       from public.league_groups g
       join public.league_memberships m on m.group_id = g.id
       join public.profiles p on p.id = m.user_id
       where g.week_start = $1
       group by g.id, g.division, g.is_newcomer
       order by g.division, n desc`,
      [week],
    )
  ).rows;
}

beforeAll(async () => {
  db = await createTestDb();
}, 60_000);

describe("forming the groups of a ≥ 30 week", { timeout: 30_000 }, () => {
  it("a division of 1 merges with its lower neighbour", async () => {
    const week = nextWeek();
    const d2 = await users(20, 2);
    const d3 = await users(15, 3);
    const d4 = await users(1, 4);
    await form(week, [...d2, ...d3, ...d4]);
    const g = await groupsOf(week);
    expect(g.map((x) => ({ division: x.division, n: x.n, divs: x.divs }))).toEqual([
      { division: 2, n: 20, divs: [2] },
      { division: 3, n: 16, divs: [3, 4] },
    ]);
  });

  it("Bronze merges with Silver", async () => {
    const week = nextWeek();
    await form(week, [...(await users(3, 1)), ...(await users(12, 2)), ...(await users(20, 3))]);
    const g = await groupsOf(week);
    expect(g.map((x) => ({ division: x.division, n: x.n, divs: x.divs }))).toEqual([
      { division: 1, n: 15, divs: [1, 2] },
      { division: 3, n: 20, divs: [3] },
    ]);
  });

  it("5 newcomers go to the common groups of their division", async () => {
    const week = nextWeek();
    const fresh = await users(5, 1, 2);
    await form(week, [...(await users(30, 1)), ...fresh]);
    const g = await groupsOf(week);
    expect(g.every((x) => !x.is_newcomer)).toBe(true);
    expect(g.map((x) => x.n)).toEqual([18, 17]);
  });

  it("≥ 10 newcomers get a group of their own", async () => {
    const week = nextWeek();
    await form(week, [...(await users(25, 1)), ...(await users(12, 1, 3))]);
    const g = await groupsOf(week);
    expect(g.map((x) => ({ newcomer: x.is_newcomer, n: x.n }))).toEqual([
      { newcomer: false, n: 25 },
      { newcomer: true, n: 12 },
    ]);
  });

  it("the last small division pool joins the newcomer pool", async () => {
    const week = nextWeek();
    await form(week, [...(await users(26, 1, 1)), ...(await users(4, 3))]);
    const g = await groupsOf(week);
    expect(g).toHaveLength(1);
    expect(g[0]!.n).toBe(30);
  });

  it("no group < 10 and none > 30 on uneven sets of 31, 45, 70 and 130", async () => {
    const sets: [number, number, number][][] = [
      // [count, division, ageDays]
      [
        [27, 1, 60],
        [3, 5, 60],
        [1, 3, 1],
      ],
      [
        [9, 1, 60],
        [9, 2, 60],
        [9, 3, 60],
        [9, 4, 60],
        [9, 5, 60],
      ],
      [
        [61, 2, 60],
        [2, 4, 60],
        [7, 1, 2],
      ],
      [
        [40, 1, 60],
        [31, 2, 60],
        [11, 3, 60],
        [9, 4, 60],
        [1, 5, 60],
        [38, 1, 5],
      ],
    ];
    for (const set of sets) {
      const week = nextWeek();
      const ids: string[] = [];
      for (const [n, d, age] of set) ids.push(...(await users(n, d, age)));
      await form(week, ids);
      const g = await groupsOf(week);
      const sizes = g.map((x) => x.n);
      expect({ total: ids.length, sizes }).toMatchObject({ total: ids.length });
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(ids.length);
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(10);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(30);
    }
  });

  it("_league_week_open regroups a ≥ 30 week in one pass (lazy members included)", async () => {
    const week = (
      await db.query<{ w: string }>("select public._league_week_start(now())::text as w")
    ).rows[0]!.w;
    const early = await makeUser(5, 60);
    await db.query("select public._assign_league_member($1, $2)", [early, week]);
    const ids = await users(34, 1, 2); // registered in the 14 days → active
    const n = (await db.query<{ n: number }>("select public._league_week_open($1) as n", [week]))
      .rows[0]!.n;
    expect(n).toBeGreaterThanOrEqual(35);
    const g = await groupsOf(week);
    expect(Math.min(...g.map((x) => x.n))).toBeGreaterThanOrEqual(10);
    const members = await db.query<{ user_id: string }>(
      "select user_id from public.league_memberships where week_start = $1",
      [week],
    );
    const all = new Set(members.rows.map((r) => r.user_id));
    expect(all.has(early)).toBe(true);
    expect(ids.every((id) => all.has(id))).toBe(true);
  });
});

describe("a late joiner of a ≥ 30 week", { timeout: 30_000 }, () => {
  it("joins the least filled non-full group of its division (also a merged one)", async () => {
    const week = nextWeek();
    await form(week, [...(await users(20, 2)), ...(await users(12, 3)), ...(await users(1, 4))]);
    const late4 = await makeUser(4);
    const g4 = (
      await db.query<{ g: string }>("select public._assign_league_member($1, $2) as g", [
        late4,
        week,
      ])
    ).rows[0]!.g;
    const g = await groupsOf(week);
    const merged = g.find((x) => x.divs.includes(3))!;
    expect(g4).toBe(merged.id);
  });

  it("with no group of its division → the least filled non-full group of the week", async () => {
    const week = nextWeek();
    await form(week, [...(await users(20, 1)), ...(await users(12, 2))]);
    const late5 = await makeUser(5);
    const g5 = (
      await db.query<{ g: string }>("select public._assign_league_member($1, $2) as g", [
        late5,
        week,
      ])
    ).rows[0]!.g;
    const g = await groupsOf(week);
    expect(g.find((x) => x.id === g5)!.n).toBe(13);
    expect(g).toHaveLength(2);
  });
});
