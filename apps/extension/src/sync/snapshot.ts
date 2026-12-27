import { MAX_SNAPSHOT_NODES, SnapshotRequest, Uuid, type SnapshotNode } from '@fav/shared';
import { Type } from 'typebox';
import { ApiError, sendSnapshotPart } from '../api/client.ts';
import { answerSnapshotRequest, readOpenSnapshotRequest, requestSnapshot } from '../storage/snapshot-request.ts';
import { createStoredValue } from '../storage/stored-value.ts';
import { storeSyncError } from '../storage/sync-state.ts';
import { storedAppFolderId } from './app-folder.ts';
import { fitDate, fitFolderPath, fitTitle, isUrlSyncable } from './fit-limits.ts';

type BookmarkNode = chrome.bookmarks.BookmarkTreeNode;

/**
 * The snapshot being sent. All its parts are stored before the first is sent:
 * they must come from one look at the bookmarks, and Chrome may stop the worker
 * between two of them.
 */
const storedProgress = createStoredValue(
  'snapshotProgress',
  Type.Union([
    Type.Null(),
    Type.Object({
      snapshotId: Uuid,
      nextPart: Type.Integer({ minimum: 1 }),
      totalParts: Type.Integer({ minimum: 1 }),
    }),
  ]),
  null,
);

const PART_KEY_PREFIX = 'snapshotPart:';

const storedPart = (part: number) =>
  createStoredValue(PART_KEY_PREFIX + String(part), Type.Union([Type.Null(), SnapshotRequest]), null);

const storedUnfinishedLooks = createStoredValue('unfinishedTreeLooks', Type.Integer({ minimum: 0 }), 0);

/**
 * Sends the snapshot that was asked for, or the rest of one that failed halfway.
 * Returns whether there was anything to send.
 */
export async function uploadSnapshot(): Promise<boolean> {
  const progress = (await storedProgress.get()) ?? (await startRequestedSnapshot());

  if (progress === null) {
    return false;
  }

  try {
    for (let part = progress.nextPart; part <= progress.totalParts; part++) {
      const snapshotPart = await storedPart(part).get();

      if (snapshotPart === null) {
        throw new ApiError('SNAPSHOT_INCOMPLETE', 'A part of the snapshot was lost in this browser.');
      }

      await sendSnapshotPart(snapshotPart);

      await storedProgress.set({ ...progress, nextPart: part + 1 });
    }
  } catch (uploadError) {
    if (uploadError instanceof ApiError && ['SNAPSHOT_INCOMPLETE', 'VALIDATION_FAILED'].includes(uploadError.code)) {
      // If some parts were only lost, the next run starts over. If one was refused,
      // a new one would be too, so that waits for the daily alarm or an import.
      if (uploadError.code === 'SNAPSHOT_INCOMPLETE') {
        await requestSnapshot();
      }

      // These parts will never be accepted.
      await forgetSnapshot();
    }

    throw uploadError;
  }

  await forgetSnapshot();

  return true;
}

/** Whether some parts may have been sent already, but not all. */
export async function isSnapshotUnfinished(): Promise<boolean> {
  return (await storedProgress.get()) !== null;
}

/** Forgets everything about snapshots of this pairing. */
export async function forgetSnapshotProgress(): Promise<void> {
  await Promise.all([forgetSnapshot(), storedUnfinishedLooks.clear()]);
}

/** Drops a snapshot that is being sent. */
async function forgetSnapshot(): Promise<void> {
  // By their name, since a worker stopped while storing parts leaves no progress.
  const partKeys = Object.keys(await chrome.storage.local.get(null)).filter((storageKey) =>
    storageKey.startsWith(PART_KEY_PREFIX),
  );

  await chrome.storage.local.remove([storedProgress.storageKey, ...partKeys]);
}

async function startRequestedSnapshot() {
  const requestId = await readOpenSnapshotRequest();

  if (requestId === null) {
    return null;
  }

  // What a worker left that was stopped before it stored them all.
  await forgetSnapshot();

  const snapshotNodes = collectNodes(await readBookmarkTree());

  const snapshotId = crypto.randomUUID();

  // An empty browser still sends one part, to say so.
  const totalParts = Math.max(1, Math.ceil(snapshotNodes.length / MAX_SNAPSHOT_NODES));

  const appFolderNodeId = await storedAppFolderId.get();

  for (let part = 1; part <= totalParts; part++) {
    await storedPart(part).set({
      snapshotId,
      part,
      totalParts,
      ...(appFolderNodeId === null ? {} : { appFolderNodeId }),
      nodes: snapshotNodes.slice((part - 1) * MAX_SNAPSHOT_NODES, part * MAX_SNAPSHOT_NODES),
    });
  }

  const progress = { snapshotId, nextPart: 1, totalParts };

  await storedProgress.set(progress);

  // Only now: a worker stopped before this starts over.
  await answerSnapshotRequest(requestId);

  return progress;
}

/**
 * Chrome kills the worker over folders nested too deep (about 98 levels in Chrome
 * 155), with nothing to catch. So each look is counted before it starts.
 */
async function readBookmarkTree(): Promise<BookmarkNode[]> {
  const unfinishedLooks = await storedUnfinishedLooks.get();

  // Once can be a worker that was stopped at a bad moment.
  if (unfinishedLooks >= 2) {
    await storeSyncError('Chrome can’t list its bookmarks. This happens when folders are nested about 100 levels deep.');
  }

  await storedUnfinishedLooks.set(unfinishedLooks + 1);

  const treeNodes = await chrome.bookmarks.getTree();

  await storedUnfinishedLooks.clear();

  return treeNodes;
}

/** Every bookmark in the tree, with the names of the folders it's in. */
export function collectNodes(treeNodes: BookmarkNode[], parentPath: string[] = []): SnapshotNode[] {
  return treeNodes.flatMap((treeNode) => {
    if (treeNode.url === undefined) {
      // The root has no parent and no name.
      const folderPath = treeNode.parentId === undefined ? parentPath : [...parentPath, treeNode.title];

      return collectNodes(treeNode.children ?? [], folderPath);
    }

    if (!isUrlSyncable(treeNode.url)) {
      return [];
    }

    return [
      {
        nodeId: treeNode.id,
        parentNodeId: treeNode.parentId!,
        url: treeNode.url,
        title: fitTitle(treeNode.title),
        folderPath: fitFolderPath(parentPath),
        dateAdded: fitDate(treeNode.dateAdded),
      },
    ];
  });
}
