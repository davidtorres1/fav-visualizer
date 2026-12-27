import type { Db } from '../../db/client.ts';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import type { BookmarksService, IncomingBookmark } from '../bookmarks/service.ts';
import { decideAfterRemoval, decideEvent } from './conflicts.ts';
import type { OpsService } from './ops-service.ts';
import { syncRepo, type BrowserCopy, type PlacementRow } from './repo.ts';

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
  opsService: OpsService;
}

/** The browser whose copies are written. */
export interface CopyOwner {
  deviceId: string;
  sourceId: string;
}

/**
 * The writes that events and snapshots share, for one source inside one
 * transaction. The caller holds `lockBookmarkWrites`.
 */
export function createCopyWriter(
  transaction: Db,
  { deviceId, sourceId }: CopyOwner,
  { clock, bookmarksService, opsService }: CopyWriterDeps,
) {
  const repo = syncRepo(transaction);

  const copyWriter = {
    /**
     * Records copies the server doesn't have yet. Returns how many: not those the
     * app is about to remove, whose bookmark was deleted for good. They would
     * bring it back.
     */
    async placeNewCopies(copiesToPlace: CopyToPlace[]): Promise<number> {
      const removeOps = await opsService.findRemoveOps(
        transaction,
        deviceId,
        copiesToPlace.map(({ browserCopy }) => browserCopy.nodeId),
      );

      const leavingNodeIds = new Set(removeOps.filter(({ isWaiting }) => isWaiting).map(({ nodeId }) => nodeId));

      const stayingCopies = copiesToPlace.filter(({ browserCopy }) => !leavingNodeIds.has(browserCopy.nodeId));

      const placedBookmarkIds = await copyWriter.placeCopies(stayingCopies);

      await opsService.skipCreateOps(transaction, deviceId, placedBookmarkIds);

      return stayingCopies.length;
    },

    /**
     * Records copies and links each to the bookmark of its URL, adding or
     * restoring that bookmark when the rules say so. Node ids must be unique.
     * Returns the bookmarks' ids.
     */
    async placeCopies(copiesToPlace: CopyToPlace[]): Promise<string[]> {
      const knownBookmarks = await bookmarksService.findStatesByUrl(
        transaction,
        copiesToPlace.map((copyToPlace) => copyToPlace.normalizedUrl),
      );

      const bookmarkIdsToRestore = new Set<string>();

      /** The app deleted their bookmark, and these copies are no wish to have it back. */
      const unwantedCopies: { nodeId: string; bookmarkId: string }[] = [];

      const newBookmarksByUrl = new Map<string, IncomingBookmark>();

      for (const { browserCopy, normalizedUrl, savedAt } of copiesToPlace) {
        const knownBookmark = knownBookmarks.get(normalizedUrl);

        if (knownBookmark) {
          if (decideEvent({ type: 'created', dateAdded: savedAt }, knownBookmark) === 'restore') {
            bookmarkIdsToRestore.add(knownBookmark.id);
          } else if (knownBookmark.status === 'trashed') {
            unwantedCopies.push({ nodeId: browserCopy.nodeId, bookmarkId: knownBookmark.id });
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
      const newPlacements = copiesToPlace.map(({ browserCopy, normalizedUrl }) => ({
        ...browserCopy,
        id: newId(),
        bookmarkId: knownBookmarks.get(normalizedUrl)?.id ?? newBookmarkIds.get(normalizedUrl)!,
      }));

      await repo.upsertPlacements(sourceId, newPlacements, clock.now());

      // Unless a newer copy among these did bring it back.
      const nodeIdsToRemove = unwantedCopies
        .filter(({ bookmarkId }) => !bookmarkIdsToRestore.has(bookmarkId))
        .map(({ nodeId }) => nodeId);

      await opsService.enqueueRemoveOpsForNodes(transaction, sourceId, nodeIdsToRemove);

      return [...new Set(newPlacements.map((newPlacement) => newPlacement.bookmarkId))];
    },

    /**
     * Forgets copies the browser no longer has. Those that the app removed don't
     * count as deleted by the user: the bookmark may have been restored since.
     */
    async removeCopies(removedPlacements: PlacementRow[]) {
      await repo.deletePlacements(removedPlacements.map((placement) => placement.id));

      const removeOps = await opsService.findRemoveOps(
        transaction,
        deviceId,
        removedPlacements.map((placement) => placement.nodeId),
      );

      const nodeIdsRemovedByApp = new Set(removeOps.map((removeOp) => removeOp.nodeId));

      const deletedByUser = removedPlacements.filter(({ nodeId }) => !nodeIdsRemovedByApp.has(nodeId));

      await copyWriter.trashOrphans([...new Set(deletedByUser.map((placement) => placement.bookmarkId))]);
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

  return copyWriter;
}
