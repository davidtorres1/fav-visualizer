import { normalizeUrl, type EventsResponse, type SyncEvent } from '@fav/shared';
import type { Db, DbPool } from '../../db/client.ts';
import { withTxRetry } from '../../db/errors.ts';
import { lockBookmarkWrites } from '../../db/locks.ts';
import { AppError } from '../../lib/app-error.ts';
import { cleanText } from '../../lib/clean-text.ts';
import type { Clock } from '../../lib/clock.ts';
import type { BookmarksService } from '../bookmarks/service.ts';
import { decideTitle } from './conflicts.ts';
import { createCopyWriter } from './copy-writer.ts';
import { syncRepo, type BrowserCopy, type PlacementRow } from './repo.ts';

type EventOfType<EventType extends SyncEvent['type']> = Extract<SyncEvent, { type: EventType }>;

export interface SyncServiceDeps {
  db: DbPool;
  clock: Clock;
  bookmarksService: BookmarksService;
}

export type SyncService = ReturnType<typeof createSyncService>;

/** Turns what browsers report into placements and merged bookmarks (TD §3.1). */
export function createSyncService({ db, clock, bookmarksService }: SyncServiceDeps) {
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

          const eventApplier = createEventApplier(transaction, sourceId);

          for (const syncEvent of syncEvents) {
            // Deleting it from the set also skips an id repeated within the batch.
            if (newEventIds.delete(syncEvent.eventId.toLowerCase())) {
              await eventApplier.apply(syncEvent);
            }
          }

          await repo.setLastSynced(sourceId, clock.now());

          return { accepted: acceptedCount, duplicates: syncEvents.length - acceptedCount };
        }),
      );
    },
  };

  /** Applies events of one browser inside one transaction. */
  function createEventApplier(transaction: Db, sourceId: string) {
    const repo = syncRepo(transaction);

    const copyWriter = createCopyWriter(transaction, sourceId, { clock, bookmarksService });

    return {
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
            await removePlacement(knownPlacement);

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

      await placeCopy(browserCopy, browserCopy.dateAdded, knownPlacement);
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

      const titleChanged = newTitle !== knownPlacement.title;

      if (titleChanged && decideTitle(occurredAt, knownPlacement.titleUpdatedAt) === 'event') {
        await bookmarksService.setTitleFromSource(transaction, knownPlacement.bookmarkId, newTitle, occurredAt);
      }
    }

    /** Records a browser's copy, or drops it when its URL isn't one this tool manages. */
    async function placeCopy(browserCopy: BrowserCopy, savedAt: Date, knownPlacement: PlacementRow | null) {
      const normalizedUrl = normalizeUrl(browserCopy.url);

      // `javascript:`, `chrome:` and the like aren't bookmarks this tool manages.
      if (!normalizedUrl.ok) {
        if (knownPlacement) {
          await removePlacement(knownPlacement);
        }

        return;
      }

      await copyWriter.placeCopies([{ browserCopy, normalizedUrl: normalizedUrl.key, savedAt }]);

      if (knownPlacement && knownPlacement.normalizedUrl !== normalizedUrl.key) {
        await copyWriter.trashOrphans([knownPlacement.bookmarkId]);
      }
    }

    async function removePlacement(knownPlacement: PlacementRow) {
      await repo.deletePlacements([knownPlacement.id]);

      await copyWriter.trashOrphans([knownPlacement.bookmarkId]);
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
