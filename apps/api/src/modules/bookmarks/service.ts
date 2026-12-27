import { registrableDomain } from '@fav/shared';
import type { Db } from '../../db/client.ts';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import { bookmarksRepo, type BookmarkStateRow, type TrashReason } from './repo.ts';

export type BookmarksService = ReturnType<typeof createBookmarksService>;

export interface IncomingBookmark {
  normalizedUrl: string;
  url: string;
  title: string;
  /** When its source says it was saved. */
  addedAt: Date;
}

/**
 * The merged bookmarks (TD §3 "bookmarks"). Methods that take a transaction
 * are for other modules' writes; the caller holds `lockBookmarkWrites`.
 */
export function createBookmarksService({ clock }: { clock: Clock }) {
  return {
    async findStateByUrl(transaction: Db, normalizedUrl: string): Promise<BookmarkStateRow | null> {
      return bookmarksRepo(transaction).findStateByUrl(normalizedUrl);
    },

    /** Adds the bookmark for a URL seen for the first time, and returns its id. */
    async createFromSource(transaction: Db, { normalizedUrl, url, title, addedAt }: IncomingBookmark): Promise<string> {
      const currentTime = clock.now();

      const bookmarkId = newId();

      await bookmarksRepo(transaction).insert({
        id: bookmarkId,
        normalizedUrl,
        url,
        title,
        // normalizeUrl accepted the URL, so it has a host.
        domain: registrableDomain(url)!,
        // The date the user saved it, unless the browser's clock runs ahead.
        createdAt: addedAt < currentTime ? addedAt : currentTime,
        updatedAt: currentTime,
      });

      return bookmarkId;
    },

    async setTitleFromSource(transaction: Db, bookmarkId: string, title: string, editedAt: Date) {
      const currentTime = clock.now();

      // A browser clock that runs ahead must not win over every later edit.
      const cappedEditedAt = editedAt < currentTime ? editedAt : currentTime;

      await bookmarksRepo(transaction).setTitle(bookmarkId, title, cappedEditedAt, currentTime);
    },

    async trash(transaction: Db, bookmarkIds: string[], trashReason: TrashReason): Promise<string[]> {
      return bookmarksRepo(transaction).trash(bookmarkIds, trashReason, clock.now());
    },

    async restoreFromSource(transaction: Db, bookmarkId: string) {
      await bookmarksRepo(transaction).restore(bookmarkId, clock.now());
    },
  };
}
