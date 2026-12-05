import type { CharacterClassId } from "@/entities/character/model/types";

export type DivisionId = 1 | 2 | 3 | 4 | 5;

export interface DivisionInfo {
  id: DivisionId;
  name: string;
  /** null — mythic: the gradient of the player's aspect colour */
  color: string | null;
}

export const DIVISIONS: Record<DivisionId, DivisionInfo> = {
  1: { id: 1, name: "Бронза", color: "#b08d57" },
  2: { id: 2, name: "Серебро", color: "#c7ced8" },
  3: { id: 3, name: "Золото", color: "#f5c542" },
  4: { id: 4, name: "Платина", color: "#9fd8e8" },
  5: { id: 5, name: "Мифический", color: null },
};

/** «Мифический» → «в Мифический», «Бронза» → «в Бронзу» … (the result screen: «Ты поднимаешься в …») */
export const DIVISION_ACCUSATIVE: Record<DivisionId, string> = {
  1: "Бронзу",
  2: "Серебро",
  3: "Золото",
  4: "Платину",
  5: "Мифический",
};

export function toDivision(v: unknown): DivisionId {
  const n = Math.round(Number(v));
  return n >= 1 && n <= 5 ? (n as DivisionId) : 1;
}

export interface LeagueDayPoints {
  report: number;
  plan: number;
  total: number;
  eligibleMinutes: number;
  completedEligibleMinutes: number;
}

export interface LeagueMember {
  userId: string;
  name: string;
  classId: CharacterClassId | null;
  level: number;
  tier: number;
  aspect: string | null;
  attributes: Record<string, number>;
  points: number;
  rank: number;
  streak: number;
  isMe: boolean;
  isFriend: boolean;
}

export interface MyLeague {
  /** "YYYY-MM-DD" — Monday of the league week */
  weekStart: string;
  /** ISO — Sunday 24:00 Chisinau */
  endsAt: string;
  /** ISO — Tuesday 06:00 Chisinau */
  finalizeAt: string;
  division: DivisionId;
  groupSize: number;
  /** promotion / demotion zones — only in groups of 10+ */
  zonesActive: boolean;
  me: { rank: number | null; points: number; today: LeagueDayPoints };
  members: LeagueMember[];
}

export type LeagueResultKind = "promoted" | "stayed" | "demoted";

export interface LeagueResult {
  weekStart: string;
  rank: number;
  points: number;
  groupSize: number;
  result: LeagueResultKind;
  oldDivision: DivisionId;
  newDivision: DivisionId;
  /** place 1–3 with points → the winner's mark; null — none */
  awardPlace: 1 | 2 | 3 | null;
}

export interface LeagueAward {
  weekStart: string;
  place: 1 | 2 | 3;
}

export type LeagueReportReason = "results" | "name" | "other";

export const REPORT_REASONS: { id: LeagueReportReason; label: string }[] = [
  { id: "results", label: "Невероятные результаты" },
  { id: "name", label: "Оскорбительное имя" },
  { id: "other", label: "Другое" },
];

type Raw = Record<string, unknown>;

const CLASS_IDS: readonly CharacterClassId[] = [
  "warrior",
  "creator",
  "explorer",
  "strategist",
  "wanderer",
];

function toClassId(v: unknown): CharacterClassId | null {
  return typeof v === "string" && (CLASS_IDS as readonly string[]).includes(v)
    ? (v as CharacterClassId)
    : null;
}

function toPlace(v: unknown): 1 | 2 | 3 | null {
  const n = Number(v);
  return n === 1 || n === 2 || n === 3 ? n : null;
}

export function mapDayPoints(raw: unknown): LeagueDayPoints {
  const r = (raw ?? {}) as Raw;
  return {
    report: Number(r.report ?? 0),
    plan: Number(r.plan ?? 0),
    total: Number(r.total ?? 0),
    eligibleMinutes: Number(r.eligible_minutes ?? 0),
    completedEligibleMinutes: Number(r.completed_eligible_minutes ?? 0),
  };
}

export function mapMember(raw: unknown): LeagueMember {
  const r = (raw ?? {}) as Raw;
  const attributes: Record<string, number> = {};
  if (r.attributes && typeof r.attributes === "object") {
    for (const [k, v] of Object.entries(r.attributes as Raw)) attributes[k] = Number(v ?? 0);
  }
  return {
    userId: String(r.user_id ?? ""),
    name: String(r.name ?? ""),
    classId: toClassId(r.class),
    level: Number(r.level ?? 1),
    tier: Number(r.tier ?? 1),
    aspect: typeof r.aspect === "string" ? r.aspect : null,
    attributes,
    points: Number(r.points ?? 0),
    rank: Number(r.rank ?? 0),
    streak: Number(r.streak ?? 0),
    isMe: r.is_me === true,
    isFriend: r.is_friend === true,
  };
}

export function mapMyLeague(raw: unknown): MyLeague {
  const r = (raw ?? {}) as Raw;
  const me = (r.me ?? {}) as Raw;
  return {
    weekStart: String(r.week_start ?? ""),
    endsAt: String(r.ends_at ?? ""),
    finalizeAt: String(r.finalize_at ?? ""),
    division: toDivision(r.division),
    groupSize: Number(r.group_size ?? 0),
    zonesActive: r.zones_active === true,
    me: {
      rank: me.rank == null ? null : Number(me.rank),
      points: Number(me.points ?? 0),
      today: mapDayPoints(me.today),
    },
    members: Array.isArray(r.members) ? r.members.map(mapMember) : [],
  };
}

export function mapLeagueResult(raw: unknown): LeagueResult | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Raw;
  if (typeof r.week_start !== "string") return null;
  const result: LeagueResultKind =
    r.result === "promoted" || r.result === "demoted" ? r.result : "stayed";
  return {
    weekStart: r.week_start,
    rank: Number(r.rank ?? 0),
    points: Number(r.points ?? 0),
    groupSize: Number(r.group_size ?? 0),
    result,
    oldDivision: toDivision(r.old_division),
    newDivision: toDivision(r.new_division ?? r.old_division),
    awardPlace: toPlace(r.award_place),
  };
}

export function mapAwards(raw: unknown): LeagueAward[] {
  if (!Array.isArray(raw)) return [];
  const out: LeagueAward[] = [];
  for (const item of raw) {
    const r = (item ?? {}) as Raw;
    const place = toPlace(r.place);
    if (typeof r.week_start === "string" && place) out.push({ weekStart: r.week_start, place });
  }
  return out;
}
