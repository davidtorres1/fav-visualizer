import type { KeyboardEvent } from 'react';
import type { BookmarkListProps } from '../search/BookmarkList.tsx';
import { BookmarkCard } from './BookmarkCard.tsx';

/** The same bookmarks as the list, by how they look. The arrow keys move between them in every direction. */
export function CardGrid({
  listRef,
  bookmarks,
  onLeaveTop,
  onSelectDomain,
  onSelectTag,
  onOpenDetails,
  selection,
}: BookmarkListProps) {
  const moveOnArrow = (keyEvent: KeyboardEvent<HTMLUListElement>) => {
    const cardLinks = [...keyEvent.currentTarget.querySelectorAll<HTMLAnchorElement>('.bookmark-title')];

    const currentIndex = cardLinks.findIndex((cardLink) => cardLink === document.activeElement);

    const targetIndex = findTarget(keyEvent.key, currentIndex, cardLinks.length, countColumns(keyEvent.currentTarget));

    if (currentIndex === -1 || targetIndex === null) {
      return;
    }

    keyEvent.preventDefault();

    if (targetIndex < 0) {
      onLeaveTop();

      return;
    }

    cardLinks[targetIndex]?.focus();
  };

  return (
    <ul ref={listRef} className="card-grid" aria-label="Bookmarks" onKeyDown={moveOnArrow}>
      {bookmarks.map((bookmark) => (
        <BookmarkCard
          key={bookmark.id}
          bookmark={bookmark}
          onSelectDomain={onSelectDomain}
          onSelectTag={onSelectTag}
          onOpenDetails={onOpenDetails}
          selection={selection}
        />
      ))}
    </ul>
  );
}

/** Negative above the first row. Null for other keys. */
function findTarget(pressedKey: string, currentIndex: number, cardCount: number, columnCount: number): number | null {
  switch (pressedKey) {
    case 'ArrowLeft':
      return Math.max(currentIndex - 1, 0);
    case 'ArrowRight':
      return currentIndex + 1;
    case 'ArrowUp':
      return currentIndex - columnCount;
    case 'ArrowDown': {
      const isInLastRow = Math.floor(currentIndex / columnCount) === Math.floor((cardCount - 1) / columnCount);

      // The last row may be too short to have a card right below.
      return isInLastRow ? currentIndex : Math.min(currentIndex + columnCount, cardCount - 1);
    }
    default:
      return null;
  }
}

/** As many as fit, which only the browser knows. */
function countColumns(cardGrid: HTMLElement): number {
  return getComputedStyle(cardGrid).gridTemplateColumns.split(' ').length;
}
