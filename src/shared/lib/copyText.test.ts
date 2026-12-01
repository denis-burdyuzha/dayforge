import { afterEach, describe, expect, it, vi } from "vitest";

import { copyText } from "./copyText";

/** A minimal DOM for the textarea fallback: records execCommand calls and the attached elements */
function fakeDocument(execResult: boolean) {
  const attached: unknown[] = [];
  const exec = vi.fn(() => execResult);
  const area = {
    value: "",
    style: {} as Record<string, string>,
    setAttribute: () => {},
    select: () => {},
    setSelectionRange: () => {},
    remove: () => attached.splice(attached.indexOf(area), 1),
  };
  vi.stubGlobal("document", {
    createElement: () => area,
    body: { appendChild: (el: unknown) => attached.push(el) },
    getSelection: () => ({ rangeCount: 0 }),
    execCommand: exec,
  });
  return { exec, attached, area };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("copyText", () => {
  it("secure context → Clipboard API", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("window", { isSecureContext: true });
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await copyText("abc")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("abc");
  });

  it("no secure context (a phone over plain HTTP) → textarea + execCommand; the textarea is removed", async () => {
    vi.stubGlobal("window", { isSecureContext: false });
    vi.stubGlobal("navigator", {});
    const { exec, attached, area } = fakeDocument(true);
    expect(await copyText("https://x/invite/K7MX2QPA")).toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
    expect(area.value).toBe("https://x/invite/K7MX2QPA");
    expect(attached).toHaveLength(0);
  });

  it("the Clipboard API rejects → the fallback; both fail → false", async () => {
    vi.stubGlobal("window", { isSecureContext: true });
    vi.stubGlobal("navigator", {
      clipboard: { writeText: () => Promise.reject(new Error("denied")) },
    });
    const { exec } = fakeDocument(false);
    expect(await copyText("x")).toBe(false);
    expect(exec).toHaveBeenCalled();
  });
});
