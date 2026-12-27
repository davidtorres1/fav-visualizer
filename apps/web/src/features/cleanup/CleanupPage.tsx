import '../../styles/search.css';
import '../../styles/cleanup.css';
import { CleanupReason } from '@fav/shared';
import { useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { queryKeys } from '../../api/query-keys.ts';
import { REASON_LABELS } from '../../lib/health-texts.ts';
import { ignoreRestOfDoubleClick } from '../../lib/ignore-double-click.ts';
import { useFocusRescue } from '../../lib/use-focus-rescue.ts';
import { LoadMoreButton } from '../search/LoadMoreButton.tsx';
import { SelectionBar } from '../search/SelectionBar.tsx';
import { useLoadMore } from '../search/use-load-more.ts';
import { useSelection } from '../search/use-selection.ts';
import { useApproveCleanup, useCleanupQueue, useDismissCleanup } from './api.ts';
import { CleanupItem } from './CleanupItem.tsx';

/** Bookmarks that may be deleted, for the user to decide. */
export function CleanupPage() {
  const [searchParams] = useSearchParams();

  const reason = CleanupReason.enum.find((knownReason) => knownReason === searchParams.get('reason')) ?? null;

  const cleanupQuery = useCleanupQueue(reason);

  const { data, error, hasNextPage, isFetchingNextPage, isPlaceholderData, refetch } = cleanupQuery;

  const queuedItems = useMemo(() => data?.pages.flatMap((cleanupPage) => cleanupPage.items), [data]);

  const shownIds = useMemo(() => queuedItems?.map(({ bookmark }) => bookmark.id) ?? [], [queuedItems]);

  const { selectedIds, select, deselect, toggle } = useSelection(reason ?? 'all', shownIds);

  const approveMutation = useApproveCleanup({ onReviewed: deselect });

  const dismissMutation = useDismissCleanup({ onReviewed: deselect });

  const isBusy = approveMutation.isPending || dismissMutation.isPending;

  const headingRef = useRef<HTMLHeadingElement>(null);

  // A reviewed row takes the focus with it.
  useFocusRescue(headingRef);

  const loadMore = useLoadMore(cleanupQuery, queryKeys.cleanupQueue(reason));

  // The latest page has the latest counts.
  const counts = data?.pages.at(-1)?.counts;

  const totalCount = counts && Object.values(counts).reduce((countSoFar, reasonCount) => countSoFar + reasonCount, 0);

  const isEmpty = queuedItems?.length === 0 && !hasNextPage && !isPlaceholderData;

  const reviewSelected = (sendReview: (bookmarkIds: string[]) => void) => {
    if (!isBusy) {
      ignoreRestOfDoubleClick();

      sendReview(selectedIds);
    }
  };

  return (
    <section className="cleanup">
      <h1 ref={headingRef} tabIndex={-1} className="page-title">
        Cleanup
      </h1>
      <p className="cleanup-hint">
        Links that stopped working, and bookmarks you marked yourself. Nothing is deleted until you say so.
      </p>
      <nav className="reason-tabs" aria-label="Reasons">
        {[null, ...CleanupReason.enum].map((tabReason) => {
          const tabCount = tabReason === null ? totalCount : counts?.[tabReason];

          return (
            <Link
              key={tabReason ?? 'all'}
              to={{ search: tabReason === null ? '' : `?reason=${tabReason}` }}
              aria-current={tabReason === reason ? 'page' : undefined}
            >
              {tabReason === null ? 'All' : REASON_LABELS[tabReason]}{' '}
              {tabCount !== undefined && <span className="reason-count">{tabCount}</span>}
            </Link>
          );
        })}
      </nav>
      {!queuedItems && !error && (
        <p role="status" className="appears-late">
          Loading what there is to review…
        </p>
      )}
      {error && !(queuedItems && hasNextPage) && (
        <div role="alert" className="search-problem">
          <p className="field-error">Couldn’t load the cleanup list. {error.message}</p>
          <button type="button" className="button button-quiet" onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      )}
      {isEmpty && (
        <p className="search-empty">
          {reason === null ? 'Nothing to clean up. All your links are fine.' : 'Nothing here with this reason.'}
        </p>
      )}
      {queuedItems && queuedItems.length > 0 && (
        <div className="search-results">
          {/* Shown below the list, but reached before it, as on the search page. */}
          {selectedIds.length > 0 && !isPlaceholderData && (
            <SelectionBar
              selectedCount={selectedIds.length}
              loadedCount={shownIds.length}
              onSelectAll={() => {
                select(shownIds);
              }}
              onClear={() => {
                select([]);
              }}
            >
              <button
                type="button"
                className="button button-quiet"
                aria-disabled={isBusy}
                onClick={() => {
                  reviewSelected(dismissMutation.mutate);
                }}
              >
                Keep
              </button>
              <button
                type="button"
                className="button"
                aria-disabled={isBusy}
                onClick={() => {
                  reviewSelected(approveMutation.mutate);
                }}
              >
                Delete
              </button>
            </SelectionBar>
          )}
          <ul
            className={isPlaceholderData ? 'bookmark-list is-outdated' : 'bookmark-list'}
            aria-label="Bookmarks to review"
          >
            {queuedItems.map((queuedItem) => (
              <CleanupItem
                key={queuedItem.bookmark.id}
                queuedItem={queuedItem}
                isSelected={selectedIds.includes(queuedItem.bookmark.id)}
                isBusy={isBusy}
                onToggle={() => {
                  toggle(queuedItem.bookmark.id);
                }}
                onApprove={() => {
                  approveMutation.mutate([queuedItem.bookmark.id]);
                }}
                onDismiss={() => {
                  dismissMutation.mutate([queuedItem.bookmark.id]);
                }}
              />
            ))}
          </ul>
        </div>
      )}
      {hasNextPage && (
        <LoadMoreButton isLoading={isFetchingNextPage} errorMessage={error?.message} onLoadMore={loadMore} />
      )}
    </section>
  );
}
