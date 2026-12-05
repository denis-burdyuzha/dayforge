import type { CharacterClassId } from "@/entities/character/model/types";

/** What a 1v1 challenge measures */
export type ChallengeMetric = "skill_hours" | "plan_days" | "league_points";
export type ChallengeStatus =
  "pending" | "active" | "finished" | "declined" | "expired" | "cancelled";
export type ChallengeResult = "win" | "loss" | "draw";

export type AllianceMetric = "skill_hours" | "attribute_hours";
export type AllianceStatus = "forming" | "active" | "succeeded" | "failed" | "cancelled";
export type AllianceMemberStatus = "invited" | "joined" | "declined";

/** Another player in a challenge / an alliance (server: _challenge_card) — display fields only */
export interface ChallengePlayer {
  userId: string;
  name: string;
  classId: CharacterClassId | null;
  level: number;
  tier: number;
  aspect: string | null;
  attributes: Record<string, number>;
}

export interface ChallengeDay {
  date: string;
  /** null — the day has not come yet for this player */
  mine: number | null;
  theirs: number | null;
}

export interface Challenge {
  id: string;
  role: "creator" | "opponent";
  /** null — a link challenge nobody has taken yet */
  opponent: ChallengePlayer | null;
  isFriend: boolean;
  metric: ChallengeMetric;
  /** the skill as typed (skill_hours) */
  skill: string | null;
  durationDays: 3 | 7;
  status: ChallengeStatus;
  startDate: string | null;
  endDate: string | null;
  createdAt: string;
  expiresAt: string | null;
  /** only for the creator of a pending challenge */
  inviteToken: string | null;
  days: ChallengeDay[];
  myScore: number;
  theirScore: number;
  result: ChallengeResult | null;
  resultSeen: boolean;
  rematchOf: string | null;
}

export interface AllianceMemberDay {
  date: string;
  value: number | null;
}

export interface AllianceMember extends ChallengePlayer {
  status: AllianceMemberStatus;
  isMe: boolean;
  isCreator: boolean;
  contribution: number;
  days: AllianceMemberDay[];
  /** the member's day of a late join (null — joined before the start) */
  joinedOn: string | null;
  /** an invited member of an active alliance: days left to join (2 → 1 → 0 lapsed) */
  joinDaysLeft: number;
}

export interface Alliance {
  id: string;
  title: string;
  metric: AllianceMetric;
  skill: string | null;
  attributeCode: string | null;
  targetHours: number;
  status: AllianceStatus;
  startDate: string | null;
  endDate: string | null;
  createdAt: string;
  expiresAt: string | null;
  myStatus: AllianceMemberStatus;
  isCreator: boolean;
  /** I'm invited to an active alliance: days left to join (0 — not invited or closed) */
  joinDaysLeft: number;
  total: number;
  resultSeen: boolean;
  members: AllianceMember[];
}

export interface Seals {
  duelWin: number;
  alliance: number;
}

/** The public card of a challenge link (get_challenge_invite) */
export interface ChallengeInvite {
  creatorName: string;
  creatorClass: CharacterClassId | null;
  creatorLevel: number;
  creatorTier: number;
  metric: ChallengeMetric;
  skill: string | null;
  durationDays: 3 | 7;
  status: ChallengeStatus;
}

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

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : num(v));

function toMetric(v: unknown): ChallengeMetric {
  return v === "plan_days" || v === "league_points" ? v : "skill_hours";
}

function toDuration(v: unknown): 3 | 7 {
  return Number(v) === 3 ? 3 : 7;
}

function toStatus(v: unknown): ChallengeStatus {
  const all: ChallengeStatus[] = [
    "pending",
    "active",
    "finished",
    "declined",
    "expired",
    "cancelled",
  ];
  return all.includes(v as ChallengeStatus) ? (v as ChallengeStatus) : "pending";
}

export function mapPlayer(raw: unknown): ChallengePlayer | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Raw;
  const attributes: Record<string, number> = {};
  if (r.attributes && typeof r.attributes === "object") {
    for (const [k, v] of Object.entries(r.attributes as Raw)) attributes[k] = num(v);
  }
  return {
    userId: String(r.user_id ?? ""),
    name: String(r.name ?? ""),
    classId: toClassId(r.class),
    level: num(r.level) || 1,
    tier: num(r.tier) || 1,
    aspect: str(r.aspect),
    attributes,
  };
}

