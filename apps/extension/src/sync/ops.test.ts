import type { Op, SyncEvent } from '@fav/shared';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { installFakeChrome, type FakeChrome } from '../../test/fake-chrome/index.ts';
import { waitUntilIdle } from '../../test/idle-worker.ts';
import { mockEventsApi, mockOpsApi, mockSnapshotApi } from '../../test/mock-api.ts';
import { API_ORIGIN, errorResponse, mswServer } from '../../test/msw.ts';
import { startWorker } from '../../test/start-worker.ts';
import { waitUntil } from '../../test/wait-until.ts';
import { storedOpCursor } from '../storage/op-cursor.ts';
import { storedPairing } from '../storage/pairing.ts';
import { requestSnapshot } from '../storage/snapshot-request.ts';
import { storedSyncStatus } from '../storage/sync-state.ts';
import { storedAppFolderId } from './app-folder.ts';
import { storedStartedCreate } from './op-applier.ts';

const BOOKMARK_ID = '0190b6c4-7e3a-7c1d-8f2e-123456789abc';

let fakeChrome: FakeChrome;

let acceptedBatches: SyncEvent[][];

beforeEach(async () => {
  fakeChrome = installFakeChrome();

  acceptedBatches = mockEventsApi();

  vi.spyOn(console, 'warn').mockReturnValue(undefined);

  await storedPairing.set({ status: 'paired', deviceId: BOOKMARK_ID, token: 'secret' });
});

const createOp = (id: number, title: string, parentNodeId?: string): Op => ({
  id,
  bookmarkId: BOOKMARK_ID,
  type: 'create',
  url: `https://${title}.example/`,
  title,
  ...(parentNodeId === undefined ? {} : { parentNodeId }),
});

const removeOp = (id: number, nodeId: string): Op => ({ id, bookmarkId: BOOKMARK_ID, type: 'remove', nodeId });

const updateOp = (id: number, nodeId: string, title: string): Op => ({
  id,
  bookmarkId: BOOKMARK_ID,
  type: 'update',
  nodeId,
  title,
});

const addBookmark = (title: string, parentId = '1') =>
  chrome.bookmarks.create({ parentId, title, url: `https://${title}.example/` });

const listTitles = async (folderId: string) =>
  (await chrome.bookmarks.getChildren(folderId)).map((childNode) => childNode.title);

async function runSync() {
  await startWorker();

  fakeChrome.fireAlarm('sync');
}

const waitForCursor = (opId: number) =>
  waitUntil(async () => {
    expect(await storedOpCursor.get()).toBe(opId);
  });

const waitForSyncError = () =>
  waitUntil(async () => {
    expect((await storedSyncStatus.get()).lastError).toBeDefined();
  });

const waitForOutboxToEmpty = () =>
  waitUntil(async () => {
    const storageKeys = Object.keys(await chrome.storage.local.get(null));

    expect(storageKeys.filter((storageKey) => storageKey.startsWith('outbox:'))).toEqual([]);
  });

describe('creating', () => {
  test('goes into the folder it names, or else into the app folder, and says which op it came from', async () => {
    const devFolder = await chrome.bookmarks.create({ parentId: '1', title: 'Dev' });

    const ackedResults = mockOpsApi([createOp(1, 'a', devFolder.id), createOp(2, 'b', '999'), createOp(3, 'c')]);

    await runSync();

    await waitForCursor(3);

    const appFolderId = (await storedAppFolderId.get())!;

    expect(await listTitles(devFolder.id)).toEqual(['a']);
    expect(await listTitles('2')).toEqual(['fav-visualizer']);
    expect(await listTitles(appFolderId)).toEqual(['b', 'c']);

    await waitUntil(() => {
      expect(acceptedBatches.flat()).toHaveLength(3);
    });

    expect(acceptedBatches.flat()).toEqual(
      ackedResults.map(({ opId, nodeId }) =>
        expect.objectContaining({ type: 'created', originOpId: opId, nodeId }) as unknown,
      ),
    );
  });

  test('makes the app folder again after the user deleted it, and reports it in the next snapshot', async () => {
    mockOpsApi([createOp(1, 'a')]);

    await runSync();

    await waitForCursor(1);

    const firstFolderId = (await storedAppFolderId.get())!;

    await chrome.bookmarks.removeTree(firstFolderId);

    mockOpsApi([createOp(2, 'b')]);

    fakeChrome.fireAlarm('sync');

    await waitForCursor(2);

    const secondFolderId = (await storedAppFolderId.get())!;

    expect(secondFolderId).not.toBe(firstFolderId);
    expect(await listTitles(secondFolderId)).toEqual(['b']);

    const acceptedParts = mockSnapshotApi();

    await requestSnapshot();

    fakeChrome.fireAlarm('sync');

    await waitUntil(() => {
      expect(acceptedParts).toHaveLength(1);
    });

    expect(acceptedParts[0]!.appFolderNodeId).toBe(secondFolderId);
  });

  test('a worker stopped before it stored the result does not add the bookmark twice', async () => {
    const appFolder = await chrome.bookmarks.create({ title: 'fav-visualizer' });

    await storedStartedCreate.set({ opId: 1, parentNodeId: appFolder.id, startedAt: Date.now() });

    const createdNode = await addBookmark('a', appFolder.id);

    const ackedResults = mockOpsApi([createOp(1, 'a')]);

    await runSync();

    await waitForCursor(1);

    expect(ackedResults).toEqual([{ opId: 1, status: 'applied', nodeId: createdNode.id }]);
    expect(await listTitles(appFolder.id)).toEqual(['a']);
  });
});

