import type { Op, OpResult, OpsResponse, SourceKind } from '@fav/shared';
import type { Db, DbPool } from '../../db/client.ts';
import { withTxRetry } from '../../db/errors.ts';
import { lockBookmarkWrites } from '../../db/locks.ts';
import { AppError } from '../../lib/app-error.ts';
import { cleanText } from '../../lib/clean-text.ts';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import { bookmarksRepo } from '../bookmarks/repo.ts';
import type { Notifier } from '../realtime/notifier.ts';
import { canWrite, sourceDefinitions } from '../sources/registry.ts';
import type { SourceWriteAction } from '../sources/source-definition.ts';
import { decideAfterRemoval } from './conflicts.ts';
import { opsRepo, type OpRow, type RemoveOpRow, type TitleUpdate } from './ops-repo.ts';
import { syncRepo } from './repo.ts';

export interface OpsServiceDeps {
  db: DbPool;
  clock: Clock;
  notifier: Notifier;
}

export type OpsService = ReturnType<typeof createOpsService>;

/**
 * What the app wants browsers to do (TD §3.1 "Backend → browser"). The `enqueue`
 * functions run in the transaction of the change they belong to, which must hold
 * `lockBookmarkWrites`: a device's cursor relies on op ids appearing in order.
 */
export function createOpsService({ db, clock, notifier }: OpsServiceDeps) {
  /** Tells these browsers to fetch their ops, and the web app that their counts changed. */
  async function announceOps(transaction: Db, deviceIds: string[]) {
    if (deviceIds.length === 0) {
      return;
    }

    await notifier.notify(transaction, { type: 'ops_available', deviceIds });

    await notifier.notify(transaction, { type: 'devices_changed' });
  }

  /** Adds the bookmark to every browser, by default into its fav-visualizer folder. */
  async function enqueueCreateOps(
    transaction: Db,
    { id, url, title }: { id: string; url: string; title: string },
    { parentNodeIdByDevice = new Map<string, string>() }: { parentNodeIdByDevice?: Map<string, string> } = {},
  ) {
    const repo = opsRepo(transaction);

    // Deleted and restored while a browser was offline: once is enough.
    const devicesToSkip = new Set([
      ...(await repo.listDevicesAwaitingCreate(id)),
      ...(await repo.listDevicesKeepingCopy(id)),
    ]);

    const targetDeviceIds = (await repo.listTargetDevices(writableKinds('create')))
      .map((targetDevice) => targetDevice.deviceId)
      .filter((deviceId) => !devicesToSkip.has(deviceId));

    for (const deviceId of targetDeviceIds) {
      const parentNodeId = parentNodeIdByDevice.get(deviceId);

      const createPayload = { url, title, ...(parentNodeId === undefined ? {} : { parentNodeId }) };

      await repo.insertCreateOp(deviceId, id, createPayload, clock.now());
    }

    await announceOps(transaction, targetDeviceIds);
  }

  /** Gives every copy of these bookmarks its new title, or only the copy of one placement. */
  async function enqueueUpdateOps(transaction: Db, titleUpdates: TitleUpdate[]) {
    if (titleUpdates.length === 0) {
      return;
    }

    const deviceIds = await opsRepo(transaction).insertUpdateOps(titleUpdates, writableKinds('updateTitle'));

    await announceOps(transaction, deviceIds);
  }

  return {
    enqueueCreateOps,

    /** Puts a bookmark that comes out of the trash back where each browser had it. */
    async enqueueRestoreOps(transaction: Db, bookmark: { id: string; url: string; title: string }) {
      await enqueueCreateOps(transaction, bookmark, {
        parentNodeIdByDevice: await opsRepo(transaction).findRemovedFolders(bookmark.id),
      });

      // A copy that a browser couldn't remove missed what changed in the trash.
      await enqueueUpdateOps(transaction, [{ bookmarkId: bookmark.id, title: bookmark.title }]);
    },

    /** Removes every copy of the bookmarks. */
    async enqueueRemoveOps(transaction: Db, bookmarkIds: string[]) {
      await announceOps(
        transaction,
        await opsRepo(transaction).insertRemoveOps(bookmarkIds, writableKinds('remove')),
      );
    },

    /** Removes these copies in one source, and leaves the bookmark's other copies alone. */
    async enqueueRemoveOpsForNodes(transaction: Db, sourceId: string, nodeIds: string[]) {
      await announceOps(
        transaction,
        await opsRepo(transaction).insertRemoveOpsForNodes(sourceId, nodeIds, writableKinds('remove')),
      );
    },

    enqueueUpdateOps,

    /** Drops the waiting `create` ops for bookmarks this browser has by now. */
    async skipCreateOps(transaction: Db, deviceId: string, bookmarkIds: string[]) {
      if ((await opsRepo(transaction).skipCreateOps(deviceId, bookmarkIds, clock.now())) > 0) {
        await notifier.notify(transaction, { type: 'devices_changed' });
      }
    },

    /**
     * Call it before forgetting a copy that the user removed. If that was before the
     * app asked for one, the browser still has to add it.
     */
    async repeatSkippedCreateOp(transaction: Db, deviceId: string, placementId: string, removedAt: Date) {
      if (await opsRepo(transaction).repeatSkippedCreateOp(deviceId, placementId, removedAt)) {
        await announceOps(transaction, [deviceId]);
      }
    },

    /** Which of the nodes the app removed or is about to remove. */
    async findRemoveOps(transaction: Db, deviceId: string, nodeIds: string[]): Promise<RemoveOpRow[]> {
      return opsRepo(transaction).findRemoveOps(deviceId, nodeIds);
    },

    async findCreateOp(transaction: Db, deviceId: string, opId: number): Promise<OpRow | null> {
      return opsRepo(transaction).findCreateOp(deviceId, opId);
    },

    /**
     * Whether a node got its title from the app, which has a newer one on its way.
     * Another browser that shares its bookmarks (Chrome Sync) reports that as an edit.
     */
    async isOutdatedAppTitle(transaction: Db, deviceId: string, nodeId: string, title: string): Promise<boolean> {
      const repo = opsRepo(transaction);

      const waitingTitles = await repo.listWaitingTitles(deviceId, nodeId);

      return waitingTitles.length > 0 && (await repo.hasUpdateOp(deviceId, nodeId, title));
    },

    /**
     * For a `create` op whose node exists, as its event or its ack says. Whichever
     * is first counts: the op is then done, and won't be sent again.
     */
    async settleCreateOp(transaction: Db, deviceId: string, opId: number, nodeId: string) {
      const settledOp = await opsRepo(transaction).ackOp(deviceId, { opId, status: 'applied' }, clock.now());

      if (settledOp) {
        await correctCreatedNode(transaction, deviceId, settledOp, nodeId);

        await notifier.notify(transaction, { type: 'devices_changed' });

        return;
      }

      // Skipped by the server while the browser was doing it, for a bookmark that's gone since.
      const createOp = (await opsRepo(transaction).findCreateOp(deviceId, opId))!;

      const bookmark = await opsRepo(transaction).findBookmark(createOp.bookmarkId);

      if (bookmark?.status !== 'active') {
        await opsRepo(transaction).insertRemoveOp(deviceId, createOp.bookmarkId, nodeId);

        await announceOps(transaction, [deviceId]);

        return;
      }

      await enqueueUpdateOps(transaction, [{ bookmarkId: createOp.bookmarkId, title: bookmark.title }]);
    },

    async listPending(deviceId: string, { after, limit }: { after: number; limit: number }): Promise<OpsResponse> {
      // One more than asked for, to know whether there are more.
      const pendingOps = await opsRepo(db).listPendingOps(deviceId, after, limit + 1);

      return { ops: pendingOps.slice(0, limit).map(toOp), hasMore: pendingOps.length > limit };
    },

    /** Records what a browser did with its ops. Returns the ids that aren't its own, which are ignored. */
    async ack(deviceId: string, opResults: OpResult[]): Promise<{ foreignOpIds: number[] }> {
      return withTxRetry(() =>
        db.begin(async (transaction) => {
          await lockBookmarkWrites(transaction);

          const sourceId = await syncRepo(transaction).findBrowserSourceId(deviceId);

          // Disconnected since the request was authenticated.
          if (sourceId === null) {
            throw new AppError('DEVICE_REVOKED', 401, 'This browser was disconnected. Pair it again to keep syncing.');
          }

          const repo = opsRepo(transaction);

          const changedBookmarkIds = new Set<string>();

          let hasAckedOps = false;

          for (const opResult of opResults) {
            const cleanResult = opResult.error === undefined ? opResult : { ...opResult, error: cleanText(opResult.error) };

            const ackedOp = await repo.ackOp(deviceId, cleanResult, clock.now());

            hasAckedOps ||= ackedOp !== null;

            // Null also when the browser repeats an ack, because the answer got lost.
            if (ackedOp && opResult.status !== 'failed') {
              await applyAckedOp(transaction, { deviceId, sourceId }, ackedOp, opResult);

              changedBookmarkIds.add(ackedOp.bookmarkId);
            }
          }

          if (changedBookmarkIds.size > 0) {
            await notifier.notify(transaction, { type: 'bookmarks_changed', ids: [...changedBookmarkIds] });
          }

          if (hasAckedOps) {
            await notifier.notify(transaction, { type: 'devices_changed' });
          }

          const opIds = opResults.map((opResult) => opResult.opId);

          const ownOpIds = new Set(await repo.listOwnOpIds(deviceId, opIds));

          return { foreignOpIds: opIds.filter((opId) => !ownOpIds.has(opId)) };
        }),
      );
    },
  };

  /** Brings the placements up to date right away, without waiting for the browser's own event. */
  async function applyAckedOp(
    transaction: Db,
    { deviceId, sourceId }: { deviceId: string; sourceId: string },
    ackedOp: OpRow,
    { status, nodeId }: OpResult,
  ) {
    const { type, bookmarkId, payload } = ackedOp;

    const repo = opsRepo(transaction);

    if (type === 'remove') {
      // Also when skipped: then the node was gone already.
      const losingBookmarkId = await repo.deletePlacement(sourceId, payload.nodeId!);

      // Rule 3. Restored meanwhile, the bookmark may have lost its other copies
      // too, or the user gave the node another URL, and with it another bookmark.
      if (losingBookmarkId !== null) {
        const placementCounts = await syncRepo(transaction).countPlacements([losingBookmarkId]);

        if (decideAfterRemoval(placementCounts.get(losingBookmarkId) ?? 0) === 'trash') {
          await bookmarksRepo(transaction).trash([losingBookmarkId], 'source_removed', clock.now());

          await notifier.notify(transaction, { type: 'bookmarks_changed', ids: [losingBookmarkId] });
        }
      }

      return;
    }

    if (status !== 'applied') {
      return;
    }

    if (type === 'update') {
      const renamedPlacement = await repo.setPlacementTitle(sourceId, payload.nodeId!, payload.title!, clock.now());

      // The title changed again, or the user gave the node another URL, and with it
      // another bookmark. Nothing is added when a newer title is on its way.
      if (renamedPlacement && renamedPlacement.bookmarkTitle !== payload.title) {
        const { id, bookmarkId: currentBookmarkId, bookmarkTitle } = renamedPlacement;

        await enqueueUpdateOps(transaction, [
          { bookmarkId: currentBookmarkId, title: bookmarkTitle, onlyPlacementId: id },
        ]);
      }

      return;
    }

    if (nodeId === undefined) {
      return;
    }

    const createdNodeId = cleanText(nodeId);

    if (await repo.findBookmark(bookmarkId)) {
      await repo.insertCreatedPlacement({
        id: newId(),
        sourceId,
        bookmarkId,
        nodeId: createdNodeId,
        parentNodeId: payload.parentNodeId ?? null,
        url: payload.url!,
        title: payload.title!,
        createdAt: clock.now(),
      });
    }

    await correctCreatedNode(transaction, deviceId, ackedOp, createdNodeId);
  }

  /** For what changed in the app while a `create` was on its way: there was no node yet to change. */
  async function correctCreatedNode(
    transaction: Db,
    deviceId: string,
    { bookmarkId, payload }: OpRow,
    createdNodeId: string,
  ) {
    const repo = opsRepo(transaction);

    const bookmark = await repo.findBookmark(bookmarkId);

    if (bookmark?.status !== 'active') {
      await repo.insertRemoveOp(deviceId, bookmarkId, createdNodeId);

      await announceOps(transaction, [deviceId]);

      return;
    }

    if (bookmark.title !== payload.title) {
      await repo.insertUpdateOp(deviceId, bookmarkId, createdNodeId, bookmark.title);

      await announceOps(transaction, [deviceId]);
    }
  }
}

function writableKinds(writeAction: SourceWriteAction): SourceKind[] {
  return Object.values(sourceDefinitions)
    .map((sourceDefinition) => sourceDefinition.kind)
    .filter((sourceKind) => canWrite(sourceKind, writeAction));
}

function toOp({ id, type, bookmarkId, payload }: OpRow): Op {
  const { url, title, nodeId, parentNodeId } = payload;

  switch (type) {
    case 'create':
      return {
        id,
        type,
        bookmarkId,
        url: url!,
        title: title!,
        ...(parentNodeId === undefined ? {} : { parentNodeId }),
      };
    case 'remove':
      return { id, type, bookmarkId, nodeId: nodeId! };
    case 'update':
      return { id, type, bookmarkId, nodeId: nodeId!, title: title! };
  }
}
