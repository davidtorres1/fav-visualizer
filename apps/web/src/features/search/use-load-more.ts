import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { bookmarkListKey, type useBookmarks } from './api.ts';
import type { SearchFilters } from './search-filters.ts';

/**
 * Loads the next page, once the list isn't being refreshed: it would stop the
 * refresh, and the pages that are here already would stay outdated.
 */
export function useLoadMore(
  { fetchNextPage }: ReturnType<typeof useBookmarks>,
  searchFilters: SearchFilters,
): () => void {
  const queryClient = useQueryClient();

  return useCallback(() => {
    const loadMore = async () => {
      // Not `isFetching` of the last render, which may miss a refresh that has just started.
      const listState = queryClient.getQueryState(bookmarkListKey(searchFilters));

      const isRefreshing = listState?.fetchStatus !== 'idle' && !isLoadingNextPage(listState?.fetchMeta);

      // During a refresh, this only waits for it.
      const { hasNextPage, isError } = await fetchNextPage({ cancelRefetch: false });

      if (isRefreshing && hasNextPage && !isError) {
        await loadMore();
      }
    };

    void loadMore();
  }, [queryClient, searchFilters, fetchNextPage]);
}

function isLoadingNextPage(fetchMeta: { fetchMore?: { direction: string } } | null | undefined): boolean {
  return fetchMeta?.fetchMore?.direction === 'forward';
}
