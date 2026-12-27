import '../../styles/search.css';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router';
import { useBookmarks, useFolderTrees } from './api.ts';
import { BookmarkList } from './BookmarkList.tsx';
import { LoadMoreButton } from './LoadMoreButton.tsx';
import { SearchBox } from './SearchBox.tsx';
import { useSearchFilters } from './search-filters.ts';

/** The main screen: finding a bookmark fast. */
export function SearchPage() {
  const { searchFilters, locationKey, isFromSearchBox, setSearchText } = useSearchFilters();

  const bookmarksQuery = useBookmarks(searchFilters);

  const { data: folderTrees } = useFolderTrees();

  const { data, error, hasNextPage, isFetchingNextPage, isPlaceholderData, fetchNextPage, refetch } = bookmarksQuery;

  const bookmarks = useMemo(() => data?.pages.flatMap((bookmarkPage) => bookmarkPage.items), [data]);

  const sourceNames = useMemo(
    () => folderTrees && new Map(folderTrees.sources.map(({ sourceId, name }) => [sourceId, name])),
    [folderTrees],
  );

  const pageRef = useRef<HTMLElement>(null);

  const listRef = useRef<HTMLUListElement>(null);

  const loadMore = useCallback(() => void fetchNextPage(), [fetchNextPage]);

  const findSearchInput = () => pageRef.current?.querySelector<HTMLElement>('input[type="search"]');

  /** The search whose results get the focus once they're here. */
  const awaitedSearchRef = useRef<string | null>(null);

  const focusAwaitedResults = () => {
    if (awaitedSearchRef.current !== searchFilters.q || !bookmarks || isPlaceholderData) {
      return;
    }

    awaitedSearchRef.current = null;

    // Unless the user went somewhere else meanwhile.
    if (document.activeElement === findSearchInput()) {
      listRef.current?.querySelector<HTMLElement>('.bookmark-title')?.focus();
    }
  };

  useEffect(focusAwaitedResults);

  const search = useCallback(
    (searchText: string) => {
      awaitedSearchRef.current = null;

      setSearchText(searchText);

      scrollToTop();
    },
    [setSearchText],
  );

  const searchText = searchFilters.q.trim();

  // An empty list from the previous search says nothing about this one.
  const isLoading = error === null && (!bookmarks || (isPlaceholderData && bookmarks.length === 0));

  return (
    <section ref={pageRef} className="search-page">
      <h1 className="visually-hidden">Search</h1>
      <div className="search-main">
        <SearchBox
          searchText={searchFilters.q}
          locationKey={locationKey}
          isFromSearchBox={isFromSearchBox}
          onType={() => {
            // The focus must not leave in the middle of a word.
            awaitedSearchRef.current = null;
          }}
          onSearch={search}
          onMoveToResults={(awaitedSearch) => {
            awaitedSearchRef.current = awaitedSearch;

            focusAwaitedResults();
          }}
        />
        <p role="status" className={isLoading ? 'appears-late' : 'visually-hidden'}>
          {isLoading
            ? 'Loading your bookmarks…'
            : // Empty in between, so that the same count again is also read aloud.
              bookmarks && !isPlaceholderData && describeCount(bookmarks.length, hasNextPage)}
        </p>
        {error && !(bookmarks && hasNextPage) && (
          <div role="alert" className="search-problem">
            <p className="field-error">Couldn’t load your bookmarks. {error.message}</p>
            <button type="button" className="button button-quiet" onClick={() => void refetch()}>
              Try again
            </button>
          </div>
        )}
        {bookmarks?.length === 0 && !isPlaceholderData && <EmptyList searchText={searchText} />}
        {bookmarks && bookmarks.length > 0 && (
          <div className={isPlaceholderData ? 'is-outdated' : undefined}>
            <BookmarkList
              listRef={listRef}
              bookmarks={bookmarks}
              sourceNames={sourceNames}
              onLeaveTop={() => findSearchInput()?.focus()}
            />
            {hasNextPage && (
              <LoadMoreButton
                isLoading={isFetchingNextPage}
                errorMessage={error?.message}
                onLoadMore={loadMore}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** The best results of a new search are at the top. */
function scrollToTop() {
  if (window.scrollY > 0) {
    window.scrollTo(0, 0);
  }
}

/** Read aloud after each search. */
function describeCount(bookmarkCount: number, hasMore: boolean): string {
  return `${bookmarkCount}${hasMore ? ' or more' : ''} ${bookmarkCount === 1 ? 'bookmark' : 'bookmarks'}`;
}

function EmptyList({ searchText }: { searchText: string }) {
  if (searchText) {
    return (
      <p className="search-empty">
        Nothing matches “{searchText}”. Every word has to appear in the title or the address, so try fewer words.
      </p>
    );
  }

  return (
    <p className="search-empty">
      No bookmarks yet. <Link to="/devices">Connect a browser</Link> to bring its bookmarks here.
    </p>
  );
}
