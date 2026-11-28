import { useQuery } from "@tanstack/react-query";

import { characterRepository } from "../api/characterRepository";
import type { SkillRelicProgress } from "./relics";

/** Under ["character", userId] — refreshed by every character invalidation after a credit */
export const relicsQueryKey = (userId: string) => ["character", userId, "relics"] as const;

export function useMyRelics(userId: string | undefined) {
  return useQuery<SkillRelicProgress[]>({
    queryKey: userId ? relicsQueryKey(userId) : ["character", "__none__", "relics"],
    queryFn: () => characterRepository.getMyRelics(),
    enabled: Boolean(userId),
    staleTime: 60_000,
  });
}
