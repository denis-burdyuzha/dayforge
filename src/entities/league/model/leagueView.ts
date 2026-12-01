import { computeAvatarParams } from "@/entities/character/model/avatarEngine";
import type { Character } from "@/entities/character/model/characterTypes";
import { countRu, type PluralForms } from "@/shared/lib/plural";

import type { LeagueMember } from "./leagueTypes";

export const POINTS: PluralForms = ["очко", "очка", "очков"];

/** Zones: top-5 up, last 5 down — only when the group has 10+ members */
export const ZONE_SIZE = 5;

export type LeagueZone = "up" | "down" | null;

export function memberZone(rank: number, groupSize: number, zonesActive: boolean): LeagueZone {
  if (!zonesActive) return null;
  if (rank <= ZONE_SIZE) return "up";
  if (rank > groupSize - ZONE_SIZE) return "down";
  return null;
}

/** «3 дн 5 ч», under a day «5 ч 12 мин», under an hour «12 мин», over — «0 мин» */
export function formatCountdown(endsAt: string, now: Date): string {
  const ms = Date.parse(endsAt) - now.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return "0 мин";
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return `${days} дн ${hours} ч`;
  if (hours > 0) return `${hours} ч ${mins} мин`;
  return `${mins} мин`;
}

export function pointsLabel(n: number): string {
  return countRu(n, POINTS);
}

const ROMAN = ["", "I", "II", "III"] as const;

export function romanPlace(place: 1 | 2 | 3): string {
  return ROMAN[place];
}

const weekDay = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" });

/** «23–29 нояб.», across months «30 нояб. – 6 дек.» for a week starting on `weekStart` ("YYYY-MM-DD", Monday) */
export function weekRangeLabel(weekStart: string): string {
  const start = new Date(`${weekStart}T12:00:00`);
  if (Number.isNaN(start.getTime())) return weekStart;
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  if (start.getMonth() === end.getMonth()) return `${start.getDate()}–${weekDay.format(end)}`;
  return `${weekDay.format(start)} – ${weekDay.format(end)}`;
}

/** Avatar params of a member: the same engine as the own avatar, from the shared fields */
export function memberAvatarParams(member: LeagueMember) {
  const character: Character = {
    id: member.userId,
    profileId: member.userId,
    name: member.name,
    class: member.classId,
    level: member.level,
    totalXp: 0,
    createdAt: "",
  };
  const attributes = Object.entries(member.attributes).map(([code, value]) => ({ code, value }));
  return computeAvatarParams(character, attributes);
}
