import type { BookmarkDetail, BookmarkPage, CreateBookmarkRequest } from '@fav/shared';
import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';
import { useShowToast } from '../../components/Toasts.tsx';

/** Whether the form that uses this is still there, which then shows the problem itself. */
function useIsFormOpen() {
  const isFormOpenRef = useRef(false);

  useEffect(() => {
    isFormOpenRef.current = true;

    return () => {
      isFormOpenRef.current = false;
    };
  }, []);

  return isFormOpenRef;
}

/** Adds a bookmark, also to every connected browser. */
export function useAddBookmark() {
  const queryClient = useQueryClient();

  const showToast = useShowToast();

  const isFormOpenRef = useIsFormOpen();

  return useMutation({
    mutationFn: (createRequest: CreateBookmarkRequest) =>
      apiFetch<BookmarkDetail>('/v1/bookmarks', { method: 'POST', body: createRequest }),
    onSuccess: (addedBookmark) => {
      queryClient.setQueryData(queryKeys.bookmark(addedBookmark.id), addedBookmark);

      showToast({ text: 'Bookmark added.' });

      void queryClient.invalidateQueries({ queryKey: queryKeys.bookmarkLists });
    },
    onError: (addError) => {
      if (!isFormOpenRef.current) {
        showToast({ text: `Couldn’t add the bookmark. ${addError.message}`, isProblem: true });
      }
    },
  });
}

/** Changes the title, also in every browser that has the bookmark. */
export function useEditTitle(bookmarkId: string) {
  const queryClient = useQueryClient();

  const showToast = useShowToast();

  const isFormOpenRef = useIsFormOpen();

  return useMutation({
    mutationFn: (title: string) =>
      apiFetch<BookmarkDetail>(`/v1/bookmarks/${bookmarkId}`, { method: 'PATCH', body: { title } }),
    onSuccess: async (editedBookmark) => {
      // One that is on its way may still bring the old title.
      await queryClient.cancelQueries({ queryKey: queryKeys.bookmark(bookmarkId) });

      queryClient.setQueryData(queryKeys.bookmark(bookmarkId), editedBookmark);

      // Right away, without waiting for the lists to load again.
      queryClient.setQueriesData<InfiniteData<BookmarkPage>>(
        { queryKey: queryKeys.bookmarkLists },
        (loadedPages) =>
          loadedPages && {
            ...loadedPages,
            pages: loadedPages.pages.map((bookmarkPage) => ({
              ...bookmarkPage,
              items: bookmarkPage.items.map((bookmark) =>
                bookmark.id === bookmarkId ? { ...bookmark, title: editedBookmark.title } : bookmark,
              ),
            })),
          },
      );

      // This one too: a browser may have changed the title again before the answer came.
      void queryClient.invalidateQueries({ queryKey: queryKeys.bookmark(bookmarkId) });

      void queryClient.invalidateQueries({ queryKey: queryKeys.bookmarkLists });
    },
    onError: (editError) => {
      if (!isFormOpenRef.current) {
        showToast({ text: `Couldn’t change the title. ${editError.message}`, isProblem: true });
      }
    },
  });
}
