import { mapRelics, type Relic } from "@/entities/character/model/relics";
import {
  type DivisionId,
  type LeagueResultKind,
  toDivision,
} from "@/entities/league/model/leagueTypes";

export interface WeekSkillHours {
  skillId: string;
  name: string;
  icon: string | null;
  primaryAttribute: string | null;
  hours: number;
  prevHours: number;
}

export interface WeekReview {
  /** "YYYY-MM-DD" — Monday */
  weekStart: string;
  hoursBySkill: WeekSkillHours[];
  totalHours: number;
  prevTotalHours: number;
  /** null — there was no plan that counts (quests added in advance with a duration) */
  planCompletionPct: number | null;
  reportsCount: number;
  bestDay: { date: string; points: number } | null;
  streakEnd: number;
  xpGained: number;
  newRelics: Relic[];
  newSkills: { name: string; icon: string | null }[];
  league: {
    rank: number | null;
    groupSize: number;
    result: LeagueResultKind | null;
    division: DivisionId;
  } | null;
}

type Raw = Record<string, unknown>;

export function mapWeekReview(raw: unknown): WeekReview {
  const r = (raw ?? {}) as Raw;
  const best = r.best_day as Raw | null | undefined;
  const league = r.league as Raw | null | undefined;
  return {
    weekStart: String(r.week_start ?? ""),
    hoursBySkill: Array.isArray(r.hours_by_skill)
      ? (r.hours_by_skill as Raw[]).map((s) => ({
          skillId: String(s.skill_id ?? ""),
          name: String(s.name ?? ""),
          icon: typeof s.icon === "string" ? s.icon : null,
          primaryAttribute: typeof s.primary_attribute === "string" ? s.primary_attribute : null,
          hours: Number(s.hours ?? 0),
          prevHours: Number(s.prev_hours ?? 0),
        }))
      : [],
    totalHours: Number(r.total_hours ?? 0),
    prevTotalHours: Number(r.prev_total_hours ?? 0),
    planCompletionPct: r.plan_completion_pct == null ? null : Number(r.plan_completion_pct),
    reportsCount: Number(r.reports_count ?? 0),
    bestDay: best ? { date: String(best.date ?? ""), points: Number(best.points ?? 0) } : null,
    streakEnd: Number(r.streak_end ?? 0),
    xpGained: Number(r.xp_gained ?? 0),
    newRelics: mapRelics(r.new_relics),
    newSkills: Array.isArray(r.new_skills)
      ? (r.new_skills as Raw[]).map((s) => ({
          name: String(s.name ?? ""),
          icon: typeof s.icon === "string" ? s.icon : null,
        }))
      : [],
    league: league
      ? {
          rank: league.rank == null ? null : Number(league.rank),
          groupSize: Number(league.group_size ?? 0),
          result:
            league.result === "promoted" ||
            league.result === "demoted" ||
            league.result === "stayed"
              ? league.result
              : null,
          division: toDivision(league.division),
        }
      : null,
  };
}

/** Anything happened that week (an empty week has no review card) */
export function hasWeekData(r: WeekReview): boolean {
  return (
    r.totalHours > 0 ||
    r.reportsCount > 0 ||
    r.xpGained > 0 ||
    r.planCompletionPct !== null ||
    r.newSkills.length > 0 ||
    r.newRelics.length > 0
  );
}

const hoursFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

/** «18,5 ч» */
export function formatHours(h: number): string {
  return `${hoursFmt.format(h)} ч`;
}

/**
 * The change against the previous week: «+22% к прошлой», «−10% к прошлой», «как на прошлой»; no previous value →
 * «новое» (when there is something now) or null (nothing either week).
 */
export function formatChange(current: number, previous: number): string | null {
  if (previous > 0) {
    const pct = Math.round(((current - previous) / previous) * 100);
    if (pct === 0) return "как на прошлой";
    return `${pct > 0 ? "+" : "−"}${Math.abs(pct)}% к прошлой`;
  }
  return current > 0 ? "новое" : null;
}

/** The previous user week's Monday for a user date ("YYYY-MM-DD") */
export function previousWeekStart(today: string): string {
  const d = new Date(`${today}T12:00:00`);
  const dow = (d.getDay() + 6) % 7; // Mon = 0
  d.setDate(d.getDate() - dow - 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
