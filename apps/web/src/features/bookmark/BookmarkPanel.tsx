import '../../styles/bookmark.css';
import type { BookmarkDetail, Placement } from '@fav/shared';
import { useRef } from 'react';
import { ApiError } from '../../api/api-error.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { useFocusRescue } from '../../lib/use-focus-rescue.ts';
import { useBookmark } from './useBookmark.ts';

interface BookmarkPanelProps {
  bookmarkId: string;
  onClose: () => void;
}

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'long' });

/** Everything known about a bookmark, beside the list. */
export function BookmarkPanel({ bookmarkId, onClose }: BookmarkPanelProps) {
  const { data: bookmark, error, refetch } = useBookmark(bookmarkId);

  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // "Try again" goes away when it's used.
  useFocusRescue(closeButtonRef, error);

  // A link that was cut off has an id the API can't even read.
  const isNotFound = error instanceof ApiError && ['NOT_FOUND', 'VALIDATION_FAILED'].includes(error.code);

  // It may have been deleted since it was last loaded.
  const shownBookmark = isNotFound ? undefined : bookmark;

  return (
    <Dialog
      title={shownBookmark ? shownBookmark.title.trim() || shownBookmark.url : isNotFound ? 'Bookmark not found' : 'Bookmark'}
      variant="panel"
      onClose={onClose}
    >
      <button ref={closeButtonRef} type="button" className="button button-quiet panel-close" onClick={onClose}>
        Close
      </button>
      {shownBookmark && <BookmarkFacts bookmark={shownBookmark} />}
      {isNotFound && <p>It isn’t here anymore, or the link is incomplete.</p>}
      {!shownBookmark && !error && (
        <p role="status" className="appears-late">
          Loading the bookmark…
        </p>
      )}
      {!shownBookmark && error && !isNotFound && (
        <div role="alert">
          <p className="field-error">Couldn’t load the bookmark. {error.message}</p>
          <button type="button" className="button button-quiet" onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      )}
    </Dialog>
  );
}

function BookmarkFacts({ bookmark }: { bookmark: BookmarkDetail }) {
  const { url, domain, createdAt, status, placements } = bookmark;

  return (
    <>
      {status === 'trashed' && <p className="notice">This bookmark is in the trash.</p>}
      <p>
        <a className="panel-url" href={url} target="_blank" rel="noreferrer">
          {url}
        </a>
      </p>
      <dl className="panel-facts">
        <dt>Domain</dt>
        <dd>{domain}</dd>
        <dt>Added</dt>
        <dd>
          <time dateTime={createdAt}>{dateFormat.format(new Date(createdAt))}</time>
        </dd>
      </dl>
      <section aria-label="Where it’s saved">
        <h3 className="panel-heading">Where it’s saved</h3>
        {placements.length === 0 ? (
          <p>In none of your browsers.</p>
        ) : (
          <ul className="panel-placements">
            {placements.map((placement) => (
              <PlacementItem
                key={`${placement.sourceId} ${placement.nodeId}`}
                placement={placement}
                bookmark={bookmark}
              />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/** One copy. Its title and address only show when they differ from the bookmark's. */
function PlacementItem({ placement, bookmark }: { placement: Placement; bookmark: BookmarkDetail }) {
  const { sourceName, folderPath, title, url } = placement;

  return (
    <li>
      <p className="panel-source">{sourceName}</p>
      <p>{folderPath.map((folderName) => folderName.trim() || 'Unnamed folder').join(' › ') || 'Not in a folder'}</p>
      {title !== bookmark.title && <p>Titled “{title}”</p>}
      {url !== bookmark.url && <p>{url}</p>}
    </li>
  );
}
