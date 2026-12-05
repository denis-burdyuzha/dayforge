/**
 * Co-op alliances (migrations 20261204140000, 20261205210000): forming, the start at 2 members, a late join in the
 * first 2 days, contributions by skill (synonyms) and
 * by attribute, the 6 h cap, success / failure, seals, limits, leaving, expiry, privacy.
 * Time runs on the simulator's virtual clock (_now()).
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { asUser, createTestDb } from "./pglite/db";

let db: PGlite;
let seq = 0;

async function makeUser(name?: string): Promise<string> {
  seq += 1;
  const id = `60000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  await db.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('username', $3::text))",
    [id, `a${seq}@test.local`, `ally_${seq}`],
  );
  await db.query(
    "insert into public.characters (profile_id, name, class) values ($1, $2, 'explorer')",
    [id, name ?? `Игрок ${seq}`],
  );
  await db.query("update public.profiles set timezone = 'UTC' where id = $1", [id]);
  return id;
}

async function befriend(a: string, ...others: string[]) {
  for (const b of others) {
    await db.query(
      `insert into public.friendships (user_low, user_high, created_by)
       values (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid), $1) on conflict do nothing`,
      [a, b],
    );
  }
}

async function setNow(at: string) {
  await db.query(
    `insert into public.app_settings (key, value) values ('sim_virtual_now', $1)
     on conflict (key) do update set value = excluded.value`,
    [at],
  );
}

const rpc = async <T>(user: string, sql: string, params: unknown[] = []) =>
  (await asUser<{ r: T }>(db, user, `select ${sql} as r`, params)).rows[0]!.r;

interface Member {
  user_id: string;
  status: string;
  is_me: boolean;
  is_creator: boolean;
  contribution: number;
  days: { date: string; value: number | null }[];
  [k: string]: unknown;
}

interface View {
  id: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  total: number;
  my_status: string;
  result_seen: boolean;
  members: Member[];
  [k: string]: unknown;
}

const create = (
  user: string,
  friends: string[],
  opts: {
    title?: string;
    metric?: string;
    skill?: string | null;
    attr?: string | null;
    target?: number;
  } = {},
) =>
  rpc<{ id: string }>(user, "public.create_alliance($1, $2, $3, $4, $5, $6::uuid[])", [
    opts.title ?? "Союз «Английского»",
    opts.metric ?? "skill_hours",
    opts.skill === undefined ? "Английский" : opts.skill,
    opts.attr ?? null,
    opts.target ?? 10,
    friends,
  ]);

const join = (user: string, id: string) => rpc<View>(user, "public.join_alliance($1)", [id]);
const mine = (user: string) => rpc<View[]>(user, "public.get_my_alliances()");
const viewOf = async (user: string, id: string) => (await mine(user)).find((v) => v.id === id)!;

async function skill(user: string, name: string, primary: string, secondary: string | null = null) {
  const r = await db.query<{ id: string }>(
    `insert into public.character_skills (character_id, name, primary_attribute_id, secondary_attribute_id)
     select c.id, $2,
            (select id from public.attribute_definitions where code = $3),
            (select id from public.attribute_definitions where code = $4)
     from public.characters c where c.profile_id = $1 returning id`,
    [user, name, primary, secondary],
  );
  return r.rows[0]!.id;
}

async function quest(user: string, date: string, skillId: string, hours: number, done = true) {
  const plan = await db.query<{ id: string }>(
    `insert into public.daily_plans (character_id, date)
     select c.id, $2::date from public.characters c where c.profile_id = $1
     on conflict (character_id, date) do update set date = excluded.date returning id`,
    [user, date],
  );
  await db.query(
    `insert into public.quests (daily_plan_id, title, status, skill_id, hours, duration_minutes)
     values ($1, 'q', $2, $3, $4, $5)`,
    [plan.rows[0]!.id, done ? "completed" : "pending", skillId, hours, Math.round(hours * 60)],
  );
}

const finalizeDue = () => db.query("select public._alliances_finalize_due()");

const seals = async (user: string) =>
  (await rpc<{ duel_win: number; alliance: number }>(user, "public.get_my_seals()")).alliance;

beforeAll(async () => {
  db = await createTestDb();
  await db.query("insert into public.app_settings (key, value) values ('sim_enabled', 'true')");
}, 60_000);

beforeEach(async () => {
  await setNow("2026-10-05 12:00+00");
});

describe("forming", () => {
  it("1–4 friends, the creator joined, the friends invited; bad input → errors", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = await makeUser();
    const x = await makeUser();
    await befriend(a, b, c);
    const r = await create(a, [b, c]);
    const v = await viewOf(a, r.id);
    expect(v).toMatchObject({ status: "forming", my_status: "joined", start_date: null });
    expect(v.members.map((m) => [m.user_id, m.status])).toEqual([
      [a, "joined"],
      [b, "invited"],
      [c, "invited"],
    ]);
    expect((await viewOf(b, r.id)).my_status).toBe("invited");

    await expect(create(a, [x])).rejects.toThrow("NOT_FRIENDS");
    await expect(create(a, [])).rejects.toThrow("INVALID_INPUT");
    await expect(create(a, [a, b])).rejects.toThrow("INVALID_INPUT");
    const five = [
      await makeUser(),
      await makeUser(),
      await makeUser(),
      await makeUser(),
      await makeUser(),
    ];
    await befriend(a, ...five);
    await expect(create(a, five)).rejects.toThrow("INVALID_INPUT");
    await expect(create(a, [b], { title: "Союз blyat" })).rejects.toThrow("NAME_NOT_ALLOWED");
    await expect(create(a, [b], { title: "x" })).rejects.toThrow("INVALID_TITLE");
    await expect(create(a, [b], { target: 4 })).rejects.toThrow("INVALID_INPUT");
    await expect(create(a, [b], { target: 301 })).rejects.toThrow("INVALID_INPUT");
    await expect(
      create(a, [b], { metric: "attribute_hours", skill: null, attr: "luck" }),
    ).rejects.toThrow("INVALID_INPUT");
  });

  it("starts when 2 have joined: from the creator's tomorrow for 7 days; the others may still join", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = await makeUser();
    await befriend(a, b, c);
    const r = await create(a, [b, c]);
    const v = await join(b, r.id);
    expect(v).toMatchObject({ status: "active", start_date: "2026-10-06", end_date: "2026-10-12" });
    expect(v.members.map((m) => [m.user_id, m.status])).toEqual([
      [a, "joined"],
      [b, "joined"],
      [c, "invited"],
    ]);
    expect(v.members.find((m) => m.user_id === c)!.join_days_left).toBe(2);
    expect((await viewOf(c, r.id)).join_days_left).toBe(2);
    // joining again → the same view
    expect((await join(b, r.id)).status).toBe("active");
  });

  it("a late join: in the first 2 days after the start, counted from the join day; then the invitation lapses", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = await makeUser();
    const d = await makeUser();
    await befriend(a, b, c, d);
    const aEn = await skill(a, "Английский", "intelligence");
    const cEn = await skill(c, "Английский", "intelligence");
    const r = await create(a, [b, c, d], { target: 50 });
    await join(b, r.id); // start 10-06 … 10-12

    // the start day: 2 days left; the day after: 1 (c's own dates)
    await setNow("2026-10-06 12:00+00");
    expect((await viewOf(c, r.id)).join_days_left).toBe(2);
    await quest(c, "2026-10-06", cEn, 3); // before c joined → not counted
    await quest(a, "2026-10-06", aEn, 1);
    await setNow("2026-10-07 12:00+00");
    expect((await viewOf(c, r.id)).join_days_left).toBe(1);
    const joined = await join(c, r.id);
    expect(joined.my_status).toBe("joined");
    expect(joined.members.find((m) => m.user_id === c)!.joined_on).toBe("2026-10-07");
    await quest(c, "2026-10-07", cEn, 2);

    // the third day: closed for d; the invitation lapses
    await setNow("2026-10-08 12:00+00");
    const left = await db.query<{ n: number }>(
      "select public._alliance_join_days_left($1, $2) as n",
      [r.id, d],
    );
    expect(left.rows[0]!.n).toBe(0);
    await expect(join(d, r.id)).rejects.toThrow("ALLIANCE_NOT_FORMING");
    // get_my_alliances finalizes first: the invitation has lapsed, the alliance is gone from d's list
    expect((await mine(d)).map((x) => x.id)).not.toContain(r.id);

    const mc = (await viewOf(a, r.id)).members.find((m) => m.user_id === c)!;
    expect(mc.days.slice(0, 2)).toEqual([
      { date: "2026-10-06", value: null },
      { date: "2026-10-07", value: 2 },
    ]);
    expect(mc.contribution).toBe(2);

    await setNow("2026-10-14 12:00+00");
    await finalizeDue();
    const done = await viewOf(c, r.id);
    expect(done).toMatchObject({ status: "failed", total: 3 });
    expect(done.members.map((m) => [m.user_id, m.contribution])).toEqual([
      [a, 1],
      [b, 0],
      [c, 2],
    ]);
  });

  it("decline / leave: the creator leaving cancels; nobody left to join → cancelled; 72 h → cancelled", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = await makeUser();
    await befriend(a, b, c);
    const r1 = await create(a, [b, c]);
    expect(await rpc(b, "public.decline_alliance($1)", [r1.id])).toBe(true);
    expect((await viewOf(a, r1.id)).status).toBe("forming");
    await rpc(c, "public.decline_alliance($1)", [r1.id]);
    const s1 = await db.query<{ status: string }>(
      "select status from public.alliances where id = $1",
      [r1.id],
    );
    expect(s1.rows[0]!.status).toBe("cancelled");

    const r2 = await create(a, [b]);
    expect(await rpc(a, "public.leave_alliance($1)", [r2.id])).toBe(true);
    await expect(join(b, r2.id)).rejects.toThrow("ALLIANCE_NOT_FORMING");

    const r3 = await create(a, [b, c]);
    await join(b, r3.id);
    await expect(rpc(b, "public.leave_alliance($1)", [r3.id])).rejects.toThrow("ALLIANCE_STARTED");

    const d = await makeUser();
    await befriend(d, b);
    const r4 = await create(d, [b]);
    await setNow("2026-10-08 12:01+00");
    await expect(join(b, r4.id)).rejects.toThrow("ALLIANCE_NOT_FORMING");
    await finalizeDue();
    const s4 = await db.query<{ status: string }>(
      "select status from public.alliances where id = $1",
      [r4.id],
    );
    expect(s4.rows[0]!.status).toBe("cancelled");
  });

  it("limit: 2 forming / active alliances a user has joined", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await befriend(a, b);
    await create(a, [b]);
    const second = await create(a, [b]);
    await expect(create(a, [b])).rejects.toThrow("ALLIANCE_LIMIT");
    // b may join one of them only after leaving nothing — b has joined none yet
    await join(b, second.id);
    const c = await makeUser();
    await befriend(c, b);
    const third = await create(c, [b]);
    const fourth = await create(c, [b]);
    await join(b, third.id);
    await expect(join(b, fourth.id)).rejects.toThrow("ALLIANCE_LIMIT");
  });
});

describe("contributions and results", () => {
  it("by skill (synonyms), ≤ 6 h a day; success → seals for every joined member", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await befriend(a, b);
    const aEn = await skill(a, "Английский", "intelligence");
    const bEn = await skill(b, "english", "intelligence");
    const bRun = await skill(b, "Бег", "endurance");
    const r = await create(a, [b], { skill: "англ", target: 10 });
    await join(b, r.id);
    await quest(a, "2026-10-06", aEn, 8); // → 6
    await quest(b, "2026-10-06", bEn, 2);
    await quest(b, "2026-10-06", bRun, 3); // not the skill
    await quest(b, "2026-10-07", bEn, 2.5);

    await setNow("2026-10-07 12:00+00");
    const v = await viewOf(a, r.id);
    expect(v.total).toBe(10.5);
    const ma = v.members.find((m) => m.user_id === a)!;
    const mb = v.members.find((m) => m.user_id === b)!;
    expect(ma.contribution).toBe(6);
    expect(mb.days.slice(0, 3)).toEqual([
      { date: "2026-10-06", value: 2 },
      { date: "2026-10-07", value: 2.5 },
      { date: "2026-10-08", value: null },
    ]);

    // end 10-12 → finalized from 10-14
    await setNow("2026-10-13 12:00+00");
    await finalizeDue();
    expect((await viewOf(a, r.id)).status).toBe("active");
    await setNow("2026-10-14 12:00+00");
    await finalizeDue();
    const done = await viewOf(b, r.id);
    expect(done).toMatchObject({ status: "succeeded", total: 10.5, result_seen: false });
    expect(done.members.map((m) => m.contribution)).toEqual([6, 4.5]);
    expect(await seals(a)).toBe(1);
    expect(await seals(b)).toBe(1);
    await finalizeDue();
    expect(await seals(a)).toBe(1);

    expect(await rpc(b, "public.mark_alliance_result_seen($1)", [r.id])).toBe(true);
    expect((await viewOf(b, r.id)).result_seen).toBe(true);
    expect((await viewOf(a, r.id)).result_seen).toBe(false);
  });

  it("by attribute (primary or secondary); short of the target → failed, no seals", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await befriend(a, b);
    const aRun = await skill(a, "Бег", "endurance");
    const bSwim = await skill(b, "Плавание", "strength", "endurance");
    const bChess = await skill(b, "Шахматы", "intelligence");
    const r = await create(a, [b], {
      title: "Союз Выносливости",
      metric: "attribute_hours",
      skill: null,
      attr: "endurance",
      target: 20,
    });
    await join(b, r.id);
    await quest(a, "2026-10-06", aRun, 3);
    await quest(b, "2026-10-06", bSwim, 1.5);
    await quest(b, "2026-10-06", bChess, 4);
    await setNow("2026-10-14 12:00+00");
    await finalizeDue();
    const v = await viewOf(a, r.id);
    expect(v).toMatchObject({ status: "failed", total: 4.5 });
    expect(await seals(a)).toBe(0);
    expect(await seals(b)).toBe(0);
  });
});

describe("privacy", () => {
  it("a stranger sees nothing; a member reads only own member rows; cards have only the allowed fields", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const x = await makeUser();
    await befriend(a, b);
    const r = await create(a, [b]);
    await join(b, r.id);

    expect(
      (await asUser<{ id: string }>(db, x, "select id from public.alliances")).rows.map(
        (y) => y.id,
      ),
    ).not.toContain(r.id);
    expect((await mine(x)).map((v) => v.id)).not.toContain(r.id);
    await expect(join(x, r.id)).rejects.toThrow("ALLIANCE_NOT_FOUND");
    expect(await rpc(x, "public.mark_alliance_result_seen($1)", [r.id])).toBe(false);

    const own = await asUser<{ id: string }>(
      db,
      b,
      "select id from public.alliances where id = $1",
      [r.id],
    );
    expect(own.rows).toHaveLength(1);
    const rows = await asUser<{ user_id: string }>(
      db,
      b,
      "select user_id from public.alliance_members where alliance_id = $1",
      [r.id],
    );
    expect(rows.rows.map((y) => y.user_id)).toEqual([b]);
    await expect(
      asUser(db, b, "update public.alliance_members set contribution = 100 where user_id = $1", [
        b,
      ]),
    ).rejects.toThrow();

    const v = await viewOf(b, r.id);
    for (const m of v.members) {
      expect(Object.keys(m).sort()).toEqual(
        [
          "aspect",
          "attributes",
          "class",
          "level",
          "name",
          "tier",
          "user_id",
          "status",
          "is_me",
          "is_creator",
          "contribution",
          "days",
          "joined_on",
          "join_days_left",
        ].sort(),
      );
    }
    await expect(asUser(db, a, "select public._alliances_finalize_due()")).rejects.toThrow();
  });
});
