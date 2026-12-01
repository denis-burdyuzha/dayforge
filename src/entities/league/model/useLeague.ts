import { useQuery } from "@tanstack/react-query";

import { leagueRepository } from "../api/leagueRepository";

export const leagueKeys = {
  all: ["league"] as const,
  my: () => ["league", "my"] as const,
  result: () => ["league", "result"] as const,
  awards: () => ["league", "awards"] as const,
};

export function useMyLeague(enabled = true) {
  return useQuery({
    queryKey: leagueKeys.my(),
    queryFn: () => leagueRepository.getMyLeague(),
    enabled,
    staleTime: 60_000,
  });
}

export function useLeagueResult(enabled = true) {
  return useQuery({
    queryKey: leagueKeys.result(),
    queryFn: () => leagueRepository.getMyLeagueResult(),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useMyAwards(enabled = true) {
  return useQuery({
    queryKey: leagueKeys.awards(),
    queryFn: () => leagueRepository.getMyAwards(),
    enabled,
    staleTime: 5 * 60_000,
  });
}
