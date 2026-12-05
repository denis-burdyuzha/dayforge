import { describe, expect, it } from "vitest";

import { STORY_START, storyReducer } from "./storyTimeline";

describe("story timeline", () => {
  const step = storyReducer(3);

  it("next walks the frames, the last next ends; prev goes back; restart from 0", () => {
    let s = step(STORY_START, { type: "next" });
    expect(s.index).toBe(1);
    s = step(s, { type: "next" });
    s = step(s, { type: "next" });
    expect(s).toMatchObject({ index: 2, ended: true });
    expect(step(s, { type: "next" })).toBe(s);
    s = step(s, { type: "prev" });
    expect(s).toMatchObject({ index: 2, ended: false });
    s = step(s, { type: "prev" });
    expect(s.index).toBe(1);
    expect(step(STORY_START, { type: "prev" }).index).toBe(0);
    expect(step(s, { type: "restart" })).toMatchObject({ index: 0, ended: false, held: false });
  });

  it("every frame (re)start changes run — the progress bar restarts", () => {
    const a = step(STORY_START, { type: "jump", index: 2 });
    expect(a.index).toBe(2);
    const b = step(a, { type: "jump", index: 2 });
    expect(b.run).not.toBe(a.run);
    expect(step(STORY_START, { type: "jump", index: 9 }).index).toBe(2);
  });

  it("hold pauses; ignored on the final card", () => {
    const held = step(STORY_START, { type: "hold", held: true });
    expect(held.held).toBe(true);
    expect(held.index).toBe(0);
    const ended = { ...STORY_START, ended: true };
    expect(step(ended, { type: "hold", held: true })).toBe(ended);
  });
});
