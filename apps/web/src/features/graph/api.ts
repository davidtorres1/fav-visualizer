import type { BookmarkPage, GraphResponse } from '@fav/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';

export function useGraph() {
  return useQuery({
    queryKey: queryKeys.graph,
    queryFn: ({ signal }) => apiFetch<GraphResponse>('/v1/graph', { signal }),
    // The map would move under the pointer, just because a page was opened from it.
    refetchOnWindowFocus: false,
  });
}

/** Among the other lists of bookmarks, so that it changes with them. */
export const clusterKey = (tagId: string) => queryKeys.bookmarkList({ cluster: tagId });

export function useClusterBookmarks(tagId: string) {
  return useInfiniteQuery({
    queryKey: clusterKey(tagId),
    queryFn: ({ pageParam, signal }) =>
      apiFetch<BookmarkPage>(`/v1/graph/clusters/${encodeURIComponent(tagId)}`, {
        query: { cursor: pageParam ?? undefined },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    refetchOnWindowFocus: ({ state }) => (state.data?.pages.length ?? 0) <= 1,
  });
}
