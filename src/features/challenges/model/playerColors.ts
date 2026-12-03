import type { ChallengePlayer } from "@/entities/challenge";
import { ATTRIBUTE_COLORS, getAspect } from "@/entities/character/model/aspect";

/** The aspect colour of a player, or a neutral one */
export function playerColor(player: ChallengePlayer | null, fallback = "#94a3b8"): string {
  if (!player) return fallback;
  const aspect = getAspect(player.attributes);
  return aspect ? ATTRIBUTE_COLORS[aspect] : fallback;
}

/** Distinct colours of the alliance members (their aspect, else a palette colour) */
const MEMBER_PALETTE = ["#a78bfa", "#38bdf8", "#f472b6", "#facc15", "#22c55e"];

export function memberColors(members: ChallengePlayer[]): string[] {
  const used = new Set<string>();
  return members.map((m, i) => {
    const aspect = getAspect(m.attributes);
    let color = aspect ? ATTRIBUTE_COLORS[aspect] : MEMBER_PALETTE[i % MEMBER_PALETTE.length]!;
    if (used.has(color)) color = MEMBER_PALETTE.find((c) => !used.has(c)) ?? color;
    used.add(color);
    return color;
  });
}
