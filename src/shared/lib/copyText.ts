/**
 * Copies text to the clipboard. The Clipboard API needs a secure context (HTTPS / localhost) — a phone opening the dev
 * server over plain HTTP has none, so the fallback is a hidden textarea + execCommand("copy"). Returns success.
 */
export async function copyText(text: string): Promise<boolean> {
  if (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator !== "undefined" &&
    navigator.clipboard?.writeText
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // permission denied / not focused — try the fallback
    }
  }
  return legacyCopy(text);
}

function legacyCopy(text: string): boolean {
  if (typeof document === "undefined") return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  // off screen, but still selectable (display: none can't be selected)
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "-9999px";
  area.style.opacity = "0";
  document.body.appendChild(area);
  const selection = document.getSelection();
  const previous = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  area.select();
  area.setSelectionRange(0, text.length);
  let ok: boolean;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  if (previous && selection) {
    selection.removeAllRanges();
    selection.addRange(previous);
  }
  return ok;
}

/** The toast text when copying failed in both ways */
export const COPY_FAILED_MESSAGE =
  "Не удалось скопировать автоматически — выдели ссылку и скопируй вручную";
