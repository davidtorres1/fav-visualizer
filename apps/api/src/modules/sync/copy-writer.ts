import type { Db } from '../../db/client.ts';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import type { BookmarksService, IncomingBookmark } from '../bookmarks/service.ts';
import { decideAfterRemoval, decideEvent } from './conflicts.ts';
import { syncRepo, type BrowserCopy } from './repo.ts';

/** A browser's copy that needs linking to the bookmark of its URL. */
export interface CopyToPlace {
  browserCopy: BrowserCopy;
  normalizedUrl: string;
  /** When the user saved this URL, as far as the browser can tell. */
  savedAt: Date;
}

export interface CopyWriterDeps {
  clock: Clock;
  bookmarksService: BookmarksService;
}

/**
 * The writes that events and snapshots share, for one source inside one
 * transaction. The caller holds `lockBookmarkWrites`.
 */
export function createCopyWriter(transaction: Db, sourceId: string, { clock, bookmarksService }: CopyWriterDeps) {
  const repo = syncRepo(transaction);

  return {
    /**
     * Records copies and links each to the bookmark of its URL, adding or
     * restoring that bookmark when the rules say so. Node ids must be unique.
     */
    async placeCopies(copiesToPlace: CopyToPlace[]) {
      const knownBookmarks = await bookmarksService.findStatesByUrl(
        transaction,
        copiesToPlace.map((copyToPlace) => copyToPlace.normalizedUrl),
      );

      const bookmarkIdsToRestore = new Set<string>();

      const newBookmarksByUrl = new Map<string, IncomingBookmark>();

      for (const { browserCopy, normalizedUrl, savedAt } of copiesToPlace) {
        const knownBookmark = knownBookmarks.get(normalizedUrl);

        if (knownBookmark) {
          if (decideEvent({ type: 'created', dateAdded: savedAt }, knownBookmark) === 'restore') {
            bookmarkIdsToRestore.add(knownBookmark.id);
          }
        } else if (!newBookmarksByUrl.has(normalizedUrl)) {
          newBookmarksByUrl.set(normalizedUrl, {
            normalizedUrl,
            url: browserCopy.url,
            title: browserCopy.title,
            addedAt: savedAt,
          });
        }
      }

      await bookmarksService.restoreFromSource(transaction, [...bookmarkIdsToRestore]);

      const newBookmarkIds = await bookmarksService.createFromSource(transaction, [...newBookmarksByUrl.values()]);

      // Also for copies whose bookmark stays in the trash: the browser does have
      // them, and the server should know.
      await repo.upsertPlacements(
        sourceId,
        copiesToPlace.map(({ browserCopy, normalizedUrl }) => ({
          ...browserCopy,
          id: newId(),
          bookmarkId: knownBookmarks.get(normalizedUrl)?.id ?? newBookmarkIds.get(normalizedUrl)!,
        })),
        clock.now(),
      );
    },

    /** Rule 3, for bookmarks that just lost a copy. */
    async trashOrphans(bookmarkIds: string[]) {
      const placementCounts = await repo.countPlacements(bookmarkIds);

      const orphanedIds = bookmarkIds.filter(
        (bookmarkId) => decideAfterRemoval(placementCounts.get(bookmarkId) ?? 0) === 'trash',
      );

      await bookmarksService.trash(transaction, orphanedIds, 'source_removed');
    },
  };
}