describe('creating, when something goes wrong', () => {
  test('a worker stopped right after adding a bookmark finds it again', async () => {
    const localStorageApi = fakeChrome.storage.local;

    const setStorage = localStorageApi.set.bind(localStorageApi);

    // The bookmark is made, but nothing about it can be stored.
    const setSpy = vi
      .spyOn(localStorageApi, 'set')
      .mockImplementation((newValues) =>
        'opResults' in newValues ? Promise.reject(new Error('Stopped')) : setStorage(newValues),
      );

    const ackedResults = mockOpsApi([createOp(1, 'a')]);

    await runSync();

    await waitForSyncError();

    expect(ackedResults).toEqual([]);

    // It would store its result now, and the stopped one can't.
    await waitUntilIdle();

    setSpy.mockRestore();

    fakeChrome.stopWorker();

    await runSync();

    await waitForCursor(1);

    expect(await listTitles((await storedAppFolderId.get())!)).toEqual(['a']);
  });

  test('an older bookmark with the same address is not taken for the one it was making', async () => {
    const appFolder = await chrome.bookmarks.create({ title: 'fav-visualizer' });

    await addBookmark('a', appFolder.id);

    await storedStartedCreate.set({ opId: 1, parentNodeId: appFolder.id, startedAt: Date.now() + 1_000 });

    mockOpsApi([createOp(1, 'a')]);

    await runSync();

    await waitForCursor(1);

    expect(await listTitles(appFolder.id)).toEqual(['a', 'a']);
  });

  test('uses the app folder when the other one refuses, or is made again if deleted at that moment', async () => {
    const devFolder = await chrome.bookmarks.create({ parentId: '1', title: 'Dev' });

    const createNode = fakeChrome.bookmarks.create.bind(fakeChrome.bookmarks);

    let hasDeletedAppFolder = false;

    vi.spyOn(fakeChrome.bookmarks, 'create').mockImplementation(async (nodeDetails) => {
      if (nodeDetails.parentId === devFolder.id) {
        throw new Error('Managed by your organization.');
      }

      if (nodeDetails.url !== undefined && !hasDeletedAppFolder) {
        hasDeletedAppFolder = true;

        await chrome.bookmarks.removeTree(nodeDetails.parentId!);
      }

      return createNode(nodeDetails);
    });

    const ackedResults = mockOpsApi([createOp(1, 'a', devFolder.id)]);

    await runSync();

    await waitForCursor(1);

    expect(ackedResults).toEqual([expect.objectContaining({ status: 'applied' })]);
    expect(await listTitles((await storedAppFolderId.get())!)).toEqual(['a']);
  });

  test('reuses an app folder that exists already, but not a bookmark with its name', async () => {
    await chrome.bookmarks.create({ parentId: '1', title: 'fav-visualizer', url: 'https://fav.example/' });

    const existingFolder = await chrome.bookmarks.create({ parentId: '1', title: 'fav-visualizer' });

    mockOpsApi([createOp(1, 'a')]);

    await runSync();

    await waitForCursor(1);

    expect(await storedAppFolderId.get()).toBe(existingFolder.id);
    expect(await listTitles(existingFolder.id)).toEqual(['a']);
  });
});

