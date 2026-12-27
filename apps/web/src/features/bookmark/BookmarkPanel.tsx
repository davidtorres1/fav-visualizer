import '../../styles/bookmark.css';
import type { BookmarkDetail, Placement } from '@fav/shared';
import { useRef } from 'react';
import { ApiError } from '../../api/api-error.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { useFocusRescue } from '../../lib/use-focus-rescue.ts';
import { HealthSection } from './HealthSection.tsx';
import { LowValueToggle } from './LowValueToggle.tsx';
import { TagEditor } from './TagEditor.tsx';
import { TitleEditor } from './TitleEditor.tsx';
import { useDeleteBookmarks, useRestoreBookmarks } from './use-trash-actions.ts';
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

  // "Try again" and "Restore" go away when they're used.
  useFocusRescue(closeButtonRef);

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
      {shownBookmark?.status === 'active' && <TitleEditor bookmark={shownBookmark} />}
      {shownBookmark?.status === 'active' && <TagEditor bookmark={shownBookmark} />}
      {shownBookmark && <BookmarkFacts bookmark={shownBookmark} />}
      {shownBookmark?.status === 'active' && <HealthSection bookmark={shownBookmark} />}
      {shownBookmark?.status === 'active' && <LowValueToggle bookmark={shownBookmark} />}
      {shownBookmark && <TrashButton key={shownBookmark.status} bookmark={shownBookmark} onDeleted={onClose} />}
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

/** Deletes the bookmark, or brings it back. */
function TrashButton({ bookmark, onDeleted }: { bookmark: BookmarkDetail; onDeleted: () => void }) {
  const deleteMutation = useDeleteBookmarks();

  const restoreMutation = useRestoreBookmarks();

  const isTrashed = bookmark.status === 'trashed';

  const { error, isPending } = isTrashed ? restoreMutation : deleteMutation;

  return (
    <div className="panel-actions">
      <button
        type="button"
        className="button button-quiet"
        aria-disabled={isPending}
        onClick={() => {
          if (isPending) {
            return;
          }

          if (isTrashed) {
            restoreMutation.mutate([bookmark.id]);
          } else {
            // The way to undo it shows once the panel is closed.
            deleteMutation.mutate([bookmark.id], { onSuccess: onDeleted });
          }
        }}
      >
        {isTrashed ? 'Restore' : 'Delete'}
      </button>
      {error && (
        <p role="alert" className="field-error">
          {isTrashed ? 'Couldn’t restore it.' : 'Couldn’t delete it.'} {error.message}
        </p>
      )}
    </div>
  );
}

function BookmarkFacts({ bookmark }: { bookmark: BookmarkDetail }) {
  const { url, domain, createdAt, status, placements, description, content } = bookmark;

  return (
    <>
      {status === 'trashed' && <p className="notice">This bookmark is in the trash.</p>}
      <p>
        <a className="panel-url" href={url} target="_blank" rel="noreferrer">
          {url}
        </a>
      </p>
      {description && <p className="panel-description">{description}</p>}
      {content && <PageProblem content={content} />}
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
                key={`${placement.sourceId} ${placement.kind === 'browser' ? placement.nodeId : placement.postId}`}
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

/** Why there's no preview, or only a part of the page. */
function PageProblem({ content: { blocked, fetchError } }: { content: NonNullable<BookmarkDetail['content']> }) {
  if (blocked) {
    return <p className="panel-problem">The site didn’t let fav-visualizer read this page.</p>;
  }

  return fetchError === undefined ? null : (
    <p className="panel-problem">The page couldn’t be read. {fetchError}</p>
  );
}

/** One copy. Its title and address only show when they differ from the bookmark's. */
function PlacementItem({ placement, bookmark }: { placement: Placement; bookmark: BookmarkDetail }) {
  if (placement.kind === 'x') {
    return (
      <li>
        <p className="panel-source">{placement.sourceName}</p>
      </li>
    );
  }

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
