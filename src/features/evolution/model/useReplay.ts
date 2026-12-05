import { useCallback, useEffect, useState } from "react";

export interface ReplayState {
  index: number;
  playing: boolean;
  /** the last frame was shown for its full time */
  ended: boolean;
}

/**
 * Autoplay over `count` frames, `durationMs` each; stops on the last one. Not started until `ready`
 * (the creature assets of every tier are loaded). jump(i) — go to a frame and play on from it; restart() — from 0.
 */
export function useReplay(count: number, durationMs: number, ready: boolean) {
  const [state, setState] = useState<ReplayState>({ index: 0, playing: true, ended: false });

  useEffect(() => {
    if (!ready || !state.playing || count <= 1) return;
    const timer = window.setTimeout(() => {
      setState((s) =>
        s.index >= count - 1 ? { ...s, playing: false, ended: true } : { ...s, index: s.index + 1 },
      );
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [ready, state.playing, state.index, count, durationMs]);

  const jump = useCallback(
    (index: number) =>
      setState({ index: Math.max(0, Math.min(count - 1, index)), playing: true, ended: false }),
    [count],
  );
  const restart = useCallback(() => setState({ index: 0, playing: true, ended: false }), []);

  return { ...state, index: Math.min(state.index, Math.max(0, count - 1)), jump, restart };
}
