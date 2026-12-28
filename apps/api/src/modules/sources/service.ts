import { normalizeUrl, type Source, type SourceSyncBatch, type SourceSyncResponse } from '@fav/shared';
import { isDeepStrictEqual } from 'node:util';
import type { Db, DbPool } from '../../db/client.ts';
import { AppError } from '../../lib/app-error.ts';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import type { BookmarksService } from '../bookmarks/service.ts';
import { cutToExcerpt, hashExcerpt } from '../content/extract.ts';
import { contentRepo } from '../content/repo.ts';
import type { DevicesService } from '../devices/service.ts';
import type { Notifier } from '../realtime/notifier.ts';
import { decideAfterRemoval } from '../sync/conflicts.ts';
import { syncRepo } from '../sync/repo.ts';
import type { DrainScheduler } from '../tagging/drain-scheduler.ts';
import { sourceDefinitions } from './registry.ts';
import { sourcesRepo, type KnownPlacement, type SourceRow } from './repo.ts';
import type { PlacementInput } from './source-definition.ts';

export interface SourcesServiceDeps {
  db: DbPool;
  clock: Clock;
  notifier: Notifier;
  bookmarksService: BookmarksService;
  devicesService: Pick<DevicesService, 'revoke'>;
  drainScheduler: Pick<DrainScheduler, 'scheduleDrain'>;
}

/** An item the server didn't have, and when it counts as saved. */
interface NewItem {
  placementInput: PlacementInput;
  savedAt: Date;
}

export type SourcesService = ReturnType<typeof createSourcesService>;

