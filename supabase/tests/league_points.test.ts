/**
 * League points (migration 20261201130000): _league_day_points / _league_week_points.
 * User A (seed) lives in Europe/Chisinau (UTC+2 in November). Quests are «early» when scheduled the evening before.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { createTestDb } from "./pglite/db";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER_A = "11111111-1111-1111-1111-111111111111";
const CHAR_A = "aaaaaaaa-0000-0000-0000-00000000000a";

interface DayPoints {
  report: number;
  plan: number;
  total: number;
  eligible_minutes: number;
  completed_eligible_minutes: number;
}

let db: PGlite;

/** the evening before `date`, local time → early (counts for the league) */
const early = (date: string) => `${date} 00:00:00+02`;
/** 15:00 local on `date`, no start time → late (doesn't count) */
const late = (date: string) => `${date} 15:00:00+02`;

async function quest(
  date: string,
  opts: { minutes?: number | null; hours?: number | null; done?: boolean; scheduledAt?: string },
) {
  await db.query(
    `insert into public.daily_plans (character_id, date) values ($1, $2) on conflict (character_id, date) do nothing`,
    [CHAR_A, date],
  );
  const scheduledAt = opts.scheduledAt ?? early(date);
  await db.query(
    `insert into public.quests (daily_plan_id, title, status, duration_minutes, hours, scheduled_at, planned_at)
     select dp.id, 'q', $3, $4, $5, $6::timestamptz, $6::timestamptz
     from public.daily_plans dp where dp.character_id = $1 and dp.date = $2`,
    [
      CHAR_A,
      date,
      opts.done ? "completed" : "pending",
      opts.minutes ?? null,
      opts.hours ?? null,
      scheduledAt,
    ],
  );
}

const report = (date: string) =>
  db.query(`insert into public.daily_reports (character_id, date, content) values ($1, $2, 'x')`, [
    CHAR_A,
    date,
  ]);

const day = async (date: string) =>
  (
    await db.query<{ r: DayPoints }>("select public._league_day_points($1, $2) as r", [
      CHAR_A,
      date,
    ])
  ).rows[0]!.r;

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
  await db.query(
    `update public.profiles set timezone = 'Europe/Chisinau', day_start_time = '04:00' where id = $1`,
    [USER_A],
  );
}, 60_000);

describe("_league_day_points", () => {
  it("nothing → 0", async () => {
    expect(await day("2026-11-01")).toEqual({
      report: 0,
      plan: 0,
      total: 0,
      eligible_minutes: 0,
      completed_eligible_minutes: 0,
    });
  });

  it("only the report → 5", async () => {
    await report("2026-11-02");
    expect(await day("2026-11-02")).toMatchObject({ report: 5, plan: 0, total: 5 });
  });

  it("a 3 h plan done in full + the report → 15", async () => {
    const d = "2026-11-03";
    await quest(d, { minutes: 120, done: true, scheduledAt: early(d) });
    await quest(d, { minutes: 60, done: true, scheduledAt: early(d) });
    await report(d);
    expect(await day(d)).toEqual({
      report: 5,
      plan: 10,
      total: 15,
      eligible_minutes: 180,
      completed_eligible_minutes: 180,
    });
  });

  it("a 3 h plan done by half → 5 + 5", async () => {
    const d = "2026-11-04";
    await quest(d, { minutes: 90, done: true, scheduledAt: early(d) });
    await quest(d, { minutes: 90, done: false, scheduledAt: early(d) });
    await report(d);
    expect(await day(d)).toMatchObject({ report: 5, plan: 5, total: 10 });
  });

  it("a 1 h plan done in full → 5 + 5 (the 0.5 multiplier)", async () => {
    const d = "2026-11-05";
    await quest(d, { minutes: 60, done: true, scheduledAt: early(d) });
    await report(d);
    expect(await day(d)).toMatchObject({ plan: 5, total: 10, eligible_minutes: 60 });
  });

  it("a quest added too late doesn't count (neither in eligible nor in done)", async () => {
    const d = "2026-11-06";
    await quest(d, { minutes: 60, done: true, scheduledAt: early(d) });
    await quest(d, { minutes: 240, done: true, scheduledAt: late(d) });
    expect(await day(d)).toMatchObject({
      plan: 5,
      eligible_minutes: 60,
      completed_eligible_minutes: 60,
    });
  });

  it("a quest without a duration doesn't count; hours × 60 is used when there are no minutes", async () => {
    const d = "2026-11-07";
    await quest(d, { done: true, scheduledAt: early(d) });
    expect(await day(d)).toMatchObject({ plan: 0, eligible_minutes: 0 });
    await quest(d, { hours: 2, done: true, scheduledAt: early(d) });
    expect(await day(d)).toMatchObject({ plan: 10, eligible_minutes: 120 });
  });

  it("rounding: 100 of 150 minutes → round(10 × 2/3 × 1) = 7", async () => {
    const d = "2026-11-08";
    await quest(d, { minutes: 100, done: true, scheduledAt: early(d) });
    await quest(d, { minutes: 50, done: false, scheduledAt: early(d) });
    expect(await day(d)).toMatchObject({ plan: 7 });
  });
});

describe("_league_week_points", () => {
  it("sums the 7 dates Mon–Sun; the next Monday is not included", async () => {
    // week of Mon 2026-11-02: 5 (02) + 15 (03) + 10 (04) + 10 (05) + 5 (06) + 10 (07) + 7 (08) = 62
    const week = async (start: string) =>
      (
        await db.query<{ r: number }>("select public._league_week_points($1, $2) as r", [
          CHAR_A,
          start,
        ])
      ).rows[0]!.r;
    expect(await week("2026-11-02")).toBe(62);
    await report("2026-11-09");
    expect(await week("2026-11-02")).toBe(62);
    expect(await week("2026-11-09")).toBe(5);
  });
});
