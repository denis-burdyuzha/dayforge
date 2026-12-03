/**
 * Display-text rules (migration 20261203120000): skill names in create_skill / _resolve_event_skill, the character
 * name unchanged, and the parsers' copy (supabase/functions/_shared/ai/displayText.ts) equal to SQL.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import {
  banVariants,
  checkSkillName,
  containsBannedRoot,
  normalizeForBan,
} from "../functions/_shared/ai/displayText";
import bannedRoots from "../functions/_shared/bannedRoots.json";
import { asUser, createTestDb } from "./pglite/db";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER_A = "11111111-1111-1111-1111-111111111111";
const CHAR_A = "aaaaaaaa-0000-0000-0000-00000000000a";

let db: PGlite;

/** SQL verdict for a skill name: ok / invalid / banned */
async function sqlVerdict(name: string): Promise<string> {
  try {
    await db.query("select public._check_skill_name($1)", [name]);
    return "ok";
  } catch (e) {
    const m = (e as Error).message;
    if (m.includes("NAME_NOT_ALLOWED")) return "banned";
    if (m.includes("INVALID_SKILL_NAME")) return "invalid";
    throw e;
  }
}

const createSkill = (name: string) =>
  asUser<{ r: { name: string; created: boolean } }>(
    db,
    USER_A,
    "select public.create_skill($1, array['focus']) as r",
    [name],
  ).then((x) => x.rows[0]!.r);

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
}, 60_000);

describe("skill names", () => {
  const NAMES = [
    "C++",
    "C#",
    "Node.js",
    "Английский",
    "Йога для спины",
    "日本語",
    "Я",
    "  Бег  ",
    "Бег,  5 км",
    "Йога 🧘",
    "x".repeat(40),
    "x".repeat(41),
    "Сука-бег",
    "СУКА",
    "Fuck yoga",
    "fuсk", // a Cyrillic «с» inside
    "Пиздатый спорт",
    "Сукачёв",
    "Hitler club",
    "Кодинг_на_Go",
  ];

  it("the parsers' copy gives the same verdict as SQL", async () => {
    const diff: string[] = [];
    for (const n of NAMES) {
      const sql = await sqlVerdict(n);
      const ts = checkSkillName(n);
      if (sql !== ts) diff.push(`${n}: sql=${sql} ts=${ts}`);
    }
    expect(diff).toEqual([]);
    expect(checkSkillName("C++")).toBe("ok");
    expect(checkSkillName("Сука-бег")).toBe("banned");
  });

  it("the ban list of the parsers = banned_words", async () => {
    const rows = await db.query<{ word: string }>("select word from public.banned_words");
    const sql = new Set(rows.rows.map((r) => r.word));
    const ts = new Set((bannedRoots as string[]).map(normalizeForBan));
    expect([...ts].sort()).toEqual([...sql].sort());
  });

  it("create_skill: «C++» ok; banned → NAME_NOT_ALLOWED; bad characters / length → INVALID_SKILL_NAME", async () => {
    expect(await createSkill("C++")).toMatchObject({ name: "C++", created: true });
    expect(await createSkill("Node.js")).toMatchObject({ created: true });
    await expect(createSkill("Сука-бег")).rejects.toThrow("NAME_NOT_ALLOWED");
    await expect(createSkill("Йога 🧘")).rejects.toThrow("INVALID_SKILL_NAME");
    await expect(createSkill("Я")).rejects.toThrow("INVALID_SKILL_NAME");
  });

  it("an existing skill with an old name that would not pass now is still matched (not re-checked)", async () => {
    await db.query(
      `insert into public.character_skills (character_id, name, primary_attribute_id)
       values ($1, 'Бег_по_утрам!', (select id from public.attribute_definitions where code = 'endurance'))`,
      [CHAR_A],
    );
    expect(await createSkill("бег_по_утрам!")).toMatchObject({
      name: "Бег_по_утрам!",
      created: false,
    });
  });

  it("apply_day_plan with a banned new skill → NAME_NOT_ALLOWED, nothing written", async () => {
    const parse = await db.query<{ id: string }>(
      `insert into public.day_plan_parses (user_id, plan_date, input_text, model, attempt, status)
       values ($1, '2026-11-20', 'x', 'm', 1, 'ok') returning id`,
      [USER_A],
    );
    const items = [
      {
        title: "Тренировка",
        date: "2026-11-20",
        start_time: "18:00",
        duration_minutes: 60,
        skill: { kind: "new", name: "Сучка-фитнес", attributes: ["strength"], icon: "misc" },
      },
    ];
    await expect(
      asUser(db, USER_A, "select public.apply_day_plan($1, $2::jsonb, $3)", [
        "2026-11-20",
        JSON.stringify(items),
        parse.rows[0]!.id,
      ]),
    ).rejects.toThrow("NAME_NOT_ALLOWED");
    const n = await db.query<{ n: number }>(
      "select count(*)::int as n from public.character_skills where name ilike '%фитнес%'",
    );
    expect(n.rows[0]!.n).toBe(0);
  });
});

