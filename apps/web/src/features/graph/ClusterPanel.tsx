import type { GraphCluster } from '@fav/shared';
import { useRef } from 'react';
import { useNavigate } from 'react-router';
import { BookmarkList } from '../search/BookmarkList.tsx';
import { LoadMoreButton } from '../search/LoadMoreButton.tsx';
import { useLoadMore } from '../search/use-load-more.ts';
import { clusterKey, useClusterBookmarks } from './api.ts';

interface ClusterPanelProps {
  tagId: string;
  /** Undefined when there's no such cluster, or not anymore. */
  cluster: GraphCluster | undefined;
  onSelectTag: (tagId: string) => void;
  onOpenDetails: (bookmarkId: string) => void;
  onClose: () => void;
}

/** The bookmarks of a cluster, beside the map. */
export function ClusterPanel({ tagId, cluster, onSelectTag, onOpenDetails, onClose }: ClusterPanelProps) {
  const clusterQuery = useClusterBookmarks(tagId);

  const { data, error, hasNextPage, isFetchingNextPage, refetch } = clusterQuery;

  const loadMore = useLoadMore(clusterQuery, clusterKey(tagId));

  const navigate = useNavigate();

  const listRef = useRef<HTMLUListElement>(null);

  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const bookmarks = data?.pages.flatMap((bookmarkPage) => bookmarkPage.items);

  return (
    <section className="cluster-panel" aria-labelledby="cluster-heading">
      <button ref={closeButtonRef} type="button" className="button button-quiet" autoFocus onClick={onClose}>
        All topics
      </button>
      <h2 id="cluster-heading" className="cluster-name">
        {cluster?.name ?? 'This topic is gone'}
      </h2>
      {!bookmarks && !error && (
        <p role="status" className="appears-late">
          Loading its bookmarks…
        </p>
      )}
      {error && !(bookmarks && hasNextPage) && (
        <div role="alert" className="search-problem">
          <p className="field-error">Couldn’t load its bookmarks. {error.message}</p>
          <button type="button" className="button button-quiet" onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      )}
      {bookmarks?.length === 0 && !hasNextPage && <p className="search-empty">No bookmark has this tag.</p>}
      {bookmarks && bookmarks.length > 0 && (
        <BookmarkList
          listRef={listRef}
          bookmarks={bookmarks}
          sourceNames={undefined}
          onLeaveTop={() => closeButtonRef.current?.focus()}
          onSelectDomain={(domain) => {
            void navigate({ pathname: '/', search: new URLSearchParams({ domain }).toString() });
          }}
          onSelectTag={onSelectTag}
          onOpenDetails={onOpenDetails}
          selection={null}
        />
      )}
      {hasNextPage && (
        <LoadMoreButton isLoading={isFetchingNextPage} errorMessage={error?.message} onLoadMore={loadMore} />
      )}
    </section>
  );
}
