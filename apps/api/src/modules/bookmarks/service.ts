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
    /** The bookmarks that exist for these URLs, by normalized URL. */
    async findStatesByUrl(transaction: Db, normalizedUrls: string[]): Promise<Map<string, BookmarkStateRow>> {
      const bookmarkStates = await bookmarksRepo(transaction).findStatesByUrl(normalizedUrls);

      return new Map(bookmarkStates.map((bookmarkState) => [bookmarkState.normalizedUrl, bookmarkState]));
    },

    /** Adds bookmarks for URLs seen for the first time. Returns their ids by normalized URL. */
    async createFromSource(transaction: Db, incomingBookmarks: IncomingBookmark[]): Promise<Map<string, string>> {
      const currentTime = clock.now();

      const newBookmarks = incomingBookmarks.map(({ normalizedUrl, url, title, addedAt }) => ({
        id: newId(),
        normalizedUrl,
        url,
        title,
        // normalizeUrl accepted the URL, so it has a host.
        domain: registrableDomain(url)!,
        // The date the user saved it, unless the browser's clock runs ahead.
        createdAt: addedAt < currentTime ? addedAt : currentTime,
        updatedAt: currentTime,
      }));

      await bookmarksRepo(transaction).insertMany(newBookmarks);

      return new Map(newBookmarks.map((newBookmark) => [newBookmark.normalizedUrl, newBookmark.id]));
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

    /** For a title nobody edited before, when the time of this edit isn't known either. */
    async setUndatedTitleFromSource(transaction: Db, bookmarkId: string, title: string) {
      await bookmarksRepo(transaction).setTitle(bookmarkId, title, null, clock.now());
    },

    async restoreFromSource(transaction: Db, bookmarkIds: string[]) {
      await bookmarksRepo(transaction).restore(bookmarkIds, clock.now());
    },
  };
}
