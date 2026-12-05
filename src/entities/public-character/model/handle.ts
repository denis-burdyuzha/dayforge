/**
 * Handle rules — the form check of _handle_error (migration 20261205130000) for instant feedback. Reserved words and
 * the ban list are checked by the server only (set_handle → HANDLE_NOT_ALLOWED).
 */
export const HANDLE_MIN = 3;
export const HANDLE_MAX = 20;
export const HANDLE_COOLDOWN_DAYS = 7;

export function normalizeHandle(raw: string): string {
  return raw.trim().toLowerCase();
}

/** null — the form is fine; otherwise a message for the field */
export function handleFormError(raw: string): string | null {
  const h = normalizeHandle(raw);
  if (h.length < HANDLE_MIN) return `Ник — от ${HANDLE_MIN} символов`;
  if (h.length > HANDLE_MAX) return `Ник — не длиннее ${HANDLE_MAX} символов`;
  if (!/^[a-z0-9_]+$/.test(h)) return "Только латинские буквы, цифры и _";
  if (h.startsWith("_") || h.endsWith("_")) return "Ник не может начинаться или заканчиваться на _";
  if (h.includes("__")) return "Два _ подряд нельзя";
  return null;
}

/** set_handle / suggest_handle errors → a message */
export function handleErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (msg.includes("HANDLE_TAKEN")) return "Этот ник уже занят";
  if (msg.includes("HANDLE_NOT_ALLOWED")) return "Этот ник нельзя использовать — выбери другой";
  if (msg.includes("HANDLE_COOLDOWN")) return "Ник можно менять раз в 7 дней";
  if (msg.includes("INVALID_HANDLE"))
    return "Ник: 3–20 символов, латинские буквы, цифры и _ (не в начале и не в конце)";
  return "Не удалось сохранить ник — проверь связь";
}

/** The public link of a character */
export function publicCharacterUrl(
  handle: string,
  origin: string = window.location.origin,
): string {
  return `${origin}/c/${handle}`;
}
