import type { BookmarkDetail } from '@fav/shared';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';

/** Everything known about one bookmark. */
export function useBookmark(bookmarkId: string) {
  return useQuery({
    queryKey: queryKeys.bookmark(bookmarkId),
    queryFn: ({ signal }) =>
      apiFetch<BookmarkDetail>(`/v1/bookmarks/${encodeURIComponent(bookmarkId)}`, { signal }),
  });
}
