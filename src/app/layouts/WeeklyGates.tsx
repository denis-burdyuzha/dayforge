import { useLeagueResult } from "@/entities/league";
import { useUnseenChallengeResult } from "@/features/challenges/model/useUnseenChallengeResult";
import { ChallengeResultGate } from "@/features/challenges/ui/ChallengeResultGate";
import { LeagueResultGate } from "@/features/league/ui/LeagueResultGate";
import { WeekReviewGate } from "@/features/weekly-review/ui/WeekReviewGate";

/**
 * Full-screen screens, one at a time: the league result first (until «Продолжить»), then the results of challenges and
 * alliances (one by one), then the weekly review.
 */
export function WeeklyGates() {
  const league = useLeagueResult();
  const challenge = useUnseenChallengeResult();
  if (league.isLoading) return null;
  if (league.data) return <LeagueResultGate result={league.data} />;
  if (challenge.isLoading) return null;
  if (challenge.item) return <ChallengeResultGate item={challenge.item} />;
  return <WeekReviewGate />;
}
