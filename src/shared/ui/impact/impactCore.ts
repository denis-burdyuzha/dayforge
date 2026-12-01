/**
 * «Impact» effects of rewards (showcase, level up, relic): shake, slam-in, vibration. Everything is a no-op with
 * prefers-reduced-motion — only the soft appearance of the final frame stays.
 */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** 6 oscillations in 350 ms, amplitude → 0 (Web Animations, no React re-render) */
export function shakeElement(el: Element | null, amplitude = 8, durationMs = 350): void {
  if (!el || prefersReducedMotion() || typeof (el as HTMLElement).animate !== "function") return;
  const steps = 12;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const decay = 1 - i / steps;
    const x = i === 0 || i === steps ? 0 : amplitude * decay * (i % 2 ? 1 : -1);
    const y = i === 0 || i === steps ? 0 : amplitude * 0.35 * decay * (i % 3 === 0 ? 1 : -1);
    frames.push({ transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)` });
  }
  (el as HTMLElement).animate(frames, { duration: durationMs, easing: "linear" });
}

/** The short buzz of the main hit (where supported) */
export function impactVibrate(pattern: number[] = [30, 40, 60]): void {
  if (prefersReducedMotion() || typeof navigator === "undefined") return;
  // without a tap on the page Chrome blocks vibrate() and logs an error (e.g. the showcase opened by a link)
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  if (typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(pattern);
    } catch {
      // vibration is optional
    }
  }
}

/** «Slam in»: 2.4 → 0.92 → 1.04 → 1 with opacity 0 → 1 in 450 ms (framer-motion keyframes) */
export const SLAM_IN = {
  scale: [2.4, 0.92, 1.04, 1],
  opacity: [0, 1, 1, 1],
};

export const SLAM_IN_TRANSITION = {
  duration: 0.45,
  times: [0, 0.55, 0.8, 1],
  ease: "easeOut" as const,
};
