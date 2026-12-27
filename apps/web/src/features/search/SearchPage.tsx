import '../../styles/search.css';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Link } from 'react-router';
import { scrollToTop } from '../../lib/scroll-to-top.ts';
import { useFocusRescue } from '../../lib/use-focus-rescue.ts';
import { useWideScreen } from '../../lib/use-wide-screen.ts';
import { AddBookmarkDialog } from '../bookmark/AddBookmarkDialog.tsx';
import { BookmarkPanel } from '../bookmark/BookmarkPanel.tsx';
import { useOpenBookmark } from '../bookmark/use-open-bookmark.ts';
import { useAccountSources } from '../sources/api.ts';
import { useTags } from '../tags/api.ts';
import { TaggingProgress } from '../tags/TaggingProgress.tsx';
import { bookmarkListKey, useBookmarks, useFolderTrees } from './api.ts';
import { BulkActions } from './BulkActions.tsx';
import { BookmarkList, type BookmarkListProps } from './BookmarkList.tsx';
import { Filters } from './Filters.tsx';
import { FolderTree } from './FolderTree.tsx';
import { LoadMoreButton } from './LoadMoreButton.tsx';
import { SearchBox } from './SearchBox.tsx';
import { useSearchFilters, type FilterChange } from './search-filters.ts';
import { useLoadMore } from './use-load-more.ts';
import { useSelection } from './use-selection.ts';
import type { SearchView } from './ViewSwitch.tsx';

interface SearchPageProps {
  view?: SearchView;
  /** How the bookmarks are shown. */
  ResultList?: ComponentType<BookmarkListProps>;
}

