/**
 * One day of one player, through the real game functions (sim_act_as): the morning plan (07:00–10:00 Chisinau,
 * quests later in the day → «planned in advance»), the evening completions and the report (19:00–23:00).
 */
import { actAs, sim } from "./client";
import { isActiveOn, type Persona, type SkillDef } from "./personas";
import { atChisinau, between, hhmm, intBetween, rng } from "./time";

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

export interface DayResult {
  active: boolean;
  quests: number;
  completed: number;
  report: boolean;
  skipped?: string;
}

const MOODS = [
  "Неплохой день.",
  "Устал, но доволен.",
  "Было тяжеловато, но справился.",
  "Хороший темп.",
  "Отвлекался, но кое-что успел.",
  "Продуктивно!",
];

/** Has the player already lived this day (a report or quests on the date)? — sim:day can be re-run */
async function alreadyDone(characterId: string, date: string): Promise<boolean> {
  const { data } = await sim()
    .from("daily_reports")
    .select("id")
    .eq("character_id", characterId)
    .eq("date", date)
    .limit(1);
  if (data && data.length > 0) return true;
  const { data: plan } = await sim()
    .from("daily_plans")
    .select("id, quests(id)")
    .eq("character_id", characterId)
    .eq("date", date)
    .limit(1);
  const quests = (plan?.[0] as { quests?: unknown[] } | undefined)?.quests ?? [];
  return quests.length > 0;
}

export async function simulateDay(p: Player, date: string): Promise<DayResult> {
  const none: DayResult = { active: false, quests: 0, completed: 0, report: false };
  if (date < p.registeredOn) return { ...none, skipped: "ещё не зарегистрирован" };
  if (!isActiveOn(p.key, p.persona, date, p.botIndex)) return none;
  if (await alreadyDone(p.characterId, date)) return { ...none, skipped: "день уже прожит" };

  const r = rng(`${p.key}|${date}`);
  const planMinutes =
    Math.round(between(r, p.persona.planMinutes[0], p.persona.planMinutes[1]) / 15) * 15;
  const completion = between(r, p.persona.completion[0], p.persona.completion[1]);

  // morning: 1–3 quests that add up to the plan, starting 12:00–21:00
  const morning = Math.round(between(r, 7 * 60, 10 * 60));
  const parts =
    planMinutes >= 45
      ? Math.min(3, intBetween(r, 1, Math.max(1, Math.floor(planMinutes / 45))))
      : planMinutes > 0
        ? 1
        : 0;
  const quests: string[] = [];
  let left = planMinutes;
  for (let i = 0; i < parts; i++) {
    const minutes = i === parts - 1 ? left : Math.max(15, Math.round(left / (parts - i) / 15) * 15);
    left -= minutes;
    if (minutes < 5) continue;
    const skill = p.skills[Math.floor(r() * p.skills.length)]!;
    const title = skill.def.titles[Math.floor(r() * skill.def.titles.length)]!;
    const start = Math.round(between(r, 12 * 60, 21 * 60) / 15) * 15;
    const q = await actAs<{ id: string }>(
      p.userId,
      "create_quest",
      {
        date,
        title,
        start_time: hhmm(start),
        duration_minutes: Math.min(480, minutes),
        skill_id: skill.id,
      },
      atChisinau(date, hhmm(morning + i)),
    );
    quests.push(q.id);
  }

  // evening: completions by the persona's share, then the report
  const evening = Math.round(between(r, 19 * 60, 23 * 60 - 15));
  const toComplete = Math.round(quests.length * completion);
  for (let i = 0; i < toComplete; i++) {
    await actAs(
      p.userId,
      "complete_quest",
      { quest_id: quests[i] },
      atChisinau(date, hhmm(evening + i)),
    );
  }
  const done =
    toComplete > 0
      ? `Сделал ${toComplete} из ${quests.length} по плану.`
      : "По плану почти ничего.";
  await actAs(
    p.userId,
    "save_daily_report",
    { date, content: `${done} ${MOODS[Math.floor(r() * MOODS.length)]}` },
    atChisinau(date, hhmm(evening + 10)),
  );
  return { active: true, quests: quests.length, completed: toComplete, report: true };
}
