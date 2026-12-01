/**
 * Weekly league (migration 20261201140000): week bounds, assignment, lazy assignment, results, RPC fields, reports,
 * access. Points come from reports only here (+5 per day); league_points.test.ts covers the plan part.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { asUser, createTestDb } from "./pglite/db";

let db: PGlite;
let seq = 0;

/** A user with a character; `division` and `ageDays` (account age) set on the profile */
async function makeUser(division = 1, ageDays = 60): Promise<string> {
  seq += 1;
  const id = `40000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  await db.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('username', $3::text))",
    [id, `l${seq}@test.local`, `league_${seq}`],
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

const charOf = async (user: string) =>
  (await db.query<{ id: string }>("select id from public.characters where profile_id = $1", [user]))
    .rows[0]!.id;

/** reports of `user` on `days` dates from `from` (one per day); created_at = date 20:00 UTC + `lateMinutes` */
async function reports(user: string, from: string, days: number, lateMinutes = 0) {
  const ch = await charOf(user);
  for (let i = 0; i < days; i++) {
    await db.query(
      `insert into public.daily_reports (character_id, date, content, created_at)
       values ($1, $2::date + $3::int, 'x', ($2::date + $3::int) + time '20:00' + make_interval(mins => $4))`,
      [ch, from, i, lateMinutes],
    );
  }
}

const one = async <T>(sql: string, params: unknown[] = []) =>
  (await db.query<{ r: T }>(`select ${sql} as r`, params)).rows[0]!.r;

const rpc = async <T>(user: string, sql: string, params: unknown[] = []) =>
  (await asUser<{ r: T }>(db, user, `select ${sql} as r`, params)).rows[0]!.r;

const assign = (user: string, week: string, minTotal = 0) =>
  one<string>("public._assign_league_member($1, $2, $3)", [user, week, minTotal]);

const membership = async (user: string, week: string) =>
  (
    await db.query<{
      group_id: string;
      final_rank: number | null;
      final_points: number | null;
      result: string | null;
      old_division: number | null;
      new_division: number | null;
    }>("select * from public.league_memberships where user_id = $1 and week_start = $2", [
      user,
      week,
    ])
  ).rows[0];

const division = (user: string) =>
  one<number>("(select league_division from public.profiles where id = $1)", [user]);

beforeAll(async () => {
  db = await createTestDb();
}, 60_000);

describe("week bounds (Europe/Chisinau)", () => {
  it("Monday 00:00 local starts the week — winter UTC+2 and summer UTC+3", async () => {
    // 2026-11-08 Sun 22:30 UTC = Mon 00:30 local (winter)
    expect(await one<string>("public._league_week_start('2026-11-08 22:30:00+00')::text")).toBe(
      "2026-11-09",
    );
    expect(await one<string>("public._league_week_start('2026-11-08 21:30:00+00')::text")).toBe(
      "2026-11-02",
    );
    // 2026-07-05 Sun 21:30 UTC = Mon 00:30 local (summer)
    expect(await one<string>("public._league_week_start('2026-07-05 21:30:00+00')::text")).toBe(
      "2026-07-06",
    );
    expect(
      await one<string>(
        "to_char(public._league_finalize_at('2026-11-02') at time zone 'UTC', 'YYYY-MM-DD HH24:MI')",
      ),
    ).toBe("2026-11-10 04:00");
    expect(
      await one<string>(
        "to_char(public._league_week_ends_at('2026-11-02') at time zone 'UTC', 'YYYY-MM-DD HH24:MI')",
      ),
    ).toBe("2026-11-08 22:00");
  });
});

describe("assignment", () => {
  it("< 30 in the week → one common group (division 1) for every division", async () => {
    const week = "2026-09-07";
    const users = [await makeUser(1), await makeUser(3), await makeUser(5, 2), await makeUser(2)];
    const groups = new Set<string>();
    for (const u of users) groups.add(await assign(u, week));
    expect(groups.size).toBe(1);
    const g = await db.query<{ division: number; is_newcomer: boolean }>(
      "select division, is_newcomer from public.league_groups where week_start = $1",
      [week],
    );
    expect(g.rows).toEqual([{ division: 1, is_newcomer: false }]);
    // assigning again changes nothing
    expect(await assign(users[0]!, week)).toBe([...groups][0]);
  });

  it("≥ 30 → groups by (division, newcomer), at most 30 per group", async () => {
    const week = "2026-09-14";
    const old1 = [];
    for (let i = 0; i < 35; i++) old1.push(await makeUser(1));
    const old2 = [await makeUser(2), await makeUser(2), await makeUser(2)];
    const fresh = [await makeUser(1, 3), await makeUser(1, 5)];
    const all = [...old1, ...old2, ...fresh];
    for (const u of all) await assign(u, week, all.length);
    const rows = await db.query<{ division: number; is_newcomer: boolean; n: number }>(
      `select g.division, g.is_newcomer, count(m.user_id)::int as n
       from public.league_groups g join public.league_memberships m on m.group_id = g.id
       where g.week_start = $1 group by g.id, g.division, g.is_newcomer order by n desc`,
      [week],
    );
    expect(rows.rows).toEqual([
      { division: 1, is_newcomer: false, n: 30 },
      { division: 1, is_newcomer: false, n: 5 },
      { division: 2, is_newcomer: false, n: 3 },
      { division: 1, is_newcomer: true, n: 2 },
    ]);
  });

  it("sequential: the first 29 share one group, the 30th is matched by its division", async () => {
    const week = "2026-09-21";
    for (let i = 0; i < 29; i++) await assign(await makeUser(i % 2 ? 1 : 3), week);
    const g29 = await one<number>(
      "(select count(*)::int from public.league_groups where week_start = $1)",
      [week],
    );
    expect(g29).toBe(1);
    await assign(await makeUser(4), week);
    const groups = await db.query<{ division: number }>(
      "select division from public.league_groups where week_start = $1 order by created_at, id",
      [week],
    );
    expect(groups.rows.map((r) => r.division)).toEqual([1, 4]);
  });

  it("_league_week_open: users with a report in the 14 days before the week or registered in 14 days", async () => {
    const week = "2026-09-28";
    const reported = await makeUser(1);
    await reports(reported, "2026-09-20", 1);
    const stale = await makeUser(1, 400);
    await reports(stale, "2026-09-01", 1);
    const newbie = await makeUser(1, 0);
    const assigned = await db.query<{ user_id: string }>(
      "select user_id from public.league_memberships where week_start = $1",
      [week],
    );
    expect(assigned.rows).toEqual([]);
    await one("public._league_week_open($1)", [week]);
    const ids = (
      await db.query<{ user_id: string }>(
        "select user_id from public.league_memberships where week_start = $1",
        [week],
      )
    ).rows.map((r) => r.user_id);
    expect(ids).toContain(reported);
    expect(ids).toContain(newbie);
    expect(ids).not.toContain(stale);
  });

  it("lazy: a new report and a completed quest assign the user to the current week", async () => {
    const current = await one<string>("public._league_week_start(now())");
    const a = await makeUser();
    expect(await membership(a, current)).toBeUndefined();
    const today = await one<string>("public._user_today($1)", [a]);
    await reports(a, today, 1);
    expect(await membership(a, current)).toBeDefined();

    const b = await makeUser();
    const ch = await charOf(b);
    await db.query("insert into public.daily_plans (character_id, date) values ($1, $2)", [
      ch,
      today,
    ]);
    await db.query(
      `insert into public.quests (daily_plan_id, title) select id, 'q' from public.daily_plans where character_id = $1`,
      [ch],
    );
    expect(await membership(b, current)).toBeUndefined();
    await db.query(
      `update public.quests set status = 'completed'
       where daily_plan_id in (select id from public.daily_plans where character_id = $1)`,
      [ch],
    );
    expect(await membership(b, current)).toBeDefined();
  });
});

describe("results", () => {
  const W = "2026-10-05";
  const users: string[] = [];

  beforeAll(async () => {
    // 12 members in division 3; points = 5 × report days
    for (let i = 0; i < 12; i++) users.push(await makeUser(3));
    const [u1, u2, u3, u4, u5, u6, u7, u8, u9] = users as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    await reports(u1, W, 7); // 35
    await reports(u2, W, 6); // 30
    await reports(u3, W, 5); // 25
    await reports(u4, W, 5); // 25 — and a current streak → ranks above u3
    await reports(u5, W, 4); // 20
    await reports(u6, W, 3, 30); // 15 — later last report
    await reports(u7, W, 3, 0); // 15 — earlier → ranks above u6
    await reports(u8, W, 2); // 10
    await reports(u9, W, 1); // 5
    const today = await one<string>("public._user_today($1)", [u4]);
    await reports(u4, today, 1);
    await reports(u4, await one<string>("$1::date - 1", [today]), 1);
    for (const u of users) await assign(u, W);
  });

  it("ranks: points, then a longer streak, then an earlier last report; zones in a group of ≥ 10", async () => {
    expect(await one<number>("public._league_week_finalize($1)", [W])).toBe(1);
    const by = async (i: number) => (await membership(users[i]!, W))!;
    const ranks = [];
    for (let i = 0; i < 9; i++) ranks.push((await by(i)).final_rank);
    expect(ranks).toEqual([1, 2, 4, 3, 5, 7, 6, 8, 9]);
    expect((await by(0)).final_points).toBe(35);
    // top-5 up (3 → 4), ranks 6–7 stay, last 5 (8–12) down (3 → 2)
    expect((await by(0)).result).toBe("promoted");
    expect(await division(users[4]!)).toBe(4);
    expect((await by(5)).result).toBe("stayed");
    expect((await by(6)).result).toBe("stayed");
    expect(await division(users[6]!)).toBe(3);
    for (const i of [7, 8, 9, 10, 11]) {
      expect((await by(i)).result).toBe("demoted");
      expect(await division(users[i]!)).toBe(2);
    }
    expect(await by(0)).toMatchObject({ old_division: 3, new_division: 4 });
  });

  it("awards: places 1–3", async () => {
    const awards = await db.query<{ user_id: string; place: number }>(
      "select user_id, place from public.league_awards where week_start = $1 order by place",
      [W],
    );
    expect(awards.rows).toEqual([
      { user_id: users[0], place: 1 },
      { user_id: users[1], place: 2 },
      { user_id: users[3], place: 3 },
    ]);
  });

  it("idempotent: a second run changes nothing", async () => {
    expect(await one<number>("public._league_week_finalize($1)", [W])).toBe(0);
    expect(await division(users[0]!)).toBe(4);
    expect(await division(users[11]!)).toBe(2);
    expect(
      await one<number>("(select count(*)::int from public.league_awards where week_start = $1)", [
        W,
      ]),
    ).toBe(3);
  });

  it("a group under 10: everybody stays; awards only for points > 0", async () => {
    const week = "2026-10-12";
    const a = await makeUser(2);
    const b = await makeUser(2);
    const c = await makeUser(2);
    await reports(a, week, 2);
    for (const u of [a, b, c]) await assign(u, week);
    await one("public._league_week_finalize($1)", [week]);
    for (const u of [a, b, c]) expect((await membership(u, week))!.result).toBe("stayed");
    expect(await division(a)).toBe(2);
    const awards = await db.query<{ user_id: string }>(
      "select user_id from public.league_awards where week_start = $1",
      [week],
    );
    expect(awards.rows).toEqual([{ user_id: a }]);
  });

  it("division bounds: 5 stays 5 at the top, 1 stays 1 at the bottom (result 'stayed')", async () => {
    const week = "2026-10-19";
    const top = await makeUser(5);
    const bottom = await makeUser(1);
    const middle = [];
    for (let i = 0; i < 8; i++) middle.push(await makeUser(3));
    await reports(top, week, 7);
    for (const u of middle) await reports(u, week, 2);
    for (const u of [top, bottom, ...middle]) await assign(u, week);
    await one("public._league_week_finalize($1)", [week]);
    expect(await membership(top, week)).toMatchObject({
      final_rank: 1,
      result: "stayed",
      new_division: 5,
    });
    expect(await membership(bottom, week)).toMatchObject({
      final_rank: 10,
      result: "stayed",
      new_division: 1,
    });
    expect(await division(top)).toBe(5);
    expect(await division(bottom)).toBe(1);
  });

  it("get_my_league_result → the unseen result; mark_league_result_seen hides it", async () => {
    const u = users[0]!;
    expect(await rpc(u, "public.get_my_league_result()")).toEqual({
      week_start: W,
      rank: 1,
      points: 35,
      group_size: 12,
      result: "promoted",
      old_division: 3,
      new_division: 4,
      award_place: 1,
    });
    await rpc(u, "public.mark_league_result_seen($1)", [W]);
    expect(await rpc(u, "public.get_my_league_result()")).toBeNull();
    expect(await rpc(u, "public.get_my_awards()")).toEqual([{ week_start: W, place: 1 }]);
  });
});

describe("get_my_league", () => {
  // the tests above assigned many users to the current week (report triggers) — a clean database for the current week
  beforeAll(async () => {
    db = await createTestDb();
  }, 60_000);

  it("assigns lazily and returns only the allowed fields", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const r = await rpc<Record<string, unknown>>(a, "public.get_my_league()");
    await rpc(b, "public.get_my_league()");
    const r2 = await rpc<{
      members: Record<string, unknown>[];
      me: Record<string, unknown>;
      group_size: number;
    }>(a, "public.get_my_league()");
    expect(Object.keys(r).sort()).toEqual(
      [
        "division",
        "ends_at",
        "finalize_at",
        "group_size",
        "me",
        "members",
        "week_start",
        "zones_active",
      ].sort(),
    );
    expect(Object.keys(r2.me).sort()).toEqual(["points", "rank", "today"]);
    expect(r2.members.length).toBe(r2.group_size);
    for (const m of r2.members) {
      expect(Object.keys(m).sort()).toEqual(
        [
          "aspect",
          "attributes",
          "class",
          "is_friend",
          "is_me",
          "level",
          "name",
          "points",
          "rank",
          "streak",
          "tier",
          "user_id",
        ].sort(),
      );
      expect(Object.keys(m.attributes as object)).toHaveLength(7);
    }
    expect(r2.members.filter((m) => m.is_me)).toHaveLength(1);
    expect(r2.members.some((m) => m.user_id === b)).toBe(true);
  });
});

describe("reports", () => {
  it("NOT_IN_GROUP, ALREADY_REPORTED, RATE_LIMIT (5 a day), INVALID_REASON", async () => {
    const me = await makeUser();
    const others = [];
    for (let i = 0; i < 6; i++) others.push(await makeUser());
    for (const u of [me, ...others]) await rpc(u, "public.get_my_league()");
    const outsider = await makeUser();

    const report = (target: string, reason = "Невероятные результаты") =>
      rpc(me, "public.report_league_member($1, $2)", [target, reason]);

    await expect(report(me)).rejects.toThrow("NOT_IN_GROUP");
    await expect(report(outsider)).rejects.toThrow("NOT_IN_GROUP");
    await expect(report(others[0]!, "  ")).rejects.toThrow("INVALID_REASON");
    await expect(report(others[0]!, "x".repeat(201))).rejects.toThrow("INVALID_REASON");

    expect(await report(others[0]!)).toEqual({ ok: true });
    await expect(report(others[0]!)).rejects.toThrow("ALREADY_REPORTED");
    for (let i = 1; i < 5; i++) await report(others[i]!);
    await expect(report(others[5]!)).rejects.toThrow("RATE_LIMIT");
  });
});

describe("access", () => {
  it("memberships and awards: only own rows; groups and reports: nothing; no direct writes", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await rpc(a, "public.get_my_league()");
    await rpc(b, "public.get_my_league()");
    const seen = await asUser<{ user_id: string }>(
      db,
      a,
      "select user_id from public.league_memberships",
    );
    expect(seen.rows.map((r) => r.user_id)).toEqual([a]);
    await expect(asUser(db, a, "select * from public.league_groups")).rejects.toThrow(
      /permission denied/,
    );
    await expect(asUser(db, a, "select * from public.league_reports")).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      asUser(
        db,
        a,
        "insert into public.league_memberships (group_id, user_id, week_start) select group_id, $1, '2030-01-07' from public.league_memberships limit 1",
        [a],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(
        db,
        a,
        "insert into public.league_awards (user_id, week_start, place) values ($1, '2030-01-07', 1)",
        [a],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(db, a, "update public.profiles set league_division = 5 where id = $1", [a]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(db, a, "select public._league_week_finalize('2026-10-05')"),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("cron wrappers", () => {
  it("run only at the local hour: open Mon 00:xx, finalize Tue 06:xx (winter and summer)", async () => {
    // winter: Mon 00:05 local = Sun 22:05 UTC; the summer entry (21:05 UTC) = Sun 23:05 local → skipped
    expect(
      await one<number>("public._league_cron_open('2026-11-08 22:05:00+00')"),
    ).toBeGreaterThanOrEqual(0);
    expect(await one<number>("public._league_cron_open('2026-11-08 21:05:00+00')")).toBe(-1);
    // summer: Mon 00:05 local = Sun 21:05 UTC
    expect(
      await one<number>("public._league_cron_open('2026-07-05 21:05:00+00')"),
    ).toBeGreaterThanOrEqual(0);
    expect(await one<number>("public._league_cron_open('2026-07-05 22:05:00+00')")).toBe(-1);
    // finalize: winter Tue 06:00 local = 04:00 UTC; 03:00 UTC = 05:00 local → skipped
    expect(await one<number>("public._league_cron_finalize('2026-11-10 03:00:00+00')")).toBe(-1);
    expect(
      await one<number>("public._league_cron_finalize('2026-11-10 04:00:00+00')"),
    ).toBeGreaterThanOrEqual(0);
    // summer: Tue 06:00 local = 03:00 UTC
    expect(
      await one<number>("public._league_cron_finalize('2026-07-07 03:00:00+00')"),
    ).toBeGreaterThanOrEqual(0);
    // every week up to the last one is closed now (catch-up)
    expect(
      await one<number>(
        "(select count(*)::int from public.league_memberships where week_start <= '2026-11-02' and final_rank is null)",
      ),
    ).toBe(0);
  });
});
