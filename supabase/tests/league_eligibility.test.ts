/**
 * The client copy of quest_counts_for_league (src/entities/daily-plan/model/leagueEligibility.ts) gives the same answer
 * as SQL on a grid of cases: time zones (incl. null / unknown), day boundaries, dates with DST switches in Chisinau,
 * start times and moments of scheduling.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { questCountsForLeague } from "../../src/entities/daily-plan/model/leagueEligibility";
import { createTestDb } from "./pglite/db";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER_A = "11111111-1111-1111-1111-111111111111";
const CHAR_A = "aaaaaaaa-0000-0000-0000-00000000000a";

// 2026-03-29 — Chisinau springs forward; 2026-10-25 — falls back. The hour of the spring switch itself differs between
// tz databases: Node's ICU follows the IANA rule (02:00 local → 03:00), PGlite's bundled tzdata switches at 03:00 local
// (as the EU). Start times inside 02:00–04:00 on that night would compare two databases, not the two functions — so
// the grid keeps start times outside that hour.
const DATES = ["2026-11-27", "2026-03-29", "2026-10-25"];
const START_TIMES = [null, "10:00", "05:30"];
/** UTC hours relative to the date (negative — the previous day) */
const SCHEDULED_HOURS = [-3, 0.5, 1.5, 2, 7, 8.99, 9, 12, 13];
const PROFILES: { timezone: string | null; dayStart: string }[] = [
  { timezone: "Europe/Chisinau", dayStart: "04:00" },
  { timezone: "Europe/Chisinau", dayStart: "00:00" },
  { timezone: "UTC", dayStart: "04:00" },
  { timezone: "America/New_York", dayStart: "06:00" },
  { timezone: "Asia/Tokyo", dayStart: "03:30" },
  { timezone: null, dayStart: "04:00" },
  { timezone: "Mars/Olympus", dayStart: "04:00" },
];

interface Case {
  id: string;
  date: string;
  startTime: string | null;
  scheduledAt: string;
}

let db: PGlite;
const cases: Case[] = [];

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
  let seq = 0;
  for (const date of DATES) {
    await db.query(
      `insert into public.daily_plans (character_id, date) values ($1, $2) on conflict (character_id, date) do nothing`,
      [CHAR_A, date],
    );
    for (const startTime of START_TIMES) {
      for (const h of SCHEDULED_HOURS) {
        seq += 1;
        const id = `e1000000-0000-0000-0000-${String(seq).padStart(12, "0")}`;
        const scheduledAt = new Date(Date.parse(`${date}T00:00:00Z`) + h * 3_600_000).toISOString();
        await db.query(
          `insert into public.quests (id, daily_plan_id, title, start_time, scheduled_at, planned_at)
           select $1, dp.id, 'q', $2::time, $3::timestamptz, $3::timestamptz
           from public.daily_plans dp where dp.character_id = $4 and dp.date = $5`,
          [id, startTime, scheduledAt, CHAR_A, date],
        );
        cases.push({ id, date, startTime, scheduledAt });
      }
    }
  }
}, 60_000);

describe("questCountsForLeague = SQL quest_counts_for_league", () => {
  it.each(PROFILES)(
    "timezone $timezone, day starts at $dayStart",
    async (profile) => {
      await db.query(
        `update public.profiles set timezone = $1, day_start_time = $2 where id = $3`,
        [profile.timezone, profile.dayStart, USER_A],
      );
      const sql = await db.query<{ id: string; r: boolean }>(
        `select q.id, public.quest_counts_for_league(q.id) as r
       from public.quests q join public.daily_plans dp on dp.id = q.daily_plan_id
       where dp.character_id = $1 and q.title = 'q'`,
        [CHAR_A],
      );
      const bySql = new Map(sql.rows.map((r) => [r.id, r.r]));
      const mismatches = cases.filter(
        (c) =>
          questCountsForLeague(
            { date: c.date, startTime: c.startTime, scheduledAt: c.scheduledAt },
            { timezone: profile.timezone, dayStartTime: profile.dayStart },
          ) !== bySql.get(c.id),
      );
      expect(mismatches).toEqual([]);
      // the grid has both answers
      expect(new Set(bySql.values()).size).toBe(2);
    },
    30_000,
  );
});
