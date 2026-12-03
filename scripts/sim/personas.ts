/** Bots: characters (personas), names, classes, skills. */
import { dayIndex, intBetween, rng, weekStart } from "./time";

export type PersonaId = "steady" | "average" | "lazy" | "sprint" | "newbie" | "ideal";

export interface Persona {
  id: PersonaId;
  label: string;
  /** weeks of history sim:seed gives this bot (0 — registers in the current week) */
  historyWeeks: number;
  /** report days per week [min, max] */
  activeDays: [number, number];
  /** planned minutes on an active day [min, max] */
  planMinutes: [number, number];
  /** share of the plan completed [min, max] */
  completion: [number, number];
}

export const PERSONAS: Record<PersonaId, Persona> = {
  steady: {
    id: "steady",
    label: "Стабильный",
    historyWeeks: 8,
    activeDays: [7, 7],
    planMinutes: [120, 240],
    completion: [0.8, 1],
  },
  average: {
    id: "average",
    label: "Средний",
    historyWeeks: 6,
    activeDays: [4, 5],
    planMinutes: [90, 180],
    completion: [0.5, 0.8],
  },
  lazy: {
    id: "lazy",
    label: "Ленивый",
    historyWeeks: 4,
    activeDays: [1, 3],
    planMinutes: [0, 90],
    completion: [0.2, 0.6],
  },
  sprint: {
    id: "sprint",
    label: "Рывок",
    historyWeeks: 5,
    activeDays: [2, 2],
    planMinutes: [180, 240],
    completion: [1, 1],
  },
  newbie: {
    id: "newbie",
    label: "Новичок",
    historyWeeks: 0,
    activeDays: [3, 5],
    planMinutes: [60, 150],
    completion: [0.5, 0.9],
  },
  ideal: {
    id: "ideal",
    label: "Идеальный",
    historyWeeks: 8,
    activeDays: [7, 7],
    planMinutes: [120, 180],
    completion: [1, 1],
  },
};

/** 25 bots: Стабильный ×6, Средний ×8, Ленивый ×5, Рывок ×3, Новичок ×2, Идеальный ×1 */
export const BOT_PERSONAS: PersonaId[] = [
  ...Array<PersonaId>(6).fill("steady"),
  ...Array<PersonaId>(8).fill("average"),
  ...Array<PersonaId>(5).fill("lazy"),
  ...Array<PersonaId>(3).fill("sprint"),
  ...Array<PersonaId>(2).fill("newbie"),
  "ideal",
];

export const NAMES = [
  "Лис Ночной",
  "Аня",
  "Макс_Бегун",
  "Тихий Волк",
  "Дима К",
  "Оля",
  "Серый Медведь",
  "Катя_Учится",
  "Игорь",
  "Маша Р",
  "Вера",
  "Тимур_Код",
  "Лена Йога",
  "Паша",
  "Ника",
  "Артём",
  "Соня",
  "Гоша",
  "Юля Читает",
  "Рома_Зал",
  "Ира",
  "Денис М",
  "Алиса",
  "Костя",
  "Варя",
  "Стас Бег",
  "Полина",
  "Егор_Гитара",
  "Даша",
  "Миша",
  "Кира",
  "Глеб",
  "Таня",
  "Влад",
  "Лиза_Рисует",
  "Саша Т",
  "Марк",
  "Ева",
  "Федя",
  "Злата",
];

export const CLASSES = ["warrior", "creator", "explorer", "strategist", "wanderer"] as const;

export interface SkillDef {
  name: string;
  attributes: string[];
  icon: string;
  titles: string[];
}

