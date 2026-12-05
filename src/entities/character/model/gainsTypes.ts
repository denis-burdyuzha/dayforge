import type { Json } from "@/shared/api/supabase/database.types";

/** Hours gained today / yesterday (the user's days); a missing entry means 0 */
export interface HoursGain {
  today: number;
  yesterday: number;
}

export interface SkillGain extends HoursGain {
  /** hours of the last 7 user days, the oldest first, today last */
  week: number[];
}

export interface RecentGains {
  /** attribute code → gain */
  attributes: Record<string, HoursGain>;
  /** skill id → gain */
  skills: Record<string, SkillGain>;
}

export const EMPTY_GAINS: RecentGains = { attributes: {}, skills: {} };

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** get_recent_gains → RecentGains (tolerant to nulls) */
export function mapRecentGains(raw: Json | null): RecentGains {
  const root = obj(raw);
  const attributes: RecentGains["attributes"] = {};
  for (const [code, v] of Object.entries(obj(root.attributes))) {
    const o = obj(v);
    attributes[code] = { today: num(o.today), yesterday: num(o.yesterday) };
  }
  const skills: RecentGains["skills"] = {};
  for (const [id, v] of Object.entries(obj(root.skills))) {
    const o = obj(v);
    const week = Array.isArray(o.week) ? o.week.map(num) : [];
    while (week.length < 7) week.unshift(0);
    skills[id] = { today: num(o.today), yesterday: num(o.yesterday), week: week.slice(-7) };
  }
  return { attributes, skills };
}

/** «+1,5 ч» — one decimal at most, no trailing «,0» */
export function formatGainHours(hours: number): string {
  const rounded = Math.round(hours * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1).replace(".", ",")} ч`;
}

/**
 * «+1,5 ч сегодня» / «+0,5 ч вчера» lines; only the non-zero ones (a value that rounds to 0.0 h is hidden:
 * 0.04 h is not worth a line). Empty array when there is nothing to show.
 */
export function gainLines(
  gain: HoursGain | undefined,
): { key: "today" | "yesterday"; text: string }[] {
  if (!gain) return [];
  const lines: { key: "today" | "yesterday"; text: string }[] = [];
  if (Math.round(gain.today * 10) > 0) {
    lines.push({ key: "today", text: `+${formatGainHours(gain.today)} сегодня` });
  }
  if (Math.round(gain.yesterday * 10) > 0) {
    lines.push({ key: "yesterday", text: `+${formatGainHours(gain.yesterday)} вчера` });
  }
  return lines;
}
