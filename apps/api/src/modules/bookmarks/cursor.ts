import { Uuid } from '@fav/shared';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import { AppError } from '../../lib/app-error.ts';

export type BookmarkSort = 'relevance' | 'created' | 'title';

/** As `search-repo.ts` writes it. PostgreSQL refuses some other valid timestamps, such as the year 0. */
const CreatedKey = Type.String({
  format: 'date-time',
  pattern: '^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-5][0-9]\\.[0-9]{6}Z$',
});

/** Where a page ended: what its last bookmark was sorted by, and its id for ties. */
const BookmarkCursor = Type.Union([
  Type.Object({ sort: Type.Literal('created'), key: CreatedKey, id: Uuid }),
  // PostgreSQL can't take a NUL.
  Type.Object({ sort: Type.Literal('title'), key: Type.String({ pattern: '^[^\\u0000]*$' }), id: Uuid }),
  Type.Object({ sort: Type.Literal('relevance'), key: Type.Number(), id: Uuid }),
]);
export type BookmarkCursor = Static<typeof BookmarkCursor>;

/** Opaque to clients, so what's inside can change. */
export function encodeCursor(bookmarkCursor: BookmarkCursor): string {
  return Buffer.from(JSON.stringify(bookmarkCursor)).toString('base64url');
}

export function decodeCursor(cursorText: string, expectedSort: BookmarkSort): BookmarkCursor {
  const bookmarkCursor = parseCursor(cursorText);

  if (!Value.Check(BookmarkCursor, bookmarkCursor) || bookmarkCursor.sort !== expectedSort) {
    throw new AppError('VALIDATION_FAILED', 400, 'This cursor isn’t valid for this list. Start from the first page.');
  }

  return bookmarkCursor;
}

function parseCursor(cursorText: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursorText, 'base64url').toString());
  } catch {
    return null;
  }
}
