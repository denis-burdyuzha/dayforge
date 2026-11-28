import { useEffect, useState } from "react";

/** What is shown at a moment of the reveal (~3.2 s) */
export interface ShowcaseFrame {
  /** 0–0.5 s: the silhouette fades in */
  silhouette: boolean;
  /** 0.5–1.0 s: colours appear */
  colored: boolean;
  /** 1.0–2.1 s: runes light up one by one, 150 ms each */
  litRunes: number;
  /** 2.1–2.4 s: the aspect sigil */
  sigil: boolean;
  /** 2.4–2.8 s: relics float up */
  relics: boolean;
  /** 2.8–3.2 s: name, title, numbers */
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

/** ms → frame change */
const STEPS: ReadonlyArray<[number, Partial<ShowcaseFrame>]> = [
  [500, { colored: true }],
  ...Array.from(
    { length: 7 },
    (_, i) => [1000 + i * 150, { litRunes: i + 1 }] as [number, Partial<ShowcaseFrame>],
  ),
  [2100, { sigil: true }],
  [2400, { relics: true }],
  [2800, { text: true }],
];

/**
 * The reveal timeline. `runKey` restarts it (a tap on the character); `still` (reduced motion) — the final frame
 * at once.
 */
export function useShowcaseTimeline(runKey: number, still: boolean): ShowcaseFrame {
  // the frame belongs to a run; a new runKey starts from START until its first timer fires
  const [state, setState] = useState<{ key: number; frame: ShowcaseFrame }>({
    key: runKey,
    frame: START,
  });

  useEffect(() => {
    if (still) return;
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
  }, [runKey, still]);

  if (still) return FINAL_FRAME;
  return state.key === runKey ? state.frame : START;
}
