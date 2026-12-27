import { useCallback, useMemo } from 'react';
import { NavigationType, useLocation, useNavigationType, useSearchParams } from 'react-router';
import { useChangeUrlParams } from '../../lib/use-change-url-params.ts';

/** What the list shows. It lives in the URL, so reload, back and sharing a link keep it. */
export interface SearchFilters {
  q: string;
  domain: string | null;
  sourceId: string | null;
  /** Folder names from the root down, one `folder=` each. */
  folder: string[] | null;
  /** Any of them is enough. */
  tagIds: string[];
  /** Only bookmarks without a tag. */
  isUntagged: boolean;
  status: 'active' | 'trashed';
}

/** Everything but the text, which the search box sets. */
export type FilterChange = Partial<Omit<SearchFilters, 'q'>>;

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
          setOrDelete(urlParams, 'q', searchText.trim() ? [searchText] : []);
        },
        { replace: true, state: FROM_SEARCH_BOX },
      );
    },
    [changeUrlParams],
  );

  const changeFilters = useCallback(
    (filterChange: FilterChange) => {
      changeUrlParams((urlParams) => {
        const newFilters = { ...readFilters(urlParams), ...filterChange };

        setOrDelete(urlParams, 'domain', newFilters.domain === null ? [] : [newFilters.domain]);
        setOrDelete(urlParams, 'sourceId', newFilters.sourceId === null ? [] : [newFilters.sourceId]);
        setOrDelete(urlParams, 'folder', newFilters.folder ?? []);
        setOrDelete(urlParams, 'tag', newFilters.tagIds);
        setOrDelete(urlParams, 'flag', newFilters.isUntagged ? ['untagged'] : []);
        setOrDelete(urlParams, 'status', newFilters.status === 'active' ? [] : [newFilters.status]);
      });
    },
    [changeUrlParams],
  );

  return { searchFilters, locationKey, isFromSearchBox, setSearchText, changeFilters };
}

function readFilters(searchParams: URLSearchParams): SearchFilters {
  const folder = searchParams.getAll('folder');

  return {
    q: searchParams.get('q') ?? '',
    domain: searchParams.get('domain') || null,
    sourceId: searchParams.get('sourceId')?.toLowerCase() || null,
    folder: folder.length > 0 ? folder : null,
    tagIds: [...new Set(searchParams.getAll('tag').map((tagId) => tagId.toLowerCase()))].filter(Boolean),
    isUntagged: searchParams.get('flag') === 'untagged',
    status: searchParams.get('status') === 'trashed' ? 'trashed' : 'active',
  };
}

function setOrDelete(searchParams: URLSearchParams, paramName: string, paramValues: string[]) {
  searchParams.delete(paramName);

  for (const paramValue of paramValues) {
    searchParams.append(paramName, paramValue);
  }
}
