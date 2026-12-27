import { normalizeUrl, type SnapshotDoneResponse, type SnapshotPartResponse, type SnapshotRequest } from '@fav/shared';
import { isDeepStrictEqual } from 'node:util';
import type { Db, DbPool } from '../../db/client.ts';
import { withTxRetry } from '../../db/errors.ts';
import { lockBookmarkWrites } from '../../db/locks.ts';
import { AppError } from '../../lib/app-error.ts';
import { cleanText } from '../../lib/clean-text.ts';
import { createCopyWriter, type CopyOwner, type CopyToPlace, type CopyWriterDeps } from './copy-writer.ts';
import { syncRepo, type BrowserCopy, type PlacementRow, type StagedCopy } from './repo.ts';

export type SnapshotService = ReturnType<typeof createSnapshotService>;

type SnapshotPartResult =
  | { isDone: false; response: SnapshotPartResponse }
  | { isDone: true; response: SnapshotDoneResponse };

/** Takes in full snapshots, the safety net for changes that events missed (TD §3.1). */
export function createSnapshotService({ db, ...copyWriterDeps }: CopyWriterDeps & { db: DbPool }) {
  const { clock, bookmarksService, opsService } = copyWriterDeps;

  return {
    /** Stores a part. The last one also makes the server's copies match the snapshot. */
    async ingestPart(deviceId: string, snapshotPart: SnapshotRequest): Promise<SnapshotPartResult> {
      const { snapshotId, part, totalParts, appFolderNodeId } = snapshotPart;

      if (part > totalParts) {
        throw new AppError('VALIDATION_FAILED', 400, `There is no part ${part} in a snapshot of ${totalParts}.`);
      }

      const browserCopies = toBrowserCopies(snapshotPart);

      if (part < totalParts) {
        // Another snapshot of this browser may be ending, and lock the same rows in another order.
        await withTxRetry(() =>
          db.begin(async (transaction) => {
            // Disconnected since the request was authenticated. Nothing would delete the part.
            if (!(await syncRepo(transaction).holdDevice(deviceId))) {
              throw deviceRevoked();
            }

            await stagePart(transaction, deviceId, snapshotPart, browserCopies);
          }),
        );

        return { isDone: false, response: { received: browserCopies.length } };
      }

      const reconcileCounts = await withTxRetry(() =>
        db.begin(async (transaction) => {
          await lockBookmarkWrites(transaction);

          const repo = syncRepo(transaction);

          const sourceId = await repo.findBrowserSourceId(deviceId);

          // Disconnected since the request was authenticated.
          if (sourceId === null) {
            throw deviceRevoked();
          }

          // A finished snapshot is remembered like an event. Without that, a resent
          // last part would look like a browser that lost all the other parts.
          const newSnapshotIds = await repo.recordNewEvents(deviceId, [snapshotId], clock.now());

          if (newSnapshotIds.size === 0) {
            return { created: 0, updated: 0, removed: 0 };
          }

          await stagePart(transaction, deviceId, snapshotPart, browserCopies);

          // Read once: checked and applied must be the same rows, or a snapshot that
          // starts meanwhile could clear the parts in between.
          const stagedCopies = await repo.findStagedCopies(deviceId, snapshotId);

          if (!hasEveryPart(stagedCopies, totalParts)) {
            throw new AppError('SNAPSHOT_INCOMPLETE', 409, 'Some parts of this snapshot are missing. Start a new one.');
          }

          const appliedCounts = await reconcile(transaction, { deviceId, sourceId }, stagedCopies);

          await repo.deleteStagedCopies(deviceId, snapshotId);

          if (appFolderNodeId !== undefined) {
            await repo.setAppFolder(deviceId, cleanText(appFolderNodeId));
          }

          await repo.setLastSynced(sourceId, clock.now());

          return appliedCounts;
        }),
      );

      return { isDone: true, response: reconcileCounts };
    },
  };

  async function stagePart(
    transaction: Db,
    deviceId: string,
    { snapshotId, part }: SnapshotRequest,
    browserCopies: BrowserCopy[],
  ) {
    const repo = syncRepo(transaction);

    if (part === 1) {
      await repo.deleteOtherSnapshots(deviceId, snapshotId);
    }

    await repo.stageCopies(deviceId, snapshotId, part, browserCopies, clock.now());
  }

  async function reconcile(
    transaction: Db,
    copyOwner: CopyOwner,
    stagedCopies: BrowserCopy[],
  ): Promise<SnapshotDoneResponse> {
    const repo = syncRepo(transaction);

    const copyWriter = createCopyWriter(transaction, copyOwner, copyWriterDeps);

    const unseenPlacements = new Map(
      (await repo.findPlacements(copyOwner.sourceId)).map((placement) => [placement.nodeId, placement]),
    );

    const newCopies: CopyToPlace[] = [];

    const changedCopies: CopyToPlace[] = [];

    const bookmarkIdsLosingCopy = new Set<string>();

    const newTitles = new Map<string, string>();

    const losingPlacements: PlacementRow[] = [];

    for (const browserCopy of stagedCopies) {
      const normalizedUrl = normalizeUrl(browserCopy.url);

      // Left in `unseenPlacements`, so a node that became a `javascript:` one is removed.
      if (!normalizedUrl.ok) {
        continue;
      }

      const knownPlacement = unseenPlacements.get(browserCopy.nodeId);

      unseenPlacements.delete(browserCopy.nodeId);

      if (!knownPlacement) {
        newCopies.push({ browserCopy, normalizedUrl: normalizedUrl.key, savedAt: browserCopy.dateAdded });

        continue;
      }

      // Rule 1, as for `changed` and `moved` events.
      if (knownPlacement.bookmarkStatus === 'trashed' || !differs(browserCopy, knownPlacement)) {
        continue;
      }

      // An edit to the URL of a deleted bookmark counts as saving it now. Its real
      // time isn't known, and restoring too much beats removing what the user kept.
      changedCopies.push({ browserCopy, normalizedUrl: normalizedUrl.key, savedAt: clock.now() });

      if (normalizedUrl.key !== knownPlacement.normalizedUrl) {
        bookmarkIdsLosingCopy.add(knownPlacement.bookmarkId);
      } else if (browserCopy.title !== knownPlacement.title) {
        // A snapshot can't tell when a title was edited, so any edit with a known date wins.
        if (knownPlacement.titleUpdatedAt === null) {
          newTitles.set(knownPlacement.bookmarkId, browserCopy.title);
        } else {
          losingPlacements.push(knownPlacement);
        }
      }
    }

    const createdCount = await copyWriter.placeNewCopies(newCopies);

    await copyWriter.placeCopies(changedCopies);

    const titleEdits = [...newTitles].map(([bookmarkId, title]) => ({ bookmarkId, title }));

    await bookmarksService.setUndatedTitlesFromSource(transaction, titleEdits);

    await opsService.enqueueUpdateOps(transaction, [
      ...titleEdits,
      ...losingPlacements.map(({ id, bookmarkId, bookmarkTitle }) => ({
        bookmarkId,
        title: bookmarkTitle,
        onlyPlacementId: id,
      })),
    ]);

    const removedPlacements = [...unseenPlacements.values()];

    await copyWriter.removeCopies(removedPlacements);

    await copyWriter.trashOrphans([...bookmarkIdsLosingCopy]);

    await copyWriter.announceChanges();

    return { created: createdCount, updated: changedCopies.length, removed: removedPlacements.length };
  }
}

