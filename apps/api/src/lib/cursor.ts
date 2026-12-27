import type { Static, TSchema } from 'typebox';
import { Value } from 'typebox/value';
import { AppError } from './app-error.ts';

/** Says where a page ended. Opaque to clients, so what's inside can change. */
export function encodeCursor(cursorContent: object): string {
  return Buffer.from(JSON.stringify(cursorContent)).toString('base64url');
}

/** Refuses what `encodeCursor` can't have written for this kind of list. */
export function decodeCursor<Schema extends TSchema>(cursorText: string, cursorSchema: Schema): Static<Schema> {
  const cursorContent = parseCursor(cursorText);

  if (!Value.Check(cursorSchema, cursorContent)) {
    throw invalidCursor();
  }

  return cursorContent;
}

export function invalidCursor() {
  return new AppError('VALIDATION_FAILED', 400, 'This cursor isn’t valid for this list. Start from the first page.');
}

function parseCursor(cursorText: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursorText, 'base64url').toString());
  } catch {
    return null;
  }
}
