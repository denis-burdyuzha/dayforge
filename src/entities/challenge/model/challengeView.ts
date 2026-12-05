import { ATTRIBUTE_LABELS_RU, isAttributeKey } from "@/entities/character/model/aspect";
import { computeAvatarParams } from "@/entities/character/model/avatarEngine";
import type { Character } from "@/entities/character/model/characterTypes";
import type { CharacterClassId } from "@/entities/character/model/types";

import type {
  Alliance,
  AllianceMetric,
  Challenge,
  ChallengeMetric,
  ChallengePlayer,
} from "./challengeTypes";

/** The totem animal of each class (share texts) */
export const CLASS_ANIMAL: Readonly<Record<CharacterClassId, string>> = {
  explorer: "🦊",
  warrior: "🐺",
  creator: "🐻",
  strategist: "🦁",
  wanderer: "🦌",
};

export const METRIC_LABELS: Record<ChallengeMetric, string> = {
  skill_hours: "Часы навыка",
  plan_days: "Дни с выполненным планом",
  league_points: "Очки лиги",
};

/** One line under each metric in the «Бросить вызов» sheet */
export const METRIC_HINTS: Record<ChallengeMetric, string> = {
  skill_hours: "Часы выполненных квестов с этим навыком — не больше 6 в день",
  plan_days: "День засчитан, если план выполнен: 8+ очков плана в лиге",
  league_points: "Очки лиги каждого дня: отчёт и выполненный план",
};

/** 1 день, 3 дня, 7 дней */
export function daysWord(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} день`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} дня`;
  return `${n} дней`;
}

/**
 * The genitive of a one-word Russian name for «часов «…»» («Английский» → «Английского», «Бег» → «Бега»,
 * «Йога» → «Йоги»). Anything else (several words, Latin, digits) stays as typed.
 */
export function genitive(name: string): string {
  const w = name.trim();
  if (!/^[А-Яа-яЁё]+$/.test(w) || w.length < 3) return w;
  const lower = w.toLowerCase();
  const swap = (cut: number, add: string) => w.slice(0, w.length - cut) + add;
  if (/(ий|ый|ой)$/.test(lower)) return swap(2, "ого");
  if (/ая$/.test(lower)) return swap(2, "ой");
  if (/[гкхжчшщ]а$/.test(lower)) return swap(1, "и");
  if (/а$/.test(lower)) return swap(1, "ы");
  if (/я$/.test(lower)) return swap(1, "и");
  if (/ь$/.test(lower)) return swap(1, "и");
  if (/ие$/.test(lower)) return swap(1, "я");
  if (/[оеиуюэы]$/.test(lower)) return w;
  if (/й$/.test(lower)) return swap(1, "я");
  return w + "а";
}

/** «кто больше часов «Английского» за 7 дней» */
export function conditionText(metric: ChallengeMetric, skill: string | null, days: number): string {
  const period = `за ${daysWord(days)}`;
  if (metric === "skill_hours") return `кто больше часов «${genitive(skill ?? "")}» ${period}`;
  if (metric === "plan_days") return `кто больше дней с выполненным планом ${period}`;
  return `кто наберёт больше очков лиги ${period}`;
}

/** «Лиса против Волка: кто больше часов «Английского» за 7 дней» */
export function challengePhrase(
  me: string,
  opponent: string | null,
  metric: ChallengeMetric,
  skill: string | null,
  days: number,
): string {
  return `${me} против ${opponent ?? "соперника"}: ${conditionText(metric, skill, days)}`;
}

/** The share text of a link challenge */
export function challengeShareText(
  classId: CharacterClassId | null,
  metric: ChallengeMetric,
  skill: string | null,
  days: number,
  url: string,
): string {
  const animal = classId ? ` ${CLASS_ANIMAL[classId]}` : "";
  return `Бросаю тебе вызов в Dayforge${animal}: ${conditionText(metric, skill, days)}? Принимай 👇 ${url}`;
}

export function challengeUrl(origin: string, token: string): string {
  return `${origin}/challenge/${token}`;
}

