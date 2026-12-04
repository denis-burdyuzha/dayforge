/**
 * One day of one player, through the real game functions (sim_act_as), in two phases:
 * - morning: 1–3 quests that add up to the day's plan, starting 12:30–21:00 → «planned in advance»;
 * - evening: completions up to the persona's share, then the report.
 * Each phase is idempotent: the morning doesn't plan twice (any quest on the date — bots act only through the
 * simulator), the evening completes only what is still missing up to the share and never writes a second report.
 * The moment of an action: the real current time when it falls into the phase's window on that date (the autopilot
 * runs live), else a random time of the window.
 */
import { actAs, sim } from "./client";
import { isActiveOn, type Persona, type SkillDef } from "./personas";
import { atChisinau, between, chisinauDate, chisinauMinutes, hhmm, intBetween, rng } from "./time";

export interface Player {
  userId: string;
  characterId: string;
  /** a stable key for the randomness (email) */
  key: string;
  persona: Persona;
  botIndex: number;
  skills: { id: string; def: SkillDef }[];
  /** the first day the player exists (YYYY-MM-DD) */
  registeredOn: string;
}

export interface PhaseResult {
  active: boolean;
  quests: number;
  completed: number;
  report: boolean;
  skipped?: string;
}

export type DayResult = PhaseResult;

const MOODS = [
  "Неплохой день.",
  "Устал, но доволен.",
  "Было тяжеловато, но справился.",
  "Хороший темп.",
  "Отвлекался, но кое-что успел.",
  "Продуктивно!",
];

/** The phase windows (Chisinau minutes): real time inside → used as is; else a random moment of `random` */
const MORNING = { real: [7 * 60, 11 * 60], random: [7 * 60, 10 * 60] } as const;
const EVENING = { real: [19 * 60, 24 * 60], random: [19 * 60, 23 * 60] } as const;

/** The moment of a phase action on `date` + `offsetMin` minutes (several actions keep their order) */
function phaseMoment(
  date: string,
  window: { real: readonly [number, number]; random: readonly [number, number] },
  r: () => number,
): (offsetMin: number) => string {
  const now = new Date();
  if (chisinauDate(now) === date) {
    const m = chisinauMinutes(now);
    if (m >= window.real[0] && m < window.real[1]) {
      return (offset) => new Date(now.getTime() + offset * 60_000).toISOString();
    }
  }
  const base = Math.round(between(r, window.random[0], window.random[1] - 15));
  return (offset) => atChisinau(date, hhmm(base + offset));
}

/** The day's parameters — the same for the morning and the evening (seed: who + date) */
function dayParams(p: Player, date: string) {
  const r = rng(`${p.key}|${date}`);
  const planMinutes =
    Math.round(between(r, p.persona.planMinutes[0], p.persona.planMinutes[1]) / 15) * 15;
  const completion = between(r, p.persona.completion[0], p.persona.completion[1]);
  return { r, planMinutes, completion };
}

function notToday(p: Player, date: string): PhaseResult | null {
  const none: PhaseResult = { active: false, quests: 0, completed: 0, report: false };
  if (date < p.registeredOn) return { ...none, skipped: "ещё не зарегистрирован" };
  if (!isActiveOn(p.key, p.persona, date, p.botIndex)) return none;
  return null;
}

async function questsOf(characterId: string, date: string) {
  const { data, error } = await sim()
    .from("daily_plans")
    .select("id, quests(id, status, position)")
    .eq("character_id", characterId)
    .eq("date", date)
    .limit(1);
  if (error) throw new Error(`quests: ${error.message}`);
  const quests = ((data?.[0] as { quests?: { id: string; status: string; position: number }[] })
    ?.quests ?? []) as { id: string; status: string; position: number }[];
  return quests.sort((a, b) => a.position - b.position);
}

async function hasReport(characterId: string, date: string): Promise<boolean> {
  const { data, error } = await sim()
    .from("daily_reports")
    .select("id")
    .eq("character_id", characterId)
    .eq("date", date)
    .limit(1);
  if (error) throw new Error(`reports: ${error.message}`);
  return (data ?? []).length > 0;
}

