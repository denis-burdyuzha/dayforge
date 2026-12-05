/**
 * 1v1 challenges (migration 20261204130000): creation, limits, accepting by id / link, metrics (skill hours with
 * synonyms and the 6 h cap, plan days, league points), results, draw, seals, expiry, rematch, privacy.
 * Time runs on the simulator's virtual clock (_now()).
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { asAnon, asUser, createTestDb } from "./pglite/db";

let db: PGlite;
let seq = 0;

async function makeUser(name?: string): Promise<string> {
  seq += 1;
  const id = `50000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  await db.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('username', $3::text))",
    [id, `c${seq}@test.local`, `chal_${seq}`],
  );
  await db.query(
    "insert into public.characters (profile_id, name, class) values ($1, $2, 'explorer')",
    [id, name ?? `Игрок ${seq}`],
  );
  await db.query("update public.profiles set timezone = 'UTC' where id = $1", [id]);
  return id;
}

async function befriend(a: string, b: string) {
  await db.query(
    `insert into public.friendships (user_low, user_high, created_by)
     values (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid), $1) on conflict do nothing`,
    [a, b],
  );
}

const areFriends = async (a: string, b: string) =>
  (await db.query<{ r: boolean }>("select public._are_friends($1, $2) as r", [a, b])).rows[0]!.r;

/** The virtual «now» (UTC) */
async function setNow(at: string) {
  await db.query(
    `insert into public.app_settings (key, value) values ('sim_virtual_now', $1)
     on conflict (key) do update set value = excluded.value`,
    [at],
  );
}

const rpc = async <T>(user: string, sql: string, params: unknown[] = []) =>
  (await asUser<{ r: T }>(db, user, `select ${sql} as r`, params)).rows[0]!.r;

const create = (
  user: string,
  opponent: string | null,
  metric = "skill_hours",
  skill: string | null = "Английский",
  days = 3,
) =>
  rpc<{ id: string; invite_token: string }>(user, "public.create_challenge($1, $2, $3, $4)", [
    opponent,
    metric,
    skill,
    days,
  ]);

const acceptId = (user: string, id: string) =>
  rpc<View>(user, "public.accept_challenge($1, null)", [id]);
const acceptToken = (user: string, token: string) =>
  rpc<View>(user, "public.accept_challenge(null, $1)", [token]);
const mine = (user: string) => rpc<View[]>(user, "public.get_my_challenges()");

interface View {
  id: string;
  role: string;
  opponent: Record<string, unknown> | null;
  status: string;
  start_date: string | null;
  end_date: string | null;
  days: { date: string; mine: number | null; theirs: number | null }[];
  my_score: number;
  their_score: number;
  result: string | null;
  result_seen: boolean;
  invite_token: string | null;
  rematch_of: string | null;
  [k: string]: unknown;
}

async function skill(user: string, name: string, aliases: string[] = []): Promise<string> {
  const r = await db.query<{ id: string }>(
    `insert into public.character_skills (character_id, name, aliases, primary_attribute_id)
     select c.id, $2, $3::text[], (select id from public.attribute_definitions where code = 'intelligence')
     from public.characters c where c.profile_id = $1 returning id`,
    [user, name, aliases],
  );
  return r.rows[0]!.id;
}

/** A completed quest of the date; `planned` → scheduled the day before (counts for the league) */
async function quest(
  user: string,
  date: string,
  opts: { skillId?: string; hours?: number; minutes?: number; planned?: boolean; done?: boolean },
) {
  const plan = await db.query<{ id: string }>(
    `insert into public.daily_plans (character_id, date)
     select c.id, $2::date from public.characters c where c.profile_id = $1
     on conflict (character_id, date) do update set date = excluded.date returning id`,
    [user, date],
  );
  const minutes = opts.minutes ?? Math.round((opts.hours ?? 1) * 60);
  await db.query(
    `insert into public.quests (daily_plan_id, title, status, skill_id, hours, duration_minutes, start_time,
                                planned_at, scheduled_at)
     values ($1, 'q', $2, $3, $4, $5, '18:00', $6::timestamptz, $6::timestamptz)`,
    [
      plan.rows[0]!.id,
      opts.done === false ? "pending" : "completed",
      opts.skillId ?? null,
      opts.hours ?? minutes / 60,
      minutes,
      opts.planned ? `${date} 00:00+00` : `${date} 17:30+00`,
    ],
  );
}

