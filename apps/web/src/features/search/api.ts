import type { BookmarkPage, FolderTrees } from '@fav/shared';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';
import type { SearchFilters } from './search-filters.ts';

/** The filters as the API takes them. */
function toListQuery({ q, domain, sourceId, folder, tagIds, isUntagged, status }: SearchFilters) {
  return {
    q: q.trim() || undefined,
    domain: domain ?? undefined,
    sourceId: sourceId ?? undefined,
    folder: folder ?? undefined,
    tag: tagIds.length > 0 ? tagIds : undefined,
    flag: isUntagged ? 'untagged' : undefined,
    status: status === 'active' ? undefined : status,
  };
}

export const bookmarkListKey = (searchFilters: SearchFilters) => queryKeys.bookmarkList(toListQuery(searchFilters));

export function useBookmarks(searchFilters: SearchFilters) {
  const listQuery = toListQuery(searchFilters);

  return useInfiniteQuery({
    queryKey: bookmarkListKey(searchFilters),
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
