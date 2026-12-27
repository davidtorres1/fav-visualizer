import '../../styles/search.css';
import '../../styles/trash.css';
import type { BookmarkSummary } from '@fav/shared';
import { useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { ignoreRestOfDoubleClick } from '../../lib/ignore-double-click.ts';
import { useFocusRescue } from '../../lib/use-focus-rescue.ts';
import { useEmptyTrash, useRestoreBookmarks } from '../bookmark/use-trash-actions.ts';
import { bookmarkListKey, useBookmarks } from '../search/api.ts';
import { LoadMoreButton } from '../search/LoadMoreButton.tsx';
import { useLoadMore } from '../search/use-load-more.ts';
import type { SearchFilters } from '../search/search-filters.ts';

const WHOLE_TRASH: SearchFilters = {
  q: '',
  domain: null,
  sourceId: null,
  folder: null,
  tagIds: [],
  isUntagged: false,
  status: 'trashed',
};

/** Deleted bookmarks, which can still come back. */
export function TrashPage() {
  const trashQuery = useBookmarks(WHOLE_TRASH);

  const { data, error, hasNextPage, isFetchingNextPage, refetch } = trashQuery;

  const [isConfirming, setIsConfirming] = useState(false);

  const headingRef = useRef<HTMLHeadingElement>(null);

  const trashedBookmarks = data?.pages.flatMap((bookmarkPage) => bookmarkPage.items);

  // A restored row takes the focus with it.
  useFocusRescue(headingRef);

  const loadMore = useLoadMore(trashQuery, bookmarkListKey(WHOLE_TRASH));

  const isEmpty = trashedBookmarks?.length === 0 && !hasNextPage;

  return (
    <section className="trash">
      <header className="trash-header">
        <h1 ref={headingRef} tabIndex={-1} className="page-title">
          Trash
        </h1>
        {trashedBookmarks && !isEmpty && (
          <button
            type="button"
            className="button button-quiet"
            onClick={() => {
              setIsConfirming(true);
            }}
          >
            Empty trash
          </button>
        )}
      </header>
      {!trashedBookmarks && !error && (
        <p role="status" className="appears-late">
          Loading the trash…
        </p>
      )}
      {error && !(trashedBookmarks && hasNextPage) && (
        <div role="alert" className="search-problem">
          <p className="field-error">Couldn’t load the trash. {error.message}</p>
          <button type="button" className="button button-quiet" onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      )}
      {isEmpty && <p className="search-empty">The trash is empty.</p>}
      {trashedBookmarks && !isEmpty && (
        <>
          <p className="trash-hint">Bookmarks stay here for 30 days. Restoring one puts it back in your browsers.</p>
          <ul className="bookmark-list" aria-label="Deleted bookmarks">
            {trashedBookmarks.map((bookmark) => (
              <TrashRow key={bookmark.id} bookmark={bookmark} />
            ))}
          </ul>
          {hasNextPage && (
            <LoadMoreButton isLoading={isFetchingNextPage} errorMessage={error?.message} onLoadMore={loadMore} />
          )}
        </>
      )}
      {isConfirming && (
        <EmptyTrashDialog
          onClose={() => {
            setIsConfirming(false);
          }}
        />
      )}
    </section>
  );
}

function TrashRow({ bookmark }: { bookmark: BookmarkSummary }) {
  const { id, url, title, domain } = bookmark;

  const restoreMutation = useRestoreBookmarks();

  const shownTitle = title.trim() || url;

  return (
    <li className="bookmark-row">
      <div className="bookmark-text">
        <a className="bookmark-title" href={url} target="_blank" rel="noreferrer">
          {shownTitle}
        </a>
        <p className="bookmark-detail">{domain}</p>
      </div>
      <button
        type="button"
        className="bookmark-more"
        aria-label={`Restore ${shownTitle}`}
        aria-disabled={restoreMutation.isPending}
        onClick={() => {
          if (!restoreMutation.isPending) {
            // The next row takes the place of this one.
            ignoreRestOfDoubleClick();

            restoreMutation.mutate([id]);
          }
        }}
      >
        Restore
      </button>
    </li>
  );
}

function EmptyTrashDialog({ onClose }: { onClose: () => void }) {
  const emptyMutation = useEmptyTrash();

  return (
    <Dialog title="Empty the trash?" onClose={onClose}>
      <p>Everything in it is deleted for good. This can’t be undone.</p>
      {emptyMutation.error && (
        <p role="alert" className="field-error">
          Couldn’t empty the trash. {emptyMutation.error.message}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="button button-quiet" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          aria-disabled={emptyMutation.isPending}
          onClick={() => {
            if (!emptyMutation.isPending) {
              emptyMutation.mutate(undefined, { onSuccess: onClose });
            }
          }}
        >
          Delete for good
        </button>
      </div>
    </Dialog>
  );
}
