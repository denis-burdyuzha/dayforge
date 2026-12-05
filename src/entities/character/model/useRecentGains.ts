import { useQuery } from "@tanstack/react-query";

import { characterRepository } from "../api/characterRepository";
import { EMPTY_GAINS, type RecentGains } from "./gainsTypes";

/** Under ["character", userId] — refreshed together with the character after a quest / a report */
export const recentGainsKey = (userId: string) => ["character", userId, "gains"] as const;

export function useRecentGains(userId: string | undefined): RecentGains {
  const { data } = useQuery<RecentGains>({
    queryKey: userId ? recentGainsKey(userId) : ["character", "__none__", "gains"],
    queryFn: () => characterRepository.getRecentGains(),
    enabled: Boolean(userId),
    staleTime: 60_000,
  });
  return data ?? EMPTY_GAINS;
}
