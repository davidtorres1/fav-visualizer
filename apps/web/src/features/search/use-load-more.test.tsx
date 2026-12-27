import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { mswServer } from '../../../test/msw.ts';
import { queryKeys } from '../../api/query-keys.ts';
import { createAppQueryClient } from '../../app-query-client.ts';
import { bookmarkListKey, useBookmarks } from './api.ts';
import type { SearchFilters } from './search-filters.ts';
import { useLoadMore } from './use-load-more.ts';

const ALL_BOOKMARKS: SearchFilters = { q: '', domain: null, sourceId: null, folder: null, tagIds: [], isUntagged: false, status: 'active' };

test('loads one more page after a refresh that started in the same moment, however often it is asked', async () => {
  const requestedCursors: (string | null)[] = [];

  mswServer.use(
    http.get('/v1/bookmarks', async ({ request }) => {
      const cursor = new URL(request.url).searchParams.get('cursor');

      requestedCursors.push(cursor);

      await delay(20);

      return HttpResponse.json({ items: [], nextCursor: String(Number(cursor ?? 0) + 1) });
    }),
  );

  const queryClient = createAppQueryClient({ retryDelay: () => 0 });

  const { result: hookResult } = renderHook(
    () => {
      const bookmarksQuery = useBookmarks(ALL_BOOKMARKS);

      return { bookmarksQuery, loadMore: useLoadMore(bookmarksQuery, bookmarkListKey(ALL_BOOKMARKS)) };
    },
    { wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider> },
  );

  await waitFor(() => {
    expect(hookResult.current.bookmarksQuery.isSuccess).toBe(true);
  });

  act(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.bookmarkLists });

    // Before anything renders again.
    hookResult.current.loadMore();

    hookResult.current.loadMore();
  });

  await waitFor(() => {
    expect(hookResult.current.bookmarksQuery.data?.pages).toHaveLength(2);
  });

  await waitFor(() => {
    expect(hookResult.current.bookmarksQuery.isFetching).toBe(false);
  });

  // The first load, the refresh, and the page asked for.
  expect(requestedCursors).toEqual([null, null, '1']);
});