export function mapChallenge(raw: unknown): Challenge {
  const r = (raw ?? {}) as Raw;
  const result = r.result;
  return {
    id: String(r.id ?? ""),
    role: r.role === "opponent" ? "opponent" : "creator",
    opponent: mapPlayer(r.opponent),
    isFriend: r.is_friend === true,
    metric: toMetric(r.metric),
    skill: str(r.skill),
    durationDays: toDuration(r.duration_days),
    status: toStatus(r.status),
    startDate: str(r.start_date),
    endDate: str(r.end_date),
    createdAt: String(r.created_at ?? ""),
    expiresAt: str(r.expires_at),
    inviteToken: str(r.invite_token),
    days: Array.isArray(r.days)
      ? (r.days as Raw[]).map((d) => ({
          date: String(d.date ?? ""),
          mine: numOrNull(d.mine),
          theirs: numOrNull(d.theirs),
        }))
      : [],
    myScore: num(r.my_score),
    theirScore: num(r.their_score),
    result: result === "win" || result === "loss" || result === "draw" ? result : null,
    resultSeen: r.result_seen === true,
    rematchOf: str(r.rematch_of),
  };
}

export function mapChallenges(raw: unknown): Challenge[] {
  return Array.isArray(raw) ? raw.map(mapChallenge) : [];
}

function toAllianceStatus(v: unknown): AllianceStatus {
  const all: AllianceStatus[] = ["forming", "active", "succeeded", "failed", "cancelled"];
  return all.includes(v as AllianceStatus) ? (v as AllianceStatus) : "forming";
}

function toMemberStatus(v: unknown): AllianceMemberStatus {
  return v === "joined" || v === "declined" ? v : "invited";
}

export function mapAlliance(raw: unknown): Alliance {
  const r = (raw ?? {}) as Raw;
  const members = Array.isArray(r.members) ? (r.members as Raw[]) : [];
  return {
    id: String(r.id ?? ""),
    title: String(r.title ?? ""),
    metric: r.metric === "attribute_hours" ? "attribute_hours" : "skill_hours",
    skill: str(r.skill),
    attributeCode: str(r.attribute_code),
    targetHours: num(r.target_hours),
    status: toAllianceStatus(r.status),
    startDate: str(r.start_date),
    endDate: str(r.end_date),
    createdAt: String(r.created_at ?? ""),
    expiresAt: str(r.expires_at),
    myStatus: toMemberStatus(r.my_status),
    isCreator: r.is_creator === true,
    joinDaysLeft: num(r.join_days_left),
    total: num(r.total),
    resultSeen: r.result_seen === true,
    members: members.map((m) => ({
      ...(mapPlayer(m) ?? {
        userId: String(m.user_id ?? ""),
        name: "",
        classId: null,
        level: 1,
        tier: 1,
        aspect: null,
        attributes: {},
      }),
      status: toMemberStatus(m.status),
      isMe: m.is_me === true,
      isCreator: m.is_creator === true,
      contribution: num(m.contribution),
      days: Array.isArray(m.days)
        ? (m.days as Raw[]).map((d) => ({ date: String(d.date ?? ""), value: numOrNull(d.value) }))
        : [],
      joinedOn: str(m.joined_on),
      joinDaysLeft: num(m.join_days_left),
    })),
  };
}

export function mapAlliances(raw: unknown): Alliance[] {
  return Array.isArray(raw) ? raw.map(mapAlliance) : [];
}

export function mapSeals(raw: unknown): Seals {
  const r = (raw ?? {}) as Raw;
  return { duelWin: num(r.duel_win), alliance: num(r.alliance) };
}

export function mapChallengeInvite(raw: unknown): ChallengeInvite | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Raw;
  return {
    creatorName: String(r.creator_name ?? ""),
    creatorClass: toClassId(r.creator_class),
    creatorLevel: num(r.creator_level) || 1,
    creatorTier: num(r.creator_tier) || 1,
    metric: toMetric(r.metric),
    skill: str(r.skill_name),
    durationDays: toDuration(r.duration_days),
    status: toStatus(r.status),
  };
}
