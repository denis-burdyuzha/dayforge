/**
 * Link previews (20261205140000, docs/ai-context/public.md): the og bucket policies (own folder, two file names,
 * nobody lists it anonymously), set_og_meta, og_image_owner in exactly the three preview RPCs.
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

let db: PGlite;

const put = (user: string, name: string) =>
  asUser(db, user, "insert into storage.objects (bucket_id, name, owner) values ('og', $1, $2)", [
    name,
    user,
  ]);

const as = async <T>(user: string, sql: string, params: unknown[] = []) =>
  (await asUser<{ r: T }>(db, user, `select ${sql} as r`, params)).rows[0]!.r;

const anon = async <T>(sql: string, params: unknown[] = []) =>
  (await asAnon<{ r: T }>(db, `select ${sql} as r`, params)).rows[0]!.r;

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(readFileSync(path.join(here, "pglite/seed.sql"), "utf8"));
}, 60_000);

describe("og bucket", { timeout: 30_000 }, () => {
  it("is public, PNG only, ≤ 2 MB", async () => {
    const b = await db.query<{
      public: boolean;
      file_size_limit: string;
      allowed_mime_types: string[];
    }>(
      "select public, file_size_limit::text, allowed_mime_types from storage.buckets where id = 'og'",
    );
    expect(b.rows[0]).toEqual({
      public: true,
      file_size_limit: "2097152",
      allowed_mime_types: ["image/png"],
    });
  });

  it("a user writes only character.png / invite.png in the own folder", async () => {
    await put(USER_A, `${USER_A}/character.png`);
    await put(USER_A, `${USER_A}/invite.png`);
    for (const bad of [
      `${USER_B}/character.png`, // someone else's folder
      `${USER_A}/avatar.png`, // another name
      `${USER_A}/x/character.png`, // nested
      "character.png", // the root
    ]) {
      await expect(put(USER_A, bad), bad).rejects.toThrow(/row-level security/);
    }
    await expect(
      asAnon(db, "insert into storage.objects (bucket_id, name) values ('og', $1)", [
        `${USER_A}/character.png`,
      ]),
    ).rejects.toThrow(/row-level security/);
  });

  it("upsert works on the own files only; nobody else lists or changes them", async () => {
    const upd = await asUser(
      db,
      USER_A,
      "update storage.objects set owner = owner where bucket_id = 'og' and name like $1",
      [`${USER_A}/%`],
    );
    expect(upd.affectedRows).toBe(2);
    const other = await asUser(
      db,
      USER_B,
      "update storage.objects set owner = $2 where bucket_id = 'og' and name like $1",
      [`${USER_A}/%`, USER_B],
    );
    expect(other.affectedRows).toBe(0);
    expect(await as<number>(USER_B, "(select count(*)::int from storage.objects)")).toBe(0);
    expect(await anon<number>("(select count(*)::int from storage.objects)")).toBe(0);
    const del = await asUser(db, USER_B, "delete from storage.objects where name like $1", [
      `${USER_A}/%`,
    ]);
    expect(del.affectedRows).toBe(0);
  });
});

describe("set_og_meta and og_image_owner", { timeout: 30_000 }, () => {
  it("validates the hash; anon cannot call it", async () => {
    await expect(as(USER_A, "public.set_og_meta('nope!')")).rejects.toThrow(/INVALID_HASH/);
    await expect(as(USER_A, "public.set_og_meta('abc')")).rejects.toThrow(/INVALID_HASH/);
    await expect(anon("public.set_og_meta('abcdef12')")).rejects.toThrow(/permission denied/);
    await expect(
      asUser(db, USER_A, "update public.profiles set og_hash = 'x' where id = $1", [USER_A]),
    ).rejects.toThrow(/permission denied/);
  });

  it("og_image_owner: null before the images, the owner after — in the three preview RPCs", async () => {
    await db.query(
      "update public.profiles set handle = 'alfa', public_profile = true where id = $1",
      [USER_A],
    );
    const code = await db.query<{ friend_code: string }>(
      "select friend_code from public.profiles where id = $1",
      [USER_A],
    );
    const friendCode = code.rows[0]!.friend_code;

    expect(
      (await anon<{ og_image_owner: unknown }>("public.get_public_character('alfa')"))
        .og_image_owner,
    ).toBeNull();
    expect(
      (await anon<{ og_image_owner: unknown }>("public.get_invite_preview($1)", [friendCode]))
        .og_image_owner,
    ).toBeNull();

    const meta = await as<{ og_hash: string }>(USER_A, "public.set_og_meta('ABCDEF0123456789')");
    expect(meta.og_hash).toBe("abcdef0123456789");
    const row = await db.query<{ og_hash: string; set: boolean }>(
      "select og_hash, og_updated_at is not null as set from public.profiles where id = $1",
      [USER_A],
    );
    expect(row.rows[0]).toEqual({ og_hash: "abcdef0123456789", set: true });

    expect(
      (await anon<{ og_image_owner: unknown }>("public.get_public_character('alfa')"))
        .og_image_owner,
    ).toBe(USER_A);
    expect(
      (await anon<{ og_image_owner: unknown }>("public.get_invite_preview($1)", [friendCode]))
        .og_image_owner,
    ).toBe(USER_A);
  });

  it("only these RPCs carry it: the friend card does not", async () => {
    const card = await db.query<{ r: Record<string, unknown> }>(
      "select public._friend_card($1) as r",
      [USER_A],
    );
    expect(card.rows[0]!.r).not.toHaveProperty("og_image_owner");
  });

  it("toggling the public page resets og_hash (keeps og_updated_at); other updates keep it", async () => {
    const state = async () =>
      (
        await db.query<{ og_hash: string | null; set: boolean }>(
          "select og_hash, og_updated_at is not null as set from public.profiles where id = $1",
          [USER_A],
        )
      ).rows[0];
    await as(USER_A, "public.set_og_meta('abcdef0123456789')");
    // the client's own update (column grant): off → hash reset, the invite preview still has its owner
    await asUser(db, USER_A, "update public.profiles set public_profile = false where id = $1", [
      USER_A,
    ]);
    expect(await state()).toEqual({ og_hash: null, set: true });
    const code = await db.query<{ friend_code: string }>(
      "select friend_code from public.profiles where id = $1",
      [USER_A],
    );
    expect(
      (
        await anon<{ og_image_owner: unknown }>("public.get_invite_preview($1)", [
          code.rows[0]!.friend_code,
        ])
      ).og_image_owner,
    ).toBe(USER_A);

    await as(USER_A, "public.set_og_meta('abcdef0123456789')");
    // same value → no change
    await asUser(db, USER_A, "update public.profiles set public_profile = false where id = $1", [
      USER_A,
    ]);
    expect((await state())!.og_hash).toBe("abcdef0123456789");
    // on → reset again (re-render)
    await asUser(db, USER_A, "update public.profiles set public_profile = true where id = $1", [
      USER_A,
    ]);
    expect((await state())!.og_hash).toBeNull();
  });

  it("a user deletes only the own character.png", async () => {
    const del = await asUser(db, USER_A, "delete from storage.objects where name = $1", [
      `${USER_A}/character.png`,
    ]);
    expect(del.affectedRows).toBe(1);
    const left = await db.query<{ name: string }>(
      "select name from storage.objects where bucket_id = 'og' order by name",
    );
    expect(left.rows.map((r) => r.name)).toEqual([`${USER_A}/invite.png`]);
  });
});
