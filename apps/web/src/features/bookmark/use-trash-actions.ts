import type { BookmarkPage, BulkDeleteResponse, EmptyTrashResponse } from '@fav/shared';
import { useMutation, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { ApiError } from '../../api/api-error.ts';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';
import { useShowToast } from '../../components/Toasts.tsx';

/** The most that `POST /v1/bookmarks/bulk-delete` takes. */
const MAX_IDS_PER_REQUEST = 500;

const RESTORES_AT_ONCE = 4;

/** Restoring more than this takes long enough to say so. */
const MANY_RESTORES = 50;

interface DeleteOptions {
  /** Also called when only some were, with those. */
  onDeleted?: (bookmarkIds: string[]) => void;
}

/** Moves bookmarks to the trash, and offers to undo it. */
export function useDeleteBookmarks({ onDeleted }: DeleteOptions = {}) {
  const queryClient = useQueryClient();

  const showToast = useShowToast();

  const { mutate: restoreBookmarks } = useRestoreBookmarks();

  return useMutation({
    mutationFn: async (bookmarkIds: string[]) => {
      for (let batchStart = 0; batchStart < bookmarkIds.length; batchStart += MAX_IDS_PER_REQUEST) {
        try {
          await apiFetch<BulkDeleteResponse>('/v1/bookmarks/bulk-delete', {
            method: 'POST',
            body: { ids: bookmarkIds.slice(batchStart, batchStart + MAX_IDS_PER_REQUEST) },
          });
        } catch (deleteError) {
          if (batchStart === 0 || !(deleteError instanceof ApiError)) {
            throw deleteError;
          }

          return { deletedIds: bookmarkIds.slice(0, batchStart), problem: deleteError.message };
        }
      }

      return { deletedIds: bookmarkIds, problem: null };
    },
    onSuccess: ({ deletedIds, problem }, bookmarkIds) => {
      onDeleted?.(deletedIds);

      hideFromLists(queryClient, 'active', deletedIds);

      const deletedText = `${describeBookmarks(deletedIds.length)} moved to the trash`;

      showToast({
        text:
          problem === null
            ? `${deletedText}.`
            : `${deletedText}, but not the other ${bookmarkIds.length - deletedIds.length}. ${problem}`,
        isProblem: problem !== null,
        action: {
          label: 'Undo',
          run: () => {
            restoreBookmarks(deletedIds);
          },
        },
      });
    },
    // Not only beside the button, which may be gone by now.
    onError: (deleteError, bookmarkIds) => {
      showToast({
        text: `Couldn’t delete ${describeBookmarks(bookmarkIds.length)}. ${deleteError.message}`,
        isProblem: true,
      });
    },
    // Also after a failure: the answer may have been lost, and not the request.
    onSettled: (_deletion, _deleteError, bookmarkIds) => {
      refreshBookmarks(queryClient, bookmarkIds);
    },
  });
}

/** Takes bookmarks out of the trash, back to the folders they were in. */
export function useRestoreBookmarks() {
  const queryClient = useQueryClient();

  const showToast = useShowToast();

  return useMutation({
    mutationFn: async (bookmarkIds: string[]) => {
      const waitingIds = [...bookmarkIds];

      const restoreWaiting = async () => {
        for (let bookmarkId = waitingIds.shift(); bookmarkId !== undefined; bookmarkId = waitingIds.shift()) {
          await apiFetch(`/v1/bookmarks/${bookmarkId}/restore`, { method: 'POST' });
        }
      };

      await Promise.all(Array.from({ length: RESTORES_AT_ONCE }, restoreWaiting));
    },
    onMutate: (bookmarkIds) => {
      if (bookmarkIds.length > MANY_RESTORES) {
        showToast({ text: `Restoring ${describeBookmarks(bookmarkIds.length)}…` });
      }
    },
    onSuccess: (_nothing, bookmarkIds) => {
      hideFromLists(queryClient, 'trashed', bookmarkIds);

      showToast({ text: `${describeBookmarks(bookmarkIds.length)} restored.` });
    },
    onError: (restoreError) => {
      showToast({ text: `Couldn’t restore everything. ${restoreError.message}`, isProblem: true });
    },
    onSettled: (_nothing, _restoreError, bookmarkIds) => {
      refreshBookmarks(queryClient, bookmarkIds);
    },
  });
}

/** Deletes everything in the trash for good. */
export function useEmptyTrash() {
  const queryClient = useQueryClient();

  const showToast = useShowToast();

  return useMutation({
    mutationFn: () => apiFetch<EmptyTrashResponse>('/v1/trash', { method: 'DELETE' }),
    onSuccess: ({ deleted }) => {
      showToast({ text: `${describeBookmarks(deleted)} deleted for good.` });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.bookmarkLists });
      void queryClient.invalidateQueries({ queryKey: queryKeys.bookmarks });
    },
  });
}

export function describeBookmarks(bookmarkCount: number): string {
  return bookmarkCount === 1 ? '1 bookmark' : `${bookmarkCount} bookmarks`;
}

/** Right away, without waiting for the lists to load again. */
function hideFromLists(queryClient: QueryClient, shownStatus: 'active' | 'trashed', bookmarkIds: string[]) {
  const hiddenIds = new Set(bookmarkIds);

  queryClient.setQueriesData<InfiniteData<BookmarkPage>>(
    {
      queryKey: queryKeys.bookmarkLists,
      predicate: ({ queryKey }) =>
        ((queryKey[1] as { status?: string } | undefined)?.status === 'trashed') === (shownStatus === 'trashed'),
    },
    (loadedPages) =>
      loadedPages && {
        ...loadedPages,
        pages: loadedPages.pages.map((bookmarkPage) => ({
          ...bookmarkPage,
          items: bookmarkPage.items.filter(({ id }) => !hiddenIds.has(id)),
        })),
      },
  );
}

function refreshBookmarks(queryClient: QueryClient, bookmarkIds: string[]) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.cleanup });
  void queryClient.invalidateQueries({ queryKey: queryKeys.bookmarkLists });
  void queryClient.invalidateQueries({ queryKey: queryKeys.folders });

  for (const bookmarkId of bookmarkIds) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.bookmark(bookmarkId) });
  }
}
