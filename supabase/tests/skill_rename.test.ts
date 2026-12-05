/** rename_skill / set_skill_icon (20261205230000): rules, aliases, ownership */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { allowAnyEditableDate, asUser, createTestDb } from "./pglite/db";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";

interface SkillRow {
  id: string;
  name: string;
  icon: string | null;
  aliases: string[];
}

let db: PGlite;
let skillA: string;
let skillA2: string;
let skillB: string;

const call = async (user: string, sql: string, params: unknown[] = []) =>
  (await asUser<{ r: SkillRow }>(db, user, sql, params)).rows[0]!.r;

const rename = (user: string, id: string, name: string) =>
  call(user, "select public.rename_skill($1, $2) as r", [id, name]);

async function row(id: string) {
  return (
    await db.query<{
      name: string;
      aliases: string[];
      total_hours: string;
      p: string | null;
      s: string | null;
      icon: string | null;
    }>(
      `select name, aliases, total_hours::text, primary_attribute_id::text as p,
              secondary_attribute_id::text as s, icon from public.character_skills where id = $1`,
      [id],
    )
  ).rows[0]!;
}

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
  await allowAnyEditableDate(db);
  const mk = async (user: string, name: string, attrs: string[]) =>
    (await call(user, "select public.create_skill($1, $2::text[], null) as r", [name, attrs])).id;
  skillA = await mk(USER_A, "Английский", ["intelligence", "focus"]);
  skillA2 = await mk(USER_A, "Бег", ["endurance"]);
  skillB = await mk(USER_B, "Гитара", ["creativity"]);
}, 60_000);

describe("rename_skill", { timeout: 30_000 }, () => {
  it("renames, keeps the old name as an alias, touches nothing else", async () => {
    const before = await row(skillA);
    const res = await rename(USER_A, skillA, "Английский язык");
    expect(res.name).toBe("Английский язык");
    expect(res.aliases).toContain("Английский");
    const after = await row(skillA);
    expect(after.name).toBe("Английский язык");
    expect(after.p).toBe(before.p);
    expect(after.s).toBe(before.s);
    expect(after.total_hours).toBe(before.total_hours);
  });

  it("the old name still resolves to the skill (the AI report match)", async () => {
    const found = await db.query<{ skill_id: string }>(
      "select skill_id from public._find_skill_by_name((select character_id from public.character_skills where id = $1), 'английский')",
      [skillA],
    );
    expect(found.rows[0]?.skill_id).toBe(skillA);
  });

  it("a name or alias of another skill of the character → SKILL_EXISTS", async () => {
    await expect(rename(USER_A, skillA2, "английский язык")).rejects.toThrow("SKILL_EXISTS");
    await expect(rename(USER_A, skillA2, "английский")).rejects.toThrow("SKILL_EXISTS");
    // the same name of another player is fine
    expect((await rename(USER_B, skillB, "Бег")).name).toBe("Бег");
  });

  it("returning to an own old name drops it from the aliases", async () => {
    const res = await rename(USER_A, skillA, "английский");
    expect(res.name).toBe("английский");
    expect(res.aliases.map((a) => a.toLowerCase())).not.toContain("английский");
    expect(res.aliases).toContain("Английский язык");
  });

  it("the display rules and the ban list", async () => {
    await expect(rename(USER_A, skillA2, "Б")).rejects.toThrow("INVALID_SKILL_NAME");
    await expect(rename(USER_A, skillA2, "x".repeat(41))).rejects.toThrow("INVALID_SKILL_NAME");
    await expect(rename(USER_A, skillA2, "Бег <b>")).rejects.toThrow("INVALID_SKILL_NAME");
    await expect(rename(USER_A, skillA2, "Huilusha")).rejects.toThrow("NAME_NOT_ALLOWED");
    expect((await row(skillA2)).name).toBe("Бег");
  });

  it("someone else's skill is not found", async () => {
    await expect(rename(USER_B, skillA2, "Чужой")).rejects.toThrow("SKILL_NOT_FOUND");
    await expect(
      rename(USER_A, "00000000-0000-0000-0000-000000000000", "Нет такого"),
    ).rejects.toThrow("SKILL_NOT_FOUND");
  });

  it("the name in the skill's quests follows", async () => {
    await call(
      USER_A,
      "select public.create_quest('2026-11-20', 'Пробежка', '07:00', 30, $1) as r",
      [skillA2],
    );
    await rename(USER_A, skillA2, "Пробежки");
    const q = await db.query<{ skill_name: string }>(
      "select skill_name from public.quests where skill_id = $1",
      [skillA2],
    );
    expect(q.rows.length).toBeGreaterThan(0);
    expect(q.rows.every((r) => r.skill_name === "Пробежки")).toBe(true);
  });
});

describe("set_skill_icon", { timeout: 30_000 }, () => {
  it("accepts a key of the list", async () => {
    const res = await call(USER_A, "select public.set_skill_icon($1, 'running') as r", [skillA2]);
    expect(res.icon).toBe("running");
    expect((await row(skillA2)).icon).toBe("running");
  });

  it("rejects a key outside the list and null", async () => {
    await expect(
      call(USER_A, "select public.set_skill_icon($1, 'no_such_icon') as r", [skillA2]),
    ).rejects.toThrow("INVALID_SKILL_ICON");
    await expect(
      call(USER_A, "select public.set_skill_icon($1, null) as r", [skillA2]),
    ).rejects.toThrow("INVALID_SKILL_ICON");
    expect((await row(skillA2)).icon).toBe("running");
  });

  it("someone else's skill is not found", async () => {
    await expect(
      call(USER_B, "select public.set_skill_icon($1, 'running') as r", [skillA2]),
    ).rejects.toThrow("SKILL_NOT_FOUND");
  });
});
