import { NodeId } from '@fav/shared';
import { Type } from 'typebox';
import { createStoredValue } from '../storage/stored-value.ts';

const APP_FOLDER_TITLE = 'fav-visualizer';

/** Where bookmarks from the app go. The user may move or rename it. */
export const storedAppFolderId = createStoredValue('appFolderId', Type.Union([Type.Null(), NodeId]), null);

/** Returns the folder's id, and makes the folder again if the user deleted it. */
export async function ensureAppFolder(): Promise<string> {
  const storedFolderId = await storedAppFolderId.get();

  if (storedFolderId !== null && (await isFolder(storedFolderId))) {
    return storedFolderId;
  }

  // From an earlier pairing, or from another computer through Chrome Sync.
  const [existingFolder] = (await chrome.bookmarks.search({ title: APP_FOLDER_TITLE })).filter(
    (foundNode) => foundNode.url === undefined,
  );

  // Without a parent, Chrome puts it in "Other bookmarks", whatever that is called.
  const appFolder = existingFolder ?? (await chrome.bookmarks.create({ title: APP_FOLDER_TITLE }));

  await storedAppFolderId.set(appFolder.id);

  return appFolder.id;
}

export async function isFolder(nodeId: string): Promise<boolean> {
  const [foundNode] = await chrome.bookmarks.get(nodeId).catch(() => []);

  return foundNode !== undefined && foundNode.url === undefined;
}
