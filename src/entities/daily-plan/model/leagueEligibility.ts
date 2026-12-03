/**
 * «Planned in advance» — the client copy of SQL quest_counts_for_league (migration 20261129130000); a test runs both
 * on the same cases (supabase/tests/league_eligibility.test.ts). A quest counts for the league when it was put on its
 * date / time (scheduled_at) early enough, in the owner's time zone (profiles.timezone; null / unknown → UTC):
 *   • before the start of the quest's day (date + day_start_time) → yes;
 *   • with a start time: at least 1 hour before it;
 *   • without a start time: by 14:00 of the date.
 * Relative imports only: the SQL test imports this file directly (outside the Vite alias).
 */

import { serverNow } from "../../../shared/lib/serverClock";

export interface LeagueEligibilityQuest {
  /** "YYYY-MM-DD" — the date of the quest's plan */
  date: string;
  /** "HH:MM" or "HH:MM:SS", null — no time */
  startTime: string | null;
  /** ISO timestamp; null — not saved yet (counted as now) */
  scheduledAt: string | null;
}

export interface LeagueEligibilityProfile {
  timezone: string | null;
  /** "HH:MM" */
  dayStartTime: string;
}

const HOUR_MS = 3_600_000;

function validZone(zone: string | null): string {
  if (!zone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return "UTC";
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, f);
  }
  return f;
}

/** The zone's offset from UTC at the instant (ms; Chisinau winter → +2 h) */
function zoneOffset(instant: number, zone: string): number {
  const parts: Record<string, number> = {};
  for (const p of formatter(zone).formatToParts(new Date(instant))) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  const wall = Date.UTC(
    parts.year ?? 1970,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
  return wall - (instant - (instant % 1000));
}

/** The instant of a wall-clock time in a zone (`timestamp AT TIME ZONE zone` in Postgres) */
export function zonedInstant(date: string, time: string, zone: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm, ss] = time.split(":").map(Number);
  const wall = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, hh ?? 0, mm ?? 0, ss ?? 0);
  const first = wall - zoneOffset(wall, zone);
  const second = wall - zoneOffset(first, zone);
  return second;
}

export type QuestLeagueStatus = "counts" | "late" | "no-duration";

export const LEAGUE_HINTS: Record<QuestLeagueStatus, string> = {
  counts: "Идёт в очки лиги",
  late: "Добавлен слишком поздно — не идёт в очки лиги, но опыт даёт",
  "no-duration": "Без длительности — не идёт в очки лиги, но опыт даёт",
};

/**
 * Whether a quest goes into the plan points of the league (_league_day_points): added in advance AND with a duration
 * (duration_minutes, else hours × 60).
 */
export function questLeagueStatus(
  quest: {
    startTime: string | null;
    scheduledAt: string | null;
    durationMinutes: number | null;
    hours: number | null;
  },
  date: string,
  profile: LeagueEligibilityProfile,
  now: Date = serverNow(),
): QuestLeagueStatus {
  if (
    !questCountsForLeague(
      { date, startTime: quest.startTime, scheduledAt: quest.scheduledAt },
      profile,
      now,
    )
  ) {
    return "late";
  }
  const minutes = quest.durationMinutes ?? (quest.hours != null ? quest.hours * 60 : 0);
  return minutes > 0 ? "counts" : "no-duration";
}

export function questCountsForLeague(
  quest: LeagueEligibilityQuest,
  profile: LeagueEligibilityProfile,
  now: Date = serverNow(),
): boolean {
  const zone = validZone(profile.timezone);
  const scheduled = quest.scheduledAt ? Date.parse(quest.scheduledAt) : now.getTime();
  if (Number.isNaN(scheduled)) return false;

  if (scheduled < zonedInstant(quest.date, profile.dayStartTime, zone)) return true;
  if (quest.startTime) {
    return scheduled <= zonedInstant(quest.date, quest.startTime, zone) - HOUR_MS;
  }
  return scheduled <= zonedInstant(quest.date, "14:00", zone);
}
