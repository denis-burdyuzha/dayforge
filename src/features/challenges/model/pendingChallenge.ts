const KEY = "pendingChallengeToken";
const TOKEN_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{12}$/;

/** A challenge token from a link: 12 characters of the token alphabet (any case), or null */
export function parseChallengeToken(raw: string): string | null {
  const t = raw.trim().toUpperCase();
  return TOKEN_RE.test(t) ? t : null;
}

export function savePendingChallengeToken(token: string): void {
  try {
    localStorage.setItem(KEY, token);
  } catch {
    // private mode: the user accepts by the link again
  }
}

export function readPendingChallengeToken(): string | null {
  try {
    const v = localStorage.getItem(KEY);
    return v ? parseChallengeToken(v) : null;
  } catch {
    return null;
  }
}

export function clearPendingChallengeToken(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}
