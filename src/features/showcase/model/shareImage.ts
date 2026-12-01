/**
 * The share image (1080×1920 PNG) of a hidden DOM node: html-to-image draws the node through an SVG foreignObject.
 * Before drawing: the fonts are loaded (document.fonts.ready) and the avatar's lazy polygon chunk is on screen
 * (no aria-busy). Inter is embedded into the image (getFontEmbedCSS → @font-face with data: URLs).
 */
import { getFontEmbedCSS, toBlob } from "html-to-image";

import { isMobileShareContext } from "@/shared/lib/shareContext";

export const SHARE_WIDTH = 1080;
export const SHARE_HEIGHT = 1920;
const SHARE_TEXT = "Мой персонаж в Dayforge";

/** Resolves when the avatar inside `node` has its polygons (the tier chunk is loaded) */
export async function waitForAvatar(node: HTMLElement, timeoutMs = 8000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const busy = node.querySelector('[aria-busy="true"]');
    if (!busy && node.querySelector("svg polygon")) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("AVATAR_NOT_READY");
}

/** The @font-face CSS html-to-image embeds (exported for the check that Inter is in the image) */
export function shareFontCss(node: HTMLElement): Promise<string> {
  return getFontEmbedCSS(node);
}

export async function renderShareImage(node: HTMLElement): Promise<Blob> {
  await document.fonts.ready;
  await waitForAvatar(node);
  const fontEmbedCSS = await shareFontCss(node);
  const options = {
    width: SHARE_WIDTH,
    height: SHARE_HEIGHT,
    pixelRatio: 1,
    fontEmbedCSS,
    // the node lives off screen; the image must not carry that offset
    style: { position: "static", left: "0", top: "0", transform: "none" },
  };
  // the first pass warms images / fonts inside the foreignObject (a known html-to-image quirk on Safari)
  await toBlob(node, options);
  const blob = await toBlob(node, options);
  if (!blob) throw new Error("RENDER_FAILED");
  return blob;
}

/** «dayforge-{имя}.png»: letters of any alphabet, digits, dashes */
export function shareFileName(characterName: string): string {
  const safe = characterName
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_-]/gu, "")
    .slice(0, 40);
  return `dayforge-${safe || "персонаж"}.png`;
}

/**
 * A phone that can share files → the system share sheet with the file; otherwise (a desktop, or no file sharing) a
 * download. Returns what happened.
 */
export async function shareOrDownload(
  blob: Blob,
  fileName: string,
): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], fileName, { type: "image/png" });
  if (
    isMobileShareContext() &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({ files: [file], text: SHARE_TEXT });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
      // a share target failed — fall back to the download
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "downloaded";
}