function deviceRevoked() {
  return new AppError('DEVICE_REVOKED', 401, 'This browser was disconnected. Pair it again to keep syncing.');
}

/** Exactly parts 1 to `totalParts`. Only the last may be empty: a browser without bookmarks. */
function hasEveryPart(stagedCopies: StagedCopy[], totalParts: number): boolean {
  const stagedParts = new Set(stagedCopies.map((stagedCopy) => stagedCopy.part)).add(totalParts);

  return stagedParts.size === totalParts && Math.max(...stagedParts) === totalParts;
}

/** The part's nodes as storable copies. A node listed twice counts once, the last time. */
function toBrowserCopies({ nodes }: SnapshotRequest): BrowserCopy[] {
  const copiesByNodeId = new Map(
    nodes.map((snapshotNode) => {
      const nodeId = cleanText(snapshotNode.nodeId);

      const browserCopy: BrowserCopy = {
        nodeId,
        parentNodeId: cleanText(snapshotNode.parentNodeId),
        url: cleanText(snapshotNode.url),
        title: cleanText(snapshotNode.title),
        folderPath: snapshotNode.folderPath.map(cleanText),
        dateAdded: new Date(snapshotNode.dateAdded),
      };

      return [nodeId, browserCopy];
    }),
  );

  return [...copiesByNodeId.values()];
}

function differs(browserCopy: BrowserCopy, knownPlacement: PlacementRow): boolean {
  return (
    browserCopy.url !== knownPlacement.url ||
    browserCopy.title !== knownPlacement.title ||
    browserCopy.parentNodeId !== knownPlacement.parentNodeId ||
    !isDeepStrictEqual(browserCopy.folderPath, knownPlacement.folderPath)
  );
}