async function report(user: string, date: string) {
  await db.query(
    `insert into public.daily_reports (character_id, date, content)
     select c.id, $2::date, 'x' from public.characters c where c.profile_id = $1`,
    [user, date],
  );
}

const finalizeDue = async () =>
  (await db.query<{ n: number }>("select public._challenges_finalize_due() as n")).rows[0]!.n;

beforeAll(async () => {
  db = await createTestDb();
  await db.query("insert into public.app_settings (key, value) values ('sim_enabled', 'true')");
}, 60_000);

beforeEach(async () => {
  await setNow("2026-10-05 12:00+00");
});

describe("create", () => {
  it("to a friend → pending with a 12-character token; not a friend / self / bad input → errors", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = await makeUser();
    await befriend(a, b);
    const r = await create(a, b);
    expect(r.invite_token).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{12}$/);
    const row = await db.query<{ status: string; skill_name: string; skill_label: string }>(
      "select status, skill_name, skill_label from public.challenges where id = $1",
      [r.id],
    );
    expect(row.rows[0]).toEqual({
      status: "pending",
      skill_name: "английский",
      skill_label: "Английский",
    });

    await expect(create(a, c)).rejects.toThrow("NOT_FRIENDS");
    await expect(create(a, a)).rejects.toThrow("CANNOT_CHALLENGE_SELF");
    await expect(create(a, b, "xp")).rejects.toThrow("INVALID_INPUT");
    await expect(create(a, b, "skill_hours", "Английский", 5)).rejects.toThrow("INVALID_INPUT");
    await expect(create(a, b, "skill_hours", "blyat running")).rejects.toThrow("NAME_NOT_ALLOWED");
    await expect(create(a, b, "skill_hours", null)).rejects.toThrow("INVALID_SKILL_NAME");
    // plan_days / league_points: no skill
    const p = await create(a, b, "plan_days", "ignored");
    const s = await db.query<{ skill_name: string | null }>(
      "select skill_name from public.challenges where id = $1",
      [p.id],
    );
    expect(s.rows[0]!.skill_name).toBeNull();
  });

  it("by link (no opponent) → pending, anyone can take it", async () => {
    const a = await makeUser();
    const r = await create(a, null, "league_points", null, 7);
    const v = (await mine(a)).find((x) => x.id === r.id)!;
    expect(v).toMatchObject({ status: "pending", opponent: null, invite_token: r.invite_token });
  });

  it("limits: 5 open → CHALLENGE_LIMIT; 10 created in 24 h → RATE_LIMIT", async () => {
    const a = await makeUser();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await create(a, null, "plan_days", null)).id);
    await expect(create(a, null, "plan_days", null)).rejects.toThrow("CHALLENGE_LIMIT");
    for (const id of ids) await rpc(a, "public.cancel_challenge($1)", [id]);
    for (let i = 0; i < 5; i++) {
      const r = await create(a, null, "plan_days", null);
      await rpc(a, "public.cancel_challenge($1)", [r.id]);
    }
    await expect(create(a, null, "plan_days", null)).rejects.toThrow("RATE_LIMIT");
    await setNow("2026-10-06 12:30+00");
    await expect(create(a, null, "plan_days", null)).resolves.toBeDefined();
  });
});