/** Where bookmarks come from, and the ingest that all read-only sources share (TD §3.2). */
export function createSourcesService({
  db,
  clock,
  notifier,
  bookmarksService,
  devicesService,
  drainScheduler,
}: SourcesServiceDeps) {
  return {
    async list(): Promise<Source[]> {
      return (await sourcesRepo(db).list()).map(toSource);
    },

    /** Its bookmarks stay, also those without a copy anywhere else. For a browser, this disconnects it. */
    async remove(sourceId: string) {
      const foundSource = await sourcesRepo(db).find(sourceId);

      if (!foundSource) {
        throw new AppError('NOT_FOUND', 404, 'This source doesn’t exist.');
      }

      if (foundSource.deviceId !== null) {
        await devicesService.revoke(foundSource.deviceId);

        return;
      }

      await bookmarksService.writeAlone(async (transaction) => {
        await sourcesRepo(transaction).delete(sourceId);

        await notifier.notify(transaction, { type: 'devices_changed' });

        // Each of its bookmarks lost a source.
        await notifier.notify(transaction, { type: 'bookmarks_changed', ids: [] });
      });
    },

    /** Applies a part of a run. Sending it again changes nothing. */
    async ingestBatch(sourceBatch: SourceSyncBatch): Promise<SourceSyncResponse> {
      const { kind, runId, account, items, final, reachedEnd } = sourceBatch;

      const { nameSource, toPlacement } = sourceDefinitions[kind];

      // An item listed twice counts once.
      const inputsByExternalId = new Map(
        items.map(toPlacement).map((placementInput) => [placementInput.externalId, placementInput]),
      );

      const externalIds = [...inputsByExternalId.keys()];

      return bookmarksService.writeAlone(async (transaction) => {
        const repo = sourcesRepo(transaction);

        const sourceId = await repo.upsertForAccount(
          newId(),
          { kind, accountId: account.id, accountHandle: account.handle, name: nameSource(account.handle) },
          clock.now(),
        );

        const knownPlacements = new Map(
          (await repo.findPlacements(sourceId, externalIds)).map((placement) => [placement.externalId, placement]),
        );

        const newInputs: PlacementInput[] = [];

        const changedPlacements: { knownPlacement: KnownPlacement; placementInput: PlacementInput }[] = [];

        for (const placementInput of inputsByExternalId.values()) {
          const knownPlacement = knownPlacements.get(placementInput.externalId);

          if (!knownPlacement) {
            newInputs.push(placementInput);
          } else if (differs(placementInput, knownPlacement)) {
            changedPlacements.push({ knownPlacement, placementInput });
          }
        }

        const newItems = await dateNewItems(transaction, { sourceId, runId, externalIds, newInputs, knownPlacements });

        const newBookmarkIds = await placeNewItems(transaction, sourceId, newItems);

        const changedBookmarkIds = await updateItems(transaction, changedPlacements);

        await repo.markSeen(sourceId, externalIds, runId);

        const losingBookmarkIds = final && reachedEnd ? await dropUnseen(transaction, sourceId, runId) : [];

        const touchedBookmarkIds = [...new Set([...newBookmarkIds, ...changedBookmarkIds, ...losingBookmarkIds])];

        if (touchedBookmarkIds.length > 0) {
          await notifier.notify(transaction, { type: 'bookmarks_changed', ids: touchedBookmarkIds });
        }

        // Its last sync, and maybe its count.
        await notifier.notify(transaction, { type: 'devices_changed' });

        if (newBookmarkIds.length > 0) {
          await drainScheduler.scheduleDrain(transaction);
        }

        return {
          created: newInputs.length,
          updated: changedPlacements.length,
          removed: losingBookmarkIds.length,
        };
      });
    },
  };

  /**
   * When new items count as saved. A source only tells the order, the latest saved
   * first, and a long list comes in several batches: each goes below the one before.
   */
  async function dateNewItems(
    transaction: Db,
    {
      sourceId,
      runId,
      externalIds,
      newInputs,
      knownPlacements,
    }: {
      sourceId: string;
      runId: string;
      externalIds: string[];
      newInputs: PlacementInput[];
      knownPlacements: Map<string, KnownPlacement>;
    },
  ): Promise<NewItem[]> {
    if (newInputs.length === 0) {
      return [];
    }

    const repo = sourcesRepo(transaction);

    const currentTime = clock.now();

    const knownTimes = [...knownPlacements.values()].map(({ createdAt }) => createdAt.getTime());

    const lastKnownIndex = externalIds.findLastIndex((externalId) => knownPlacements.has(externalId));

    const dateBelow = (earliestTimes: number[]) =>
      earliestTimes.length === 0 ? currentTime : new Date(Math.min(currentTime.getTime(), Math.min(...earliestTimes) - 1));

    // Saved since the last run: below what this run added so far, above what was known.
    const earliestAdded =
      knownTimes.length === 0 ? null : await repo.findEarliestSeen(sourceId, runId, new Date(Math.max(...knownTimes)));

    const recentDate = dateBelow(earliestAdded === null ? [] : [earliestAdded.getTime()]);

    // With nothing known further down, they come after all of it. An earlier run may have stopped there.
    const earliestSeen = await repo.findEarliestSeen(sourceId, runId, null);

    const olderDate = dateBelow([...knownTimes, ...(earliestSeen === null ? [] : [earliestSeen.getTime()])]);

    return newInputs.map((placementInput) => ({
      placementInput,
      savedAt: externalIds.indexOf(placementInput.externalId) < lastKnownIndex ? recentDate : olderDate,
    }));
  }

  /** Links items the server didn't have to the bookmarks of their URLs, adding or restoring those. */
  async function placeNewItems(
    transaction: Db,
    sourceId: string,
    newItems: NewItem[],
  ): Promise<string[]> {
    const currentTime = clock.now();

    // The latest saved comes first in a batch, and should get the latest id: lists go by it.
    const inputsWithUrl = newItems.toReversed().map(({ placementInput, savedAt }) => ({
      placementInput,
      savedAt,
      normalizedUrl: normalizeKnownUrl(placementInput.url),
    }));

    const knownBookmarks = await bookmarksService.findStatesByUrl(
      transaction,
      inputsWithUrl.map(({ normalizedUrl }) => normalizedUrl),
    );

    // Rule 2: when it was saved isn't known, but it's news, so it counts as saved now.
    await bookmarksService.restoreFromSource(
      transaction,
      [...knownBookmarks.values()].filter(({ status }) => status === 'trashed').map(({ id }) => id),
    );

    const newBookmarkIds = await bookmarksService.createFromSource(
      transaction,
      inputsWithUrl
        .filter(({ normalizedUrl }) => !knownBookmarks.has(normalizedUrl))
        .map(({ placementInput: { url, title }, savedAt, normalizedUrl }) => ({
          normalizedUrl,
          url,
          title,
          addedAt: savedAt,
        })),
      { hasContent: true },
    );

    const newPlacements = inputsWithUrl.map(({ placementInput, savedAt, normalizedUrl }) => ({
      ...placementInput,
      savedAt,
      id: newId(),
      bookmarkId: knownBookmarks.get(normalizedUrl)?.id ?? newBookmarkIds.get(normalizedUrl)!,
    }));

    await sourcesRepo(transaction).insertPlacements(sourceId, newPlacements, currentTime);

    for (const { bookmarkId, content } of newPlacements) {
      await saveContent(transaction, bookmarkId, content);
    }

    return newPlacements.map(({ bookmarkId }) => bookmarkId);
  }

  /** The title of the bookmark stays: it may be from another source, or from the user. */
  async function updateItems(
    transaction: Db,
    changedPlacements: { knownPlacement: KnownPlacement; placementInput: PlacementInput }[],
  ): Promise<string[]> {
    const changedBookmarkIds: string[] = [];

    for (const { knownPlacement, placementInput } of changedPlacements) {
      await sourcesRepo(transaction).updatePlacement(knownPlacement.id, placementInput, clock.now());

      if (knownPlacement.bookmarkId !== null) {
        await saveContent(transaction, knownPlacement.bookmarkId, placementInput.content);

        changedBookmarkIds.push(knownPlacement.bookmarkId);
      }
    }

    return changedBookmarkIds;
  }

  async function saveContent(transaction: Db, bookmarkId: string, { text, imageUrl, siteName }: PlacementInput['content']) {
    const excerpt = cutToExcerpt(text);

    await contentRepo(transaction).saveFromSource(bookmarkId, {
      savedAt: clock.now(),
      siteName,
      imageUrl,
      excerpt,
      contentHash: hashExcerpt(excerpt),
    });
  }

  /** After a complete run: what it didn't see isn't at the source anymore. */
  async function dropUnseen(transaction: Db, sourceId: string, runId: string): Promise<string[]> {
    const repo = sourcesRepo(transaction);

    const losingBookmarkIds = await repo.deleteUnseen(sourceId, runId);

    const placementCounts = await syncRepo(transaction).countPlacements(losingBookmarkIds);

    // Rule 3.
    const orphanedIds = losingBookmarkIds.filter(
      (bookmarkId) => decideAfterRemoval(placementCounts.get(bookmarkId) ?? 0) === 'trash',
    );

    await bookmarksService.trash(transaction, orphanedIds, 'source_removed');

    await repo.setLastFullSync(sourceId, clock.now());

    return losingBookmarkIds;
  }
}

function normalizeKnownUrl(itemUrl: string): string {
  const normalizedResult = normalizeUrl(itemUrl);

  // The schemas of the items only allow web addresses.
  if (!normalizedResult.ok) {
    throw new Error('an item of a source has a URL that is not a web address');
  }

  return normalizedResult.key;
}

function differs({ url, title, metadata }: PlacementInput, knownPlacement: KnownPlacement): boolean {
  return (
    url !== knownPlacement.url ||
    title !== knownPlacement.title ||
    !isDeepStrictEqual(metadata, knownPlacement.metadata)
  );
}

function toSource({
  id,
  kind,
  name,
  deviceId,
  accountHandle,
  placements,
  lastSyncedAt,
  lastFullSyncAt,
}: SourceRow): Source {
  return {
    id,
    kind,
    name,
    placements,
    ...(deviceId === null ? {} : { deviceId }),
    ...(accountHandle === null ? {} : { accountHandle }),
    ...(lastSyncedAt === null ? {} : { lastSyncedAt: lastSyncedAt.toISOString() }),
    ...(lastFullSyncAt === null ? {} : { lastFullSyncAt: lastFullSyncAt.toISOString() }),
  };
}
