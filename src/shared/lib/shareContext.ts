/**
 * The system share sheet only makes sense on a phone / tablet: on a desktop `navigator.share` opens the Windows / macOS
 * share window, which nobody expects there — desktop callers copy or download instead.
 * Mobile = a coarse pointer (touch) AND a screen ≤ 820 px AND Web Share present.
 */
export const MOBILE_SHARE_MAX_WIDTH = 820;

export function isMobileShareContext(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const coarse =
    typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const width = Math.min(window.screen?.width ?? Infinity, window.innerWidth);
  return coarse && width <= MOBILE_SHARE_MAX_WIDTH && typeof navigator.share === "function";
}
