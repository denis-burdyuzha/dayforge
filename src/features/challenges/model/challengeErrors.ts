import { ChallengeError } from "@/entities/challenge";

const MESSAGES: Record<string, string> = {
  NOT_FRIENDS: "Это можно только с другом",
  CANNOT_CHALLENGE_SELF: "Нельзя бросить вызов самому себе",
  CHALLENGE_LIMIT: "Не больше 5 вызовов сразу — дождись итогов одного из них",
  RATE_LIMIT: "Не больше 10 вызовов в сутки",
  CHALLENGE_NOT_FOUND: "Вызов не найден",
  CHALLENGE_TAKEN: "Этот вызов уже принял кто-то другой",
  CHALLENGE_EXPIRED: "Вызов истёк — его не приняли за 72 часа",
  CHALLENGE_NOT_PENDING: "Вызов уже не ждёт ответа",
  CHALLENGE_NOT_FINISHED: "Реванш — после итогов",
  CANNOT_ACCEPT_OWN: "Это твой собственный вызов",
  FRIEND_LIMIT: "У кого-то из вас уже 100 друзей",
  INVALID_SKILL_NAME: "Название навыка: 2–40 символов, буквы, цифры, пробел, . + # -",
  NAME_NOT_ALLOWED: "Такое название нельзя использовать",
  INVALID_TITLE: "Название союза: 2–60 символов",
  INVALID_INPUT: "Проверь условия",
  ALLIANCE_LIMIT: "Не больше 2 союзов сразу",
  ALLIANCE_NOT_FOUND: "Союз не найден",
  ALLIANCE_NOT_FORMING: "Союз уже начался или распался",
  ALLIANCE_STARTED: "Союз уже начался — выйти нельзя",
  CHARACTER_NOT_FOUND: "Сначала создай персонажа",
};

export function challengeErrorMessage(err: unknown): string {
  const code = err instanceof ChallengeError ? err.code : err instanceof Error ? err.message : "";
  return MESSAGES[code] ?? "Не получилось. Проверь связь и попробуй ещё раз";
}

/** Errors after which a remembered link is useless (a network error keeps it for the next entry) */
export function isFinalChallengeError(err: unknown): boolean {
  const code = err instanceof ChallengeError ? err.code : "";
  return code in MESSAGES;
}
