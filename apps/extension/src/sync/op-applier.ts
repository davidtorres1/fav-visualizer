import type { CreateOp, Op, OpResult, RemoveOp, UpdateOp } from '@fav/shared';
import { Type } from 'typebox';
import { createStoredValue } from '../storage/stored-value.ts';
import { ensureAppFolder, isFolder } from './app-folder.ts';
import type { EchoGuard } from './echo-guard.ts';

const MAX_ERROR_LENGTH = 1_000;

/** The `create` op being done. If the worker is stopped then, its bookmark may exist already. */
export const storedStartedCreate = createStoredValue(
  'startedCreate',
  Type.Union([Type.Null(), Type.Object({ opId: Type.Integer(), parentNodeId: Type.String(), startedAt: Type.Number() })]),
  null,
);

/** Does what the app asks for. Never rejects because of the op itself: the result says what went wrong. */
export async function applyOp(op: Op, echoGuard: EchoGuard): Promise<OpResult> {
  try {
    switch (op.type) {
      case 'create':
        return await applyCreate(op, echoGuard);
      case 'remove':
        return await applyRemove(op, echoGuard);
      case 'update':
        return await applyUpdate(op, echoGuard);
    }
  } catch (applyError) {
    return failedResult(op.id, applyError instanceof Error ? applyError.message : String(applyError));
  }
}

export function failedResult(opId: number, errorMessage: string): OpResult {
  return { opId, status: 'failed', error: errorMessage.slice(0, MAX_ERROR_LENGTH) };
}

async function applyCreate({ id: opId, url, title, parentNodeId }: CreateOp, echoGuard: EchoGuard): Promise<OpResult> {
  // The server only sends web addresses. A `javascript:` one would run in the page the user is on.
  if (!['http:', 'https:'].includes(new URL(url).protocol)) {
    return failedResult(opId, 'Not a web address.');
  }

  const earlierNodeId = await findInterruptedCreate(opId, url);

  if (earlierNodeId !== null) {
    return { opId, status: 'applied', nodeId: earlierNodeId };
  }

  const createIn = async (folderId: string): Promise<OpResult> => {
    await storedStartedCreate.set({ opId, parentNodeId: folderId, startedAt: Date.now() });

    const createdNode = await echoGuard.create(opId, () =>
      chrome.bookmarks.create({ parentId: folderId, url, title }),
    );

    return { opId, status: 'applied', nodeId: createdNode.id };
  };

  if (parentNodeId !== undefined && (await isFolder(parentNodeId))) {
    try {
      return await createIn(parentNodeId);
    } catch (folderError) {
      // A folder that can't be changed, such as one that an organization manages.
      console.warn('A bookmark could not go back to its folder.', folderError);
    }
  }

  const appFolderId = await ensureAppFolder();

  try {
    return await createIn(appFolderId);
  } catch (createError) {
    if (await isFolder(appFolderId)) {
      throw createError;
    }

    // The user deleted the folder just now.
    return createIn(await ensureAppFolder());
  }
}

/** The bookmark that a stopped worker made for this op, before it could store that. */
async function findInterruptedCreate(opId: number, url: string): Promise<string | null> {
  const startedCreate = await storedStartedCreate.get();

  if (startedCreate?.opId !== opId) {
    return null;
  }

  const siblingNodes = await chrome.bookmarks.getChildren(startedCreate.parentNodeId).catch(() => []);

  const storedUrl = new URL(url).href;

  const createdNode = siblingNodes.find(
    (siblingNode) => siblingNode.url === storedUrl && (siblingNode.dateAdded ?? 0) >= startedCreate.startedAt,
  );

  return createdNode?.id ?? null;
}

async function applyRemove({ id: opId, nodeId }: RemoveOp, echoGuard: EchoGuard): Promise<OpResult> {
  return changeBookmark(opId, nodeId, () => echoGuard.remove(nodeId, () => chrome.bookmarks.remove(nodeId)));
}

async function applyUpdate({ id: opId, nodeId, title }: UpdateOp, echoGuard: EchoGuard): Promise<OpResult> {
  return changeBookmark(opId, nodeId, async (bookmarkNode) => {
    // Chrome wouldn't fire an event, and the guard would wait for one.
    if (bookmarkNode.title !== title) {
      await echoGuard.rename(nodeId, title, () => chrome.bookmarks.update(nodeId, { title }));
    }
  });
}

/** Skips a bookmark that is gone, also when the user deletes it at this very moment. */
async function changeBookmark(
  opId: number,
  nodeId: string,
  change: (bookmarkNode: chrome.bookmarks.BookmarkTreeNode) => Promise<void>,
): Promise<OpResult> {
  const bookmarkNode = await findBookmark(nodeId);

  if (bookmarkNode === null) {
    return { opId, status: 'skipped' };
  }

  try {
    await change(bookmarkNode);
  } catch (changeError) {
    if ((await findBookmark(nodeId)) === null) {
      return { opId, status: 'skipped' };
    }

    throw changeError;
  }

  return { opId, status: 'applied' };
}

/** Null when it's gone. Ops are never about folders, so one of those is an error. */
async function findBookmark(nodeId: string) {
  const [foundNode] = await chrome.bookmarks.get(nodeId).catch(() => []);

  if (foundNode && foundNode.url === undefined) {
    throw new Error('This is a folder, not a bookmark.');
  }

  return foundNode ?? null;
}
