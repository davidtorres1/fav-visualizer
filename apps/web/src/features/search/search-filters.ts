import { useCallback, useMemo } from 'react';
import { NavigationType, useLocation, useNavigationType, useSearchParams } from 'react-router';
import { useChangeUrlParams } from '../../lib/use-change-url-params.ts';

/** What the list shows. It lives in the URL, so reload, back and sharing a link keep it. */
export interface SearchFilters {
  q: string;
}

const FROM_SEARCH_BOX = { isFromSearchBox: true };

export function useSearchFilters() {
  const [searchParams] = useSearchParams();

  const { key: locationKey, state: locationState } = useLocation() as {
    key: string;
    state: Partial<typeof FROM_SEARCH_BOX> | null;
  };

  // Going back to such an entry isn't typing.
  const isFromSearchBox = useNavigationType() !== NavigationType.Pop && locationState?.isFromSearchBox === true;

  const changeUrlParams = useChangeUrlParams();

  const searchFilters = useMemo(() => readFilters(searchParams), [searchParams]);

  /** Typing replaces the history entry, so that Back doesn't undo it letter by letter. */
  const setSearchText = useCallback(
    (searchText: string) => {
      changeUrlParams(
        (urlParams) => {
          if (searchText.trim()) {
            urlParams.set('q', searchText);
          } else {
            urlParams.delete('q');
          }
        },
        { replace: true, state: FROM_SEARCH_BOX },
      );
    },
    [changeUrlParams],
  );

  return { searchFilters, locationKey, isFromSearchBox, setSearchText };
}

function readFilters(searchParams: URLSearchParams): SearchFilters {
  return { q: searchParams.get('q') ?? '' };
}