describe("accept / decline / cancel", () => {
  it("by token: the two become friends; start = the taker's tomorrow; a second taker → CHALLENGE_TAKEN", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = await makeUser();
    const r = await create(a, null, "skill_hours", "Бег", 3);
    expect(await areFriends(a, b)).toBe(false);
    await expect(acceptToken(a, r.invite_token)).rejects.toThrow("CANNOT_ACCEPT_OWN");
    const v = await acceptToken(b, r.invite_token.toLowerCase());
    expect(v).toMatchObject({
      status: "active",
      start_date: "2026-10-06",
      end_date: "2026-10-08",
      role: "opponent",
    });
    expect(await areFriends(a, b)).toBe(true);
    await expect(acceptToken(c, r.invite_token)).rejects.toThrow("CHALLENGE_TAKEN");
    // accepting again → the same answer
    expect((await acceptToken(b, r.invite_token)).status).toBe("active");
  });

  it("by id: only the opponent; decline → declined; cancel: only the creator, only pending", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = await makeUser();
    await befriend(a, b);
    const r1 = await create(a, b);
    await expect(acceptId(c, r1.id)).rejects.toThrow("CHALLENGE_NOT_FOUND");
    await expect(acceptId(a, r1.id)).rejects.toThrow("CHALLENGE_NOT_FOUND");
    await expect(rpc(c, "public.decline_challenge($1)", [r1.id])).rejects.toThrow(
      "CHALLENGE_NOT_FOUND",
    );
    expect(await rpc(b, "public.decline_challenge($1)", [r1.id])).toBe(true);
    await expect(acceptId(b, r1.id)).rejects.toThrow("CHALLENGE_NOT_PENDING");

    const r2 = await create(a, b);
    await expect(rpc(b, "public.cancel_challenge($1)", [r2.id])).rejects.toThrow(
      "CHALLENGE_NOT_FOUND",
    );
    expect(await rpc(a, "public.cancel_challenge($1)", [r2.id])).toBe(true);

    const r3 = await create(a, b);
    await acceptId(b, r3.id);
    await expect(rpc(a, "public.cancel_challenge($1)", [r3.id])).rejects.toThrow(
      "CHALLENGE_NOT_PENDING",
    );
  });

  it("a pending challenge expires after 72 h (accept → CHALLENGE_EXPIRED, then status expired)", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const r = await create(a, null, "plan_days", null);
    await setNow("2026-10-08 12:01+00");
    await expect(acceptToken(b, r.invite_token)).rejects.toThrow("CHALLENGE_EXPIRED");
    await finalizeDue();
    const s = await db.query<{ status: string }>(
      "select status from public.challenges where id = $1",
      [r.id],
    );
    expect(s.rows[0]!.status).toBe("expired");
    const inv = await rpc<{ status: string }>(b, "public.get_challenge_invite($1)", [
      r.invite_token,
    ]);
    expect(inv.status).toBe("expired");
  });
});

describe("metrics", () => {
  it("skill_hours: synonyms («англ» ↔ «English» ↔ an alias), other skills ignored, ≤ 6 h a day", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await befriend(a, b);
    const aEn = await skill(a, "Английский");
    const aRun = await skill(a, "Бег");
    const bEn = await skill(b, "English");
    const bLang = await skill(b, "Язык", ["англ. язык"]);
    const r = await create(a, b, "skill_hours", "англ", 3);
    await acceptId(b, r.id);
    // day 1
    await quest(a, "2026-10-06", { skillId: aEn, hours: 1.5 });
    await quest(a, "2026-10-06", { skillId: aRun, hours: 2 });
    await quest(b, "2026-10-06", { skillId: bEn, hours: 1 });
    await quest(b, "2026-10-06", { skillId: bLang, hours: 0.5 });
    // day 2: 8 h → 6
    await quest(a, "2026-10-07", { skillId: aEn, hours: 8 });
    // not completed → nothing
    await quest(b, "2026-10-07", { skillId: bEn, hours: 3, done: false });

    await setNow("2026-10-07 12:00+00");
    const v = (await mine(a)).find((x) => x.id === r.id)!;
    expect(v.days).toEqual([
      { date: "2026-10-06", mine: 1.5, theirs: 1.5 },
      { date: "2026-10-07", mine: 6, theirs: 0 },
      { date: "2026-10-08", mine: null, theirs: null },
    ]);
    expect(v.my_score).toBe(7.5);
    expect(v.their_score).toBe(1.5);
  });

  it("plan_days: 1 when the plan part ≥ 8; league_points: the day's total", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await befriend(a, b);
    const pd = await create(a, b, "plan_days", null, 3);
    const lp = await create(a, b, "league_points", null, 3);
    await acceptId(b, pd.id);
    await acceptId(b, lp.id);
    // a: a full planned day (120 min done → plan 10) + a report → 15
    await quest(a, "2026-10-06", { minutes: 120, planned: true });
    await report(a, "2026-10-06");
    // b: 120 planned, 60 done → plan 5; no report
    await quest(b, "2026-10-06", { minutes: 60, planned: true });
    await quest(b, "2026-10-06", { minutes: 60, planned: true, done: false });

    await setNow("2026-10-06 20:00+00");
    const all = await mine(a);
    const p = all.find((x) => x.id === pd.id)!;
    const l = all.find((x) => x.id === lp.id)!;
    expect(p.days[0]).toEqual({ date: "2026-10-06", mine: 1, theirs: 0 });
    expect(l.days[0]).toEqual({ date: "2026-10-06", mine: 15, theirs: 5 });
    expect(p.days[1]!.mine).toBeNull();
  });
});

