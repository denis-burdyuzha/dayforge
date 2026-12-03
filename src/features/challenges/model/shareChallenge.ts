import { type ChallengeMetric, challengeShareText, challengeUrl } from "@/entities/challenge";
import type { CharacterClassId } from "@/entities/character/model/types";
import { copyText } from "@/shared/lib/copyText";
import { isMobileShareContext } from "@/shared/lib/shareContext";

export type ShareOutcome = "shared" | "copied" | "cancelled" | "failed";

/** Phone: the system share sheet with the text; desktop: the text is copied (the caller shows a toast) */
export async function shareChallengeLink(input: {
  token: string;
  classId: CharacterClassId | null;
  metric: ChallengeMetric;
  skill: string | null;
  durationDays: number;
}): Promise<ShareOutcome> {
  const url = challengeUrl(window.location.origin, input.token);
  const text = challengeShareText(
    input.classId,
    input.metric,
    input.skill,
    input.durationDays,
    url,
  );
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
