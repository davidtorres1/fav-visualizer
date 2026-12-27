import type { Op, OpResult, OpsResponse, SourceKind } from '@fav/shared';
import type { Db, DbPool } from '../../db/client.ts';
import { withTxRetry } from '../../db/errors.ts';
import { lockBookmarkWrites } from '../../db/locks.ts';
import { AppError } from '../../lib/app-error.ts';
import { cleanText } from '../../lib/clean-text.ts';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import { canWrite, sourceDefinitions } from '../sources/registry.ts';
import type { SourceWriteAction } from '../sources/source-definition.ts';
import { opsRepo, type OpRow } from './ops-repo.ts';
import { syncRepo } from './repo.ts';

export interface OpsServiceDeps {
  db: DbPool;
  clock: Clock;
}

export type OpsService = ReturnType<typeof createOpsService>;

/**
 * What the app wants browsers to do (TD §3.1 "Backend → browser"). The `enqueue`
 * functions run in the transaction of the change they belong to, which must hold
 * `lockBookmarkWrites`: a device's cursor relies on op ids appearing in order.
 */
export function createOpsService({ db, clock }: OpsServiceDeps) {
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

    for (const { deviceId } of await repo.listTargetDevices(writableKinds('create'))) {
      if (devicesToSkip.has(deviceId)) {
        continue;
      }

      const parentNodeId = parentNodeIdByDevice.get(deviceId);

      await repo.insertCreateOp(deviceId, id, { url, title, ...(parentNodeId === undefined ? {} : { parentNodeId }) });
    }
  }

  return {
    enqueueCreateOps,

    /** Puts a bookmark that comes out of the trash back where each browser had it. */
    async enqueueRestoreOps(transaction: Db, bookmark: { id: string; url: string; title: string }) {
      await enqueueCreateOps(transaction, bookmark, {
        parentNodeIdByDevice: await opsRepo(transaction).findRemovedFolders(bookmark.id),
      });
    },

    /** Removes every copy of the bookmarks. */
    async enqueueRemoveOps(transaction: Db, bookmarkIds: string[]) {
      await opsRepo(transaction).insertRemoveOps(bookmarkIds, writableKinds('remove'));
    },

    /** Gives every copy of the bookmark the new title. */
    async enqueueUpdateOps(transaction: Db, bookmarkId: string, title: string) {
      await opsRepo(transaction).insertUpdateOps(bookmarkId, title, writableKinds('updateTitle'));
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

          for (const opResult of opResults) {
            const cleanResult = opResult.error === undefined ? opResult : { ...opResult, error: cleanText(opResult.error) };

            const ackedOp = await repo.ackOp(deviceId, cleanResult, clock.now());

            // Null also when the browser repeats an ack, because the answer got lost.
            if (ackedOp && opResult.status !== 'failed') {
              await applyAckedOp(transaction, { deviceId, sourceId }, ackedOp, opResult);
            }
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
    { type, bookmarkId, payload }: OpRow,
    { status, nodeId }: OpResult,
  ) {
    const repo = opsRepo(transaction);

    if (type === 'remove') {
      // Also when skipped: then the node was gone already.
      await repo.deletePlacement(sourceId, payload.nodeId!);

      return;
    }

    if (status !== 'applied') {
      return;
    }

    if (type === 'update') {
      await repo.setPlacementTitle(sourceId, payload.nodeId!, payload.title!, clock.now());

      return;
    }

    if (nodeId === undefined) {
      return;
    }

    const createdNodeId = cleanText(nodeId);

    const bookmark = await repo.findBookmark(bookmarkId);

    if (bookmark) {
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

    // Deleted in the app while the op was on its way.
    if (bookmark?.status !== 'active') {
      await repo.insertRemoveOp(deviceId, bookmarkId, createdNodeId);

      return;
    }

    // Renamed meanwhile: there was no copy yet to rename.
    if (bookmark.title !== payload.title) {
      await repo.insertUpdateOp(deviceId, bookmarkId, createdNodeId, bookmark.title);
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
