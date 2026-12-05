import { computeAvatarParams } from "@/entities/character/model/avatarEngine";
import type { AvatarParams } from "@/entities/character/model/avatarTypes";
import type { Character } from "@/entities/character/model/characterTypes";
import { mapRelics, type Relic } from "@/entities/character/model/relics";
import type { CharacterClassId } from "@/entities/character/model/types";

export type EvolutionEventKind = "start" | "tier" | "aspect" | "relic" | "level" | "now";

/** One key frame of the path (server: _evolution_keyframes — ≤ 12, from the daily snapshots) */
export interface EvolutionFrame {
  /** day of the path, 1 = the first snapshot */
  day: number;
  level: number;
  tier: number;
  attributes: Record<string, number>;
  aspect: string | null;
  relics: Relic[];
  /** the first event's text: «Начало пути», «Новая форма», «Аспект: Сила», «Реликвия: Бег II», «Уровень 10» */
  caption: string;
  events: { kind: EvolutionEventKind; text: string }[];
}

export interface Evolution {
  name: string;
  classId: CharacterClassId | null;
  frames: EvolutionFrame[];
}

type Raw = Record<string, unknown>;

const CLASS_IDS: readonly string[] = ["warrior", "creator", "explorer", "strategist", "wanderer"];
const KINDS: readonly string[] = ["start", "tier", "aspect", "relic", "level", "now"];

const num = (v: unknown, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

function mapFrame(raw: unknown, i: number): EvolutionFrame | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Raw;
  const attributes: Record<string, number> = {};
  if (r.attributes && typeof r.attributes === "object") {
    for (const [k, v] of Object.entries(r.attributes as Raw)) attributes[k] = num(v, 1);
  }
  const events = Array.isArray(r.events)
    ? r.events.flatMap((e) => {
        if (!e || typeof e !== "object") return [];
        const ev = e as Raw;
        const kind = String(ev.kind);
        return KINDS.includes(kind)
          ? [{ kind: kind as EvolutionEventKind, text: String(ev.text ?? "") }]
          : [];
      })
    : [];
  return {
    day: Math.max(1, num(r.day, 1)),
    level: Math.max(1, num(r.level, 1)),
    tier: num(r.tier, 1),
    attributes,
    aspect: typeof r.aspect === "string" ? r.aspect : null,
    relics: mapRelics(r.relics).map((relic, j) => ({ ...relic, skillId: `path-${i}-${j}` })),
    caption: typeof r.caption === "string" ? r.caption : (events[0]?.text ?? ""),
    events,
  };
}

/** null / not an object → null (no character, or the public page is private) */
export function mapEvolution(raw: unknown): Evolution | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Raw;
  const frames = Array.isArray(r.frames)
    ? r.frames.map(mapFrame).filter((f): f is EvolutionFrame => f !== null)
    : [];
  return {
    name: String(r.name ?? ""),
    classId:
      typeof r.class === "string" && CLASS_IDS.includes(r.class)
        ? (r.class as CharacterClassId)
        : null,
    frames,
  };
}

/** The avatar of one frame: class + the frame's level and attributes (aspect, runes and sigil follow) */
export function frameAvatarParams(
  name: string,
  classId: CharacterClassId | null,
  frame: Pick<EvolutionFrame, "level" | "attributes">,
): AvatarParams {
  const character: Character = {
    id: "path",
    profileId: "path",
    name,
    class: classId,
    level: frame.level,
    totalXp: 0,
    createdAt: "",
  };
  return computeAvatarParams(
    character,
    Object.entries(frame.attributes).map(([code, value]) => ({ code, value })),
  );
}

/** The whole replay lasts 10–15 s: 1.25 s a frame, stretched to 10 s for few frames, capped at 15 s */
export const REPLAY_MIN_MS = 10_000;
export const REPLAY_MAX_MS = 15_000;

export function frameDurationMs(frameCount: number): number {
  if (frameCount <= 0) return 0;
  const total = Math.min(REPLAY_MAX_MS, Math.max(REPLAY_MIN_MS, frameCount * 1250));
  return Math.round(total / frameCount);
}

/** A tier change gets the flash and the impact; everything else — a soft fade */
export const isTierChange = (frame: EvolutionFrame) => frame.events.some((e) => e.kind === "tier");
