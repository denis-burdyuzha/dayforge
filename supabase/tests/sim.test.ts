/**
 * Simulator support (migration 20261203140000): the flag, the virtual clock, sim_act_as, league catch-up, cron idle
 * under a virtual time, access, sim_disable.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { asUser, createTestDb } from "./pglite/db";

let db: PGlite;
let seq = 0;

/** Run `sql` as service_role (the simulator scripts) inside one transaction */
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

/** an auth user (profile by trigger), no character; `domain` decides bot / not */
async function authUser(domain = "sim.dayforge.test", prefix = "bot-"): Promise<string> {
  seq += 1;
  const id = `60000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  await db.query(
    "insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('username', $3::text))",
    [id, `${prefix}${seq}@${domain}`, `sim_${seq}`],
  );
  return id;
}

const act = (user: string, action: string, payload: unknown, at: string) =>
  svc<Record<string, unknown>>("public.sim_act_as($1, $2, $3::jsonb, $4)", [
    user,
    action,
    JSON.stringify(payload),
    at,
  ]);

async function onboard(user: string, at: string, name = "Бот Тестовый") {
  await act(
    user,
    "complete_onboarding",
    {
      username: `u_${user.slice(-6)}`,
      character_name: name,
      class_id: "explorer",
      starting_directions: ["fitness"],
    },
    at,
  );
}

beforeAll(async () => {
  db = await createTestDb();
}, 60_000);

describe("without the simulator", () => {
  it("_now() = now(); every sim function → SIM_DISABLED", async () => {
    const diff = await one<number>("abs(extract(epoch from (public._now() - now())))::float8");
    expect(diff).toBeLessThan(1);
    const u = await authUser();
    await expect(act(u, "save_daily_report", {}, "2026-10-05 20:00+03")).rejects.toThrow(
      "SIM_DISABLED",
    );
    await expect(svc("public.sim_set_virtual_now('2026-10-05 12:00+03')")).rejects.toThrow(
      "SIM_DISABLED",
    );
    await expect(svc("public.sim_open_week('2026-10-05')")).rejects.toThrow("SIM_DISABLED");
    await expect(svc("public.sim_finalize_week('2026-10-05')")).rejects.toThrow("SIM_DISABLED");
  });

  it("a virtual time row is ignored while the simulator is off", async () => {
    await db.query(
      "insert into public.app_settings (key, value) values ('sim_virtual_now', '2020-01-01 00:00+00')",
    );
    expect(
      await one<number>("abs(extract(epoch from (public._now() - now())))::float8"),
    ).toBeLessThan(1);
    await db.query("delete from public.app_settings where key = 'sim_virtual_now'");
  });

  it("authenticated: no sim function, no app_settings; get_server_now works", async () => {
    const u = await authUser("gmail.com", "user-");
    for (const sql of [
      "select public.sim_enable()",
      "select public.sim_act_as($1, 'save_daily_report', '{}'::jsonb, now())",
      "select public.sim_set_virtual_now(now())",
      "select public.sim_open_week('2026-10-05')",
      "select public.sim_finalize_week('2026-10-05')",
      "select public.sim_reset()",
      "select public.sim_disable()",
      "select public.sim_summary()",
      "select * from public.app_settings",
      "select public._league_catch_up()",
    ]) {
      await expect(asUser(db, u, sql, sql.includes("$1") ? [u] : []), sql).rejects.toThrow(
        /permission denied/,
      );
    }
    const now = await asUser<{ r: string }>(db, u, "select public.get_server_now() as r");
    expect(Math.abs(Date.parse(now.rows[0]!.r) - Date.now())).toBeLessThan(60_000);
  });
});

describe("with the simulator", () => {
  let bot: string;
  let skillId: string;

  beforeAll(async () => {
    expect(await svc<boolean>("public.sim_enable()")).toBe(true);
    bot = await authUser();
    await onboard(bot, "2026-10-05 08:00:00+03");
    const skill = await act(
      bot,
      "create_skill",
      { name: "Бег", attributes: ["endurance"] },
      "2026-10-05 08:01:00+03",
    );
    skillId = skill.id as string;
  });

  it("onboarding at p_at: the profile and the character are created «then»", async () => {
    const created = await one<string>(
      "(select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') from public.profiles where id = $1)",
      [bot],
    );
    expect(created).toBe("2026-10-05 05:00");
  });

  it("create_quest at p_at: planned_at = scheduled_at = p_at; the quest counts for the league", async () => {
    const q = await act(
      bot,
      "create_quest",
      {
        date: "2026-10-05",
        title: "Пробежка",
        start_time: "19:00",
        duration_minutes: 60,
        skill_id: skillId,
      },
      "2026-10-05 08:30:00+03",
    );
    const row = await db.query<{ p: string; s: string; counts: boolean }>(
      `select to_char(planned_at at time zone 'UTC', 'HH24:MI') as p,
              to_char(scheduled_at at time zone 'UTC', 'HH24:MI') as s,
              public.quest_counts_for_league(id) as counts
       from public.quests where id = $1`,
      [q.id],
    );
    expect(row.rows[0]).toEqual({ p: "05:30", s: "05:30", counts: true });
  });

  it("completing a quest of a past date: through sim_act_as ok, directly → DATE_NOT_EDITABLE", async () => {
    const q1 = await act(
      bot,
      "create_quest",
      { date: "2026-10-06", title: "Вечерний бег", duration_minutes: 30, skill_id: skillId },
      "2026-10-06 08:00:00+03",
    );
    const done = await act(bot, "complete_quest", { quest_id: q1.id }, "2026-10-06 20:00:00+03");
    expect(done).toMatchObject({ success: true });

    const q2 = await act(
      bot,
      "create_quest",
      { date: "2026-10-06", title: "Ещё бег", duration_minutes: 30, skill_id: skillId },
      "2026-10-06 08:00:00+03",
    );
    await expect(asUser(db, bot, "select public.complete_quest($1)", [q2.id])).rejects.toThrow(
      "DATE_NOT_EDITABLE",
    );

    const rep = await act(
      bot,
      "save_daily_report",
      { date: "2026-10-06", content: "Пробежал" },
      "2026-10-06 21:00:00+03",
    );
    expect(rep).toMatchObject({ date: "2026-10-06" });
  });

  it("virtual time moves «today», the league week and get_server_now; null → the real clock", async () => {
    await svc("public.sim_set_virtual_now('2026-10-07 12:00:00+03')");
    expect(await one<string>("public._league_week_start()::text")).toBe("2026-10-05");
    expect(await one<string>("public._user_today($1)::text", [bot])).toBe("2026-10-07");
    const now = await asUser<{ r: string }>(db, bot, "select public.get_server_now() as r");
    expect(new Date(now.rows[0]!.r).toISOString()).toBe("2026-10-07T09:00:00.000Z");

    await svc("public.sim_set_virtual_now(null)");
    expect(
      await one<number>("abs(extract(epoch from (public._now() - now())))::float8"),
    ).toBeLessThan(1);
  });

  it("catch-up: two missed weeks closed oldest first, the current week opened; a second run changes nothing", async () => {
    const w1 = "2026-10-12";
    const w2 = "2026-10-19";
    for (const w of [w1, w2])
      await db.query("select public._assign_league_member($1, $2)", [bot, w]);
    // Wed 2026-10-28: both results times (Tue 10-20 06:00, Tue 10-27 06:00) have passed
    await svc("public.sim_set_virtual_now('2026-10-28 12:00:00+02')");
    const first = await one<{ finalized: string[]; opened: string | null }>(
      "public._league_catch_up()",
    );
    expect(first.finalized.slice(-2)).toEqual([w1, w2]);
    expect(first.opened).toBe("2026-10-26");
    const ranked = await db.query<{ n: number }>(
      "select count(*)::int as n from public.league_memberships where week_start in ($1, $2) and final_rank is not null",
      [w1, w2],
    );
    expect(ranked.rows[0]!.n).toBe(2);
    expect(await one("public._league_catch_up()")).toEqual({ finalized: [], opened: null });
  });

  it("catch-up keeps the Tuesday rule: on Monday the previous week is still open", async () => {
    const w = "2026-11-02";
    await db.query("select public._assign_league_member($1, $2)", [bot, w]);
    await svc("public.sim_set_virtual_now('2026-11-09 23:00:00+02')"); // Monday night
    const r = await one<{ finalized: string[] }>("public._league_catch_up()");
    expect(r.finalized).not.toContain(w);
    await svc("public.sim_set_virtual_now('2026-11-10 06:00:00+02')"); // Tuesday 06:00
    expect((await one<{ finalized: string[] }>("public._league_catch_up()")).finalized).toContain(
      w,
    );
  });

  it("acting in an already closed week doesn't add the user to it", async () => {
    const late = await authUser();
    await onboard(late, "2026-10-13 08:00:00+03", "Опоздавший");
    // the week of 2026-10-12 was closed by the catch-up above
    await act(
      late,
      "save_daily_report",
      { date: "2026-10-14", content: "x" },
      "2026-10-14 21:00:00+03",
    );
    const rows = await db.query<{ n: number }>(
      "select count(*)::int as n from public.league_memberships where user_id = $1 and week_start = '2026-10-12'",
      [late],
    );
    expect(rows.rows[0]!.n).toBe(0);
  });

  it("cron is idle under a virtual time (even at the right local hour)", async () => {
    await svc("public.sim_set_virtual_now('2026-11-20 12:00:00+02')");
    // Tue 2026-11-17 06:00 Chisinau = 04:00 UTC; Mon 2026-11-16 00:05 = Sun 22:05 UTC
    expect(await one<number>("public._league_cron_finalize('2026-11-17 04:00:00+00')")).toBe(-2);
    expect(await one<number>("public._league_cron_open('2026-11-15 22:05:00+00')")).toBe(-2);
    await svc("public.sim_set_virtual_now(null)");
    expect(
      await one<number>("public._league_cron_finalize('2026-11-17 04:00:00+00')"),
    ).toBeGreaterThanOrEqual(0);
  });

  it("sim_disable: bots' league rows and the virtual time gone, the flag off; other users untouched", async () => {
    const real = await authUser("gmail.com", "owner-");
    await db.query(
      "insert into public.characters (profile_id, name, class) values ($1, 'Владелец', 'explorer')",
      [real],
    );
    // a past week: a week ahead of the real one takes simulator accounts only (20261204180000)
    await db.query("select public._assign_league_member($1, '2026-11-23')", [real]);
    await db.query("select public._assign_league_member($1, '2026-11-23')", [bot]);
    await svc("public.sim_set_virtual_now('2026-12-08 12:00:00+02')");

    const res = await svc<{ bot_ids: string[] }>("public.sim_disable()");
    expect(res.bot_ids).toContain(bot);
    expect(res.bot_ids).not.toContain(real);
    const left = await db.query<{ user_id: string }>(
      "select user_id from public.league_memberships where user_id in ($1, $2)",
      [bot, real],
    );
    expect(left.rows.map((r) => r.user_id)).toEqual([real]);
    const settings = await db.query<{ key: string }>("select key from public.app_settings");
    expect(settings.rows.map((r) => r.key)).not.toContain("sim_enabled");
    expect(settings.rows.map((r) => r.key)).not.toContain("sim_virtual_now");
    expect(
      await one<number>("abs(extract(epoch from (public._now() - now())))::float8"),
    ).toBeLessThan(1);
    await expect(act(bot, "save_daily_report", {}, "2026-10-05 20:00+03")).rejects.toThrow(
      "SIM_DISABLED",
    );
  });
});