/** The main screen: finding a bookmark fast. */
export function SearchPage({ view = 'list', ResultList = BookmarkList }: SearchPageProps) {
  const { searchFilters, locationKey, isFromSearchBox, setSearchText, changeFilters } = useSearchFilters();

  const { openBookmarkId, openBookmark, closeBookmark } = useOpenBookmark();

  const bookmarksQuery = useBookmarks(searchFilters);

  const { data: folderTrees, error: foldersError, isPending: areFoldersPending, refetch: refetchFolders } = useFolderTrees();

  const { data, error, hasNextPage, isFetchingNextPage, isPlaceholderData, refetch } = bookmarksQuery;

  const bookmarks = useMemo(() => data?.pages.flatMap((bookmarkPage) => bookmarkPage.items), [data]);

  const shownIds = useMemo(() => bookmarks?.map(({ id }) => id) ?? [], [bookmarks]);

  const { selectedIds, select, deselect, toggle } = useSelection(JSON.stringify(searchFilters), shownIds);

  const { data: accountSources, isPending: areAccountsPending } = useAccountSources();

  /** Accounts have no folders, so each is only a name to choose. */
  const sourceTrees = useMemo(
    () => [
      ...(folderTrees?.sources ?? []),
      ...(accountSources ?? []).map(({ id, name }) => ({ sourceId: id, name, tree: [] })),
    ],
    [folderTrees, accountSources],
  );

  // Not before all are there: a name that's missing means that the source is gone.
  const sourceNames = useMemo(
    () =>
      folderTrees && !areAccountsPending
        ? new Map(sourceTrees.map(({ sourceId, name }) => [sourceId, name]))
        : undefined,
    [folderTrees, areAccountsPending, sourceTrees],
  );

  const { data: tags } = useTags();

  const isWideScreen = useWideScreen();

  /** On a narrow screen, where they're above the list instead of beside it. */
  const [areFoldersOpen, setAreFoldersOpen] = useState(false);

  const [isAdding, setIsAdding] = useState(false);

  const foldersSummaryRef = useRef<HTMLElement>(null);

  const pageRef = useRef<HTMLElement>(null);

  // Deleted rows take the focus with them.
  useFocusRescue(pageRef);

  const listRef = useRef<HTMLUListElement>(null);

  const loadMore = useLoadMore(bookmarksQuery, bookmarkListKey(searchFilters));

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

  const filter = useCallback(
    (filterChange: FilterChange) => {
      changeFilters(filterChange);

      scrollToTop();
    },
    [changeFilters],
  );

  const filterByFolder = (filterChange: FilterChange) => {
    filter(filterChange);

    // Makes way for the list. The chosen folder's button goes, and the focus with it.
    if (!isWideScreen) {
      setAreFoldersOpen(false);

      foldersSummaryRef.current?.focus();
    }
  };

  const searchText = searchFilters.q.trim();

  const hasFilters =
    searchFilters.domain !== null ||
    searchFilters.sourceId !== null ||
    searchFilters.folder !== null ||
    searchFilters.tagIds.length > 0 ||
    searchFilters.isUntagged ||
    searchFilters.status === 'trashed';

  // An empty list from the previous search says nothing about this one.
  const isLoading = error === null && (!bookmarks || (isPlaceholderData && bookmarks.length === 0));

  return (
    <section ref={pageRef} tabIndex={-1} className={view === 'cards' ? 'search-page is-cards' : 'search-page'}>
      <h1 className="visually-hidden">Search</h1>
      {folderTrees && sourceTrees.length > 0 && (
        <details
          className="search-sidebar"
          open={isWideScreen || areFoldersOpen}
          onToggle={(toggleEvent) => {
            if (!isWideScreen) {
              setAreFoldersOpen(toggleEvent.currentTarget.open);
            }
          }}
        >
          <summary ref={foldersSummaryRef}>Folders</summary>
          <nav aria-label="Folders">
            {sourceTrees.map((sourceTree) => (
              <FolderTree
                key={sourceTree.sourceId}
                sourceTree={sourceTree}
                searchFilters={searchFilters}
                onChange={filterByFolder}
              />
            ))}
          </nav>
        </details>
      )}
      {/* Keeps the place on a wide screen, so that the list doesn't jump. */}
      {areFoldersPending && <div className="search-sidebar" />}
      {foldersError && !folderTrees && (
        <div role="alert" className="search-sidebar search-problem">
          <p className="field-error">Couldn’t load the folders. {foldersError.message}</p>
          <button type="button" className="button button-quiet" onClick={() => void refetchFolders()}>
            Load folders again
          </button>
        </div>
      )}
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
        <Filters
          searchFilters={searchFilters}
          sourceNames={sourceNames}
          tags={tags}
          view={view}
          onChange={filter}
          onAdd={() => {
            setIsAdding(true);
          }}
        />
        <TaggingProgress isOnlyWhileRunning />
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
        {bookmarks?.length === 0 && !hasNextPage && !isPlaceholderData && <EmptyList searchText={searchText} hasFilters={hasFilters} />}
        <div className="search-results">
          {/* Shown below the list, but reached before it: the list has no end for the keyboard. */}
          {selectedIds.length > 0 && !isPlaceholderData && (
            <BulkActions
              selectedIds={selectedIds}
              loadedCount={shownIds.length}
              onSelectAll={() => {
                select(shownIds);
              }}
              onClear={() => {
                select([]);
              }}
              onDeleted={deselect}
            />
          )}
          {bookmarks && (bookmarks.length > 0 || hasNextPage) && (
            <div className={isPlaceholderData ? 'is-outdated' : undefined}>
              <ResultList
                listRef={listRef}
                bookmarks={bookmarks}
                sourceNames={sourceNames}
                onLeaveTop={() => findSearchInput()?.focus()}
                onSelectDomain={(domain) => {
                  filter({ domain });
                }}
                onSelectTag={(tagId) => {
                  filter({ tagIds: [tagId], isUntagged: false });
                }}
                onOpenDetails={openBookmark}
                selection={searchFilters.status === 'active' ? { selectedIds, toggle } : null}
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
      </div>
      {isAdding && (
        <AddBookmarkDialog
          onClose={() => {
            setIsAdding(false);
          }}
          onOpenExisting={(existingId) => {
            setIsAdding(false);

            openBookmark(existingId);
          }}
        />
      )}
      {openBookmarkId !== null && (
        <BookmarkPanel key={openBookmarkId} bookmarkId={openBookmarkId} onClose={closeBookmark} />
      )}
    </section>
  );
}

/** Read aloud after each search. */
function describeCount(bookmarkCount: number, hasMore: boolean): string {
  return `${bookmarkCount}${hasMore ? ' or more' : ''} ${bookmarkCount === 1 ? 'bookmark' : 'bookmarks'}`;
}

function EmptyList({ searchText, hasFilters }: { searchText: string; hasFilters: boolean }) {
  if (hasFilters) {
    return (
      <p className="search-empty">
        {searchText ? `Nothing matches “${searchText}” with these filters.` : 'Nothing here with these filters.'}
      </p>
    );
  }

  if (searchText) {
    return (
      <p className="search-empty">
        Nothing matches “{searchText}”. Every word has to appear in the title, the address or the page, so try fewer words.
      </p>
    );
  }

  return (
    <p className="search-empty">
      No bookmarks yet. <Link to="/devices">Connect a browser</Link> to bring its bookmarks here.
    </p>
  );
}
