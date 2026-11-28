import { useCallback, useState } from "react";

import { mapRelics, type Relic } from "@/entities/character/model/relics";
import type { QuestCompletionResult } from "@/shared/api/supabase/rpcTypes";

export type Reward = { kind: "level"; level: number } | { kind: "relic"; relic: Relic };

/** Rewards of one credit in show order: the new level first, then each relic (lowest tier first) */
export function rewardsOf(
  result: Pick<QuestCompletionResult, "oldLevel" | "newLevel" | "newRelics">,
): Reward[] {
  const out: Reward[] = [];
  if (result.newLevel > result.oldLevel) out.push({ kind: "level", level: result.newLevel });
  for (const relic of mapRelics(result.newRelics ?? [])) out.push({ kind: "relic", relic });
  return out;
}

/**
 * The reward overlays of a page: credits add their rewards to the end, the overlay shows `current` and calls
 * `next` (LevelUp — on tap / after 2.5 s, a relic — on «Дальше»).
 */
export function useRewardQueue() {
  const [queue, setQueue] = useState<Reward[]>([]);
  const push = useCallback((rewards: Reward[]) => {
    if (rewards.length > 0) setQueue((q) => [...q, ...rewards]);
  }, []);
  const next = useCallback(() => setQueue((q) => q.slice(1)), []);
  return { current: queue[0] ?? null, pending: queue.length, push, next };
}