describe('changes by the user meanwhile', () => {
  test('are sent before the ack of what was done after them', async () => {
    const requestedPaths: string[] = [];

    const renamedNode = await addBookmark('old');

    mockOpsApi([createOp(1, 'a'), updateOp(2, renamedNode.id, 'App')]);

    const getNodes = fakeChrome.bookmarks.get.bind(fakeChrome.bookmarks);

    let hasUserRenamed = false;

    // The user is just ahead of the op.
    vi.spyOn(fakeChrome.bookmarks, 'get').mockImplementation(async (nodeId) => {
      if (nodeId === renamedNode.id && !hasUserRenamed) {
        hasUserRenamed = true;

        await chrome.bookmarks.update(renamedNode.id, { title: 'Mine' });
      }

      return getNodes(nodeId);
    });

    const notePath = ({ request }: { request: Request }) => {
      requestedPaths.push(new URL(request.url).pathname);
    };

    mswServer.events.on('request:start', notePath);

    const localStorageApi = fakeChrome.storage.local;

    const setStorage = localStorageApi.set.bind(localStorageApi);

    // Storing the user's change takes longer than doing the op.
    vi.spyOn(localStorageApi, 'set').mockImplementation(async (newValues) => {
      if (Object.keys(newValues).some((storageKey) => storageKey.startsWith('outbox:'))) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      await setStorage(newValues);
    });

    await runSync();

    await waitForCursor(2);

    mswServer.events.removeListener('request:start', notePath);

    expect(await listTitles('1')).toEqual(['App']);
    expect(requestedPaths.slice(0, requestedPaths.indexOf('/v1/sync/ops/ack'))).toContain('/v1/sync/events');
    expect(acceptedBatches[0]).toEqual([
      expect.objectContaining({ type: 'created', originOpId: 1 }),
      expect.objectContaining({ type: 'changed', title: 'Mine' }),
    ]);
  });

  test('what they delete at the same moment is skipped, and they still get an event for it', async () => {
    const removedNode = await addBookmark('gone');

    const renamedNode = await addBookmark('old');

    const removeNode = fakeChrome.bookmarks.remove.bind(fakeChrome.bookmarks);

    vi.spyOn(fakeChrome.bookmarks, 'update').mockImplementationOnce(async (nodeId) => {
      await removeNode(nodeId);

      throw new Error("Can't find bookmark for id.");
    });

    const ackedResults = mockOpsApi([updateOp(1, renamedNode.id, 'New'), removeOp(2, removedNode.id)]);

    vi.spyOn(fakeChrome.bookmarks, 'remove').mockImplementationOnce(async (nodeId) => {
      await removeNode(nodeId);

      throw new Error("Can't find bookmark for id.");
    });

    await runSync();

    await waitForCursor(2);

    expect(ackedResults.map(({ status }) => status)).toEqual(['skipped', 'skipped']);

    await waitUntil(() => {
      expect(acceptedBatches.flat()).toEqual([expect.objectContaining({ type: 'removed', nodeId: renamedNode.id })]);
    });
  });
});

describe('removing and renaming', () => {
  test('the user can make the same change again later, and it is sent', async () => {
    const renamedNode = await addBookmark('old');

    mockOpsApi([updateOp(1, renamedNode.id, 'New')]);

    await runSync();

    await waitForCursor(1);

    await chrome.bookmarks.update(renamedNode.id, { title: 'Mine' });
    await chrome.bookmarks.update(renamedNode.id, { title: 'New' });

    await waitUntil(() => {
      expect(acceptedBatches.flat()).toEqual([
        expect.objectContaining({ title: 'Mine' }),
        expect.objectContaining({ title: 'New' }),
      ]);
    });
  });

  test('a failed change does not hide the user’s own, and its error is cut to what the server takes', async () => {
    const renamedNode = await addBookmark('old');

    vi.spyOn(fakeChrome.bookmarks, 'update').mockRejectedValueOnce(new Error('x'.repeat(5_000)));

    const ackedResults = mockOpsApi([updateOp(1, renamedNode.id, 'New')]);

    await runSync();

    await waitForCursor(1);

    expect(ackedResults).toEqual([{ opId: 1, status: 'failed', error: 'x'.repeat(1_000) }]);

    await chrome.bookmarks.update(renamedNode.id, { title: 'New' });

    await waitUntil(() => {
      expect(acceptedBatches.flat()).toHaveLength(1);
    });
  });

  test('sends no events for its own changes, but does for the user’s next ones', async () => {
    const removedNode = await addBookmark('gone');

    const renamedNode = await addBookmark('old');

    const ackedResults = mockOpsApi([removeOp(1, removedNode.id), updateOp(2, renamedNode.id, 'New')]);

    await runSync();

    await waitForCursor(2);

    expect(ackedResults.map(({ status }) => status)).toEqual(['applied', 'applied']);
    expect(await listTitles('1')).toEqual(['New']);

    await chrome.bookmarks.update(renamedNode.id, { title: 'Mine' });

    await waitUntil(() => {
      expect(acceptedBatches.flat()).toEqual([expect.objectContaining({ type: 'changed', title: 'Mine' })]);
    });
  });

  test('a rename that changes nothing does not hide the user’s later one', async () => {
    const bookmarkNode = await addBookmark('same');

    mockOpsApi([updateOp(1, bookmarkNode.id, 'same')]);

    await runSync();

    await waitForCursor(1);

    await chrome.bookmarks.update(bookmarkNode.id, { title: 'other' });
    await chrome.bookmarks.update(bookmarkNode.id, { title: 'same' });

    await waitUntil(() => {
      expect(acceptedBatches.flat()).toHaveLength(2);
    });
  });

  test('skips what is gone, and never removes a folder', async () => {
    const userFolder = await chrome.bookmarks.create({ parentId: '1', title: 'Mine' });

    const ackedResults = mockOpsApi([removeOp(1, '999'), updateOp(2, '999', 'New'), removeOp(3, userFolder.id)]);

    await runSync();

    await waitForCursor(3);

    expect(ackedResults.map(({ status }) => status)).toEqual(['skipped', 'skipped', 'failed']);
    expect(await listTitles('1')).toEqual(['Mine']);
  });
});

