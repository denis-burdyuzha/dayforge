/** The skill form as a status instead of a percent (the percent stays in the skill sheet, small) */
export type SkillFormTone = "good" | "warm" | "idle";

export interface SkillFormStatus {
  label: "В форме" | "Остывает" | "Давно не практиковал";
  tone: SkillFormTone;
}

/** ≥ 80 % «В форме» · 40–79 % «Остывает» · < 40 % «Давно не практиковал» */
export function skillFormStatus(form: number): SkillFormStatus {
  if (form >= 80) return { label: "В форме", tone: "good" };
  if (form >= 40) return { label: "Остывает", tone: "warm" };
  return { label: "Давно не практиковал", tone: "idle" };
}

/** dot colours: green / yellow / grey (tokens with a fallback) */
export const SKILL_FORM_DOT_COLOR: Readonly<Record<SkillFormTone, string>> = {
  good: "var(--color-success, #4ade80)",
  warm: "var(--color-warning, #facc15)",
  idle: "var(--color-text-disabled, #6b7280)",
};
