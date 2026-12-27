import type { BookmarkSummary } from '@fav/shared';
import type { KeyboardEvent, RefObject } from 'react';
import { HealthBadge } from '../../components/HealthBadge.tsx';
import { SiteIcon } from '../../components/SiteIcon.tsx';
import { TagLinks } from '../tags/TagLinks.tsx';

export interface BookmarkListProps {
  listRef: RefObject<HTMLUListElement | null>;
  bookmarks: BookmarkSummary[];
  /** Undefined until they're loaded. */
  sourceNames: Map<string, string> | undefined;
  /** The up arrow on the first row goes back to the search box. */
  onLeaveTop: () => void;
  onSelectDomain: (domain: string) => void;
  onSelectTag: (tagId: string) => void;
  onOpenDetails: (bookmarkId: string) => void;
  /** Null when these rows can't be selected. */
  selection: RowSelection | null;
}

export interface RowSelection {
  selectedIds: string[];
  toggle: (bookmarkId: string) => void;
}

/** The rows. The arrow keys move between them and Enter opens the page, as on any link. */
export function BookmarkList({
  listRef,
  bookmarks,
  sourceNames,
  onLeaveTop,
  onSelectDomain,
  onSelectTag,
  onOpenDetails,
  selection,
}: BookmarkListProps) {
  const moveOnArrow = (keyEvent: KeyboardEvent<HTMLUListElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[keyEvent.key];

    if (step === undefined) {
      return;
    }

    const rowLinks = [...keyEvent.currentTarget.querySelectorAll<HTMLAnchorElement>('.bookmark-title')];

    const currentIndex = rowLinks.findIndex((rowLink) => rowLink === document.activeElement);

    if (currentIndex === -1) {
      return;
    }

    keyEvent.preventDefault();

    if (currentIndex + step < 0) {
      onLeaveTop();

      return;
    }

    rowLinks[currentIndex + step]?.focus();
  };

  return (
    <ul ref={listRef} className="bookmark-list" aria-label="Bookmarks" onKeyDown={moveOnArrow}>
      {bookmarks.map((bookmark) => (
        <BookmarkRow
          key={bookmark.id}
          bookmark={bookmark}
          sourceNames={sourceNames}
          onSelectDomain={onSelectDomain}
          onSelectTag={onSelectTag}
          onOpenDetails={onOpenDetails}
          selection={selection}
        />
      ))}
    </ul>
  );
}

interface BookmarkRowProps {
  bookmark: BookmarkSummary;
  sourceNames: Map<string, string> | undefined;
  onSelectDomain: (domain: string) => void;
  onSelectTag: (tagId: string) => void;
  onOpenDetails: (bookmarkId: string) => void;
  selection: RowSelection | null;
}

function BookmarkRow({ bookmark, sourceNames, onSelectDomain, onSelectTag, onOpenDetails, selection }: BookmarkRowProps) {
  const { id, url, title, domain, tags, sourceIds } = bookmark;

  const shownSourceNames = sourceIds.flatMap((sourceId) => sourceNames?.get(sourceId) ?? []);

  return (
    <li className="bookmark-row">
      {selection && (
        <input
          type="checkbox"
          className="bookmark-select"
          aria-label={`Select ${title.trim() || url}`}
          checked={selection.selectedIds.includes(id)}
          onChange={() => {
            selection.toggle(id);
          }}
        />
      )}
      <SiteIcon bookmark={bookmark} />
      <div className="bookmark-text">
        <a className="bookmark-title" href={url} target="_blank" rel="noreferrer">
          {title.trim() || url}
        </a>
        <p className="bookmark-detail">
          <button
            type="button"
            className="bookmark-domain"
            title={`Only show ${domain}`}
            onClick={() => {
              onSelectDomain(domain);
            }}
          >
            {domain}
          </button>
          <TagLinks tags={tags} onSelectTag={onSelectTag} />
          <HealthBadge bookmark={bookmark} />
          {shownSourceNames.length > 0 && <span className="bookmark-sources">{shownSourceNames.join(', ')}</span>}
        </p>
      </div>
      <button
        type="button"
        className="bookmark-more"
        aria-label={`Details of ${title.trim() || url}`}
        onClick={() => {
          onOpenDetails(id);
        }}
      >
        Details
      </button>
    </li>
  );
}