export async function simulateMorning(p: Player, date: string): Promise<PhaseResult> {
  const skip = notToday(p, date);
  if (skip) return skip;
  const existing = await questsOf(p.characterId, date);
  if (existing.length > 0) {
    return { active: true, quests: 0, completed: 0, report: false, skipped: "план уже есть" };
  }

  const { r, planMinutes } = dayParams(p, date);
  const at = phaseMoment(date, MORNING, rng(`${p.key}|${date}|morning`));
  const parts =
    planMinutes >= 45
      ? Math.min(3, intBetween(r, 1, Math.max(1, Math.floor(planMinutes / 45))))
      : planMinutes > 0
        ? 1
        : 0;
  let created = 0;
  let left = planMinutes;
  // one plan never repeats a title or a start slot (random picks used to collide: identical quests)
  const usedTitles = new Set<string>();
  const usedStarts = new Set<number>();
  for (let i = 0; i < parts; i++) {
    const minutes = i === parts - 1 ? left : Math.max(15, Math.round(left / (parts - i) / 15) * 15);
    left -= minutes;
    if (minutes < 5) continue;
    let skill = p.skills[Math.floor(r() * p.skills.length)]!;
    let title = skill.def.titles[Math.floor(r() * skill.def.titles.length)]!;
    for (let tries = 0; usedTitles.has(title) && tries < 8; tries++) {
      skill = p.skills[Math.floor(r() * p.skills.length)]!;
      title = skill.def.titles[Math.floor(r() * skill.def.titles.length)]!;
    }
    if (usedTitles.has(title)) continue;
    usedTitles.add(title);
    // ≥ 1 h after the latest morning moment (11:00) → «planned in advance»
    let start = Math.round(between(r, 12 * 60 + 30, 21 * 60) / 15) * 15;
    while (usedStarts.has(start)) start = start >= 21 * 60 ? 12 * 60 + 30 : start + 15;
    usedStarts.add(start);
    await actAs(
      p.userId,
      "create_quest",
      {
        date,
        title,
        start_time: hhmm(start),
        duration_minutes: Math.min(480, minutes),
        skill_id: skill.id,
      },
      at(i),
    );
    created++;
  }
  return { active: true, quests: created, completed: 0, report: false };
}

export async function simulateEvening(p: Player, date: string): Promise<PhaseResult> {
  const skip = notToday(p, date);
  if (skip) return skip;
  const { completion } = dayParams(p, date);
  const evening = rng(`${p.key}|${date}|evening`);
  const at = phaseMoment(date, EVENING, evening);

  const quests = await questsOf(p.characterId, date);
  const target = Math.round(quests.length * completion);
  const done = quests.filter((q) => q.status === "completed").length;
  const pending = quests.filter((q) => q.status !== "completed");
  let step = 0;
  let completed = 0;
  for (const q of pending.slice(0, Math.max(0, target - done))) {
    await actAs(p.userId, "complete_quest", { quest_id: q.id }, at(step++));
    completed++;
  }

  let report = false;
  if (!(await hasReport(p.characterId, date))) {
    const total = done + completed;
    const text =
      total > 0 ? `Сделал ${total} из ${quests.length} по плану.` : "По плану почти ничего.";
    await actAs(
      p.userId,
      "save_daily_report",
      { date, content: `${text} ${MOODS[Math.floor(evening() * MOODS.length)]}` },
      at(step + 1),
    );
    report = true;
  }
  return {
    active: true,
    quests: quests.length,
    completed,
    report,
    ...(completed === 0 && !report ? { skipped: "вечер уже прожит" } : {}),
  };
}

/** The whole day: the morning, then the evening (sim:day, sim:week, sim:seed, sim:me) */
export async function simulateDay(p: Player, date: string): Promise<DayResult> {
  const morning = await simulateMorning(p, date);
  if (!morning.active) return morning;
  return simulateEvening(p, date);
}
