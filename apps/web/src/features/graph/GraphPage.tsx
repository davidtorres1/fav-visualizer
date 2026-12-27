import '../../styles/search.css';
import '../../styles/graph.css';
import type { GraphCluster } from '@fav/shared';
import { lazy, Suspense, useCallback, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useChangeUrlParams } from '../../lib/use-change-url-params.ts';
import { useFocusRescue } from '../../lib/use-focus-rescue.ts';
import { BookmarkPanel } from '../bookmark/BookmarkPanel.tsx';
import { useOpenBookmark } from '../bookmark/use-open-bookmark.ts';
import { describeBookmarks } from '../bookmark/use-trash-actions.ts';
import { useGraph } from './api.ts';
import { ClusterPanel } from './ClusterPanel.tsx';

// What draws the map is as large as the rest of the app, and only needed here.
const GraphCanvas = lazy(async () => ({ default: (await import('./GraphCanvas.tsx')).GraphCanvas }));

/** Bookmarks as a map of what they're about. */
export function GraphPage() {
  const { data: graphResponse, error, refetch } = useGraph();

  const [searchParams] = useSearchParams();

  const changeUrlParams = useChangeUrlParams();

  const { openBookmarkId, openBookmark, closeBookmark } = useOpenBookmark();

  const headingRef = useRef<HTMLHeadingElement>(null);

  // The list of topics makes way for the chosen one, and comes back after it.
  useFocusRescue(headingRef);

  /** In the URL, so that Back returns to the topic before. */
  const selectedTagId = searchParams.get('tag')?.toLowerCase() || null;

  const selectTag = useCallback(
    (tagId: string | null) => {
      changeUrlParams((urlParams) => {
        urlParams.delete('tag');

        if (tagId !== null) {
          urlParams.set('tag', tagId);
        }
      });
    },
    [changeUrlParams],
  );

  const clusters = graphResponse?.clusters ?? [];

  return (
    <section className="graph-page">
      <h1 ref={headingRef} tabIndex={-1} className="visually-hidden">
        Map of topics
      </h1>
      {!graphResponse && !error && (
        <p role="status" className="graph-notice appears-late">
          Loading the map…
        </p>
      )}
      {error && !graphResponse && (
        <div role="alert" className="graph-notice search-problem">
          <p className="field-error">Couldn’t load the map. {error.message}</p>
          <button type="button" className="button button-quiet" onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      )}
      {graphResponse && clusters.length === 0 && (
        <p className="graph-notice">
          Nothing to map yet. Topics appear here once your bookmarks have <Link to="/tags">tags</Link>.
        </p>
      )}
      {graphResponse && clusters.length > 0 && (
        <>
          <Suspense
            fallback={
              <div className="graph-map">
                <p role="status" className="graph-problem appears-late">
                  Drawing the map…
                </p>
              </div>
            }
          >
            <GraphCanvas graphResponse={graphResponse} selectedTagId={selectedTagId} onSelect={selectTag} />
          </Suspense>
          <div className="graph-side">
            {selectedTagId === null ? (
              <TopicList clusters={clusters} untaggedCount={graphResponse.untagged} onSelect={selectTag} />
            ) : (
              <ClusterPanel
                key={selectedTagId}
                tagId={selectedTagId}
                cluster={clusters.find(({ tagId }) => tagId === selectedTagId)}
                onSelectTag={selectTag}
                onOpenDetails={openBookmark}
                onClose={() => {
                  selectTag(null);
                }}
              />
            )}
          </div>
        </>
      )}
      {openBookmarkId !== null && (
        <BookmarkPanel key={openBookmarkId} bookmarkId={openBookmarkId} onClose={closeBookmark} />
      )}
    </section>
  );
}

interface TopicListProps {
  /** The largest first. */
  clusters: GraphCluster[];
  untaggedCount: number;
  onSelect: (tagId: string) => void;
}

/** The same as the map, for keyboards and screen readers, and to find a topic by its name. */
function TopicList({ clusters, untaggedCount, onSelect }: TopicListProps) {
  return (
    <section aria-labelledby="topics-heading">
      <h2 id="topics-heading" className="cluster-name">
        Topics
      </h2>
      <ul className="topic-list">
        {clusters.map(({ tagId, name, size }) => (
          <li key={tagId}>
            <button
              type="button"
              className="topic-choice"
              onClick={() => {
                onSelect(tagId);
              }}
            >
              {name} <span className="topic-size">{size}</span>
            </button>
          </li>
        ))}
      </ul>
      {untaggedCount > 0 && (
        <p className="graph-untagged">
          Not on the map: <Link to="/?flag=untagged">{describeBookmarks(untaggedCount)} without a tag</Link>
        </p>
      )}
    </section>
  );
}
