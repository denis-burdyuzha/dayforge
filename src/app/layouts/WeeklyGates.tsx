import { useLeagueResult } from "@/entities/league";
import { LeagueResultGate } from "@/features/league/ui/LeagueResultGate";
import { WeekReviewGate } from "@/features/weekly-review/ui/WeekReviewGate";

/**
 * Full-screen screens of a new week, one at a time: the league result first (until «Продолжить»), then the weekly
 * review.
 */
export function WeeklyGates() {
  const league = useLeagueResult();
  if (league.isLoading) return null;
  if (league.data) return <LeagueResultGate result={league.data} />;
  return <WeekReviewGate />;
}
