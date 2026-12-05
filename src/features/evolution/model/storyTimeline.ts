import { useCallback, useEffect, useReducer, useRef } from "react";

/** The story state: current frame, ended (the final card), held (press and hold = pause) and a run key */
export interface StoryState {
  index: number;
  ended: boolean;
  held: boolean;
  /** changes on every (re)start of a frame — restarts the progress bar animation */
  run: number;
}

export type StoryAction =
  | { type: "next" }
  | { type: "prev" }
  | { type: "jump"; index: number }
  | { type: "hold"; held: boolean }
  | { type: "restart" };

export const STORY_START: StoryState = { index: 0, ended: false, held: false, run: 0 };

/** Pure transitions over `count` frames: next on the last → ended; prev on the first → restart it */
export function storyReducer(count: number) {
  return (s: StoryState, a: StoryAction): StoryState => {
    switch (a.type) {
      case "next":
        if (s.ended) return s;
        return s.index >= count - 1
          ? { ...s, ended: true, held: false }
          : { ...s, index: s.index + 1, run: s.run + 1 };
      case "prev":
        if (s.ended) return { ...s, ended: false, index: Math.max(0, count - 1), run: s.run + 1 };
        return { ...s, index: Math.max(0, s.index - 1), run: s.run + 1 };
      case "jump":
        return {
          ...s,
          ended: false,
          index: Math.max(0, Math.min(count - 1, a.index)),
          run: s.run + 1,
        };
      case "hold":
        return s.ended ? s : { ...s, held: a.held };
      case "restart":
        return { ...STORY_START, run: s.run + 1 };
    }
  };
}

/**
 * Autoplay like stories: frame i lasts durations[i]; hold pauses and keeps the remaining time; the last frame's end
 * → ended. Nothing runs until `ready` (the creature assets are loaded).
 */
export function useStoryTimeline(durations: readonly number[], ready: boolean) {
  const count = durations.length;
  const [state, dispatch] = useReducer(storyReducer(count), STORY_START);
  const remaining = useRef(durations[0] ?? 0);
  const startedAt = useRef(0);
  const frameRun = useRef(-1);

  useEffect(() => {
    if (frameRun.current !== state.run) {
      frameRun.current = state.run;
      remaining.current = durations[state.index] ?? 0;
    }
    if (!ready || state.ended || state.held || count === 0) return;
    startedAt.current = performance.now();
    const timer = window.setTimeout(() => dispatch({ type: "next" }), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (performance.now() - startedAt.current));
    };
  }, [ready, state.ended, state.held, state.index, state.run, count, durations]);

  return {
    ...state,
    next: useCallback(() => dispatch({ type: "next" }), []),
    prev: useCallback(() => dispatch({ type: "prev" }), []),
    jump: useCallback((index: number) => dispatch({ type: "jump", index }), []),
    hold: useCallback((held: boolean) => dispatch({ type: "hold", held }), []),
    restart: useCallback(() => dispatch({ type: "restart" }), []),
  };
}
