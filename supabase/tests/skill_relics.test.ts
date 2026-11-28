/**
 * Skill relics (migration 20261130130000): thresholds (SQL == client), grant in the completion core, new_relics in
 * complete_quest / apply_day_report, no duplicates, one-off grant, _top_relics, snapshot / friend card, access.
 * Seed: pglite/seed.sql (A «Альфа» with skills «Английский», «Бег»; B «Бета» with «Гитара»).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { RELIC_THRESHOLDS, relicTierForHours } from "../../src/entities/character/model/relics";
import { asAnon, asUser, createTestDb } from "./pglite/db";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";
const CHAR_A = "aaaaaaaa-0000-0000-0000-00000000000a";
const CHAR_B = "bbbbbbbb-0000-0000-0000-00000000000b";
const SKILL_EN = "5a000000-0000-0000-0000-000000000001";
const SKILL_RUN = "5a000000-0000-0000-0000-000000000002";
const SKILL_GUITAR = "5b000000-0000-0000-0000-000000000001";

interface NewRelic {
  skill_id: string;
  skill_name: string;
  icon: string | null;
  primary_attribute: string | null;
  tier: number;
}

let db: PGlite;
let today = "";
let seq = 0;

/** A pending quest of `hours` on today's plan for the skill → its id */
async function quest(characterId: string, skillId: string, hours: number): Promise<string> {
  seq += 1;
  const plan = await db.query<{ id: string }>(
    `insert into public.daily_plans (character_id, date) values ($1, $2)
     on conflict (character_id, date) do update set date = excluded.date returning id`,
    [characterId, today],
  );
  const q = await db.query<{ id: string }>(
    `insert into public.quests (daily_plan_id, title, status, position, skill_id, hours)
     values ($1, $2, 'pending', $3, $4, $5) returning id`,
    [plan.rows[0]!.id, `Квест ${seq}`, seq, skillId, hours],
  );
  return q.rows[0]!.id;
}

async function complete(user: string, questId: string) {
  const r = await asUser<{ r: { success: boolean; new_relics: NewRelic[] } }>(
    db,
    user,
    "select public.complete_quest($1) as r",
    [questId],
  );
  return r.rows[0]!.r;
}

const tiersOf = async (skillId: string) =>
  (
    await db.query<{ tier: number }>(
      "select tier from public.skill_relics where skill_id = $1 order by tier",
      [skillId],
    )
  ).rows.map((r) => r.tier);

const setHours = (skillId: string, hours: number) =>
  db.query("update public.character_skills set total_hours = $2 where id = $1", [skillId, hours]);

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
  today = (await db.query<{ d: string }>("select public._user_today($1)::text as d", [USER_A]))
    .rows[0]!.d;
}, 60_000);

describe("thresholds", () => {
  it("_relic_tier_for_hours == the client copy", async () => {
    const hours = [0, 9.99, 10, 49, 50, 149.5, 150, 499, 500, 2000];
    const res = await db.query<{ h: number; t: number }>(
      "select h::float8 as h, public._relic_tier_for_hours(h) as t from unnest($1::numeric[]) h",
      [hours],
    );
    expect(res.rows.map((r) => r.t)).toEqual(hours.map(relicTierForHours));
    expect(RELIC_THRESHOLDS).toEqual({ 1: 10, 2: 50, 3: 150, 4: 500 });
  });
});

