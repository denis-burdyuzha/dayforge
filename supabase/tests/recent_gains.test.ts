/** get_recent_gains (20261205220000): hours of today / yesterday by attribute and skill, own data only */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { allowAnyEditableDate, asAnon, asUser, createTestDb } from "./pglite/db";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";

interface Gains {
  today: string;
  yesterday: string;
  attributes: Record<string, { today: number | null; yesterday: number | null }>;
  skills: Record<string, { today: number; yesterday: number; week: number[] }>;
}

let db: PGlite;
let skillId: string;

const gains = async (user = USER_A) =>
  (await asUser<{ r: Gains }>(db, user, "select public.get_recent_gains() as r")).rows[0]!.r;

async function doQuest(date: string, title: string, minutes: number, skill: string | null) {
  const q = await asUser<{ r: { id: string } }>(
    db,
    USER_A,
    "select public.create_quest($1::date, $2, '10:00', $3, $4) as r",
    [date, title, minutes, skill],
  );
  await asUser(db, USER_A, "select public.complete_quest($1)", [q.rows[0]!.r.id]);
}

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
  await allowAnyEditableDate(db);
  const skill = await asUser<{ r: { id: string } }>(
    db,
    USER_A,
    "select public.create_skill('Силовая', array['strength', 'focus'], 'gym') as r",
  );
  skillId = skill.rows[0]!.r.id;
}, 60_000);

describe("get_recent_gains", { timeout: 30_000 }, () => {
  it("is empty without quests", async () => {
    const g = await gains();
    expect(g.attributes).toEqual({});
    expect(g.skills).toEqual({});
  });

  it("splits today and yesterday; the secondary attribute gets half", async () => {
    const t = await gains();
    await doQuest(t.today, "Сегодня", 60, skillId);
    await doQuest(t.today, "Сегодня 2", 30, skillId);
    await doQuest(t.yesterday, "Вчера", 120, skillId);
    await doQuest(t.today, "Без навыка", 60, null);
    const g = await gains();
    expect(g.attributes.strength).toEqual({ today: 1.5, yesterday: 2 });
    expect(g.attributes.focus).toEqual({ today: 0.75, yesterday: 1 });
    expect(g.skills[skillId]).toMatchObject({ today: 1.5, yesterday: 2 });
    expect(g.skills[skillId]!.week).toHaveLength(7);
    expect(g.skills[skillId]!.week.slice(5)).toEqual([2, 1.5]);
  });

  it("shows only own data and requires auth", async () => {
    expect((await gains(USER_B)).skills).toEqual({});
    await expect(asAnon(db, "select public.get_recent_gains() as r")).rejects.toThrow();
  });
});
