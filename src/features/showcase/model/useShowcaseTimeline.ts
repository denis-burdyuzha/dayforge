import { useEffect, useState } from "react";

/** What is shown at a moment of the reveal (~3.2 s) */
export interface ShowcaseFrame {
  /** 0–0.4 s: the dark silhouette «charges» (scale 0.9 → 1, inner glow grows) */
  silhouette: boolean;
  /** 0.4 s: THE HIT — the character slams in, in full colour */
  colored: boolean;
  /** 0.9–1.9 s: runes slam in one by one (every 140 ms) */
  litRunes: number;
  /** 2.0 s: the aspect sigil opens from the centre */
  sigil: boolean;
  /** 2.3–2.7 s: relics fly up with a bounce */
  relics: boolean;
  /** 2.8 s: the name slams in, then the title and the numbers */
  text: boolean;
}

export const FINAL_FRAME: ShowcaseFrame = {
  silhouette: true,
  colored: true,
  litRunes: 7,
  sigil: true,
  relics: true,
  text: true,
};

const START: ShowcaseFrame = {
  silhouette: true,
  colored: false,
  litRunes: 0,
  sigil: false,
  relics: false,
  text: false,
};

export const MAIN_HIT_MS = 400;
export const RUNES_START_MS = 900;
export const RUNE_STEP_MS = 140;

/** ms → frame change */
const STEPS: ReadonlyArray<[number, Partial<ShowcaseFrame>]> = [
  [MAIN_HIT_MS, { colored: true }],
  ...Array.from(
    { length: 7 },
    (_, i) =>
      [RUNES_START_MS + i * RUNE_STEP_MS, { litRunes: i + 1 }] as [number, Partial<ShowcaseFrame>],
  ),
  [2000, { sigil: true }],
  [2300, { relics: true }],
  [2800, { text: true }],
];

/**
 * The reveal timeline. `runKey` restarts it (a tap on the character); `still` (reduced motion) — the final frame
 * at once.
 */
export function useShowcaseTimeline(
  runKey: number,
  still: boolean,
  /** false while the scene is not on screen (data loading) — the reveal starts when it appears */
  ready = true,
): ShowcaseFrame {
  // the frame belongs to a run; a new runKey starts from START until its first timer fires
  const [state, setState] = useState<{ key: number; frame: ShowcaseFrame }>({
    key: runKey,
    frame: START,
  });

  useEffect(() => {
    if (still || !ready) return;
    const timers = STEPS.map(([ms, patch]) =>
      window.setTimeout(
        () =>
          setState((s) => ({
            key: runKey,
            frame: { ...(s.key === runKey ? s.frame : START), ...patch },
          })),
        ms,
      ),
    );
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [runKey, still, ready]);

  if (still) return FINAL_FRAME;
  return state.key === runKey ? state.frame : START;
}
