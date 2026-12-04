/**
 * Attributes 1–100 from hours (20261205120000, docs/ai-context/attributes.md): the scale in SQL == the TS copy,
 * the credit (primary × 1.0, secondary × 0.5, no skill → nothing), the history recompute, the aspect from 10.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { ATTRIBUTE_ORDER, getAspect } from "../../src/entities/character/model/aspect";
import {
  attributeValueForHours,
  hoursForAttributeValue,
} from "../../src/entities/character/model/attributeScale";
import { allowAnyEditableDate, asUser, createTestDb } from "./pglite/db";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER_A = "11111111-1111-1111-1111-111111111111";
const CHAR_A = "aaaaaaaa-0000-0000-0000-00000000000a";

let db: PGlite;

const one = async <T>(sql: string, params: unknown[] = []) =>
  (await db.query<{ r: T }>(`select ${sql} as r`, params)).rows[0]!.r;

const attrs = async () =>
  (
    await db.query<{ code: string; value: number; hours: string }>(
      `select ad.code, ca.value, ca.hours::text as hours from public.character_attributes ca
       join public.attribute_definitions ad on ad.id = ca.attribute_id where ca.character_id = $1`,
      [CHAR_A],
    )
  ).rows.reduce<Record<string, { value: number; hours: number }>>((acc, r) => {
    acc[r.code] = { value: r.value, hours: Number(r.hours) };
    return acc;
  }, {});

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
  await allowAnyEditableDate(db);
}, 60_000);

describe("the scale", { timeout: 30_000 }, () => {
  it("boundaries", async () => {
    const cases: [number, number][] = [
      [0, 1],
      [1, 4],
      [10, 11],
      [240, 49], // (50 − 1)² / 10 = 240.1 h — the value 50 starts there
      [240.1, 50],
      [980.1, 100],
      [2000, 100],
    ];
    for (const [h, v] of cases) {
      expect(
        await one<number>("public._attribute_value_for_hours($1::numeric)", [h]),
        `${h} h`,
      ).toBe(v);
      expect(attributeValueForHours(h), `TS ${h} h`).toBe(v);
    }
  });

  it("SQL == TS on a grid of hours and at every threshold", async () => {
    const hours: number[] = [];
    for (let h = 0; h <= 1100; h += 0.05) hours.push(Math.round(h * 100) / 100);
    for (let n = 1; n <= 100; n++) {
      const t = hoursForAttributeValue(n);
      hours.push(t, Math.max(0, Math.round((t - 0.01) * 100) / 100));
    }
    const res = await db.query<{ v: number }>(
      `select public._attribute_value_for_hours(h::numeric) as v
       from jsonb_array_elements_text($1::jsonb) with ordinality e(h, ord) order by ord`,
      [JSON.stringify(hours.map(String))],
    );
    const sql = res.rows.map((r) => r.v);
    expect(sql).toEqual(hours.map(attributeValueForHours));
    for (let n = 1; n <= 100; n++) {
      expect(
        Number(await one<string>("public._hours_for_attribute_value($1)::text", [n])),
      ).toBeCloseTo(hoursForAttributeValue(n));
    }
  });
});

describe("the credit", { timeout: 30_000 }, () => {
  it("primary × 1.0, secondary × 0.5; the result lists each attribute with its values", async () => {
    const skill = await asUser<{ r: { id: string } }>(
      db,
      USER_A,
      "select public.create_skill('Силовая', array['strength', 'focus'], 'gym') as r",
    );
    const quest = await asUser<{ r: { id: string } }>(
      db,
      USER_A,
      "select public.create_quest('2026-11-20', 'Тренировка', '18:00', 120, $1) as r",
      [skill.rows[0]!.r.id],
    );
    const res = await asUser<{ r: { attributeGained: number; attributeChanges: unknown[] } }>(
      db,
      USER_A,
      "select public.complete_quest($1) as r",
      [quest.rows[0]!.r.id],
    );
    // 2 h: strength 2 h → 5, focus 1 h → 4
    expect(res.rows[0]!.r.attributeGained).toBe(2);
    expect(res.rows[0]!.r.attributeChanges).toEqual([
      { code: "strength", hours_added: 2, old_value: 1, new_value: 5 },
      { code: "focus", hours_added: 1, old_value: 1, new_value: 4 },
    ]);
    const a = await attrs();
    expect(a.strength).toEqual({ value: 5, hours: 2 });
    expect(a.focus).toEqual({ value: 4, hours: 1 });
  });

  it("a quest without a skill gives no attributes", async () => {
    const before = await attrs();
    const quest = await asUser<{ r: { id: string } }>(
      db,
      USER_A,
      "select public.create_quest('2026-11-20', 'Уборка', '19:00', 60, null) as r",
    );
    const res = await asUser<{ r: { attributeGained: number; attributeChanges: unknown[] } }>(
      db,
      USER_A,
      "select public.complete_quest($1) as r",
      [quest.rows[0]!.r.id],
    );
    expect(res.rows[0]!.r.attributeGained).toBe(0);
    expect(res.rows[0]!.r.attributeChanges).toEqual([]);
    expect(await attrs()).toEqual(before);
  });
});

describe("the history recompute", { timeout: 30_000 }, () => {
  it("hours from the completed quests, snapshots as of their date", async () => {
    // a broken old state: +1-era values, a snapshot with old numbers
    await db.query(
      "update public.character_attributes set value = 40, hours = 0 where character_id = $1",
      [CHAR_A],
    );
    await db.query(
      `insert into public.character_snapshots (character_id, snapshot_date, level, tier, total_xp, attributes)
       values ($1, '2026-11-19', 1, 1, 0, '{"strength": 30}'::jsonb)
       on conflict (character_id, snapshot_date) do update set attributes = excluded.attributes`,
      [CHAR_A],
    );
    const r = await one<{ characters: number; snapshots: number }>(
      "public._recompute_attributes_from_quests()",
    );
    expect(r.snapshots).toBeGreaterThanOrEqual(2);
    const a = await attrs();
    // seed: «Чтение» (completed, no skill) gives nothing; the 2 h «Силовая» above → strength 2 h, focus 1 h
    expect(a.strength).toEqual({ value: 5, hours: 2 });
    expect(a.focus).toEqual({ value: 4, hours: 1 });
    expect(a.creativity).toEqual({ value: 1, hours: 0 });
    const snaps = await db.query<{ d: string; attributes: Record<string, number> }>(
      `select to_char(snapshot_date, 'YYYY-MM-DD') as d, attributes from public.character_snapshots
       where character_id = $1 order by snapshot_date`,
      [CHAR_A],
    );
    const before = snaps.rows.find((s) => s.d === "2026-11-19")!;
    const on = snaps.rows.find((s) => s.d === "2026-11-20")!;
    expect(Object.keys(before.attributes).sort()).toEqual([...ATTRIBUTE_ORDER].sort());
    expect(before.attributes.strength).toBe(1); // nothing completed by the 19th
    expect(on.attributes.strength).toBe(5);
  });
});

describe("the aspect from 10", { timeout: 30_000 }, () => {
  it("_snapshot_aspect == getAspect around the threshold", async () => {
    const cases = [
      { strength: 10 },
      { strength: 9 },
      { strength: 10, focus: 10 },
      { strength: 11, focus: 10 },
      { endurance: 100, social: 99 },
      { creativity: 25, discipline: 9 },
    ];
    const res = await db.query<{ aspect: string | null }>(
      `select public._snapshot_aspect(value) as aspect
       from jsonb_array_elements($1::jsonb) with ordinality e(value, ord) order by ord`,
      [JSON.stringify(cases)],
    );
    expect(res.rows.map((r) => r.aspect)).toEqual(cases.map((c) => getAspect(c)));
    expect(res.rows.map((r) => r.aspect)).toEqual([
      "strength",
      null,
      null,
      "strength",
      "endurance",
      "creativity",
    ]);
  });
});