export const SKILLS: SkillDef[] = [
  {
    name: "Английский",
    attributes: ["intelligence"],
    icon: "languages",
    titles: ["Урок английского", "Английский: слова", "Подкаст на английском"],
  },
  {
    name: "Бег",
    attributes: ["endurance"],
    icon: "running",
    titles: ["Пробежка 5 км", "Интервальный бег", "Лёгкая пробежка"],
  },
  {
    name: "Программирование",
    attributes: ["intelligence", "focus"],
    icon: "programming",
    titles: ["Пет-проект", "Задачи на алгоритмы", "Курс по TypeScript"],
  },
  {
    name: "Чтение",
    attributes: ["intelligence"],
    icon: "reading",
    titles: ["Чтение книги", "Читать 30 страниц"],
  },
  {
    name: "Зал",
    attributes: ["strength"],
    icon: "sport",
    titles: ["Силовая тренировка", "Зал: ноги", "Зал: спина"],
  },
  {
    name: "Гитара",
    attributes: ["creativity"],
    icon: "instrument",
    titles: ["Гитара: аккорды", "Разучить песню"],
  },
  {
    name: "Рисование",
    attributes: ["creativity"],
    icon: "drawing",
    titles: ["Скетчи", "Рисунок с натуры"],
  },
  {
    name: "Медитация",
    attributes: ["focus"],
    icon: "meditation",
    titles: ["Медитация", "Дыхательная практика"],
  },
  {
    name: "Йога",
    attributes: ["endurance", "focus"],
    icon: "yoga",
    titles: ["Йога утром", "Йога для спины"],
  },
  {
    name: "Плавание",
    attributes: ["endurance"],
    icon: "swimming",
    titles: ["Бассейн", "Плавание 1 км"],
  },
  {
    name: "Шахматы",
    attributes: ["intelligence", "focus"],
    icon: "chess",
    titles: ["Шахматные задачи", "Партия онлайн"],
  },
  {
    name: "Испанский",
    attributes: ["intelligence"],
    icon: "languages",
    titles: ["Испанский: урок", "Испанский: грамматика"],
  },
  {
    name: "Кулинария",
    attributes: ["creativity"],
    icon: "cooking",
    titles: ["Новый рецепт", "Готовка на неделю"],
  },
  {
    name: "Велосипед",
    attributes: ["endurance"],
    icon: "cycling",
    titles: ["Велопрогулка", "Вело 20 км"],
  },
  {
    name: "Публичные выступления",
    attributes: ["social"],
    icon: "communication",
    titles: ["Репетиция доклада", "Клуб ораторов"],
  },
  {
    name: "Математика",
    attributes: ["intelligence"],
    icon: "math",
    titles: ["Задачи по математике", "Курс по статистике"],
  },
];

export interface BotSpec {
  n: number;
  email: string;
  name: string;
  classId: (typeof CLASSES)[number];
  persona: PersonaId;
  skills: SkillDef[];
}

export const BOT_DOMAIN = "sim.dayforge.test";

export function botSpecs(): BotSpec[] {
  return BOT_PERSONAS.map((persona, i) => {
    const n = i + 1;
    const r = rng(`bot-${n}`);
    const count = intBetween(r, 2, 5);
    const pool = [...SKILLS];
    const skills: SkillDef[] = [];
    while (skills.length < count) skills.push(pool.splice(Math.floor(r() * pool.length), 1)[0]!);
    return {
      n,
      email: `bot-${n}@${BOT_DOMAIN}`,
      name: NAMES[(n * 7) % NAMES.length]!,
      classId: CLASSES[i % CLASSES.length]!,
      persona,
      skills,
    };
  });
}

/** Which days of the week the persona is active (indices Mon = 0 … Sun = 6), stable per (who, week) */
export function activeDaysOfWeek(
  who: string,
  persona: Persona,
  week: string,
  botIndex = 0,
): number[] {
  if (persona.id === "sprint") {
    const first = (2 + botIndex) % 6; // two days in a row, at full power
    return [first, first + 1];
  }
  const r = rng(`${who}|${weekStart(week)}`);
  const k = intBetween(r, persona.activeDays[0], persona.activeDays[1]);
  const days = [0, 1, 2, 3, 4, 5, 6];
  while (days.length > k) days.splice(Math.floor(r() * days.length), 1);
  return days;
}

export const isActiveOn = (who: string, persona: Persona, date: string, botIndex = 0) =>
  activeDaysOfWeek(who, persona, date, botIndex).includes(dayIndex(date));
