import type { Source, SourceList } from '@fav/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';

/** The accounts on sites that bookmarks are read from. Browsers have their own list, with more about each. */
export function useAccountSources() {
  return useQuery({
    queryKey: queryKeys.sources,
    queryFn: ({ signal }) => apiFetch<SourceList>('/v1/sources', { signal }),
    select: selectAccountSources,
  });
}

const selectAccountSources = (sourceList: SourceList): Source[] =>
  sourceList.items.filter(({ kind }) => kind !== 'browser');

export function useRemoveSource(sourceId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => apiFetch(`/v1/sources/${sourceId}`, { method: 'DELETE' }),
    onSuccess: () => {
      // Shows it right away, even if loading the list again fails.
      queryClient.setQueryData<SourceList>(
        queryKeys.sources,
        (sourceList) => sourceList && { items: sourceList.items.filter(({ id }) => id !== sourceId) },
      );

      for (const queryKey of [queryKeys.sources, queryKeys.bookmarkLists, queryKeys.bookmarks]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
}
