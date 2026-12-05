/** Russian plural forms: [one, few, many] — «день / дня / дней» */
export type PluralForms = readonly [string, string, string];

/** The form for n: 1, 21, 101 → one; 2–4, 22–24 → few; 0, 5–20, 11–14, 111 → many */
export function pluralRu(n: number, forms: PluralForms): string {
  const abs = Math.abs(Math.trunc(n));
  const m10 = abs % 10;
  const m100 = abs % 100;
  if (m10 === 1 && m100 !== 11) return forms[0];
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return forms[1];
  return forms[2];
}

/** «12 дней» */
export function countRu(n: number, forms: PluralForms): string {
  return `${n} ${pluralRu(n, forms)}`;
}

export const DAYS: PluralForms = ["день", "дня", "дней"];
export const HOURS: PluralForms = ["час", "часа", "часов"];
export const SKILLS: PluralForms = ["навык", "навыка", "навыков"];
export const FORMS: PluralForms = ["форма", "формы", "форм"];
export const RELICS: PluralForms = ["реликвия", "реликвии", "реликвий"];