describe("grant on completion", () => {
  it("crossing 10 h → bronze, reported in new_relics", async () => {
    await setHours(SKILL_RUN, 8);
    const r = await complete(USER_A, await quest(CHAR_A, SKILL_RUN, 3));
    expect(r.success).toBe(true);
    expect(r.new_relics).toEqual([
      {
        skill_id: SKILL_RUN,
        skill_name: "Бег",
        icon: null,
        primary_attribute: "endurance",
        tier: 1,
      },
    ]);
    expect(await tiersOf(SKILL_RUN)).toEqual([1]);
  });

  it("no new threshold → new_relics is empty; nothing duplicated", async () => {
    const r = await complete(USER_A, await quest(CHAR_A, SKILL_RUN, 1));
    expect(r.new_relics).toEqual([]);
    expect(await tiersOf(SKILL_RUN)).toEqual([1]);
  });

  it("one quest crossing 10 and 50 at once → both tiers", async () => {
    await setHours(SKILL_EN, 5);
    await db.query("update public.character_skills set total_hours = 45 where id = $1", [SKILL_EN]);
    const r = await complete(USER_A, await quest(CHAR_A, SKILL_EN, 6));
    expect(r.new_relics.map((x) => x.tier)).toEqual([1, 2]);
    expect(await tiersOf(SKILL_EN)).toEqual([1, 2]);
    expect(
      (
        await db.query<{ d: string }>(
          "select distinct earned_date::text as d from public.skill_relics where skill_id = $1",
          [SKILL_EN],
        )
      ).rows,
    ).toEqual([{ d: today }]);
  });

  it("apply_day_report sums new_relics of its events", async () => {
    await setHours(SKILL_GUITAR, 9);
    await db.query(
      `insert into public.day_report_parses (id, user_id, report_date, input_text, model, status)
       values ('a8000000-0000-0000-0000-000000000001', $1, $2, 'Играл', 'm', 'ok')`,
      [USER_B, today],
    );
    const r = await asUser<{ r: { new_relics: NewRelic[] } }>(
      db,
      USER_B,
      "select public.apply_day_report($1, $2, $3) as r",
      [
        today,
        JSON.stringify([
          { description: "Гаммы", hours: 2, skill: { kind: "existing", skill_id: SKILL_GUITAR } },
        ]),
        "a8000000-0000-0000-0000-000000000001",
      ],
    );
    expect(r.rows[0]!.r.new_relics.map((x) => [x.skill_name, x.tier])).toEqual([["Гитара", 1]]);
  });
});

describe("top relics, snapshot, friend card", () => {
  it("_top_relics: the highest tier per skill, tier desc then hours desc, at most 3", async () => {
    // A: Английский 51 h (II), Бег 12 h (I) + two more skills
    const extra = await db.query<{ id: string }>(
      `insert into public.character_skills (character_id, name, total_hours, total_xp) values
         ($1, 'Чтение', 160, 0), ($1, 'Шахматы', 30, 0) returning id`,
      [CHAR_A],
    );
    for (const row of extra.rows) {
      await db.query("select public._grant_relics($1, $2, $3::date)", [CHAR_A, row.id, today]);
    }
    const top = await db.query<{ r: { skill_name: string; tier: number }[] }>(
      "select public._top_relics($1) as r",
      [CHAR_A],
    );
    expect(top.rows[0]!.r.map((x) => [x.skill_name, x.tier])).toEqual([
      ["Чтение", 3],
      ["Английский", 2],
      ["Шахматы", 1],
    ]);
  });

  it("the snapshot of the credit date carries the top relics", async () => {
    await complete(USER_A, await quest(CHAR_A, SKILL_RUN, 0.5));
    const snap = await db.query<{ relics: { tier: number }[] }>(
      "select relics from public.character_snapshots where character_id = $1 and snapshot_date = $2",
      [CHAR_A, today],
    );
    expect(snap.rows[0]!.relics.map((x) => x.tier)).toEqual([3, 2, 1]);
  });

  it("a friend's card carries relics (12 fields)", async () => {
    const codeA = (
      await db.query<{ c: string }>("select friend_code as c from public.profiles where id = $1", [
        USER_A,
      ])
    ).rows[0]!.c;
    await asUser(db, USER_B, "select public.add_friend_by_code($1)", [codeA]);
    const r = await asUser<{ r: { relics: { tier: number }[] }[] }>(
      db,
      USER_B,
      "select public.get_friends() as r",
    );
    const card = r.rows[0]!.r[0]!;
    expect(Object.keys(card)).toContain("relics");
    expect(Object.keys(card)).toHaveLength(12);
    expect(card.relics.map((x) => x.tier)).toEqual([3, 2, 1]);
  });
});

