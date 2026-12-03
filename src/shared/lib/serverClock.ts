/**
 * The game clock of the client: the server's `get_server_now()` (real time, or the simulator's virtual time) plus the
 * local drift since the last sync. «Today», the league week and the countdowns are computed from serverNow(), not
 * from Date.now(). Without a virtual time the offset is ~0 and nothing changes.
 */

let offsetMs = 0;
const listeners = new Set<() => void>();

/** A virtual time differs from the device clock by more than this → the «SIM» badge */
export const SIM_BADGE_THRESHOLD_MS = 10 * 60_000;

/** The server's «now» at the moment of the call */
export function serverNow(): Date {
  return new Date(Date.now() + offsetMs);
}

export function serverOffsetMs(): number {
  return offsetMs;
}

/** Store a server reading taken at `receivedAt` (device ms); listeners re-render */
export function setServerTime(serverIso: string, receivedAt: number = Date.now()): void {
  const server = Date.parse(serverIso);
  if (!Number.isFinite(server)) return;
  const next = server - receivedAt;
  // network jitter of a real clock: keep 0 so the client stays on Date.now()
  const value = Math.abs(next) < 5_000 ? 0 : next;
  if (value === offsetMs) return;
  offsetMs = value;
  for (const l of listeners) l();
}

export function subscribeServerClock(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** For tests */
export function resetServerClock(): void {
  offsetMs = 0;
  for (const l of listeners) l();
}
