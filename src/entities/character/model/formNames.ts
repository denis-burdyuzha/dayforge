import type { CharacterClassId } from "./types";

/**
 * The names of the 5 forms (asset tiers 1..5) per class — the one place of the form names: «Мой путь», the showcase,
 * the public page, the share image, the home hero and the evolution captions read them from here.
 */
export const FORM_NAMES: Readonly<
  Record<CharacterClassId, readonly [string, string, string, string, string]>
> = {
  explorer: ["Лисёнок", "Молодая лиса", "Взрослая лиса", "Лиса-дух", "Кицунэ"],
  warrior: ["Волчонок", "Молодой волк", "Вожак стаи", "Волк-воин", "Ульфхеднар"],
  creator: ["Медвежонок", "Молодой медведь", "Матёрый медведь", "Медведь-мастер", "Велес"],
  strategist: ["Львёнок", "Молодой лев", "Взрослый лев", "Лев-мудрец", "Сфинкс"],
  wanderer: ["Оленёнок", "Молодой олень", "Благородный олень", "Лесной страж", "Кернунн"],
};

/** The form name of a class at an asset tier (1..5; out of range → clamped); no class → «Форма N» */
export function formName(classId: CharacterClassId | null, tier: number): string {
  const t = Math.max(1, Math.min(5, Math.round(tier)));
  return classId ? FORM_NAMES[classId][t - 1]! : `Форма ${t}`;
}
