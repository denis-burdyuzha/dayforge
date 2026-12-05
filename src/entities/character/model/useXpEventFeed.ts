import { useInfiniteQuery } from "@tanstack/react-query";

import { characterRepository } from "../api/characterRepository";
import type { XpEvent } from "./characterTypes";

export const XP_FEED_PAGE_SIZE = 30;

/**
 * The event feed (XP transactions, newest first), 30 per page. Under ["character", characterId, "xp-events"]: the
 * plan / report pages already invalidate that prefix after a quest or a report.
 */
export function useXpEventFeed(characterId: string | undefined) {
  const query = useInfiniteQuery<XpEvent[], Error, XpEvent[][], readonly unknown[], number>({
    queryKey: ["character", characterId ?? "__none__", "xp-events", "feed"],
    queryFn: ({ pageParam }) =>
      characterRepository.getXpEventsPage(characterId!, pageParam, XP_FEED_PAGE_SIZE),
    initialPageParam: 0,
    getNextPageParam: (last, all) =>
      last.length === XP_FEED_PAGE_SIZE ? all.length * XP_FEED_PAGE_SIZE : undefined,
    select: (data) => data.pages,
    enabled: Boolean(characterId),
    staleTime: 30_000,
  });
  return {
    events: (query.data ?? []).flat(),
    isLoading: query.isLoading,
    isError: query.isError,
    hasMore: Boolean(query.hasNextPage),
    isLoadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
    refetch: () => void query.refetch(),
  };
}
