import { characterClasses } from "@/entities/character/model/classes";
import type { CharacterClassId } from "@/entities/character/model/types";

/** The totem animal of each class (the invite text) */
export const CLASS_ANIMAL_EMOJI: Readonly<Record<CharacterClassId, string>> = {
  explorer: "🦊",
  warrior: "🐺",
  creator: "🐻",
  strategist: "🦁",
  wanderer: "🦌",
};

export interface InviteMessageInput {
  name: string;
  classId: CharacterClassId | null;
  level: number;
  url: string;
}

/**
 * The invite post (a messenger message): who invites, what Dayforge is, the link at the end.
 * Class names — as in onboarding (characterClasses).
 */
export function buildInviteMessage({ name, classId, level, url }: InviteMessageInput): string {
  const cls = classId ? characterClasses.find((c) => c.id === classId) : undefined;
  const who = cls
    ? `${CLASS_ANIMAL_EMOJI[cls.id]} ${name} — ${cls.name}, ${level} уровень`
    : `${name}, ${level} уровень`;
  return [
    `Я прокачиваю своего персонажа в Dayforge ${who}.`,
    "Здесь реальные дела качают персонажа: пишешь план и итоги дня обычным текстом — AI превращает их в опыт, навыки и эволюцию твоего зверя.",
    "Присоединяйся — будем соревноваться 👇",
    url,
  ].join("\n");
}