describe("results", () => {
  it("finishes only when end + 2 has come for both; winner gets a seal; idempotent", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await befriend(a, b);
    // b lives far west: its «today» lags behind
    await db.query("update public.profiles set timezone = 'America/Los_Angeles' where id = $1", [
      b,
    ]);
    const r = await create(a, b, "league_points", null, 3);
    const accepted = await acceptId(b, r.id);
    expect(accepted.start_date).toBe("2026-10-06");
    await report(a, "2026-10-06");
    await report(a, "2026-10-07");
    await report(b, "2026-10-08");

    // 2026-10-10 06:00 UTC: a's today = 10-10, b's = 10-09 → not yet
    const status = async () =>
      (
        await db.query<{ status: string; finished_at: string | null }>(
          "select status, finished_at::text from public.challenges where id = $1",
          [r.id],
        )
      ).rows[0]!;
    await setNow("2026-10-10 06:00+00");
    await finalizeDue();
    expect((await status()).status).toBe("active");
    // 2026-10-10 12:00 UTC: b's today = 10-10 too
    await setNow("2026-10-10 12:00+00");
    await finalizeDue();
    const first = await status();
    expect(first.status).toBe("finished");
    await setNow("2026-10-11 12:00+00");
    await finalizeDue();
    expect(await status()).toEqual(first);

    const va = (await mine(a)).find((x) => x.id === r.id)!;
    expect(va).toMatchObject({
      status: "finished",
      result: "win",
      my_score: 10,
      their_score: 5,
      result_seen: false,
    });
    const vb = (await mine(b)).find((x) => x.id === r.id)!;
    expect(vb).toMatchObject({ result: "loss", my_score: 5, their_score: 10 });
    expect(await rpc(a, "public.get_my_seals()")).toEqual({ duel_win: 1, alliance: 0 });
    expect(await rpc(b, "public.get_my_seals()")).toEqual({ duel_win: 0, alliance: 0 });

    expect(await rpc(a, "public.mark_challenge_result_seen($1)", [r.id])).toBe(true);
    expect((await mine(a)).find((x) => x.id === r.id)!.result_seen).toBe(true);
    expect((await mine(b)).find((x) => x.id === r.id)!.result_seen).toBe(false);
  });

  it("a draw: no seal", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await befriend(a, b);
    const r = await create(a, b, "league_points", null, 3);
    await acceptId(b, r.id);
    await report(a, "2026-10-07");
    await report(b, "2026-10-08");
    await setNow("2026-10-10 12:00+00");
    await finalizeDue();
    const v = (await mine(a)).find((x) => x.id === r.id)!;
    expect(v).toMatchObject({ status: "finished", result: "draw", my_score: 5, their_score: 5 });
    const seals = await db.query<{ n: number }>(
      "select count(*)::int as n from public.challenge_seals where challenge_id = $1",
      [r.id],
    );
    expect(seals.rows[0]!.n).toBe(0);
  });

  it("rematch: same conditions, rematch_of; only between friends; only after the end", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await befriend(a, b);
    const r = await create(a, b, "skill_hours", "Гитара", 7);
    await expect(rpc(b, "public.create_rematch($1)", [r.id])).rejects.toThrow(
      "CHALLENGE_NOT_FINISHED",
    );
    await acceptId(b, r.id);
    await setNow("2026-10-15 12:00+00");
    await finalizeDue();

    const re = await rpc<{ id: string }>(b, "public.create_rematch($1)", [r.id]);
    const row = await db.query(
      "select creator_id, opponent_id, metric, skill_name, skill_label, duration_days, status, rematch_of from public.challenges where id = $1",
      [re.id],
    );
    expect(row.rows[0]).toEqual({
      creator_id: b,
      opponent_id: a,
      metric: "skill_hours",
      skill_name: "гитара",
      skill_label: "Гитара",
      duration_days: 7,
      status: "pending",
      rematch_of: r.id,
    });
    // seen by the one who asked for it
    expect((await mine(b)).find((x) => x.id === r.id)!.result_seen).toBe(true);

    await db.query("delete from public.friendships where user_low = least($1::uuid, $2::uuid)", [
      a,
      b,
    ]);
    await expect(rpc(a, "public.create_rematch($1)", [r.id])).rejects.toThrow("NOT_FRIENDS");
  });

  it("cron: skipped under the virtual time; outside 05:xx Chisinau does nothing", async () => {
    expect(
      (await db.query<{ n: number }>("select public._challenges_cron() as n")).rows[0]!.n,
    ).toBe(-2);
    await db.query("delete from public.app_settings where key = 'sim_virtual_now'");
    const n = await db.query<{ n: number }>(
      "select public._challenges_cron('2026-10-10 10:00+00') as n, public._challenges_cron('2026-10-10 02:30+00') as m",
    );
    expect(n.rows[0]).toMatchObject({ n: -1 });
    expect((n.rows[0] as unknown as { m: number }).m).toBeGreaterThanOrEqual(0);
  });
});

