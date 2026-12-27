import type { SnapshotRequest } from '@fav/shared';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { installFakeChrome, type FakeChrome } from '../../test/fake-chrome/index.ts';
import { mockEventsApi, mockSnapshotApi } from '../../test/mock-api.ts';
import { errorResponse } from '../../test/msw.ts';
import { startWorker } from '../../test/start-worker.ts';
import { waitUntil } from '../../test/wait-until.ts';
import { storedPairing } from '../storage/pairing.ts';
import { readOpenSnapshotRequest } from '../storage/snapshot-request.ts';
import { storedSyncStatus } from '../storage/sync-state.ts';

let fakeChrome: FakeChrome;

/** What stays stored when nothing is waiting: no parts, and no progress. */
const KEYS_AT_REST = ['pairing', 'snapshotRequest', 'snapshotRequestAnswered', 'syncStatus'];

beforeEach(async () => {
  fakeChrome = installFakeChrome();

  vi.spyOn(console, 'warn').mockReturnValue(undefined);

  // Some tests also change bookmarks.
  mockEventsApi();

  await storedPairing.set({ status: 'paired', deviceId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc', token: 'secret' });
});

async function addBookmarks(bookmarkCount: number) {
  for (let bookmarkNumber = 1; bookmarkNumber <= bookmarkCount; bookmarkNumber++) {
    await chrome.bookmarks.create({ title: `${bookmarkNumber}`, url: `https://${bookmarkNumber}.example` });
  }
}

const readStoredKeys = async () => Object.keys(await chrome.storage.local.get(null)).sort();

const waitForSync = () =>
  waitUntil(async () => {
    expect((await storedSyncStatus.get()).lastSyncedAt).toBeDefined();
  });

const waitForError = () =>
  waitUntil(async () => {
    expect((await storedSyncStatus.get()).lastError).toBeDefined();
  });

describe('the daily alarm sends a snapshot', () => {
  test('with the folders each bookmark is in, and without folders themselves', async () => {
    const devFolder = await chrome.bookmarks.create({ parentId: '1', title: 'Dev' });

    const docsFolder = await chrome.bookmarks.create({ parentId: devFolder.id, title: 'Docs' });

    const nestedBookmark = await chrome.bookmarks.create({
      parentId: docsFolder.id,
      title: 'Nested',
      url: 'https://nested.example',
    });

    await chrome.bookmarks.create({ title: 'Too long', url: `https://long.example/${'a'.repeat(5_000)}` });

    const looseBookmark = await chrome.bookmarks.create({ title: 'Loose', url: 'https://loose.example' });

    const acceptedParts = mockSnapshotApi();

    await startWorker();

    fakeChrome.fireAlarm('daily-snapshot');

    await waitForSync();

    expect(acceptedParts).toEqual([
      {
        snapshotId: expect.any(String) as string,
        part: 1,
        totalParts: 1,
        nodes: [
          {
            nodeId: nestedBookmark.id,
            parentNodeId: docsFolder.id,
            url: 'https://nested.example/',
            title: 'Nested',
            folderPath: ['Bookmarks bar', 'Dev', 'Docs'],
            dateAdded: new Date(nestedBookmark.dateAdded!).toISOString(),
          },
          {
            nodeId: looseBookmark.id,
            parentNodeId: '2',
            url: 'https://loose.example/',
            title: 'Loose',
            folderPath: ['Other bookmarks'],
            dateAdded: new Date(looseBookmark.dateAdded!).toISOString(),
          },
        ],
      },
    ]);
    expect(await readStoredKeys()).toEqual(KEYS_AT_REST);
  });

  test('of 4,500 bookmarks in 3 parts with one id', async () => {
    await addBookmarks(4_500);

    const acceptedParts = mockSnapshotApi();

    await startWorker();

    fakeChrome.fireAlarm('daily-snapshot');

    await waitForSync();

    expect(acceptedParts.map(({ part, totalParts, nodes }) => [part, totalParts, nodes.length])).toEqual([
      [1, 3, 2_000],
      [2, 3, 2_000],
      [3, 3, 500],
    ]);
    expect(new Set(acceptedParts.map(({ snapshotId }) => snapshotId)).size).toBe(1);
    expect(new Set(acceptedParts.flatMap(({ nodes }) => nodes.map(({ nodeId }) => nodeId))).size).toBe(4_500);
  });

  test('of an empty browser, as one empty part', async () => {
    const acceptedParts = mockSnapshotApi();

    await startWorker();

    fakeChrome.fireAlarm('daily-snapshot');

    await waitForSync();

    expect(acceptedParts).toMatchObject([{ part: 1, totalParts: 1, nodes: [] }]);
  });
});

test('a failed part is tried again from there on the next alarm, also by a new worker', async () => {
  await addBookmarks(4_500);

  let isServerDown = true;

  const acceptedParts = mockSnapshotApi(({ part }) =>
    isServerDown && part === 2 ? errorResponse('UNAVAILABLE') : undefined,
  );

  await startWorker();

  fakeChrome.fireAlarm('daily-snapshot');

  await waitForError();

  expect(acceptedParts.map(({ part }) => part)).toEqual([1]);

  fakeChrome.stopWorker();

  // The rest still comes from the same look at the bookmarks.
  await chrome.bookmarks.removeTree('5');

  isServerDown = false;

  await startWorker();

  fakeChrome.fireAlarm('sync');

  await waitForSync();

  expect(acceptedParts.map(({ part }) => part)).toEqual([1, 2, 3]);
  expect(new Set(acceptedParts.map(({ snapshotId }) => snapshotId)).size).toBe(1);
  expect(acceptedParts.flatMap(({ nodes }) => nodes)).toHaveLength(4_500);
  expect((await storedSyncStatus.get()).lastError).toBeUndefined();
});

test('the end of an import sends a snapshot', async () => {
  const acceptedParts = mockSnapshotApi();

  await startWorker();

  await fakeChrome.importBookmarks([{ url: 'https://a.example' }, { url: 'https://b.example' }]);

  await waitForSync();

  expect(acceptedParts).toHaveLength(1);
  expect(acceptedParts[0]?.nodes).toHaveLength(2);
});

test('an import during a snapshot sends another one after it', async () => {
  let importDuringUpload: Promise<void> | undefined;

  const acceptedParts = mockSnapshotApi(() => {
    importDuringUpload ??= fakeChrome.importBookmarks([{ url: 'https://late.example' }]);

    return undefined;
  });

  await startWorker();

  fakeChrome.fireAlarm('daily-snapshot');

  await waitUntil(() => {
    expect(acceptedParts).toHaveLength(2);
  });

  expect(acceptedParts.map(({ nodes }) => nodes.length)).toEqual([0, 1]);
});

test('an import while a snapshot is still being built sends another one after it', async () => {
  const acceptedParts = mockSnapshotApi();

  await startWorker();

  const { local: fakeLocal } = fakeChrome.storage;

  const realSet = fakeLocal.set.bind(fakeLocal);

  let hasImported = false;

  // After the look at the bookmarks, before the request counts as answered.
  vi.spyOn(fakeLocal, 'set').mockImplementation(async (newItems) => {
    if ('snapshotPart:1' in newItems && !hasImported) {
      hasImported = true;

      await fakeChrome.importBookmarks([{ url: 'https://late.example' }]);
    }

    await realSet(newItems);
  });

  fakeChrome.fireAlarm('daily-snapshot');

  await waitUntil(() => {
    expect(acceptedParts.map(({ nodes }) => nodes.length)).toEqual([0, 1]);
  });
});

test('parts that a stopped worker left are dropped, and a lost one starts a new snapshot', async () => {
  await chrome.storage.local.set({
    'snapshotPart:7': { left: 'over' },
    snapshotProgress: { snapshotId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc', nextPart: 1, totalParts: 2 },
  });

  const acceptedParts = mockSnapshotApi();

  await startWorker();

  fakeChrome.fireAlarm('sync');

  await waitForError();

  expect(acceptedParts).toEqual([]);

  fakeChrome.fireAlarm('sync');

  await waitForSync();

  expect(acceptedParts).toHaveLength(1);
  expect(await readStoredKeys()).toEqual(KEYS_AT_REST);
});

test('bookmarks that kill the worker each time are reported, and sent once they can be listed', async () => {
  // Chrome kills the worker without a word, so nothing after the call runs.
  const deepTree = vi.spyOn(fakeChrome.bookmarks, 'getTree').mockReturnValue(new Promise(() => undefined));

  const acceptedParts = mockSnapshotApi();

  for (let look = 1; look <= 3; look++) {
    expect(await storedSyncStatus.get()).toEqual({});

    await startWorker();

    fakeChrome.fireAlarm(look === 1 ? 'daily-snapshot' : 'sync');

    await waitUntil(() => {
      expect(deepTree).toHaveBeenCalledTimes(look);
    });

    fakeChrome.stopWorker();
  }

  expect((await storedSyncStatus.get()).lastError).toContain('nested');

  deepTree.mockRestore();

  await startWorker();

  fakeChrome.fireAlarm('sync');

  await waitForSync();

  expect(acceptedParts).toHaveLength(1);
  expect(await readStoredKeys()).toEqual(KEYS_AT_REST);
});

test('a storage that fails only delays the snapshot', async () => {
  vi.spyOn(console, 'warn').mockReturnValue(undefined);

  const acceptedParts = mockSnapshotApi();

  await startWorker();

  const failingSet = vi.spyOn(fakeChrome.storage.local, 'set').mockRejectedValue(new Error('No space left'));

  // Vitest fails on a rejection that nobody handles.
  fakeChrome.fireAlarm('daily-snapshot');

  await waitUntil(() => {
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('could not be asked for'), expect.anything());
  });

  failingSet.mockRestore();

  fakeChrome.fireAlarm('daily-snapshot');

  await waitForSync();

  expect(acceptedParts).toHaveLength(1);
});

test('SNAPSHOT_INCOMPLETE starts a new snapshot on the next alarm', async () => {
  const refusedParts: SnapshotRequest[] = [];

  const acceptedParts = mockSnapshotApi((snapshotPart) => {
    if (refusedParts.length > 0) {
      return undefined;
    }

    refusedParts.push(snapshotPart);

    return errorResponse('SNAPSHOT_INCOMPLETE');
  });

  await startWorker();

  fakeChrome.fireAlarm('daily-snapshot');

  await waitForError();

  fakeChrome.fireAlarm('sync');

  await waitForSync();

  expect(acceptedParts).toHaveLength(1);
  expect(acceptedParts[0]?.snapshotId).not.toBe(refusedParts[0]?.snapshotId);
});

test('a refused snapshot is not sent again every minute', async () => {
  mockSnapshotApi(() => errorResponse('VALIDATION_FAILED', 'Not like this.'));

  await startWorker();

  fakeChrome.fireAlarm('daily-snapshot');

  await waitForError();

  expect(await readOpenSnapshotRequest()).toBeNull();
  expect(await readStoredKeys()).toEqual(KEYS_AT_REST);
  expect((await storedSyncStatus.get()).lastError).toBe('Not like this.');
});

test('a browser that is not connected sends nothing', async () => {
  await storedPairing.clear();

  const acceptedParts = mockSnapshotApi();

  await startWorker();

  fakeChrome.fireAlarm('daily-snapshot');
  fakeChrome.fireAlarm('sync');

  await waitUntil(async () => {
    expect(await readOpenSnapshotRequest()).not.toBeNull();
  });

  expect(acceptedParts).toEqual([]);
});

test('the alarms keep their period when the worker starts again', async () => {
  await startWorker();

  const alarmsBefore = await chrome.alarms.getAll();

  expect(alarmsBefore.map(({ name, periodInMinutes }) => [name, periodInMinutes])).toEqual([
    ['sync', 1],
    ['daily-snapshot', 1_440],
  ]);

  fakeChrome.stopWorker();

  await new Promise((resolve) => setTimeout(resolve, 5));

  await startWorker();

  expect(await chrome.alarms.getAll()).toEqual(alarmsBefore);
});
