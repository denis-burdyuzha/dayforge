import { copyText } from "./copyText";
import { isMobileShareContext } from "./shareContext";

export type ShareOutcome = "shared" | "copied" | "cancelled" | "failed";

/** Phone: the system share sheet with the text; desktop (or the sheet failed): the text is copied — the caller toasts */
export async function shareText(text: string): Promise<ShareOutcome> {
  if (isMobileShareContext()) {
    try {
      await navigator.share({ text });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
      // fall through to copying
    }
  }
  return (await copyText(text)) ? "copied" : "failed";
}
