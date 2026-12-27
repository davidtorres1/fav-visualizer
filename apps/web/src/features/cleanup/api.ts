import type {
  ApproveCleanupResponse,
  BookmarkDetail,
  CheckLinksResponse,
  CleanupPage,
  CleanupReason,
  DismissCleanupResponse,
} from '@fav/shared';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';
import { useShowToast } from '../../components/Toasts.tsx';
import { describeBookmarks, useRestoreBookmarks } from '../bookmark/use-trash-actions.ts';

/** The most that the API takes. */
const MAX_IDS_PER_REQUEST = 500;

/** The bookmarks that wait for a review, all or those with one reason. */
export function useCleanupQueue(reason: CleanupReason | null) {
  return useInfiniteQuery({
    queryKey: queryKeys.cleanupQueue(reason),
    queryFn: ({ pageParam, signal }) =>
      apiFetch<CleanupPage>('/v1/cleanup', {
        query: { reason: reason ?? undefined, cursor: pageParam ?? undefined },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
  });
}

interface ReviewOptions {
  onReviewed: (bookmarkIds: string[]) => void;
}

/** Moves bookmarks to the trash after a review. */
export function useApproveCleanup({ onReviewed }: ReviewOptions) {
  const queryClient = useQueryClient();

  const showToast = useShowToast();

  const { mutate: restoreBookmarks } = useRestoreBookmarks();

  return useMutation({
    mutationFn: (bookmarkIds: string[]) =>
      sendInBatches(bookmarkIds, async (ids) => {
        const { trashed } = await apiFetch<ApproveCleanupResponse>('/v1/cleanup/approve', {
          method: 'POST',
          body: { ids },
        });

        return trashed;
      }),
    onSuccess: (trashedCount, bookmarkIds) => {
      onReviewed(bookmarkIds);

      hideFromQueue(queryClient, bookmarkIds);

      const keptCount = bookmarkIds.length - trashedCount;

      showToast({
        text:
          keptCount === 0
            ? `${describeBookmarks(trashedCount)} moved to the trash.`
            : `${describeBookmarks(trashedCount)} moved to the trash. ${describeBookmarks(keptCount)} stayed: nothing is wrong with ${keptCount === 1 ? 'it' : 'them'} anymore.`,
        ...(trashedCount > 0 && {
          action: {
            label: 'Undo',
            run: () => {
              restoreBookmarks(bookmarkIds);
            },
          },
        }),
      });
    },
    onError: (approveError, bookmarkIds) => {
      showToast({
        text: `Couldn’t delete ${describeBookmarks(bookmarkIds.length)}. ${approveError.message}`,
        isProblem: true,
      });
    },
    onSettled: () => {
      refreshReviewed(queryClient);
    },
  });
}

/** Takes bookmarks off the queue without deleting them. */
export function useDismissCleanup({ onReviewed }: ReviewOptions) {
  const queryClient = useQueryClient();

  const showToast = useShowToast();

  return useMutation({
    mutationFn: (bookmarkIds: string[]) =>
      sendInBatches(bookmarkIds, async (ids) => {
        const { dismissed } = await apiFetch<DismissCleanupResponse>('/v1/cleanup/dismiss', {
          method: 'POST',
          body: { ids },
        });

        return dismissed;
      }),
    onSuccess: (_dismissedCount, bookmarkIds) => {
      onReviewed(bookmarkIds);

      hideFromQueue(queryClient, bookmarkIds);

      showToast({ text: `${describeBookmarks(bookmarkIds.length)} kept.` });
    },
    onError: (dismissError) => {
      showToast({ text: `Couldn’t take everything off the list. ${dismissError.message}`, isProblem: true });
    },
    onSettled: () => {
      refreshReviewed(queryClient);
    },
  });
}

/** Has the server check a link again. What it finds arrives as a live update. */
export function useCheckLink() {
  const showToast = useShowToast();

  return useMutation({
    mutationFn: (bookmarkId: string) =>
      apiFetch<CheckLinksResponse>('/v1/bookmarks/check', { method: 'POST', body: { ids: [bookmarkId] } }),
    onSuccess: ({ queued }) => {
      showToast(
        queued > 0
          ? { text: 'Checking the link. The result shows up here in a moment.' }
          : { text: 'This link can’t be checked.', isProblem: true },
      );
    },
    onError: (checkError) => {
      showToast({ text: `Couldn’t check the link. ${checkError.message}`, isProblem: true });
    },
  });
}

/** Marks a bookmark for the next cleanup, or takes the mark away. */
export function useMarkLowValue(bookmarkId: string) {
  const queryClient = useQueryClient();

  const showToast = useShowToast();

  return useMutation({
    mutationFn: (lowValue: boolean) =>
      apiFetch<BookmarkDetail>(`/v1/bookmarks/${bookmarkId}`, { method: 'PATCH', body: { lowValue } }),
    onSuccess: async (markedBookmark) => {
      // One that is on its way may still bring the old mark.
      await queryClient.cancelQueries({ queryKey: queryKeys.bookmark(bookmarkId) });

      queryClient.setQueryData(queryKeys.bookmark(bookmarkId), markedBookmark);
    },
    onError: (markError) => {
      showToast({ text: `Couldn’t change the mark. ${markError.message}`, isProblem: true });
    },
    onSettled: () => {
      refreshReviewed(queryClient);
    },
  });
}

/** Returns the sum of what `sendBatch` returns. */
async function sendInBatches(bookmarkIds: string[], sendBatch: (ids: string[]) => Promise<number>): Promise<number> {
  let changedCount = 0;

  for (let batchStart = 0; batchStart < bookmarkIds.length; batchStart += MAX_IDS_PER_REQUEST) {
    changedCount += await sendBatch(bookmarkIds.slice(batchStart, batchStart + MAX_IDS_PER_REQUEST));
  }

  return changedCount;
}

/** Right away, without waiting for the queue to load again. */
function hideFromQueue(queryClient: QueryClient, bookmarkIds: string[]) {
  const hiddenIds = new Set(bookmarkIds);

  queryClient.setQueriesData<InfiniteData<CleanupPage>>(
    { queryKey: queryKeys.cleanup },
    (loadedPages) =>
      loadedPages && {
        ...loadedPages,
        pages: loadedPages.pages.map((cleanupPage) => ({
          ...cleanupPage,
          items: cleanupPage.items.filter(({ bookmark }) => !hiddenIds.has(bookmark.id)),
        })),
      },
  );
}

function refreshReviewed(queryClient: QueryClient) {
  for (const queryKey of [queryKeys.cleanup, queryKeys.bookmarkLists, queryKeys.bookmarks, queryKeys.folders]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}
