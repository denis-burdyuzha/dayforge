/**
 * Weekly review (migration 20261201150000): get_week_review / get_week_review_list.
 * User A (seed) lives in Europe/Chisinau (UTC+2 in November), day starts at 04:00. Week W = Mon 2026-11-23 … Sun 11-29.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { asUser, createTestDb } from "./pglite/db";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";
const CHAR_A = "aaaaaaaa-0000-0000-0000-00000000000a";
const ENGLISH = "5a000000-0000-0000-0000-000000000001";
const RUN = "5a000000-0000-0000-0000-000000000002";
const W = "2026-11-23";

let db: PGlite;

async function quest(
  date: string,
  o: { skill?: string | null; minutes: number; done: boolean; title?: string },
) {
  await db.query(
    `insert into public.daily_plans (character_id, date) values ($1, $2) on conflict (character_id, date) do nothing`,
    [CHAR_A, date],
  );
  // scheduled the evening before → counts for the league
  await db.query(
    `insert into public.quests (daily_plan_id, title, status, skill_id, duration_minutes, hours, scheduled_at, planned_at)
     select dp.id, $3, $4, $5::uuid, $6::int, $6::int / 60.0, ($2::date - 1) + time '20:00', ($2::date - 1) + time '20:00'
     from public.daily_plans dp where dp.character_id = $1 and dp.date = $2`,
    [CHAR_A, date, o.title ?? "q", o.done ? "completed" : "pending", o.skill ?? null, o.minutes],
  );
}

const report = (date: string) =>
  db.query(`insert into public.daily_reports (character_id, date, content) values ($1, $2, 'x')`, [
    CHAR_A,
    date,
  ]);

const xp = (amount: number, at: string) =>
  db.query(
    `insert into public.xp_transactions (character_id, amount, reason, created_at) values ($1, $2, 't', $3)`,
    [CHAR_A, amount, at],
  );

const review = async (user: string, week: string) =>
  (
    await asUser<{ r: Record<string, unknown> }>(
      db,
      user,
      "select public.get_week_review($1) as r",
      [week],
    )
  ).rows[0]!.r;

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
  await db.query(
    `update public.profiles set timezone = 'Europe/Chisinau', day_start_time = '04:00' where id = $1`,
    [USER_A],
  );
  // the week before: English 2 h
  await quest("2026-11-18", { skill: ENGLISH, minutes: 120, done: true });
  // W: English 3 h (Tue), Run 1.5 h (Wed), a pending 1 h quest (Thu)
  await quest("2026-11-24", { skill: ENGLISH, minutes: 180, done: true });
  await quest("2026-11-25", { skill: RUN, minutes: 90, done: true });
  await quest("2026-11-26", { skill: null, minutes: 60, done: false });
  // reports: every day but Friday (a freeze keeps the streak)
  for (const d of [
    "2026-11-23",
    "2026-11-24",
    "2026-11-25",
    "2026-11-26",
    "2026-11-28",
    "2026-11-29",
  ])
    await report(d);
  // XP: Mon 03:00 local belongs to Sunday 11-22 (before the 04:00 boundary) → not W; Wed → W;
  // next Mon 02:00 local → still Sunday 11-29 → W; next Mon 05:00 local → the next week
  await xp(7, "2026-11-23 03:00:00+02");
  await xp(30, "2026-11-25 12:00:00+02");
  await xp(5, "2026-11-30 02:00:00+02");
  await xp(100, "2026-11-30 05:00:00+02");
  await db.query(
    `insert into public.skill_relics (character_id, skill_id, tier, earned_date) values ($1, $2, 1, '2026-11-25')`,
    [CHAR_A, ENGLISH],
  );
  await db.query(
    `insert into public.character_skills (character_id, name, icon, primary_attribute_id, created_at)
     values ($1, 'Гитара А', 'music', (select id from public.attribute_definitions where code = 'creativity'),
             '2026-11-24 12:00:00+02')`,
    [CHAR_A],
  );
  await db.query("select public._assign_league_member($1, $2)", [USER_A, W]);
  await db.query("select public._league_week_finalize($1)", [W]);
}, 60_000);

describe("get_week_review", () => {
  it("a full week: hours vs the week before, plan %, best day, reports, streak, XP, relics, skills, league", async () => {
    const r = await review(USER_A, W);
    expect(r).toMatchObject({
      week_start: W,
      total_hours: 4.5,
      prev_total_hours: 2,
      // eligible 180 + 90 + 60 = 330, done 270 → 82 %
      plan_completion_pct: 82,
      reports_count: 6,
      // Tue: 5 + 10; Wed: 5 + round(10 × 0.75) = 13
      best_day: { date: "2026-11-24", points: 15 },
      streak_end: 6,
      xp_gained: 35,
      new_skills: [{ name: "Гитара А", icon: "music" }],
      league: { rank: 1, group_size: 1, result: "stayed", division: 1 },
    });
    expect(r.hours_by_skill).toEqual([
      expect.objectContaining({
        name: "Английский",
        hours: 3,
        prev_hours: 2,
        primary_attribute: "intelligence",
      }),
      expect.objectContaining({ name: "Бег", hours: 1.5, prev_hours: 0 }),
    ]);
    expect(r.new_relics).toEqual([
      expect.objectContaining({ skill_id: ENGLISH, skill_name: "Английский", tier: 1 }),
    ]);
  });

  it("an empty week and a week without a plan", async () => {
    const empty = await review(USER_A, "2026-10-05");
    expect(empty).toMatchObject({
      total_hours: 0,
      plan_completion_pct: null,
      reports_count: 0,
      best_day: null,
      xp_gained: 0,
      league: null,
    });
    expect(empty.hours_by_skill).toEqual([]);
  });

  it("a mid-week date gives its Monday's week; only the caller's own data", async () => {
    expect((await review(USER_A, "2026-11-26")).week_start).toBe(W);
    const b = await review(USER_B, W);
    expect(b).toMatchObject({ total_hours: 0, reports_count: 0, xp_gained: 0, league: null });
    await expect(
      db.transaction(async (tx) => {
        await tx.exec("set local role anon;");
        return tx.query("select public.get_week_review('2026-11-23')");
      }),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("get_week_review_list", () => {
  it("past weeks with data, newest first; the current week is not listed", async () => {
    const list = (
      await asUser<{ r: string[] }>(db, USER_A, "select public.get_week_review_list() as r")
    ).rows[0]!.r;
    // 11-30 has XP (Mon 05:00) — listed only while it is in the past for the real clock
    const current = (
      await db.query<{ w: string }>(
        `select date_trunc('week', public._user_today($1))::date::text as w`,
        [USER_A],
      )
    ).rows[0]!.w;
    const expected = ["2026-11-30", W, "2026-11-16"].filter((w) => w < current);
    expect(list).toEqual(expected);
  });
});
