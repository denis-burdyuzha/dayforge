import { useQuery } from "@tanstack/react-query";

import { weekReviewRepository } from "../api/weekReviewRepository";

export const weekReviewKeys = {
  review: (weekStart: string) => ["week-review", weekStart] as const,
  list: () => ["week-review", "list"] as const,
};

export function useWeekReview(weekStart: string | null) {
  return useQuery({
    queryKey: weekReviewKeys.review(weekStart ?? "__none__"),
    queryFn: () => weekReviewRepository.getReview(weekStart!),
    enabled: Boolean(weekStart),
    staleTime: 10 * 60_000,
  });
}

export function useWeekReviewList() {
  return useQuery({
    queryKey: weekReviewKeys.list(),
    queryFn: () => weekReviewRepository.getList(),
    staleTime: 10 * 60_000,
  });
}

const SEEN_PREFIX = "df:week-review-seen:";

/** localStorage may be unavailable (private mode) — then the review is shown once per session */
const sessionSeen = new Set<string>();

export function isReviewSeen(weekStart: string): boolean {
  if (sessionSeen.has(weekStart)) return true;
  try {
    return window.localStorage.getItem(SEEN_PREFIX + weekStart) === "1";
  } catch {
    return false;
  }
}

export function markReviewSeen(weekStart: string): void {
  sessionSeen.add(weekStart);
  try {
    window.localStorage.setItem(SEEN_PREFIX + weekStart, "1");
  } catch {
    // private mode: the session set above is enough
  }
}
