import { useState } from "react";

import { useAppState } from "@/entities/auth/model/useAppState";
import { useUserToday } from "@/entities/profile/model/useProfile";

import { isReviewSeen, markReviewSeen, useWeekReview } from "../model/useWeekReview";
import { hasWeekData, previousWeekStart } from "../model/weekReviewTypes";
import { WeekReviewCard } from "./WeekReviewCard";

/**
 * «Твоя неделя» on the first app open of a new user week (Monday or later): the previous week's review, when it has
 * any data and was not seen on this device (localStorage by week_start).
 */
export function WeekReviewGate() {
  const { session } = useAppState();
  const { today, ready } = useUserToday(session?.user?.id);
  const weekStart = ready ? previousWeekStart(today) : null;
  const [closed, setClosed] = useState<string | null>(null);
  const seen = weekStart ? isReviewSeen(weekStart) || closed === weekStart : true;
  const review = useWeekReview(seen ? null : weekStart);

  if (seen || !weekStart || !review.data || !hasWeekData(review.data)) return null;

  return (
    <WeekReviewCard
      review={review.data}
      variant="overlay"
      onContinue={() => {
        markReviewSeen(weekStart);
        setClosed(weekStart);
      }}
    />
  );
}