describe("get_my_relics + access", () => {
  it("every skill with its highest tier and the next threshold", async () => {
    const r = await asUser<{
      r: { name: string; current_tier: number; next_threshold: number | null; hours: number }[];
    }>(db, USER_A, "select public.get_my_relics() as r");
    const byName = Object.fromEntries(r.rows[0]!.r.map((x) => [x.name, x]));
    expect(byName["Чтение"]).toMatchObject({ current_tier: 3, next_threshold: 500 });
    expect(byName["Английский"]).toMatchObject({ current_tier: 2, next_threshold: 150 });
    await db.query("update public.character_skills set total_hours = 600 where name = 'Чтение'");
    await db.query(
      "select public._grant_relics($1, id, $2::date) from public.character_skills where name = 'Чтение'",
      [CHAR_A, today],
    );
    const r2 = await asUser<{
      r: { name: string; current_tier: number; next_threshold: number | null }[];
    }>(db, USER_A, "select public.get_my_relics() as r");
    expect(r2.rows[0]!.r.find((x) => x.name === "Чтение")).toMatchObject({
      current_tier: 4,
      next_threshold: null,
    });
    // B sees only its own skills
    const rb = await asUser<{ r: { name: string }[] }>(
      db,
      USER_B,
      "select public.get_my_relics() as r",
    );
    expect(rb.rows[0]!.r.map((x) => x.name)).toEqual(["Гитара"]);
  });

  it("the client can't write relics; reads only its own; anon nothing; helpers closed", async () => {
    await expect(
      asUser(
        db,
        USER_A,
        "insert into public.skill_relics (character_id, skill_id, tier, earned_date) values ($1, $2, 4, current_date)",
        [CHAR_A, SKILL_RUN],
      ),
    ).rejects.toThrow(/permission denied/);
    const own = await asUser<{ character_id: string }>(
      db,
      USER_B,
      "select character_id from public.skill_relics",
    );
    expect(new Set(own.rows.map((x) => x.character_id))).toEqual(new Set([CHAR_B]));
    await expect(asAnon(db, "select * from public.skill_relics")).rejects.toThrow(
      /permission denied/,
    );
    await expect(asAnon(db, "select public.get_my_relics()")).rejects.toThrow(/permission denied/);
    for (const sql of [
      `select public._grant_relics('${CHAR_A}', '${SKILL_RUN}', current_date)`,
      `select public._top_relics('${CHAR_A}')`,
      "select public._relic_tier_for_hours(10)",
    ]) {
      await expect(asUser(db, USER_A, sql)).rejects.toThrow(/permission denied/);
    }
  });

  it("get_my_relics works in a read-only transaction", async () => {
    const r = await db.transaction(async (tx) => {
      await tx.exec(
        `set transaction read only; set local role authenticated;
         select set_config('request.jwt.claim.sub', '${USER_A}', true);`,
      );
      return tx.query<{ r: unknown[] }>("select public.get_my_relics() as r");
    });
    expect(r.rows[0]!.r.length).toBeGreaterThan(0);
  });
});

describe("one-off grant in the migration", () => {
  it("existing skills get every tier their hours reach", async () => {
    // a fresh db: give a skill hours BEFORE the relics migration runs → re-run the grant statement
    const fresh = await createTestDb();
    await fresh.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
    await fresh.query("update public.character_skills set total_hours = 55 where id = $1", [
      SKILL_EN,
    ]);
    await fresh.query("delete from public.skill_relics");
    const migration = readFileSync(
      path.resolve(here, "../migrations/20261130130000_skill_relics.sql"),
      "utf8",
    );
    const grant = migration.slice(
      migration.indexOf(
        "INSERT INTO public.skill_relics (character_id, skill_id, tier, earned_date)\nSELECT cs.character_id",
      ),
      migration.indexOf(
        "ON CONFLICT (skill_id, tier) DO NOTHING;",
        migration.indexOf("CROSS JOIN LATERAL"),
      ) + "ON CONFLICT (skill_id, tier) DO NOTHING;".length,
    );
    await fresh.exec(grant);
    const t = await fresh.query<{ tier: number }>(
      "select tier from public.skill_relics where skill_id = $1 order by tier",
      [SKILL_EN],
    );
    expect(t.rows.map((x) => x.tier)).toEqual([1, 2]);
    expect((await fresh.query("select 1 from public.skill_relics")).rows).toHaveLength(2);
    await fresh.close();
  }, 60_000);
});