describe('pulling', () => {
  test('stops as soon as the browser is disconnected', async () => {
    const createNode = fakeChrome.bookmarks.create.bind(fakeChrome.bookmarks);

    vi.spyOn(fakeChrome.bookmarks, 'create').mockImplementation(async (nodeDetails) => {
      if (nodeDetails.url !== undefined) {
        await storedPairing.set({ status: 'unpaired' });
      }

      return createNode(nodeDetails);
    });

    mockOpsApi([createOp(1, 'a'), createOp(2, 'b')]);

    await runSync();

    await waitUntil(async () => {
      expect(await listTitles((await storedAppFolderId.get())!)).toEqual(['a']);
    });

    // Time to do the second one, if it were going to.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(await listTitles((await storedAppFolderId.get())!)).toEqual(['a']);
  });

  test('does not ask forever for a page without a single usable op', async () => {
    let pageCount = 0;

    mswServer.use(
      http.get(`${API_ORIGIN}/v1/sync/ops`, () => {
        pageCount += 1;

        return HttpResponse.json({ ops: [{ id: 'junk' }], hasMore: true });
      }),
    );

    await runSync();

    await waitUntil(async () => {
      expect((await storedSyncStatus.get()).lastSyncedAt).toBeDefined();
    });

    expect(pageCount).toBe(1);
  });

  test('refuses ops it can’t trust and does the others, page after page', async () => {
    const ackedResults = mockOpsApi([
      { ...createOp(1, 'a'), url: 'javascript:alert(1)' },
      { id: 2, type: 'explode', bookmarkId: BOOKMARK_ID },
      { ...createOp(3, 'c'), title: 7 },
      createOp(4, 'd'),
      createOp(5, 'e'),
    ]);

    await runSync();

    await waitForCursor(5);

    expect(ackedResults.map(({ status }) => status)).toEqual(['failed', 'failed', 'failed', 'applied', 'applied']);
    expect(await listTitles((await storedAppFolderId.get())!)).toEqual(['d', 'e']);
  });

  test('after a failed ack, only the ack is sent again', async () => {
    let isServerDown = true;

    const ackedResults = mockOpsApi([createOp(1, 'a')], () =>
      isServerDown ? errorResponse('UNAVAILABLE') : undefined,
    );

    await runSync();

    await waitUntil(async () => {
      expect((await storedSyncStatus.get()).lastError).toBeDefined();
    });

    expect(await storedOpCursor.get()).toBe(0);

    isServerDown = false;

    fakeChrome.stopWorker();

    await runSync();

    await waitForCursor(1);

    expect(ackedResults).toHaveLength(1);
    expect(await listTitles((await storedAppFolderId.get())!)).toEqual(['a']);
  });

  test('waits until a snapshot was sent whole', async () => {
    let isServerDown = true;

    const acceptedParts = mockSnapshotApi(() => (isServerDown ? errorResponse('UNAVAILABLE') : undefined));

    const ackedResults = mockOpsApi([createOp(1, 'a')]);

    await requestSnapshot();

    await runSync();

    await waitUntil(async () => {
      expect((await storedSyncStatus.get()).lastError).toBeDefined();
    });

    expect(await listTitles('2')).toEqual([]);

    isServerDown = false;

    fakeChrome.fireAlarm('sync');

    await waitForCursor(1);

    await waitForOutboxToEmpty();

    expect(acceptedParts.flatMap(({ nodes }) => nodes)).toEqual([]);
    expect(ackedResults).toHaveLength(1);
  });
});
