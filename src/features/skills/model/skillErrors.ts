const MESSAGES: Record<string, string> = {
  SKILL_EXISTS: "Навык с таким названием уже есть",
  INVALID_SKILL_NAME: "Название: 2–40 символов — буквы, цифры, пробел, . + # -",
  NAME_NOT_ALLOWED: "Это название не подходит — выбери другое",
  INVALID_SKILL_ICON: "Такой иконки нет",
  SKILL_NOT_FOUND: "Навык не найден — обнови страницу",
};

/** A readable Russian message for an error of rename_skill / set_skill_icon */
export function skillErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/Failed to fetch|NetworkError|network|Load failed/i.test(raw)) {
    return "Нет связи — попробуй ещё раз";
  }
  for (const [code, text] of Object.entries(MESSAGES)) {
    if (raw.includes(code)) return text;
  }
  return "Не получилось — попробуй ещё раз";
}
