/**
 * Report and completion dates (migration 20261130120000): only the user's «today» and «yesterday» —
 * save_daily_report, apply_day_report, complete_quest. Planning is not restricted. Seed: pglite/seed.sql.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { asUser, createTestDb } from "./pglite/db";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER_A = "11111111-1111-1111-1111-111111111111";
const CHAR_A = "aaaaaaaa-0000-0000-0000-00000000000a";
const SKILL_RUN = "5a000000-0000-0000-0000-000000000002";

let db: PGlite;
/** the user's dates: offset from today → 'YYYY-MM-DD' */
const day: Record<number, string> = {};
let seq = 0;

/** A pending 1 h «Бег» quest on the date (its own plan); returns the quest id */
async function questOn(date: string): Promise<string> {
  seq += 1;
  const plan = await db.query<{ id: string }>(
    `insert into public.daily_plans (character_id, date) values ($1, $2)
     on conflict (character_id, date) do update set date = excluded.date returning id`,
    [CHAR_A, date],
  );
  const q = await db.query<{ id: string }>(
    `insert into public.quests (daily_plan_id, title, status, position, skill_id, skill_name, hours)
     values ($1, $2, 'pending', $3, $4, 'Бег', 1) returning id`,
    [plan.rows[0]!.id, `Квест ${seq}`, seq, SKILL_RUN],
  );
  return q.rows[0]!.id;
}

const complete = (questId: string) =>
  asUser(db, USER_A, "select public.complete_quest($1) as r", [questId]);

const save = (date: string) =>
  asUser(db, USER_A, "select public.save_daily_report($1, $2)", [date, "Отчёт"]);

async function apply(date: string) {
  seq += 1;
  const parseId = `a7000000-0000-0000-0000-${String(seq).padStart(12, "0")}`;
  await db.query(
    `insert into public.day_report_parses (id, user_id, report_date, input_text, model, status)
     values ($1, $2, $3, 'Бегал', 'm', 'ok')`,
    [parseId, USER_A, date],
  );
  return asUser(db, USER_A, "select public.apply_day_report($1, $2, $3)", [
    date,
    JSON.stringify([
      { description: "Пробежка", hours: 0.5, skill: { kind: "existing", skill_id: SKILL_RUN } },
    ]),
    parseId,
  ]);
}

const reportExists = async (date: string) =>
  (
    await db.query("select 1 from public.daily_reports where character_id = $1 and date = $2", [
      CHAR_A,
      date,
    ])
  ).rows.length > 0;

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
  const r = await db.query<{ o: number; d: string }>(
    `select o, (public._user_today($1) + o)::text as d from generate_series(-2, 1) o`,
    [USER_A],
  );
  for (const row of r.rows) day[row.o] = row.d;
}, 60_000);

describe("DATE_NOT_EDITABLE", () => {
  it("complete_quest: today and yesterday — ok; the day before yesterday and tomorrow — error", async () => {
    for (const o of [0, -1]) {
      const r = await complete(await questOn(day[o]!));
      expect((r.rows[0] as { r: { success: boolean } }).r.success).toBe(true);
    }
    for (const o of [-2, 1]) {
      const id = await questOn(day[o]!);
      await expect(complete(id)).rejects.toThrow("DATE_NOT_EDITABLE");
      const st = await db.query<{ status: string }>(
        "select status from public.quests where id = $1",
        [id],
      );
      expect(st.rows[0]?.status).toBe("pending");
    }
  });

  it("save_daily_report: today and yesterday — ok; other dates — error, nothing written", async () => {
    await expect(save(day[0]!)).resolves.toBeDefined();
    await expect(save(day[-1]!)).resolves.toBeDefined();
    for (const o of [-2, 1]) {
      await expect(save(day[o]!)).rejects.toThrow("DATE_NOT_EDITABLE");
      expect(await reportExists(day[o]!)).toBe(false);
    }
  });

  it("apply_day_report: today — ok; the day before yesterday — error, the trigger writes no report", async () => {
    await db.query("delete from public.daily_reports where character_id = $1", [CHAR_A]);
    await expect(apply(day[0]!)).resolves.toBeDefined();
    expect(await reportExists(day[0]!)).toBe(true);
    for (const o of [-2, 1]) {
      await expect(apply(day[o]!)).rejects.toThrow("DATE_NOT_EDITABLE");
      expect(await reportExists(day[o]!)).toBe(false);
    }
  });

  it("planning stays free: create_quest on any date", async () => {
    for (const o of [-2, 1]) {
      await expect(
        asUser(db, USER_A, "select public.create_quest($1, $2)", [day[o]!, "План"]),
      ).resolves.toBeDefined();
    }
  });

  it("the day boundary: Europe/Chisinau, 04:00 — at 01:30 UTC (03:30 local) «yesterday» is two calendar days back", async () => {
    await db.query(
      "update public.profiles set timezone = 'Europe/Chisinau', day_start_time = '04:00' where id = $1",
      [USER_A],
    );
    const check = (date: string, now: string) =>
      db.query("select public._assert_date_editable($1, $2, $3)", [CHAR_A, date, now]);
    const now = "2026-11-26 01:30:00+00"; // user day = 25 November
    await expect(check("2026-11-25", now)).resolves.toBeDefined();
    await expect(check("2026-11-24", now)).resolves.toBeDefined();
    await expect(check("2026-11-26", now)).rejects.toThrow("DATE_NOT_EDITABLE");
    await expect(check("2026-11-23", now)).rejects.toThrow("DATE_NOT_EDITABLE");
    // 02:30 UTC = 04:30 local → user day = 26 November
    await expect(check("2026-11-26", "2026-11-26 02:30:00+00")).resolves.toBeDefined();
    await expect(check("2026-11-24", "2026-11-26 02:30:00+00")).rejects.toThrow(
      "DATE_NOT_EDITABLE",
    );
    await db.query("update public.profiles set timezone = null where id = $1", [USER_A]);
  });

  it("the helper is not callable by clients", async () => {
    await expect(
      asUser(db, USER_A, "select public._assert_date_editable($1, $2)", [CHAR_A, day[0]!]),
    ).rejects.toThrow(/permission denied/);
  });
});
