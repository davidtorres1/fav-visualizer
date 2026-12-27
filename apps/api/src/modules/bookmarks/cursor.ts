import { Uuid } from '@fav/shared';
import { Type, type Static } from 'typebox';
import { decodeCursor, invalidCursor } from '../../lib/cursor.ts';
import { PreciseTimestamp } from '../../lib/precise-timestamp.ts';

export type BookmarkSort = 'relevance' | 'created' | 'title';

/** Where a page ended: what its last bookmark was sorted by, and its id for ties. */
const BookmarkCursor = Type.Union([
  Type.Object({ sort: Type.Literal('created'), key: PreciseTimestamp, id: Uuid }),
  // PostgreSQL can't take a NUL.
  Type.Object({ sort: Type.Literal('title'), key: Type.String({ pattern: '^[^\\u0000]*$' }), id: Uuid }),
  Type.Object({ sort: Type.Literal('relevance'), key: Type.Number(), id: Uuid }),
]);
export type BookmarkCursor = Static<typeof BookmarkCursor>;

export function decodeBookmarkCursor(cursorText: string, expectedSort: BookmarkSort): BookmarkCursor {
  const bookmarkCursor = decodeCursor(cursorText, BookmarkCursor);

  if (bookmarkCursor.sort !== expectedSort) {
    throw invalidCursor();
  }

  return bookmarkCursor;
}
