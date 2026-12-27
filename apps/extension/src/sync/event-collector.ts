import type { SyncEvent } from '@fav/shared';
import type { Outbox } from '../storage/outbox.ts';
import { storedPairing } from '../storage/pairing.ts';
import { requestSnapshot } from '../storage/snapshot-request.ts';
import type { EchoGuard } from './echo-guard.ts';
import { fitDate, fitFolderPath, fitTitle, isUrlSyncable } from './fit-limits.ts';
import { collectNodes } from './snapshot.ts';

type BookmarkNode = chrome.bookmarks.BookmarkTreeNode;

export interface EventCollectorDeps {
  outbox: Outbox;
  echoGuard: EchoGuard;
  /** Called once new events are stored. */
  onStored: () => void;
}

/**
 * Stores every bookmark change in the outbox, in order. Call it while the worker
 * starts. Returns what waits until the changes so far are stored.
 */
export function collectBookmarkEvents({ outbox, echoGuard, onStored }: EventCollectorDeps) {
  let lastCollection: Promise<void> = Promise.resolve();

  /** One at a time: finding a folder's path takes a while, and a later event must not overtake. */
  const collect = (buildEvents: (occurredAt: string) => SyncEvent[] | Promise<SyncEvent[]>) => {
    const occurredAt = new Date().toISOString();

    lastCollection = lastCollection.then(async () => {
      try {
        // Pairing starts with a snapshot, so nothing before it matters.
        if ((await storedPairing.get()).status !== 'paired') {
          return;
        }

        const syncEvents = await buildEvents(occurredAt);

        if (syncEvents.length === 0) {
          return;
        }

        await outbox.append(syncEvents);
      } catch (collectError) {
        console.warn('A bookmark change could not be stored; a snapshot will replace it.', collectError);

        await requestSnapshot().catch(() => undefined);
      }

      onStored();
    });
  };

  chrome.bookmarks.onCreated.addListener((_nodeId, createdNode) => {
    // Bookmarks in a folder that Chrome's undo brings back have their own events.
    if (createdNode.url === undefined) {
      return;
    }

    collect(async (occurredAt) => {
      const originOpId = await echoGuard.takeOriginOpId(createdNode.id);

      return buildCreatedEvents(createdNode, occurredAt, originOpId);
    });
  });

  chrome.bookmarks.onChanged.addListener((nodeId, changeInfo) => {
    if (echoGuard.takeRenamed(nodeId, changeInfo.title)) {
      return;
    }

    collect(async (occurredAt) =>
      changeInfo.url === undefined
        ? buildFolderMovedEvents(nodeId, occurredAt)
        : [await buildChangedEvent(nodeId, { url: changeInfo.url, title: changeInfo.title }, occurredAt)],
    );
  });

  chrome.bookmarks.onMoved.addListener((nodeId, { parentId, oldParentId }) => {
    // Only its place among its siblings changed, which isn't synced.
    if (parentId === oldParentId) {
      return;
    }

    collect((occurredAt) => buildMovedEvents(nodeId, parentId, occurredAt));
  });

  chrome.bookmarks.onRemoved.addListener((removedNodeId, { node }) => {
    // The server learns it from the op's result.
    if (echoGuard.takeRemoved(removedNodeId)) {
      return;
    }

    collect((occurredAt) =>
      listBookmarkIds(node).map((nodeId) => ({ ...newEventBase(nodeId, occurredAt), type: 'removed' })),
    );
  });

  return () => lastCollection;
}

function newEventBase(nodeId: string, occurredAt: string) {
  return { eventId: crypto.randomUUID(), nodeId, occurredAt };
}

async function buildCreatedEvents(
  createdNode: BookmarkNode,
  occurredAt: string,
  originOpId: number | undefined,
): Promise<SyncEvent[]> {
  const parentPath = await readFolderPath(createdNode.parentId);

  return collectNodes([createdNode], parentPath).map((snapshotNode) => ({
    ...newEventBase(snapshotNode.nodeId, occurredAt),
    type: 'created',
    ...withoutNodeId(snapshotNode),
    ...(originOpId === undefined ? {} : { originOpId }),
  }));
}

/** For a moved or renamed folder: the path of everything in it changed. */
async function buildFolderMovedEvents(folderId: string, occurredAt: string): Promise<SyncEvent[]> {
  return (await readFolderBookmarks(folderId)).map(({ nodeId, parentNodeId, folderPath }) => ({
    ...newEventBase(nodeId, occurredAt),
    type: 'moved',
    parentNodeId,
    folderPath,
  }));
}

async function buildMovedEvents(nodeId: string, parentNodeId: string, occurredAt: string): Promise<SyncEvent[]> {
  const movedNode = await readNode(nodeId);

  // Removed since: its own event follows.
  if (movedNode === null) {
    return [];
  }

  if (movedNode.url === undefined) {
    return buildFolderMovedEvents(nodeId, occurredAt);
  }

  const folderPath = fitFolderPath(await readFolderPath(parentNodeId));

  return [{ ...newEventBase(nodeId, occurredAt), type: 'moved', parentNodeId, folderPath }];
}

async function buildChangedEvent(
  nodeId: string,
  { url, title }: { url: string; title: string },
  occurredAt: string,
): Promise<SyncEvent> {
  // Too long to sync from now on, so for the server it's gone, as in a snapshot.
  if (!isUrlSyncable(url)) {
    return { ...newEventBase(nodeId, occurredAt), type: 'removed' };
  }

  const changedEvent = { ...newEventBase(nodeId, occurredAt), type: 'changed' as const, url, title: fitTitle(title) };

  // The old URL may have been one that can't be synced. Then the server doesn't
  // have this bookmark yet, and needs its place too.
  const changedNode = await readNode(nodeId);

  if (changedNode?.parentId === undefined) {
    return changedEvent;
  }

  return {
    ...changedEvent,
    parentNodeId: changedNode.parentId,
    folderPath: fitFolderPath(await readFolderPath(changedNode.parentId)),
    dateAdded: fitDate(changedNode.dateAdded),
  };
}

function withoutNodeId({ parentNodeId, url, title, folderPath, dateAdded }: ReturnType<typeof collectNodes>[number]) {
  return { parentNodeId, url, title, folderPath, dateAdded };
}

function listBookmarkIds(removedNode: BookmarkNode): string[] {
  return removedNode.url === undefined ? (removedNode.children ?? []).flatMap(listBookmarkIds) : [removedNode.id];
}

/** The bookmarks in a folder and its subfolders. None if it's gone: its own event follows. */
async function readFolderBookmarks(folderId: string) {
  const [folderNode] = await chrome.bookmarks.getSubTree(folderId).catch(() => []);

  return folderNode ? collectNodes([folderNode], await readFolderPath(folderNode.parentId)) : [];
}

/** Folder names from the root down. A folder that is gone by now ends it early: another event follows. */
async function readFolderPath(folderId: string | undefined): Promise<string[]> {
  const folderNode = folderId === undefined ? null : await readNode(folderId);

  // The root has no name.
  if (folderNode?.parentId === undefined) {
    return [];
  }

  return [...(await readFolderPath(folderNode.parentId)), folderNode.title];
}

async function readNode(nodeId: string): Promise<BookmarkNode | null> {
  const [foundNode] = await chrome.bookmarks.get(nodeId).catch(() => []);

  return foundNode ?? null;
}
