/**
 * Skill-name rules for the AI parsers — a copy of SQL _check_skill_name / _check_display_text and
 * _normalize_name_for_ban / _translit_for_ban / _name_is_banned (migrations 20261204120000, 20261203120000,
 * 20261129150000). A test compares both on a set of names
 * (supabase/tests/display_text.test.ts). The parsers only flag a bad name for review; the database enforces it.
 */
import bannedRoots from "../bannedRoots.json" with { type: "json" };

export const SKILL_NAME_MIN = 2;
export const SKILL_NAME_MAX = 40;

/** letters of any alphabet, digits, space, . + # - («C++», «C#», «Node.js») */
const SKILL_NAME_PATTERN = /^[\p{L}0-9 .+#-]+$/u;

const FROM = "aceopxykmthb03";
const TO = "асеорхукмтнвоз";

/** Same as SQL _normalize_name_for_ban: lower case, ё → е, Latin look-alikes and 0/3 → Cyrillic, letters only */
export function normalizeForBan(text: string): string {
  let s = text.toLowerCase().replace(/ё/g, "е");
  s = [...s]
    .map((ch) => {
      const i = FROM.indexOf(ch);
      return i >= 0 ? TO[i]! : ch;
    })
    .join("");
  return s.replace(/[^\p{L}]/gu, "");
}

/** Same as SQL _translit_for_ban: a phonetic Latin → Cyrillic reading (pairs first, then single letters, 0 3 4 6) */
const TRANSLIT_PAIRS: [string, string][] = [
  ["shch", "щ"],
  ["sch", "щ"],
  ["sh", "ш"],
  ["ch", "ч"],
  ["zh", "ж"],
  ["kh", "х"],
  ["ts", "ц"],
  ["yu", "ю"],
  ["ya", "я"],
  ["yo", "ё"],
  ["ye", "е"],
  ["x", "кс"],
];
const TRANSLIT_FROM = "abcdefghijklmnopqrstuvwyz0346";
const TRANSLIT_TO = "абкдефгхийклмнопкрстуввызозчб";

export function translitForBan(text: string): string {
  let s = text.toLowerCase().replace(/ё/g, "е");
  for (const [from, to] of TRANSLIT_PAIRS) s = s.split(from).join(to);
  return [...s]
    .map((ch) => {
      const i = TRANSLIT_FROM.indexOf(ch);
      return i >= 0 ? TRANSLIT_TO[i]! : ch;
    })
    .join("");
}

/** Same as SQL _name_ban_variants: the look-alike reading and the phonetic one */
export function banVariants(text: string): string[] {
  return [normalizeForBan(text), normalizeForBan(translitForBan(text))];
}

const BANNED = [...new Set((bannedRoots as string[]).map(normalizeForBan))];

/** Same as SQL _name_is_banned: any variant contains a banned root */
export function containsBannedRoot(text: string): boolean {
  return banVariants(text).some((v) => BANNED.some((root) => v.includes(root)));
}

export type SkillNameCheck = "ok" | "invalid" | "banned";

/** The verdict SQL would give a new skill name (after trim and collapsing whitespace) */
export function checkSkillName(name: string): SkillNameCheck {
  const text = name.trim().replace(/\s+/g, " ");
  const length = [...text].length;
  if (length < SKILL_NAME_MIN || length > SKILL_NAME_MAX || !SKILL_NAME_PATTERN.test(text)) {
    return "invalid";
  }
  return containsBannedRoot(text) ? "banned" : "ok";
}

/** Characters a skill name may not have are dropped (a name made from a description: «Бег, 5 км» → «Бег 5 км») */
export function cleanSkillName(text: string): string {
  return text
    .replace(/[^\p{L}0-9 .+#-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SKILL_NAME_MAX)
    .trim();
}