/** A score in the units of the metric: «7,5 ч», «3», «45» */
export function formatScore(metric: ChallengeMetric | AllianceMetric, value: number): string {
  if (metric === "skill_hours" || metric === "attribute_hours") {
    const rounded = Math.round(value * 10) / 10;
    return `${rounded.toLocaleString("ru-RU")} ч`;
  }
  return String(Math.round(value));
}

export function formatHours(value: number): string {
  return (Math.round(value * 10) / 10).toLocaleString("ru-RU");
}

/** Days left including today (0 — over) */
export function daysLeft(endDate: string | null, today: string): number {
  if (!endDate) return 0;
  const ms = Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  return Math.max(0, Math.round(ms / 86_400_000) + 1);
}

export function daysLeftLabel(n: number): string {
  if (n <= 0) return "Подводим итоги";
  if (n === 1) return "Последний день";
  return `Осталось ${daysWord(n)}`;
}

/** I can join: a forming alliance, or an active one in its first 2 days (a late join) */
export function isAllianceInvite(a: Alliance): boolean {
  if (a.myStatus !== "invited") return false;
  return a.status === "forming" || (a.status === "active" && a.joinDaysLeft > 0);
}

/** «Ещё может присоединиться (N дн.)» — an invited member of an active alliance */
export function lateJoinLabel(daysLeft: number): string {
  return `Ещё может присоединиться (${daysLeft} дн.)`;
}

/** Things that need me: incoming challenges, alliance invitations, results I haven't seen */
export function attentionCount(challenges: Challenge[], alliances: Alliance[]): number {
  const incoming = challenges.filter((c) => c.role === "opponent" && c.status === "pending").length;
  const unseen = challenges.filter((c) => c.status === "finished" && !c.resultSeen).length;
  const invites = alliances.filter(isAllianceInvite).length;
  const allianceUnseen = alliances.filter(
    (a) =>
      (a.status === "succeeded" || a.status === "failed") &&
      a.myStatus === "joined" &&
      !a.resultSeen,
  ).length;
  return incoming + unseen + invites + allianceUnseen;
}

const ATTRIBUTE_GENITIVE: Record<string, string> = {
  strength: "Силы",
  endurance: "Выносливости",
  intelligence: "Интеллекта",
  focus: "Фокуса",
  discipline: "Дисциплины",
  social: "Социальности",
  creativity: "Креативности",
};

/** «Союз Выносливости» / «Союз «Английского»» */
export function allianceDefaultTitle(
  metric: AllianceMetric,
  skill: string | null,
  attributeCode: string | null,
): string {
  if (metric === "attribute_hours") {
    return attributeCode && ATTRIBUTE_GENITIVE[attributeCode]
      ? `Союз ${ATTRIBUTE_GENITIVE[attributeCode]}`
      : "Союз";
  }
  const s = (skill ?? "").trim();
  return s ? `Союз «${genitive(s)}»`.slice(0, 60) : "Союз";
}

/** What an alliance gathers: «часы «Английского»» / «часы Выносливости» */
export function allianceGoalText(
  alliance: Pick<Alliance, "metric" | "skill" | "attributeCode">,
): string {
  if (alliance.metric === "attribute_hours") {
    const code = alliance.attributeCode ?? "";
    return isAttributeKey(code) ? `часы: ${ATTRIBUTE_LABELS_RU[code]}` : "часы";
  }
  return `часы «${genitive(alliance.skill ?? "")}»`;
}

/** The suggested goal: 5 h × members */
export function suggestedTarget(members: number): number {
  return Math.min(300, Math.max(5, 5 * members));
}

export function playerAvatarParams(player: ChallengePlayer, withAttributes = true) {
  const character: Character = {
    id: player.userId,
    profileId: player.userId,
    name: player.name,
    class: player.classId,
    level: player.level,
    totalXp: 0,
    createdAt: "",
  };
  const attributes = withAttributes
    ? Object.entries(player.attributes).map(([code, value]) => ({ code, value }))
    : [];
  return computeAvatarParams(character, attributes);
}