describe("privacy", () => {
  it("a stranger sees nothing: no row, not in get_my_challenges, cannot act on it", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const x = await makeUser();
    await befriend(a, b);
    const r = await create(a, b);
    const rows = await asUser<{ id: string }>(db, x, "select id from public.challenges");
    expect(rows.rows.map((y) => y.id)).not.toContain(r.id);
    const own = await asUser<{ id: string }>(
      db,
      b,
      "select id from public.challenges where id = $1",
      [r.id],
    );
    expect(own.rows).toHaveLength(1);
    expect((await mine(x)).map((v) => v.id)).not.toContain(r.id);
    await expect(acceptId(x, r.id)).rejects.toThrow("CHALLENGE_NOT_FOUND");
    expect(await rpc(x, "public.mark_challenge_result_seen($1)", [r.id])).toBe(false);
    // no direct writes, no seals of others
    await expect(
      asUser(db, a, "update public.challenges set status = 'finished' where id = $1", [r.id]),
    ).rejects.toThrow();
    await expect(
      asUser(db, a, "insert into public.challenge_seals (user_id, kind) values ($1, 'duel_win')", [
        a,
      ]),
    ).rejects.toThrow();
    await expect(asUser(db, a, "select * from public.skill_aliases")).rejects.toThrow();
  });

  it("only the allowed fields: the view, the opponent card, the public invite", async () => {
    const a = await makeUser("Альфа");
    const b = await makeUser();
    await befriend(a, b);
    const r = await create(a, b, "skill_hours", "Английский", 7);
    await acceptId(b, r.id);
    const v = (await mine(b)).find((x) => x.id === r.id)!;
    expect(Object.keys(v).sort()).toEqual(
      [
        "id",
        "role",
        "opponent",
        "is_friend",
        "metric",
        "skill",
        "duration_days",
        "status",
        "start_date",
        "end_date",
        "created_at",
        "expires_at",
        "invite_token",
        "days",
        "my_score",
        "their_score",
        "result",
        "result_seen",
        "rematch_of",
      ].sort(),
    );
    expect(v.invite_token).toBeNull();
    expect(Object.keys(v.opponent!).sort()).toEqual(
      ["aspect", "attributes", "class", "level", "name", "tier", "user_id"].sort(),
    );
    expect(v.opponent!.name).toBe("Альфа");

    const inv = (
      await asAnon<{ r: Record<string, unknown> }>(
        db,
        "select public.get_challenge_invite($1) as r",
        [r.invite_token],
      )
    ).rows[0]!.r;
    expect(inv).toEqual({
      creator_name: "Альфа",
      creator_class: "explorer",
      creator_level: expect.any(Number),
      creator_tier: expect.any(Number),
      metric: "skill_hours",
      skill_name: "Английский",
      duration_days: 7,
      status: "active",
      og_image_owner: null,
    });
    const bad = await asAnon<{ r: unknown }>(db, "select public.get_challenge_invite('nope') as r");
    expect(bad.rows[0]!.r).toBeNull();
    await expect(
      asAnon(db, "select public.create_challenge(null, 'plan_days', null, 3)"),
    ).rejects.toThrow();
    await expect(asAnon(db, "select public.get_my_challenges()")).rejects.toThrow();
    // internal functions are closed
    await expect(asUser(db, a, "select public._challenges_finalize_due()")).rejects.toThrow();
    await expect(asUser(db, a, "select public._challenge_card($1)", [b])).rejects.toThrow();
  });
});
