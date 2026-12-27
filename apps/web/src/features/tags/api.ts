import type { BookmarkDetail, BookmarkPage, RetagResponse, Tag, TaggingStatus, TagList } from '@fav/shared';
import { useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';
import { useShowToast } from '../../components/Toasts.tsx';
import { useIsFormOpen } from '../../lib/use-is-form-open.ts';
import { describeBookmarks } from '../bookmark/use-trash-actions.ts';

/** The most that `POST /v1/bookmarks/retag` takes. */
const MAX_IDS_PER_REQUEST = 500;

/** The server says when there's progress. This is to notice when there's none anymore. */
const STALLED_CHECK_MS = 60_000;

/** The whole vocabulary, the blocked ones too. */
export function useTags() {
  return useQuery({
    queryKey: queryKeys.tags,
    queryFn: ({ signal }) => apiFetch<TagList>('/v1/tags', { signal }),
    select: ({ items }) => items,
  });
}

export function useTaggingStatus() {
  return useQuery({
    queryKey: queryKeys.taggingStatus,
    queryFn: ({ signal }) => apiFetch<TaggingStatus>('/v1/tagging/status', { signal }),
    refetchInterval: ({ state }) => (state.data?.running ? STALLED_CHECK_MS : false),
  });
}

/** Has the AI choose tags again. The user's own stay. */
export function useRetagBookmarks() {
  const queryClient = useQueryClient();

  const showToast = useShowToast();

  return useMutation({
    mutationFn: async (bookmarkIds: string[]) => {
      let queuedCount = 0;

      for (let batchStart = 0; batchStart < bookmarkIds.length; batchStart += MAX_IDS_PER_REQUEST) {
        const { queued } = await apiFetch<RetagResponse>('/v1/bookmarks/retag', {
          method: 'POST',
          body: { ids: bookmarkIds.slice(batchStart, batchStart + MAX_IDS_PER_REQUEST) },
        });

        queuedCount += queued;
      }

      return queuedCount;
    },
    onSuccess: (queuedCount) => {
      showToast({ text: `The AI will choose new tags for ${describeBookmarks(queuedCount)}.` });
    },
    onError: (retagError) => {
      showToast({ text: `Couldn’t re-tag everything. ${retagError.message}`, isProblem: true });
    },
    onSettled: () => {
      refreshTags(queryClient);

      void queryClient.invalidateQueries({ queryKey: queryKeys.taggingStatus });
    },
  });
}

/** Tags are named on every bookmark that has them. */
function refreshTags(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.tags });
  void queryClient.invalidateQueries({ queryKey: queryKeys.bookmarkLists });
  void queryClient.invalidateQueries({ queryKey: queryKeys.bookmarks });
}

/** For a change to the vocabulary. A form shows its own problems, as long as it's open. */
function useTagMutation<Variables, Answer>(
  sendChange: (variables: Variables) => Promise<Answer>,
  { describe, failure }: { describe: (answer: Answer, variables: Variables) => string; failure: string },
) {
  const queryClient = useQueryClient();

  const showToast = useShowToast();

  const isFormOpenRef = useIsFormOpen();

  return useMutation({
    mutationFn: sendChange,
    onSuccess: (answer, variables) => {
      showToast({ text: describe(answer, variables) });
    },
    onError: (changeError) => {
      if (!isFormOpenRef.current) {
        showToast({ text: `${failure} ${changeError.message}`, isProblem: true });
      }
    },
    // Also after a failure: the tag may be gone already.
    onSettled: () => {
      refreshTags(queryClient);
    },
  });
}

export function useRenameTag(tag: Tag) {
  return useTagMutation(
    (name: string) => apiFetch<Tag>(`/v1/tags/${tag.id}`, { method: 'PATCH', body: { name } }),
    { describe: ({ name }) => `“${tag.name}” is now “${name}”.`, failure: `Couldn’t rename “${tag.name}”.` },
  );
}

export function useMergeTag(tag: Tag) {
  return useTagMutation(
    (intoTagId: string) => apiFetch<Tag>(`/v1/tags/${tag.id}/merge`, { method: 'POST', body: { intoTagId } }),
    { describe: ({ name }) => `“${tag.name}” is now part of “${name}”.`, failure: `Couldn’t merge “${tag.name}”.` },
  );
}

export function useDeleteTag(tag: Tag) {
  return useTagMutation(
    ({ isBlocking }: { isBlocking: boolean }) =>
      apiFetch(`/v1/tags/${tag.id}`, { method: 'DELETE', query: { block: String(isBlocking) } }),
    {
      describe: (_nothing, { isBlocking }) => `“${tag.name}” deleted${isBlocking ? ' and blocked' : ''}.`,
      failure: `Couldn’t delete “${tag.name}”.`,
    },
  );
}

/** A blocked tag is only kept to be avoided, so deleting it allows its name again. */
export function useAllowTag(tag: Tag) {
  return useTagMutation(
    () => apiFetch(`/v1/tags/${tag.id}`, { method: 'DELETE', query: { block: 'false' } }),
    { describe: () => `“${tag.name}” can be used again.`, failure: `Couldn’t allow “${tag.name}”.` },
  );
}

/** Replaces the tags of a bookmark. */
export function useSetTags(bookmarkId: string) {
  const queryClient = useQueryClient();

  const showToast = useShowToast();

  const isFormOpenRef = useIsFormOpen();

  return useMutation({
    mutationFn: (tagNames: string[]) =>
      apiFetch<BookmarkDetail>(`/v1/bookmarks/${bookmarkId}/tags`, { method: 'PUT', body: { tags: tagNames } }),
    onSuccess: async (changedBookmark) => {
      // One that is on its way may still bring the old tags.
      await queryClient.cancelQueries({ queryKey: queryKeys.bookmark(bookmarkId) });

      queryClient.setQueryData(queryKeys.bookmark(bookmarkId), changedBookmark);

      // Right away, without waiting for the lists to load again.
      queryClient.setQueriesData<InfiniteData<BookmarkPage>>(
        { queryKey: queryKeys.bookmarkLists },
        (loadedPages) =>
          loadedPages && {
            ...loadedPages,
            pages: loadedPages.pages.map((bookmarkPage) => ({
              ...bookmarkPage,
              items: bookmarkPage.items.map((bookmark) =>
                bookmark.id === bookmarkId ? { ...bookmark, tags: changedBookmark.tags } : bookmark,
              ),
            })),
          },
      );
    },
    onError: (changeError) => {
      if (!isFormOpenRef.current) {
        showToast({ text: `Couldn’t change the tags. ${changeError.message}`, isProblem: true });
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tags });
      void queryClient.invalidateQueries({ queryKey: queryKeys.bookmarkLists });
      void queryClient.invalidateQueries({ queryKey: queryKeys.bookmark(bookmarkId) });
    },
  });
}
