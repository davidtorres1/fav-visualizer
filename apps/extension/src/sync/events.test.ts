import type { SyncEvent } from '@fav/shared';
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

beforeEach(async () => {
  fakeChrome = installFakeChrome();

  vi.spyOn(console, 'warn').mockReturnValue(undefined);

  await storedPairing.set({ status: 'paired', deviceId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc', token: 'secret' });
});

const addFolder = (title: string, parentId = '1') => chrome.bookmarks.create({ parentId, title });

const addBookmark = (title: string, parentId = '1') =>
  chrome.bookmarks.create({ parentId, title, url: `https://${title}.example/` });

const readOutboxKeys = async () =>
  Object.keys(await chrome.storage.local.get(null)).filter((storageKey) => storageKey.startsWith('outbox:'));

/** Waits until this many events arrived and the outbox is empty. */
async function waitForEvents(acceptedBatches: SyncEvent[][], eventCount: number): Promise<SyncEvent[]> {
  await waitUntil(
    async () => {
      expect(acceptedBatches.flat()).toHaveLength(eventCount);
      expect(await readOutboxKeys()).toEqual([]);
    });

  return acceptedBatches.flat();
}

const waitForOutbox = (eventCount: number) =>
  waitUntil(
    async () => {
      expect(await readOutboxKeys()).toHaveLength(eventCount);
    });

const waitForError = () =>
  waitUntil(async () => {
    expect((await storedSyncStatus.get()).lastError).toBeDefined();
  });

describe('what Chrome reports becomes events', () => {
  test('a new, changed, moved and removed bookmark, in order', async () => {
    const devFolder = await addFolder('Dev');

    const acceptedBatches = mockEventsApi();

    await startWorker();

    const newBookmark = await addBookmark('new');

    await chrome.bookmarks.update(newBookmark.id, { title: 'Renamed' });
    await chrome.bookmarks.move(newBookmark.id, { parentId: devFolder.id });

    await waitForEvents(acceptedBatches, 3);

    await chrome.bookmarks.remove(newBookmark.id);

    const sentEvents = await waitForEvents(acceptedBatches, 4);

    const eventBase = {
      eventId: expect.any(String) as string,
      nodeId: newBookmark.id,
      occurredAt: expect.any(String) as string,
    };

    expect(sentEvents).toEqual([
      {
        ...eventBase,
        type: 'created',
        parentNodeId: '1',
        url: 'https://new.example/',
        title: 'new',
        folderPath: ['Bookmarks bar'],
        dateAdded: new Date(newBookmark.dateAdded!).toISOString(),
      },
      expect.objectContaining({ ...eventBase, type: 'changed', url: 'https://new.example/', title: 'Renamed' }),
      { ...eventBase, type: 'moved', parentNodeId: devFolder.id, folderPath: ['Bookmarks bar', 'Dev'] },
      { ...eventBase, type: 'removed' },
    ]);
    expect(new Set(sentEvents.map(({ eventId }) => eventId)).size).toBe(4);
  });

  test('a removed folder with 3 bookmarks is 3 removed events', async () => {
    const outerFolder = await addFolder('Outer');

    const innerFolder = await addFolder('Inner', outerFolder.id);

    const folderBookmarks = [
      await addBookmark('a', outerFolder.id),
      await addBookmark('b', innerFolder.id),
      await addBookmark('c', innerFolder.id),
    ];

    const acceptedBatches = mockEventsApi();

    await startWorker();

    await chrome.bookmarks.removeTree(outerFolder.id);

    const sentEvents = await waitForEvents(acceptedBatches, 3);

    expect(sentEvents.every(({ type }) => type === 'removed')).toBe(true);
    expect(sentEvents.map(({ nodeId }) => nodeId).sort()).toEqual(folderBookmarks.map(({ id }) => id).sort());
  });

  test('a moved or renamed folder moves every bookmark in it', async () => {
    const outerFolder = await addFolder('Outer');

    const innerFolder = await addFolder('Inner', outerFolder.id);

    const nestedBookmark = await addBookmark('nested', innerFolder.id);

    const acceptedBatches = mockEventsApi();

    await startWorker();

    await chrome.bookmarks.move(outerFolder.id, { parentId: '2' });

    await waitForEvents(acceptedBatches, 1);

    await chrome.bookmarks.update(outerFolder.id, { title: 'Renamed' });

    const sentEvents = await waitForEvents(acceptedBatches, 2);

    const movedNested = { type: 'moved', nodeId: nestedBookmark.id, parentNodeId: innerFolder.id };

    expect(sentEvents).toMatchObject([
      { ...movedNested, folderPath: ['Other bookmarks', 'Outer', 'Inner'] },
      { ...movedNested, folderPath: ['Other bookmarks', 'Renamed', 'Inner'] },
    ]);
  });

  test('a changed bookmark says where it is, for a server that does not have it yet', async () => {
    const longBookmark = await chrome.bookmarks.create({
      title: 'Long',
      url: `https://long.example/${'a'.repeat(5_000)}`,
    });

    const acceptedBatches = mockEventsApi();

    await startWorker();

    await chrome.bookmarks.update(longBookmark.id, { url: 'https://short.example/' });

    const [changedEvent] = await waitForEvents(acceptedBatches, 1);

    expect(changedEvent).toMatchObject({
      type: 'changed',
      nodeId: longBookmark.id,
      url: 'https://short.example/',
      title: 'Long',
      parentNodeId: longBookmark.parentId,
      folderPath: ['Other bookmarks'],
      dateAdded: new Date(longBookmark.dateAdded!).toISOString(),
    });
  });

  test('values are fitted to the limits, and a URL that gets too long is a removal', async () => {
    const acceptedBatches = mockEventsApi();

    await startWorker();

    const longTitle = await chrome.bookmarks.create({ title: 't'.repeat(3_000), url: 'https://title.example' });

    await chrome.bookmarks.create({ title: 'never sent', url: `https://long.example/${'a'.repeat(5_000)}` });

    await chrome.bookmarks.update(longTitle.id, { title: 'u'.repeat(3_000) });
    await chrome.bookmarks.update(longTitle.id, { url: `https://long.example/${'b'.repeat(5_000)}` });

    expect(await waitForEvents(acceptedBatches, 3)).toMatchObject([
      { type: 'created', nodeId: longTitle.id, title: 't'.repeat(1_000) },
      { type: 'changed', nodeId: longTitle.id, title: 'u'.repeat(1_000) },
      { type: 'removed', nodeId: longTitle.id },
    ]);
  });

  test('reordering a folder and folders themselves are nothing to send', async () => {
    const firstBookmark = await addBookmark('first');

    await addBookmark('second');

    const acceptedBatches = mockEventsApi();

    await startWorker();

    await chrome.bookmarks.move(firstBookmark.id, { index: 2 });

    await addFolder('Empty');

    const lastBookmark = await addBookmark('last');

    expect(await waitForEvents(acceptedBatches, 1)).toMatchObject([{ type: 'created', nodeId: lastBookmark.id }]);
  });
});

test('events that fail to be sent are kept, and sent once on the next alarm by a new worker', async () => {
  let isServerDown = true;

  const acceptedBatches = mockEventsApi(() => (isServerDown ? errorResponse('UNAVAILABLE') : undefined));

  await startWorker();

  await addBookmark('offline');

  await waitForError();

  await waitForOutbox(1);

  fakeChrome.stopWorker();

  await startWorker();

  isServerDown = false;

  fakeChrome.fireAlarm('sync');

  await waitForEvents(acceptedBatches, 1);

  fakeChrome.fireAlarm('sync');

  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(acceptedBatches).toHaveLength(1);
  expect((await storedSyncStatus.get()).lastError).toBeUndefined();
});

test('an event says when it happened, not when it was stored', async () => {
  const acceptedBatches = mockEventsApi();

  await startWorker();

  const { local: fakeLocal } = fakeChrome.storage;

  const realGet = fakeLocal.get.bind(fakeLocal);

  // Slow, so that storing takes noticeably longer than the change.
  vi.spyOn(fakeLocal, 'get').mockImplementation(async (storageKeys) => {
    await new Promise((resolve) => setTimeout(resolve, 60));

    return realGet(storageKeys);
  });

  const timeBefore = Date.now();

  const folder = await addFolder('Slow');

  await addBookmark('first-in-line', folder.id);
  await addBookmark('timed', folder.id);

  const timeAfter = Date.now();

  const [, timedEvent] = await waitForEvents(acceptedBatches, 2);

  expect(Date.parse(timedEvent!.occurredAt)).toBeGreaterThanOrEqual(timeBefore);
  expect(Date.parse(timedEvent!.occurredAt)).toBeLessThanOrEqual(timeAfter);
});

test('a change stored while the first sync that works again is finishing is sent too', async () => {
  vi.spyOn(console, 'warn').mockReturnValue(undefined);

  mockEventsApi(() => errorResponse('UNAVAILABLE'));

  await startWorker();

  await addBookmark('offline');

  await waitForError();

  const acceptedBatches = mockEventsApi();

  const { local: fakeLocal } = fakeChrome.storage;

  const realSet = fakeLocal.set.bind(fakeLocal);

  let hasAddedBookmark = false;

  // After the last look at the outbox, before the sync counts as working.
  vi.spyOn(fakeLocal, 'set').mockImplementation(async (newItems) => {
    if ('syncStatus' in newItems && !hasAddedBookmark) {
      hasAddedBookmark = true;

      await addBookmark('late');

      await waitForOutbox(1);
    }

    await realSet(newItems);
  });

  fakeChrome.fireAlarm('sync');

  expect(await waitForEvents(acceptedBatches, 2)).toMatchObject([{ title: 'offline' }, { title: 'late' }]);
});

test('while the server fails, new changes wait for the alarm', async () => {
  vi.spyOn(console, 'warn').mockReturnValue(undefined);

  let requestCount = 0;

  mockEventsApi(() => {
    requestCount++;

    // While the alarm's own sync fails. It must not lead to another.
    if (requestCount === 2) {
      void addBookmark('during-the-alarm');
    }

    return errorResponse('UNAVAILABLE');
  });

  await startWorker();

  await addBookmark('first');

  await waitUntil(async () => {
    expect((await storedSyncStatus.get()).lastError).toBeDefined();
  });

  for (let index = 0; index < 20; index++) {
    await addBookmark(`offline-${index}`);
  }

  await waitUntil(async () => {
    expect(Object.keys(await chrome.storage.local.get(null)).filter((key) => key.startsWith('outbox:'))).toHaveLength(21);
  });

  expect(requestCount).toBe(1);

  fakeChrome.fireAlarm('sync');

  await waitUntil(() => {
    expect(requestCount).toBe(2);
  });

  // Time for a second request, which must not come.
  await new Promise((resolve) => setTimeout(resolve, 100));

  expect(requestCount).toBe(2);

  const acceptedBatches = mockEventsApi();

  fakeChrome.fireAlarm('sync');

  await waitForEvents(acceptedBatches, 22);

  // And right away again, now that it works.
  await addBookmark('online');

  await waitForEvents(acceptedBatches, 23);
});

test('1,200 events go in batches of at most 500, in order', async () => {
  const bigFolder = await addFolder('Big');

  const bookmarkIds: string[] = [];

  for (let bookmarkNumber = 1; bookmarkNumber <= 1_200; bookmarkNumber++) {
    bookmarkIds.push((await addBookmark(`n${bookmarkNumber}`, bigFolder.id)).id);
  }

  let isServerDown = true;

  const acceptedBatches = mockEventsApi(() => (isServerDown ? errorResponse('UNAVAILABLE') : undefined));

  await startWorker();

  await chrome.bookmarks.move(bigFolder.id, { parentId: '2' });

  await waitForOutbox(1_200);

  isServerDown = false;

  fakeChrome.fireAlarm('sync');

  const sentEvents = await waitForEvents(acceptedBatches, 1_200);

  expect(sentEvents.map(({ nodeId }) => nodeId)).toEqual(bookmarkIds);
  expect(acceptedBatches.map((acceptedBatch) => acceptedBatch.length)).toEqual([500, 500, 200]);
});

test('events during a snapshot wait until all its parts are sent', async () => {
  const requestLog: string[] = [];

  mockEventsApi(({ events }) => {
    requestLog.push(...events.map(({ type }) => type));

    return undefined;
  });

  for (let bookmarkNumber = 1; bookmarkNumber <= 2_001; bookmarkNumber++) {
    await addBookmark(`n${bookmarkNumber}`);
  }

  let isPartTwoDown = true;

  mockSnapshotApi(({ part }) => {
    if (part === 2 && isPartTwoDown) {
      return errorResponse('UNAVAILABLE');
    }

    requestLog.push(`part ${part}`);

    return undefined;
  });

  await startWorker();

  fakeChrome.fireAlarm('daily-snapshot');

  await waitForError();

  await addBookmark('during');

  await waitForOutbox(1);

  isPartTwoDown = false;

  fakeChrome.fireAlarm('sync');

  await waitUntil(() => {
    expect(requestLog).toEqual(['part 1', 'part 2', 'created']);
  });
});

test('a batch the server refuses is replaced by a snapshot, and does not block later events', async () => {
  const acceptedParts = mockSnapshotApi();

  let isRefusing = true;

  const acceptedBatches = mockEventsApi(() => (isRefusing ? errorResponse('VALIDATION_FAILED') : undefined));

  await startWorker();

  await addBookmark('refused');

  await waitUntil(() => {
    expect(acceptedParts).toHaveLength(1);
  });

  expect(acceptedParts[0]?.nodes).toHaveLength(1);

  isRefusing = false;

  await addBookmark('later');

  expect(await waitForEvents(acceptedBatches, 1)).toMatchObject([{ type: 'created', title: 'later' }]);
});

test('a change that cannot be stored is replaced by a snapshot', async () => {
  const acceptedParts = mockSnapshotApi();

  await startWorker();

  const { local: fakeLocal } = fakeChrome.storage;

  const realSet = fakeLocal.set.bind(fakeLocal);

  vi.spyOn(fakeLocal, 'set').mockImplementation(async (newItems) => {
    if (Object.keys(newItems).some((storageKey) => storageKey.startsWith('outbox:'))) {
      throw new Error('Quota exceeded.');
    }

    await realSet(newItems);
  });

  await addBookmark('unstored');

  await waitUntil(() => {
    expect(acceptedParts).toHaveLength(1);
  });

  expect(acceptedParts[0]?.nodes).toMatchObject([{ title: 'unstored' }]);
});

test('nothing is stored while the browser is not connected', async () => {
  await storedPairing.clear();

  await startWorker();

  await addBookmark('early');

  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(await readOutboxKeys()).toEqual([]);
  expect(await readOpenSnapshotRequest()).toBeNull();
});
