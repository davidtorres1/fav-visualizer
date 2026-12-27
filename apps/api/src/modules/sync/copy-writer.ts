import type { Db } from '../../db/client.ts';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import type { BookmarksService, IncomingBookmark } from '../bookmarks/service.ts';
import type { Notifier } from '../realtime/notifier.ts';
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
  notifier: Notifier;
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
  { clock, bookmarksService, opsService, notifier }: CopyWriterDeps,
) {
  const repo = syncRepo(transaction);

  const changedBookmarkIds = new Set<string>();

  /** The nodes that the app is about to remove. */
  async function findLeavingNodeIds(copiesToPlace: CopyToPlace[]): Promise<Set<string>> {
    const removeOps = await opsService.findRemoveOps(
      transaction,
      deviceId,
      copiesToPlace.map(({ browserCopy }) => browserCopy.nodeId),
    );

    return new Set(removeOps.filter(({ isWaiting }) => isWaiting).map(({ nodeId }) => nodeId));
  }

  const copyWriter = {
    /** Remembers bookmarks whose copies or fields changed, for `announceChanges`. */
    noteChanges(bookmarkIds: string[]) {
      for (const bookmarkId of bookmarkIds) {
        changedBookmarkIds.add(bookmarkId);
      }
    },

    /** Tells the web app, once everything is written. */
    async announceChanges() {
      if (changedBookmarkIds.size > 0) {
        await notifier.notify(transaction, { type: 'bookmarks_changed', ids: [...changedBookmarkIds] });
      }
    },

    /**
     * Records copies the server doesn't have yet. Returns how many: not those the
     * app is about to remove, whose bookmark was deleted for good. They would
     * bring it back.
     */
    async placeNewCopies(copiesToPlace: CopyToPlace[]): Promise<number> {
      const leavingNodeIds = await findLeavingNodeIds(copiesToPlace);

      const stayingCopies = copiesToPlace.filter(({ browserCopy }) => !leavingNodeIds.has(browserCopy.nodeId));

      await copyWriter.placeCopies(stayingCopies);

      return stayingCopies.length;
    },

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

      copyWriter.noteChanges(newPlacements.map((newPlacement) => newPlacement.bookmarkId));

      const leavingNodeIds = await findLeavingNodeIds(copiesToPlace);

      // The browser has these now, so adding them would make a second copy.
      const keptPlacements = newPlacements.filter(({ nodeId }) => !leavingNodeIds.has(nodeId));

      await opsService.skipCreateOps(
        transaction,
        deviceId,
        keptPlacements.map((keptPlacement) => keptPlacement.bookmarkId),
      );
    },

    /** Forgets copies the browser no longer has. */
    async removeCopies(removedPlacements: PlacementRow[]) {
      await repo.deletePlacements(removedPlacements.map((placement) => placement.id));

      await copyWriter.trashOrphans([...new Set(removedPlacements.map((placement) => placement.bookmarkId))]);
    },

    /** Rule 3, for bookmarks that just lost a copy. */
    async trashOrphans(bookmarkIds: string[]) {
      copyWriter.noteChanges(bookmarkIds);

      const placementCounts = await repo.countPlacements(bookmarkIds);

      const orphanedIds = bookmarkIds.filter(
        (bookmarkId) => decideAfterRemoval(placementCounts.get(bookmarkId) ?? 0) === 'trash',
      );

      await bookmarksService.trash(transaction, orphanedIds, 'source_removed');
    },
  };

  return copyWriter;
}
