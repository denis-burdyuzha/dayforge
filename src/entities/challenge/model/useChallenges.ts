import { useQuery } from "@tanstack/react-query";

import { challengeRepository } from "../api/challengeRepository";
import { attentionCount } from "./challengeView";

/** Everything under ["challenges"]: one invalidation refreshes challenges, alliances and seals */
export const challengeKeys = {
  all: ["challenges"] as const,
  my: () => ["challenges", "my"] as const,
  alliances: () => ["challenges", "alliances"] as const,
  seals: () => ["challenges", "seals"] as const,
  invite: (token: string) => ["challenges", "invite", token] as const,
};

export function useMyChallenges(enabled = true) {
  return useQuery({
    queryKey: challengeKeys.my(),
    queryFn: () => challengeRepository.getMyChallenges(),
    enabled,
    staleTime: 60_000,
  });
}

export function useMyAlliances(enabled = true) {
  return useQuery({
    queryKey: challengeKeys.alliances(),
    queryFn: () => challengeRepository.getMyAlliances(),
    enabled,
    staleTime: 60_000,
  });
}

export function useMySeals(enabled = true) {
  return useQuery({
    queryKey: challengeKeys.seals(),
    queryFn: () => challengeRepository.getMySeals(),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** Incoming challenges, alliance invitations and unseen results (the dot on the «Лига» tab) */
export function useChallengeAttention(enabled = true): number {
  const challenges = useMyChallenges(enabled);
  const alliances = useMyAlliances(enabled);
  return attentionCount(challenges.data ?? [], alliances.data ?? []);
}
