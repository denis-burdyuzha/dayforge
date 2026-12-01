import { useLeagueResult } from "@/entities/league";
import { LeagueResultGate } from "@/features/league/ui/LeagueResultGate";

/**
 * Full-screen screens of a new week, one at a time: the league result first (until «Продолжить»), then the weekly
 * review.
 */
export function WeeklyGates() {
  const league = useLeagueResult();
  if (league.data) return <LeagueResultGate result={league.data} />;
  return null;
}
