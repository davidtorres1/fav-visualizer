import type { Db } from './client.ts';

// Any fixed key works, as long as every writer uses the same one.
const BOOKMARK_WRITES_KEY = 5_302_917_746;

/**
 * Makes transactions that change bookmarks or placements take turns, until the
 * transaction ends. Call it first. Decisions like "that was the last copy, so
 * trash it" read several rows, which two browsers syncing at once would
 * otherwise get wrong. With one user, waiting a moment costs nothing.
 */
export async function lockBookmarkWrites(transaction: Db) {
  await transaction`select pg_advisory_xact_lock(${BOOKMARK_WRITES_KEY})`;
}
