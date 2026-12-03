/**
 * Skill-name errors of the server (_check_skill_name, migration 20261203120000): a new skill — 2–40 characters,
 * letters, digits, space, . + # -; no banned words. Existing skills keep their names.
 */
export const SKILL_NAME_ERROR_MESSAGES = {
  INVALID_SKILL_NAME:
    "Название навыка: 2–40 символов — буквы, цифры, пробел, точка, плюс, решётка, дефис",
  NAME_NOT_ALLOWED: "Такое название навыка нельзя использовать — поправь его",
} as const;

export type SkillNameErrorCode = keyof typeof SKILL_NAME_ERROR_MESSAGES;

/** The user-facing text for a skill-name error code (or a raw server message containing it), else null */
export function skillNameErrorMessage(codeOrMessage: string | null | undefined): string | null {
  if (!codeOrMessage) return null;
  for (const code of Object.keys(SKILL_NAME_ERROR_MESSAGES) as SkillNameErrorCode[]) {
    if (codeOrMessage.includes(code)) return SKILL_NAME_ERROR_MESSAGES[code];
  }
  return null;
}
