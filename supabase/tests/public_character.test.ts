/**
 * Handle and public character (20261205130000, docs/ai-context/public.md): handle rules (case, reserved, ban list,
 * taken, cooldown), suggest_handle, get_public_character (private → null, strictly the listed fields),
 * evolution keyframes (events, ≤ 12, no dates), access of anon / authenticated.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { asAnon, asUser, createTestDb } from "./pglite/db";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";
const CHAR_A = "aaaaaaaa-0000-0000-0000-00000000000a";

const PUBLIC_FIELDS = [
  "aspect",
  "attributes",
  "class",
  "days_in_path",
  "division",
  "league_awards_count",
  "level",
  "name",
  "og_image_owner",
  "relics",
  "seals",
  "skills_count",
  "streak",
  "tier",
  "title",
  "total_hours",
];
const FRAME_FIELDS = [
  "aspect",
  "attributes",
  "caption",
  "day",
  "events",
  "level",
  "relics",
  "tier",
];

let db: PGlite;

const one = async <T>(sql: string, params: unknown[] = []) =>
  (await db.query<{ r: T }>(`select ${sql} as r`, params)).rows[0]!.r;

const as = async <T>(user: string, sql: string, params: unknown[] = []) =>
  (await asUser<{ r: T }>(db, user, `select ${sql} as r`, params)).rows[0]!.r;

const anon = async <T>(sql: string, params: unknown[] = []) =>
  (await asAnon<{ r: T }>(db, `select ${sql} as r`, params)).rows[0]!.r;

const setHandle = (user: string, handle: string) =>
  as<{ handle: string }>(user, "public.set_handle($1)", [handle]);

const ago = (days: number) =>
  db.query(
    "update public.profiles set handle_changed_at = public._now() - make_interval(days => $2) where id = $1",
    [USER_A, days],
  );

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
}, 60_000);

describe("set_handle", { timeout: 30_000 }, () => {
  it("validates the form: length, characters, underscores", async () => {
    for (const bad of [
      "ab",
      "a".repeat(21),
      "_abc",
      "abc_",
      "a__b",
      "ив_ан",
      "ab-cd",
      "ab cd",
      "",
    ]) {
      await expect(setHandle(USER_A, bad), bad).rejects.toThrow(/INVALID_HANDLE/);
    }
  });

  it("refuses reserved words and the ban list (translit included)", async () => {
    for (const bad of ["admin", "Settings", "invite", "dayforge", "showcase"]) {
      await expect(setHandle(USER_A, bad), bad).rejects.toThrow(/HANDLE_NOT_ALLOWED/);
    }
    for (const bad of ["blyat_99", "huilusha", "pizdec"]) {
      await expect(setHandle(USER_A, bad), bad).rejects.toThrow(/HANDLE_NOT_ALLOWED/);
    }
  });

  it("stores lowercase; the same handle again is fine; taken is taken in any case", async () => {
    expect(await setHandle(USER_A, "  Alfa_One ")).toEqual({ handle: "alfa_one" });
    expect(await one<string>("(select handle from public.profiles where id = $1)", [USER_A])).toBe(
      "alfa_one",
    );
    expect(await setHandle(USER_A, "ALFA_ONE")).toEqual({ handle: "alfa_one" });
    await expect(setHandle(USER_B, "Alfa_One")).rejects.toThrow(/HANDLE_TAKEN/);
  });

  it("can change at most once per 7 days", async () => {
    await expect(setHandle(USER_A, "alfa_two")).rejects.toThrow(/HANDLE_COOLDOWN/);
    await ago(6);
    await expect(setHandle(USER_A, "alfa_two")).rejects.toThrow(/HANDLE_COOLDOWN/);
    await ago(8);
    expect(await setHandle(USER_A, "alfa_two")).toEqual({ handle: "alfa_two" });
    // the old one is free again
    expect(await setHandle(USER_B, "alfa_one")).toEqual({ handle: "alfa_one" });
  });

  it("anon cannot call it; the client cannot write handle directly, only public_profile", async () => {
    await expect(anon("public.set_handle('anon_x')")).rejects.toThrow(/permission denied/);
    await expect(
      asUser(db, USER_A, "update public.profiles set handle = 'hacked' where id = $1", [USER_A]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(db, USER_A, "update public.profiles set og_hash = 'x' where id = $1", [USER_A]),
    ).rejects.toThrow(/permission denied/);
    await asUser(db, USER_A, "update public.profiles set public_profile = true where id = $1", [
      USER_A,
    ]);
    expect(
      await one<boolean>("(select public_profile from public.profiles where id = $1)", [USER_A]),
    ).toBe(true);
  });
});

describe("suggest_handle", { timeout: 30_000 }, () => {
  it("transliterates the character name; adds digits when taken", async () => {
    // B's character «Бета» → beta
    expect(await as<{ handle: string }>(USER_B, "public.suggest_handle()")).toEqual({
      handle: "beta",
    });
    await db.query("update public.profiles set handle = 'beta' where id = $1", [USER_A]);
    // random suffix: many draws, so a 1-digit suffix (the old 0..99) fails every run, not one in ten
    for (let i = 0; i < 60; i++) {
      const s = await as<{ handle: string }>(USER_B, "public.suggest_handle()");
      expect(s.handle).toMatch(/^beta\d{2,4}$/);
    }
    await db.query("update public.profiles set handle = 'alfa_two' where id = $1", [USER_A]);
  });

  it("_handle_translit covers the alphabet", async () => {
    expect(await one<string>("public._handle_translit('Щука Жёлтая Хьюстон Цапля Объём')")).toBe(
      "shchuka zheltaya khyuston tsaplya obem",
    );
  });
});

describe("get_public_character", { timeout: 30_000 }, () => {
  it("private or unknown → null for everyone", async () => {
    await db.query("update public.profiles set public_profile = false where id = $1", [USER_A]);
    expect(await anon("public.get_public_character('alfa_two')")).toBeNull();
    expect(await as(USER_A, "public.get_public_character('alfa_two')")).toBeNull();
    expect(await anon("public.get_public_character('nobody_here')")).toBeNull();
    expect(await anon("public.get_public_character('bad handle!')")).toBeNull();
    expect(await anon("public.get_public_character(null)")).toBeNull();
  });

  it("public → strictly the listed fields, for anon and authenticated", async () => {
    await db.query("update public.profiles set public_profile = true where id = $1", [USER_A]);
    await db.query("update public.character_skills set total_hours = 2.6 where id = $1", [
      "5a000000-0000-0000-0000-000000000001",
    ]);
    const r = await anon<Record<string, unknown>>("public.get_public_character('ALFA_TWO')");
    expect(Object.keys(r).sort()).toEqual(PUBLIC_FIELDS);
    expect(r.name).toBe("Альфа");
    expect(r.class).toBe("explorer");
    expect(Object.keys(r.attributes as object)).toHaveLength(7);
    expect(r.seals).toEqual({ duel_win: 0, alliance: 0 });
    expect(r.skills_count).toBe(2);
    expect(r.total_hours).toBe(3); // the skills' hours: 2.6 + 0 → 3 (like the own showcase)
    expect(r.og_image_owner).toBeNull(); // no og images yet
    expect(r.days_in_path).toBeGreaterThanOrEqual(1);
    expect(r.title).toEqual({ rank: "Посвящённый", skill_name: expect.any(String), icon: null });
    expect(await as(USER_B, "public.get_public_character('alfa_two')")).toEqual(r);
  });

  it("relics carry no ids or hours", async () => {
    await db.query(
      "insert into public.skill_relics (character_id, skill_id, tier, earned_date) values ($1, $2, 2, '2026-11-20')",
      [CHAR_A, "5a000000-0000-0000-0000-000000000001"],
    );
    const r = await anon<{ relics: Record<string, unknown>[] }>(
      "public.get_public_character('alfa_two')",
    );
    expect(r.relics).toEqual([
      { skill_name: "Английский", icon: null, primary_attribute: "intelligence", tier: 2 },
    ]);
  });

  // the thresholds of getSkillRank (skillPresentation.ts; its @/ imports are outside tsconfig.supabase)
  it("_skill_rank == getSkillRank", async () => {
    const rank = (l: number) =>
      l >= 15
        ? "Грандмастер"
        : l >= 10
          ? "Мастер"
          : l >= 6
            ? "Адепт"
            : l >= 3
              ? "Искатель"
              : "Посвящённый";
    for (let level = 0; level <= 20; level++) {
      expect(await one<string>("public._skill_rank($1)", [level]), `L${level}`).toBe(rank(level));
    }
  });
});

describe("evolution keyframes", { timeout: 30_000 }, () => {
  const snap = (
    date: string,
    level: number,
    tier: number,
    attrs: object,
    aspect: string | null,
    relics: object[],
  ) =>
    db.query(
      `insert into public.character_snapshots (character_id, snapshot_date, level, tier, total_xp, attributes, aspect, relics)
       values ($1, $2, $3, $4, 0, $5::jsonb, $6, $7::jsonb)
       on conflict (character_id, snapshot_date) do update set level = excluded.level, tier = excluded.tier,
         attributes = excluded.attributes, aspect = excluded.aspect, relics = excluded.relics`,
      [CHAR_A, date, level, tier, JSON.stringify(attrs), aspect, JSON.stringify(relics)],
    );
  const relic = {
    skill_id: "5a000000-0000-0000-0000-000000000001",
    skill_name: "Английский",
    icon: null,
    tier: 1,
  };

  it("events: start, level ×5, aspect, relic, tier, now — day numbers, no dates", async () => {
    await db.query("delete from public.character_snapshots where character_id = $1", [CHAR_A]);
    await snap("2026-11-01", 1, 1, { strength: 1 }, null, []);
    await snap("2026-11-02", 2, 1, { strength: 4 }, null, []); // nothing
    await snap("2026-11-03", 5, 2, { strength: 11 }, "strength", []); // tier + aspect + level 5
    await snap("2026-11-05", 6, 2, { strength: 12 }, "strength", [relic]); // relic
    await snap("2026-11-06", 7, 2, { strength: 12 }, "strength", [relic]); // last, no event → «Сейчас»
    const ev = await anon<{ name: string; class: string; frames: Record<string, unknown>[] }>(
      "public.get_public_evolution('alfa_two')",
    );
    expect(ev.name).toBe("Альфа");
    expect(ev.class).toBe("explorer");
    expect(Object.keys(ev).sort()).toEqual(["class", "frames", "name", "summary"]);
    const summary = (ev as unknown as { summary: Record<string, number> }).summary;
    expect(Object.keys(summary).sort()).toEqual(["days", "forms", "hours", "level", "relics"]);
    expect(summary.forms).toBeGreaterThanOrEqual(1);
    expect(summary.days).toBeGreaterThanOrEqual(1);
    expect(ev.frames.map((f) => [f.day, f.caption])).toEqual([
      [1, "Начало пути"],
      [3, "Новая форма"],
      [5, "Реликвия: Английский I"],
      [6, "Сейчас"],
    ]);
    expect(ev.frames.map((f) => Object.keys(f).sort())).toEqual(ev.frames.map(() => FRAME_FIELDS));
    expect((ev.frames[1]!.events as { text: string }[]).map((e) => e.text)).toEqual([
      "Новая форма",
      "Аспект: Сила",
      "Уровень 5",
    ]);
    expect(JSON.stringify(ev)).not.toMatch(/2026-|skill_id|snapshot_date/);
  });

  it("a relic back in the top 3 is not new; only a higher tier than ever before is", async () => {
    await db.query("delete from public.character_snapshots where character_id = $1", [CHAR_A]);
    const other = { ...relic, skill_id: "5a000000-0000-0000-0000-000000000002", skill_name: "Бег" };
    await snap("2026-11-01", 1, 1, { strength: 1 }, null, []);
    await snap("2026-11-02", 2, 1, { strength: 1 }, null, [relic]); // new
    await snap("2026-11-03", 2, 1, { strength: 1 }, null, [other]); // new; Английский left the top
    await snap("2026-11-04", 2, 1, { strength: 1 }, null, [relic, other]); // back — not new
    await snap("2026-11-05", 2, 1, { strength: 1 }, null, [{ ...relic, tier: 2 }, other]); // tier up
    await snap("2026-11-06", 2, 1, { strength: 1 }, null, [{ ...relic, tier: 2 }, other]);
    const ev = await as<{ frames: { day: number; caption: string }[] }>(
      USER_A,
      "public.get_my_evolution()",
    );
    expect(ev.frames.map((f) => [f.day, f.caption])).toEqual([
      [1, "Начало пути"],
      [2, "Реликвия: Английский I"],
      [3, "Реликвия: Бег I"],
      [5, "Реликвия: Английский II"],
      [6, "Сейчас"],
    ]);
  });

  it("an aspect change counts only when it holds for the next snapshot too (or is the last one)", async () => {
    await db.query("delete from public.character_snapshots where character_id = $1", [CHAR_A]);
    await snap("2026-11-01", 1, 1, { strength: 1 }, null, []);
    await snap("2026-11-02", 2, 1, { strength: 11 }, "strength", []); // flicker: gone the next day
    await snap("2026-11-03", 2, 1, { strength: 11 }, null, []);
    await snap("2026-11-04", 2, 1, { strength: 12 }, "strength", []); // holds on 05 → «Аспект: Сила» on 04
    await snap("2026-11-05", 2, 1, { strength: 12 }, "strength", []);
    await snap("2026-11-06", 2, 1, { focus: 13 }, "focus", []); // the last snapshot → counts
    const ev = await as<{ frames: { day: number; caption: string }[] }>(
      USER_A,
      "public.get_my_evolution()",
    );
    expect(ev.frames.map((f) => [f.day, f.caption])).toEqual([
      [1, "Начало пути"],
      [4, "Аспект: Сила"],
      [6, "Аспект: Фокус"],
    ]);
  });

  it("at most 12: first, last, every tier change and the most recent of the rest", async () => {
    await db.query("delete from public.character_snapshots where character_id = $1", [CHAR_A]);
    // 20 days, the level crosses a multiple of 5 every day; tier changes on days 3 and 15
    for (let d = 1; d <= 20; d++) {
      const tier = d >= 15 ? 3 : d >= 3 ? 2 : 1;
      await snap(`2026-10-${String(d).padStart(2, "0")}`, d * 5, tier, { strength: 1 }, null, []);
    }
    const ev = await as<{ frames: { day: number; caption: string }[] }>(
      USER_A,
      "public.get_my_evolution()",
    );
    expect(ev.frames).toHaveLength(12);
    const days = ev.frames.map((f) => f.day);
    expect(days).toEqual(
      [1, 3, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].filter((d) => d !== 10),
    );
    expect(ev.frames.find((f) => f.day === 3)!.caption).toBe("Новая форма");
  });

  it("access: private → null; get_my_evolution needs a user", async () => {
    await db.query("update public.profiles set public_profile = false where id = $1", [USER_A]);
    expect(await anon("public.get_public_evolution('alfa_two')")).toBeNull();
    await expect(anon("public.get_my_evolution()")).rejects.toThrow(/permission denied/);
    const mine = await as<{ frames: unknown[] }>(USER_A, "public.get_my_evolution()");
    expect(mine.frames.length).toBeGreaterThan(0);
    const empty = await as<{ frames: unknown[] }>(USER_B, "public.get_my_evolution()");
    expect(empty.frames).toEqual([]);
  });
});
