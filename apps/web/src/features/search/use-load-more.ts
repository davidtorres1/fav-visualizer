import { hashKey, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useCallback } from 'react';

interface PagedQuery {
  fetchNextPage: (fetchOptions: { cancelRefetch: boolean }) => Promise<{ hasNextPage: boolean; isError: boolean }>;
}

/**
 * Loads the next page, once the list isn't being refreshed: it would stop the
 * refresh, and the pages that are here already would stay outdated.
 */
export function useLoadMore({ fetchNextPage }: PagedQuery, queryKey: QueryKey): () => void {
  const queryClient = useQueryClient();

  // As text, which stays the same when the key is built again.
  const queryHash = hashKey(queryKey);

  return useCallback(() => {
    const loadMore = async () => {
      // Not `isFetching` of the last render, which may miss a refresh that has just started.
      const listState = queryClient.getQueryCache().get(queryHash)?.state;

      const isRefreshing = listState?.fetchStatus !== 'idle' && !isLoadingNextPage(listState?.fetchMeta);

      // During a refresh, this only waits for it.
      const { hasNextPage, isError } = await fetchNextPage({ cancelRefetch: false });

      if (isRefreshing && hasNextPage && !isError) {
        await loadMore();
      }
    };

    void loadMore();
  }, [queryClient, queryHash, fetchNextPage]);
}

function isLoadingNextPage(fetchMeta: { fetchMore?: { direction: string } } | null | undefined): boolean {
  return fetchMeta?.fetchMore?.direction === 'forward';
}
