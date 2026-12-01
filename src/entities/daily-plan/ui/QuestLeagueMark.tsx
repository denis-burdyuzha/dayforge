import { Trophy } from "lucide-react";

import type { Quest } from "../model/dailyPlanTypes";
import {
  LEAGUE_HINTS,
  type LeagueEligibilityProfile,
  type QuestLeagueStatus,
  questLeagueStatus,
} from "../model/leagueEligibility";
import styles from "./QuestLeagueMark.module.scss";

/** A small trophy: gold — the quest counts for the league plan points, grey — it doesn't (the hint says why) */
export function QuestLeagueMark({
  quest,
  date,
  profile,
  size = 12,
}: {
  quest: Pick<Quest, "startTime" | "scheduledAt" | "durationMinutes" | "hours">;
  /** "YYYY-MM-DD" — the date of the quest's plan */
  date: string;
  profile: LeagueEligibilityProfile;
  size?: number;
}) {
  return <LeagueStatusIcon status={questLeagueStatus(quest, date, profile)} size={size} />;
}

/** The trophy of a known status (gold / grey) with the hint as its label */
export function LeagueStatusIcon({
  status,
  size = 12,
}: {
  status: QuestLeagueStatus;
  size?: number;
}) {
  const hint = LEAGUE_HINTS[status];
  return (
    <span
      className={status === "counts" ? styles.on : styles.off}
      title={hint}
      aria-label={hint}
      role="img"
      data-testid="quest-league-mark"
      data-status={status}
    >
      <Trophy size={size} aria-hidden="true" />
    </span>
  );
}
