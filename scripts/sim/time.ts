/** Dates of the simulator: the league lives in Europe/Chisinau, bots too. */
import { zonedInstant } from "../../src/entities/daily-plan/model/leagueEligibility";

export const ZONE = "Europe/Chisinau";

/** ISO instant of a Chisinau wall-clock time */
export function atChisinau(date: string, hhmm: string): string {
  return new Date(zonedInstant(date, hhmm, ZONE)).toISOString();
}

const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The Chisinau date of an instant ("YYYY-MM-DD") */
export function chisinauDate(at: Date | string): string {
  return fmt.format(typeof at === "string" ? new Date(at) : at);
}

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Minutes since midnight of an instant in Chisinau */
export function chisinauMinutes(at: Date): number {
  const [h, m] = clock.format(at).split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week of `date` */
export function weekStart(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  return addDays(date, -dow);
}

/** Mon = 0 … Sun = 6 */
export function dayIndex(date: string): number {
  return (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
}

export function hhmm(minutes: number): string {
  const m = Math.max(0, Math.min(23 * 60 + 59, Math.round(minutes)));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Deterministic pseudo-random numbers from a string seed (mulberry32) */
export function rng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const between = (r: () => number, min: number, max: number) => min + r() * (max - min);
export const intBetween = (r: () => number, min: number, max: number) =>
  Math.floor(between(r, min, max + 1));

/**
 * The autopilot windows (Chisinau, real time): morning 09:00–12:59, evening 22:00–03:59. Each phase has a main and a
 * backup cron 2 h later (09:30 / 11:30, 22:30 / 00:30) — the phases are idempotent, a second run adds nothing.
 */
export const AUTOPILOT_WINDOWS = {
  morning: [[9 * 60, 13 * 60]],
  evening: [
    [22 * 60, 24 * 60],
    [0, 4 * 60],
  ],
} as const satisfies Record<string, ReadonlyArray<readonly [number, number]>>;

export function inAutopilotWindow(kind: "morning" | "evening", minutes: number): boolean {
  return AUTOPILOT_WINDOWS[kind].some(([from, to]) => minutes >= from && minutes < to);
}

/**
 * The date a phase lives at `at`: the evening at 00:00–03:59 is still yesterday's (the user's day ends at 04:00 —
 * profiles.day_start_time), everything else — the Chisinau date
 */
export function phaseDate(kind: "morning" | "evening", at: Date): string {
  const date = chisinauDate(at);
  return kind === "evening" && chisinauMinutes(at) < 4 * 60 ? addDays(date, -1) : date;
}