describe("character name — unchanged", () => {
  it("2–20, letters, digits, space, _ -; «.+#» still not allowed; the ban list", async () => {
    const check = (n: string) => db.query("select public._check_character_name($1)", [n]);
    await expect(check("Макс_Бегун")).resolves.toBeDefined();
    await expect(check("Node.js")).rejects.toThrow("INVALID_NAME");
    await expect(check("x".repeat(21))).rejects.toThrow("INVALID_NAME");
    await expect(check("Сука")).rejects.toThrow("NAME_NOT_ALLOWED");
  });
});

describe("ban list — phonetic Latin reading (migration 20261204120000)", () => {
  const banned = (n: string) =>
    db
      .query<{ r: boolean }>("select public._name_is_banned($1) as r", [n])
      .then((x) => x.rows[0]!.r);

  const CAUGHT = ["Huilusha", "pizdec", "blyat", "SHLYUKHA", "Mudak 3000", "suka"];
  const PASS = [
    "Ivan",
    "Shura",
    "Kirill",
    "Nikita",
    "Polina",
    "Sasha",
    "Shchukin",
    "Yoga",
    "Running",
  ];

  it("translit catches Latin obscenities by sound; ordinary Latin names pass", async () => {
    for (const n of CAUGHT) expect({ n, banned: await banned(n) }).toEqual({ n, banned: true });
    for (const n of PASS) expect({ n, banned: await banned(n) }).toEqual({ n, banned: false });
  });

  it("_translit_for_ban: pairs before single letters, x → кс, digits 0 3 4 6", async () => {
    const t = (s: string) =>
      db
        .query<{ r: string }>("select public._translit_for_ban($1) as r", [s])
        .then((x) => x.rows[0]!.r);
    expect(await t("Shchukin")).toBe("щукин");
    expect(await t("Zhenya")).toBe("женя");
    expect(await t("Max")).toBe("макс");
    expect(await t("0346")).toBe("озчб");
  });

  it("SQL and the parsers' copy agree (both variants, the verdict)", async () => {
    const names = [
      ...CAUGHT,
      ...PASS,
      "Hitler club",
      "Fuck yoga",
      "Английский",
      "Сукачёв",
      "C++",
      "Node.js",
      "Kharkov",
      "Tsoi",
      "Yulia",
      "Yegor",
      "Yolka",
      "Xenia",
      "Qwerty",
      "W4ter",
      "G0vno",
      "pidor",
      "eblan",
      "Zalupa",
      "dro4",
      "Moscow 2026",
      "Sh1t",
      "Hui Min",
      "Ebay",
      "Gandon",
      "Debil",
      "Kretin",
      "Mraz",
    ];
    const diff: string[] = [];
    for (const n of names) {
      const sql = await db.query<{ v: string[]; b: boolean }>(
        "select public._name_ban_variants($1) as v, public._name_is_banned($1) as b",
        [n],
      );
      const row = sql.rows[0]!;
      const ts = banVariants(n);
      if (JSON.stringify(row.v) !== JSON.stringify(ts) || row.b !== containsBannedRoot(n)) {
        diff.push(`${n}: sql=${JSON.stringify(row)} ts=${JSON.stringify(ts)}`);
      }
    }
    expect(diff).toEqual([]);
  });

  it("character names and skill names use it", async () => {
    await expect(db.query("select public._check_character_name('Huilusha')")).rejects.toThrow(
      "NAME_NOT_ALLOWED",
    );
    await expect(db.query("select public._check_skill_name('blyat running')")).rejects.toThrow(
      "NAME_NOT_ALLOWED",
    );
    expect(checkSkillName("pizdec")).toBe("banned");
    expect(checkSkillName("Sasha")).toBe("ok");
  });
});
