/**
 * Skill relics: crystals for the hours put into a skill. Thresholds of character_skills.total_hours — a copy of the
 * server's _relic_tier_for_hours (migration 20261130130000; a test compares both).
 */
export type RelicTier = 1 | 2 | 3 | 4;

/** hours of tier I…IV */
export const RELIC_THRESHOLDS: Readonly<Record<RelicTier, number>> = {
  1: 10,
  2: 50,
  3: 150,
  4: 500,
};

export const RELIC_TIERS: readonly RelicTier[] = [1, 2, 3, 4];

/** «бронза» … — for «до бронзы 3 ч» (genitive) and names */
export const RELIC_NAMES: Readonly<Record<RelicTier, { name: string; genitive: string }>> = {
  1: { name: "Бронза", genitive: "бронзы" },
  2: { name: "Серебро", genitive: "серебра" },
  3: { name: "Золото", genitive: "золота" },
  4: { name: "Мифическая", genitive: "мифической" },
};

const ROMAN: Readonly<Record<RelicTier, string>> = { 1: "I", 2: "II", 3: "III", 4: "IV" };

export function romanTier(tier: RelicTier): string {
  return ROMAN[tier];
}

export function isRelicTier(v: unknown): v is RelicTier {
  return v === 1 || v === 2 || v === 3 || v === 4;
}

/** 0 — no relic yet */
export function relicTierForHours(hours: number): 0 | RelicTier {
  const h = Number.isFinite(hours) ? hours : 0;
  if (h >= RELIC_THRESHOLDS[4]) return 4;
  if (h >= RELIC_THRESHOLDS[3]) return 3;
  if (h >= RELIC_THRESHOLDS[2]) return 2;
  if (h >= RELIC_THRESHOLDS[1]) return 1;
  return 0;
}

/** the next tier and how many hours are left; null after IV */
export function nextRelic(
  hours: number,
  currentTier: 0 | RelicTier,
): { tier: RelicTier; left: number } | null {
  if (currentTier === 4) return null;
  const tier = (currentTier + 1) as RelicTier;
  return { tier, left: Math.max(0, RELIC_THRESHOLDS[tier] - hours) };
}

const hoursFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

export function formatRelicHours(h: number): string {
  return `${hoursFormat.format(Math.max(0, h))} ч`;
}

/** «До бронзы 3 ч» / «Высшая ступень» */
export function relicProgressText(hours: number, currentTier: 0 | RelicTier): string {
  const next = nextRelic(hours, currentTier);
  if (!next) return "Высшая ступень";
  return `До ${RELIC_NAMES[next.tier].genitive} ${formatRelicHours(next.left)}`;
}

/** A relic as the server sends it (new_relics, _top_relics, get_my_relics → mapped) */
export interface Relic {
  skillId: string;
  skillName: string;
  icon: string | null;
  primaryAttribute: string | null;
  tier: RelicTier;
  /** the skill's hours (top relics only) */
  hours: number | null;
}

/** A skill's relic progress (get_my_relics) */
export interface SkillRelicProgress {
  skillId: string;
  name: string;
  icon: string | null;
  primaryAttribute: string | null;
  hours: number;
  currentTier: 0 | RelicTier;
  nextThreshold: number | null;
}

type Raw = Record<string, unknown>;

export function mapRelics(raw: unknown): Relic[] {
  if (!Array.isArray(raw)) return [];
  const out: Relic[] = [];
  for (const item of raw as Raw[]) {
    const tier = Number(item?.tier);
    if (!isRelicTier(tier)) continue;
    out.push({
      skillId: String(item.skill_id ?? ""),
      skillName: String(item.skill_name ?? ""),
      icon: typeof item.icon === "string" ? item.icon : null,
      primaryAttribute: typeof item.primary_attribute === "string" ? item.primary_attribute : null,
      tier,
      hours: item.hours == null ? null : Number(item.hours),
    });
  }
  return out;
}

export function mapRelicProgress(raw: unknown): SkillRelicProgress[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Raw[]).map((r) => {
    const t = Number(r.current_tier ?? 0);
    return {
      skillId: String(r.skill_id ?? ""),
      name: String(r.name ?? ""),
      icon: typeof r.icon === "string" ? r.icon : null,
      primaryAttribute: typeof r.primary_attribute === "string" ? r.primary_attribute : null,
      hours: Number(r.hours ?? 0),
      currentTier: isRelicTier(t) ? t : 0,
      nextThreshold: r.next_threshold == null ? null : Number(r.next_threshold),
    };
  });
}

/** «Реликвия II · Английский · 63 ч · до золота 87 ч» (IV — «Высшая ступень») */
export function relicTooltip(r: Relic): string {
  const parts = [`Реликвия ${romanTier(r.tier)}`, r.skillName];
  if (r.hours != null) {
    parts.push(formatRelicHours(r.hours));
    const progress = relicProgressText(r.hours, r.tier);
    parts.push(r.tier === 4 ? progress : progress[0]!.toLowerCase() + progress.slice(1));
  } else if (r.tier === 4) {
    parts.push("Высшая ступень");
  }
  return parts.join(" · ");
}

/** The character's top relics: the highest tier per skill, tier desc then hours desc, at most 3 (= _top_relics) */
export function topRelics(progress: readonly SkillRelicProgress[], limit = 3): Relic[] {
  return progress
    .filter((p): p is SkillRelicProgress & { currentTier: 1 | 2 | 3 | 4 } => p.currentTier > 0)
    .sort(
      (a, b) => b.currentTier - a.currentTier || b.hours - a.hours || a.name.localeCompare(b.name),
    )
    .slice(0, limit)
    .map((p) => ({
      skillId: p.skillId,
      skillName: p.name,
      icon: p.icon,
      primaryAttribute: p.primaryAttribute,
      tier: p.currentTier,
      hours: p.hours,
    }));
}
