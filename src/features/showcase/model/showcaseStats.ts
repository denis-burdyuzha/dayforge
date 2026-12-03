import { countRu, DAYS, HOURS, SKILLS } from "@/shared/lib/plural";
import { serverNow } from "@/shared/lib/serverClock";

export interface ShowcaseStatsInput {
  /** characters.created_at */
  createdAt: string;
  /** total_hours of every skill */
  skillHours: readonly number[];
  /** the current streak (shown from 2) */
  streak: number;
  now?: Date;
}

/** Whole days since the character was created, at least 1 */
export function daysOnTheWay(createdAt: string, now: Date = serverNow()): number {
  const start = new Date(createdAt).getTime();
  if (Number.isNaN(start)) return 1;
  return Math.max(1, Math.floor((now.getTime() - start) / 86_400_000));
}

/** «12 дней в пути» · «48 часов» · «5 навыков» · «серия 7» (only from 2) */
export function showcaseStats({
  createdAt,
  skillHours,
  streak,
  now,
}: ShowcaseStatsInput): string[] {
  const hours = Math.round(skillHours.reduce((s, h) => s + (Number.isFinite(h) ? h : 0), 0));
  const parts = [
    `${countRu(daysOnTheWay(createdAt, now), DAYS)} в пути`,
    countRu(hours, HOURS),
    countRu(skillHours.length, SKILLS),
  ];
  if (streak >= 2) parts.push(`серия ${streak}`);
  return parts;
}
