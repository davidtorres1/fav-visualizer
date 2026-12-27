import { normalizeUrl, type EventsResponse, type SyncEvent } from '@fav/shared';
import type { Db, DbPool } from '../../db/client.ts';
import { withTxRetry } from '../../db/errors.ts';
import { lockBookmarkWrites } from '../../db/locks.ts';
import { AppError } from '../../lib/app-error.ts';
import { cleanText } from '../../lib/clean-text.ts';
import { newId } from '../../lib/ids.ts';
import { decideTitle } from './conflicts.ts';
import { createCopyWriter, type CopyOwner, type CopyWriterDeps } from './copy-writer.ts';
import type { OpRow } from './ops-repo.ts';
import { syncRepo, type BrowserCopy, type PlacementRow } from './repo.ts';

type EventOfType<EventType extends SyncEvent['type']> = Extract<SyncEvent, { type: EventType }>;

export interface SyncServiceDeps extends CopyWriterDeps {
  db: DbPool;
}

export type SyncService = ReturnType<typeof createSyncService>;

/** Turns what browsers report into placements and merged bookmarks (TD §3.1). */
export function createSyncService({ db, ...copyWriterDeps }: SyncServiceDeps) {
  const { clock, bookmarksService, opsService } = copyWriterDeps;

  return {
    /** Applies a batch in order, all or nothing. Events already processed are skipped. */
    async ingestEvents(deviceId: string, syncEvents: SyncEvent[]): Promise<EventsResponse> {
      return withTxRetry(() =>
        db.begin(async (transaction) => {
          await lockBookmarkWrites(transaction);

          const repo = syncRepo(transaction);

          const sourceId = await repo.findBrowserSourceId(deviceId);

          // Disconnected since the request was authenticated.
          if (sourceId === null) {
            throw new AppError('DEVICE_REVOKED', 401, 'This browser was disconnected. Pair it again to keep syncing.');
          }

          const newEventIds = await repo.recordNewEvents(
            deviceId,
            syncEvents.map((syncEvent) => syncEvent.eventId),
            clock.now(),
          );

          const acceptedCount = newEventIds.size;

          const eventApplier = createEventApplier(transaction, { deviceId, sourceId });

          for (const syncEvent of syncEvents) {
            // Deleting it from the set also skips an id repeated within the batch.
            if (newEventIds.delete(syncEvent.eventId.toLowerCase())) {
              await eventApplier.apply(syncEvent);
            }
          }

          await eventApplier.finish();

          await repo.setLastSynced(sourceId, clock.now());

          return { accepted: acceptedCount, duplicates: syncEvents.length - acceptedCount };
        }),
      );
    },
  };

  /** Applies events of one browser inside one transaction. */
  function createEventApplier(transaction: Db, { deviceId, sourceId }: CopyOwner) {
    const repo = syncRepo(transaction);

    const copyWriter = createCopyWriter(transaction, { deviceId, sourceId }, copyWriterDeps);

    return {
      finish: () => copyWriter.announceChanges(),

      async apply(syncEvent: SyncEvent) {
        const knownPlacement = await repo.findPlacement(sourceId, cleanText(syncEvent.nodeId));

        if (syncEvent.type === 'created') {
          await applyCreated(syncEvent, knownPlacement);

          return;
        }

        // About a node the server never heard of, or can't store. The next snapshot
        // settles it, unless the event says enough to add it.
        if (!knownPlacement) {
          const createdEvent = syncEvent.type === 'changed' ? toCreatedEvent(syncEvent) : null;

          if (createdEvent) {
            await applyCreated(createdEvent, null);
          }

          return;
        }

        // Rule 1: decided from the status alone, which is all these types need.
        if (syncEvent.type !== 'removed' && knownPlacement.bookmarkStatus === 'trashed') {
          return;
        }

        copyWriter.noteChanges([knownPlacement.bookmarkId]);

        switch (syncEvent.type) {
          case 'changed':
            await applyChanged(syncEvent, knownPlacement);

            break;
          case 'moved':
            await repo.movePlacement(
              knownPlacement.id,
              cleanText(syncEvent.parentNodeId),
              syncEvent.folderPath.map(cleanText),
              clock.now(),
            );

            break;
          case 'removed':
            await opsService.repeatSkippedCreateOp(
              transaction,
              deviceId,
              knownPlacement.id,
              new Date(syncEvent.occurredAt),
            );

            await copyWriter.removeCopies([knownPlacement]);

            break;
        }
      },
    };

    async function applyCreated(createdEvent: EventOfType<'created'>, knownPlacement: PlacementRow | null) {
      const browserCopy: BrowserCopy = {
        nodeId: cleanText(createdEvent.nodeId),
        parentNodeId: cleanText(createdEvent.parentNodeId),
        url: cleanText(createdEvent.url),
        title: cleanText(createdEvent.title),
        folderPath: createdEvent.folderPath.map(cleanText),
        dateAdded: new Date(createdEvent.dateAdded),
      };

      const createOp =
        createdEvent.originOpId === undefined
          ? null
          : await opsService.findCreateOp(transaction, deviceId, createdEvent.originOpId);

      // Another URL means that the node isn't what the op asked for.
      if (createOp && isSameBookmark(createOp.payload.url!, browserCopy.url)) {
        // The ack came first, and the title may have changed since.
        const currentTitle = knownPlacement?.title ?? browserCopy.title;

        await applyCreatedByOp({ ...browserCopy, title: currentTitle }, createOp);

        return;
      }

      await placeCopy(browserCopy, browserCopy.dateAdded, knownPlacement);
    }

    /** Echo guard: the app added this node, so it belongs to the op's bookmark, whatever happened to that. */
    async function applyCreatedByOp(browserCopy: BrowserCopy, createOp: OpRow) {
      const laterRemoveOps = (await opsService.findRemoveOps(transaction, deviceId, [browserCopy.nodeId])).filter(
        (removeOp) => removeOp.id > createOp.id,
      );

      // The browser did the op's undoing too, before this event arrived.
      if (laterRemoveOps.some((removeOp) => !removeOp.isWaiting)) {
        return;
      }

      if (await bookmarksService.exists(transaction, createOp.bookmarkId)) {
        await repo.upsertPlacements(
          sourceId,
          [{ ...browserCopy, id: newId(), bookmarkId: createOp.bookmarkId }],
          clock.now(),
        );

        copyWriter.noteChanges([createOp.bookmarkId]);
      }

      await opsService.settleCreateOp(transaction, deviceId, createOp.id, browserCopy.nodeId);
    }

    async function applyChanged(changedEvent: EventOfType<'changed'>, knownPlacement: PlacementRow) {
      const newUrl = changedEvent.url === undefined ? knownPlacement.url : cleanText(changedEvent.url);

      const newTitle = changedEvent.title === undefined ? knownPlacement.title : cleanText(changedEvent.title);

      const occurredAt = new Date(changedEvent.occurredAt);

      if (!isSameBookmark(newUrl, knownPlacement.url)) {
        // For the new URL, this is the moment the user saved it.
        await placeCopy({ ...knownPlacement, url: newUrl, title: newTitle }, occurredAt, knownPlacement);

        return;
      }

      await repo.updatePlacementText(knownPlacement.id, newUrl, newTitle, clock.now());

      const { id: placementId, bookmarkId, bookmarkTitle, titleUpdatedAt } = knownPlacement;

      if (newTitle === knownPlacement.title || newTitle === bookmarkTitle) {
        return;
      }

      const isEcho = await opsService.isOutdatedAppTitle(transaction, deviceId, knownPlacement.nodeId, newTitle);

      if (!isEcho && decideTitle(occurredAt, titleUpdatedAt) === 'event') {
        await bookmarksService.setTitleFromSource(transaction, bookmarkId, newTitle, occurredAt);

        await opsService.enqueueUpdateOps(transaction, [{ bookmarkId, title: newTitle }]);

        return;
      }

      // The browser has to take the newer title, unless that is on its way already.
      await opsService.enqueueUpdateOps(transaction, [{ bookmarkId, title: bookmarkTitle, onlyPlacementId: placementId }]);
    }

    /** Records a browser's copy, or drops it when its URL isn't one this tool manages. */
    async function placeCopy(browserCopy: BrowserCopy, savedAt: Date, knownPlacement: PlacementRow | null) {
      const normalizedUrl = normalizeUrl(browserCopy.url);

      // `javascript:`, `chrome:` and the like aren't bookmarks this tool manages.
      if (!normalizedUrl.ok) {
        if (knownPlacement) {
          await copyWriter.removeCopies([knownPlacement]);
        }

        return;
      }

      const copyToPlace = { browserCopy, normalizedUrl: normalizedUrl.key, savedAt };

      if (!knownPlacement) {
        const removeOps = await opsService.findRemoveOps(transaction, deviceId, [browserCopy.nodeId]);

        // The app removed it while this event was on its way.
        if (removeOps.some((removeOp) => !removeOp.isWaiting)) {
          return;
        }

        await copyWriter.placeNewCopies([copyToPlace]);

        return;
      }

      await copyWriter.placeCopies([copyToPlace]);

      if (knownPlacement.normalizedUrl !== normalizedUrl.key) {
        await copyWriter.trashOrphans([knownPlacement.bookmarkId]);
      }
    }
  }
}

function isSameBookmark(leftUrl: string, rightUrl: string): boolean {
  const [leftResult, rightResult] = [normalizeUrl(leftUrl), normalizeUrl(rightUrl)];

  return leftResult.ok && rightResult.ok && leftResult.key === rightResult.key;
}

/** A change of a node the server doesn't have, as if it were new. Null if the event doesn't say where it is. */
function toCreatedEvent(changedEvent: EventOfType<'changed'>): EventOfType<'created'> | null {
  const { url, title, parentNodeId, folderPath, dateAdded, ...eventBase } = changedEvent;

  if (
    url === undefined ||
    title === undefined ||
    parentNodeId === undefined ||
    folderPath === undefined ||
    dateAdded === undefined
  ) {
    return null;
  }

  return { ...eventBase, type: 'created', url, title, parentNodeId, folderPath, dateAdded };
}
