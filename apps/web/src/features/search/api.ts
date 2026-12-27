import type { BookmarkPage, FolderTrees } from '@fav/shared';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';
import type { SearchFilters } from './search-filters.ts';

export function useBookmarks({ q }: SearchFilters) {
  const listQuery = { q: q.trim() || undefined };

  return useInfiniteQuery({
    queryKey: queryKeys.bookmarkList(listQuery),
    queryFn: ({ pageParam, signal }) =>
      apiFetch<BookmarkPage>('/v1/bookmarks', { query: { ...listQuery, cursor: pageParam ?? undefined }, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    // The old results stay until the new ones arrive, instead of a flash of nothing.
    placeholderData: keepPreviousData,
    // Bookmarks open in a new tab, and coming back would load every page again.
    refetchOnWindowFocus: ({ state }) => (state.data?.pages.length ?? 0) <= 1,
  });
}

/** The connected browsers and their folders. */
export function useFolderTrees() {
  return useQuery({
    queryKey: queryKeys.folders,
    queryFn: ({ signal }) => apiFetch<FolderTrees>('/v1/folders', { signal }),
  });
}
