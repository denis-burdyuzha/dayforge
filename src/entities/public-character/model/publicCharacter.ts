import { computeAvatarParams } from "@/entities/character/model/avatarEngine";
import type { Character } from "@/entities/character/model/characterTypes";
import { mapRelics, type Relic } from "@/entities/character/model/relics";
import {
  displaySkillName,
  type SkillRank,
  type SkillView,
} from "@/entities/character/model/skillPresentation";
import type { CharacterClassId } from "@/entities/character/model/types";
import { type DivisionId, toDivision } from "@/entities/league/model/leagueTypes";
import { countRu, DAYS, HOURS, SKILLS } from "@/shared/lib/plural";

/** A public character (server: get_public_character — strictly these fields, see docs/ai-context/public.md) */
export interface PublicCharacter {
  name: string;
  classId: CharacterClassId | null;
  level: number;
  tier: number;
  aspect: string | null;
  attributes: Record<string, number>;
  title: { rank: string; skillName: string; icon: string | null } | null;
  relics: Relic[];
  daysInPath: number;
  totalHours: number;
  skillsCount: number;
  streak: number;
  division: DivisionId;
  seals: { duelWin: number; alliance: number };
  leagueAwardsCount: number;
}

type Raw = Record<string, unknown>;

const CLASS_IDS: readonly CharacterClassId[] = [
  "warrior",
  "creator",
  "explorer",
  "strategist",
  "wanderer",
];

const toClassId = (v: unknown): CharacterClassId | null =>
  typeof v === "string" && (CLASS_IDS as readonly string[]).includes(v)
    ? (v as CharacterClassId)
    : null;

const num = (v: unknown, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** null / not an object → null (the profile is private or the handle is unknown) */
export function mapPublicCharacter(raw: unknown): PublicCharacter | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Raw;
  const attributes: Record<string, number> = {};
  if (r.attributes && typeof r.attributes === "object") {
    for (const [k, v] of Object.entries(r.attributes as Raw)) attributes[k] = num(v, 1);
  }
  const title = r.title && typeof r.title === "object" ? (r.title as Raw) : null;
  const seals = r.seals && typeof r.seals === "object" ? (r.seals as Raw) : {};
  return {
    name: String(r.name ?? ""),
    classId: toClassId(r.class),
    level: num(r.level, 1),
    tier: num(r.tier, 1),
    aspect: typeof r.aspect === "string" ? r.aspect : null,
    attributes,
    title: title
      ? {
          rank: String(title.rank ?? ""),
          skillName: String(title.skill_name ?? ""),
          icon: typeof title.icon === "string" ? title.icon : null,
        }
      : null,
    // public relics carry no skill ids — a stable key per slot for the list
    relics: mapRelics(r.relics).map((relic, i) => ({ ...relic, skillId: `public-${i}` })),
    daysInPath: Math.max(1, num(r.days_in_path, 1)),
    totalHours: num(r.total_hours),
    skillsCount: num(r.skills_count),
    streak: num(r.streak),
    division: toDivision(r.division),
    seals: { duelWin: num(seals.duel_win), alliance: num(seals.alliance) },
    leagueAwardsCount: num(r.league_awards_count),
  };
}

const RANKS: readonly SkillRank[] = ["Посвящённый", "Искатель", "Адепт", "Мастер", "Грандмастер"];
const toSkillRank = (v: string): SkillRank =>
  (RANKS as readonly string[]).includes(v) ? (v as SkillRank) : "Посвящённый";

/** The avatar of a public character: class + level + attributes (aspect and runes follow) */
export function publicAvatarParams(c: PublicCharacter) {
  const character: Character = {
    id: "public",
    profileId: "public",
    name: c.name,
    class: c.classId,
    level: c.level,
    totalXp: 0,
    createdAt: "",
  };
  return computeAvatarParams(
    character,
    Object.entries(c.attributes).map(([code, value]) => ({ code, value })),
  );
}

/**
 * The title as a SkillView for SkillTitlePlate: the server shares the rank, the name and the icon only — no level,
 * no form (full ring), no attribute colour.
 */
export function publicTitleSkill(c: PublicCharacter): SkillView | null {
  if (!c.title || !c.title.skillName) return null;
  return {
    id: "public:title",
    name: displaySkillName(c.title.skillName),
    level: 0,
    rank: toSkillRank(c.title.rank),
    totalXp: 0,
    lastPracticedAt: null,
    form: 100,
    primaryAttribute: null,
    attributes: [],
    iconKey: c.title.icon,
  };
}

/** «12 дней в пути» · «48 часов» · «5 навыков» · «серия 7» (the streak from 2 — like the own showcase) */
export function publicStats(c: PublicCharacter): string[] {
  const parts = [
    `${countRu(c.daysInPath, DAYS)} в пути`,
    countRu(Math.round(c.totalHours), HOURS),
    countRu(c.skillsCount, SKILLS),
  ];
  if (c.streak >= 2) parts.push(`серия ${c.streak}`);
  return parts;
}
