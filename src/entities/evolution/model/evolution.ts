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

/** The final card: days in the path, forms reached, relics earned, skill hours, current level */
export interface EvolutionSummary {
  days: number;
  forms: number;
  relics: number;
  hours: number;
  level: number;
}

export interface Evolution {
  name: string;
  classId: CharacterClassId | null;
  frames: EvolutionFrame[];
  /** null — an older server without the summary */
  summary: EvolutionSummary | null;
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
  const sm = r.summary && typeof r.summary === "object" ? (r.summary as Raw) : null;
  return {
    name: String(r.name ?? ""),
    classId:
      typeof r.class === "string" && CLASS_IDS.includes(r.class)
        ? (r.class as CharacterClassId)
        : null,
    frames,
    summary: sm
      ? {
          days: Math.max(1, num(sm.days, 1)),
          forms: Math.max(1, num(sm.forms, 1)),
          relics: Math.max(0, num(sm.relics, 0)),
          hours: Math.max(0, num(sm.hours, 0)),
          level: Math.max(1, num(sm.level, 1)),
        }
      : null,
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

/** Story pace: a frame 1.4 s, «Новая форма» 2.4 s, the opening (dark → «День 1» → spark → character) 2.4 s */
export const FRAME_MS = 1400;
export const TIER_FRAME_MS = 2400;
export const INTRO_MS = 2400;

/** A tier change gets its own «было → стало» animation; everything else — the event's own small one */
export const isTierChange = (frame: EvolutionFrame) => frame.events.some((e) => e.kind === "tier");

export function storyDurations(frames: readonly EvolutionFrame[]): number[] {
  return frames.map((f, i) => (i === 0 ? INTRO_MS : isTierChange(f) ? TIER_FRAME_MS : FRAME_MS));
}

/**
 * Form names (5 asset tiers) — the arc «детёныш → молодой → взрослый → встаёт → высшая форма» (decisions.md:
 * the fox arc ends with the kitsune).
 */
const FORM_NAMES = ["Детёныш", "Молодой", "Взрослый", "Встаёт", "Высшая форма"] as const;
const CLASS_FORM_NAMES: Partial<Record<CharacterClassId, Partial<Record<number, string>>>> = {
  explorer: { 5: "Кицунэ" },
};

export function formName(classId: CharacterClassId | null, tier: number): string {
  const t = Math.max(1, Math.min(5, Math.round(tier)));
  return (
    (classId ? CLASS_FORM_NAMES[classId]?.[t] : undefined) ?? FORM_NAMES[t - 1] ?? FORM_NAMES[0]
  );
}

/** The frame's main caption: «Новая форма: Взрослый» for a tier change, else the server's caption */
export function frameCaption(classId: CharacterClassId | null, frame: EvolutionFrame): string {
  return isTierChange(frame) ? `Новая форма: ${formName(classId, frame.tier)}` : frame.caption;
}

/** Relics that appear (or rise a tier) in this frame compared with the previous one — they fly in */
export function newRelicKeys(prev: EvolutionFrame | undefined, frame: EvolutionFrame): Set<string> {
  const before = new Set((prev?.relics ?? []).map((r) => `${r.skillName}:${r.tier}`));
  return new Set(
    frame.relics.map((r) => `${r.skillName}:${r.tier}`).filter((key) => prev && !before.has(key)),
  );
}
