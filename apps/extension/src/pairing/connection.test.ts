import { MAX_SNAPSHOT_NODES, type SnapshotRequest, type SyncEvent } from '@fav/shared';
import { delay, http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { installFakeChrome, type FakeChrome } from '../../test/fake-chrome/index.ts';
import { mockEventsApi, mockSnapshotApi } from '../../test/mock-api.ts';
import { API_ORIGIN, errorResponse, mswServer } from '../../test/msw.ts';
import { waitUntil } from '../../test/wait-until.ts';
import background from '../background.ts';
import { askWorker } from '../messages.ts';
import { storedOpCursor } from '../storage/op-cursor.ts';
import { createOutbox } from '../storage/outbox.ts';
import { storedPairing } from '../storage/pairing.ts';
import { readOpenSnapshotRequest } from '../storage/snapshot-request.ts';
import { storedSyncStatus } from '../storage/sync-state.ts';
import { storedConnectAttempt } from './connect-attempt.ts';

const deviceId = '0190b6c4-7e3a-7c1d-8f2e-123456789abc';

const oldEvent: SyncEvent = {
  eventId: deviceId,
  occurredAt: '2026-12-26T10:00:00.000Z',
  type: 'removed',
  nodeId: '7',
};

let fakeChrome: FakeChrome;

beforeEach(() => {
  fakeChrome = installFakeChrome();

  // As when Chrome starts the worker.
  void background.main();
});

test('a valid code stores the token, sends a snapshot and forgets the previous pairing', async () => {
  await createOutbox().append([oldEvent]);

  await storedOpCursor.set(42);

  vi.stubGlobal('navigator', { userAgentData: { brands: [{ brand: 'Chromium' }, { brand: 'Brave' }] } });

  const acceptedParts = mockSnapshotApi();

  let sentBody: unknown;

  mswServer.use(
    http.post(`${API_ORIGIN}/v1/devices/pair`, async ({ request }) => {
      sentBody = await request.json();

      return HttpResponse.json({ deviceId, token: 'secret' });
    }),
  );

  expect(await askWorker({ type: 'connect', code: 'abcd2345', name: 'Home' })).toEqual({ ok: true });

  expect(sentBody).toEqual({ code: 'abcd2345', name: 'Home', browser: 'brave', extensionVersion: '0.1.0' });
  expect(await storedPairing.get()).toEqual({ status: 'paired', deviceId, token: 'secret' });
  expect(await storedOpCursor.get()).toBe(0);
  expect(await createOutbox().readOldest(10)).toEqual([]);

  await waitUntil(async () => {
    expect((await storedSyncStatus.get()).lastSyncedAt).toBeDefined();
  });

  expect(acceptedParts).toHaveLength(1);
});

test('a refused code changes nothing and passes on the reason', async () => {
  await storedPairing.set({ status: 'revoked' });

  mswServer.use(
    http.post(`${API_ORIGIN}/v1/devices/pair`, () => errorResponse('PAIRING_CODE_INVALID', 'Wrong or expired code.')),
  );

  expect(await askWorker({ type: 'connect', code: 'nope', name: 'Home' })).toEqual({
    ok: false,
    message: 'Wrong or expired code.',
  });

  expect(await storedPairing.get()).toEqual({ status: 'revoked' });
  expect(await readOpenSnapshotRequest()).toBeNull();
});

test('only one attempt runs at a time', async () => {
  mswServer.use(
    http.post(`${API_ORIGIN}/v1/devices/pair`, async () => {
      await delay(20);

      return errorResponse('PAIRING_CODE_INVALID', 'Wrong or expired code.');
    }),
  );

  const firstReply = askWorker({ type: 'connect', code: 'abcd2345', name: 'Home' });

  expect(await askWorker({ type: 'connect', code: 'efgh2345', name: 'Home' })).toEqual({
    ok: false,
    message: 'This browser is already connecting. Wait a moment.',
  });
  expect(await firstReply).toEqual({ ok: false, message: 'Wrong or expired code.' });
  expect(await storedConnectAttempt.get()).toMatchObject({ errorMessage: 'Wrong or expired code.' });
});

test('pairing again during an upload waits for it, and starts the new device with its own snapshot', async () => {
  const sentParts: { token: string | null; part: number }[] = [];

  let pairAgain: Promise<unknown> | undefined;

  mswServer.use(
    http.post(`${API_ORIGIN}/v1/devices/pair`, () => HttpResponse.json({ deviceId, token: 'new' })),
    http.post<never, SnapshotRequest>(`${API_ORIGIN}/v1/sync/snapshot`, async ({ request }) => {
      const { part } = await request.json();

      sentParts.push({ token: request.headers.get('authorization'), part });

      pairAgain ??= askWorker({ type: 'connect', code: 'abcd2345', name: 'Home' });

      // Long enough for the pairing, if it didn't wait.
      await delay(50);

      return HttpResponse.json({ created: 0, updated: 0, removed: 0 });
    }),
  );

  // Two parts.
  vi.spyOn(fakeChrome.bookmarks, 'getTree').mockResolvedValue(
    Array.from({ length: MAX_SNAPSHOT_NODES + 1 }, (_, index) => ({
      id: String(index + 10),
      parentId: '1',
      title: '',
      url: `https://${index}.example`,
      syncing: false,
    })),
  );

  await storedPairing.set({ status: 'paired', deviceId, token: 'old' });

  fakeChrome.fireAlarm('daily-snapshot');

  await waitUntil(() => {
    expect(sentParts).toEqual([
      { token: 'Bearer old', part: 1 },
      { token: 'Bearer old', part: 2 },
      { token: 'Bearer new', part: 1 },
      { token: 'Bearer new', part: 2 },
    ]);
  });

  expect(await pairAgain).toEqual({ ok: true });

  // Or this worker would go on into the next test.
  await waitUntil(async () => {
    expect((await storedSyncStatus.get()).lastSyncedAt).toBeDefined();
  });
});

test('disconnecting during an upload leaves nothing behind', async () => {
  mockEventsApi();

  await chrome.bookmarks.create({ title: 'Private', url: 'https://private.example' });

  let disconnection: Promise<unknown> | undefined;

  mswServer.use(
    http.post(`${API_ORIGIN}/v1/sync/snapshot`, async () => {
      // As a worker that Chrome killed would leave them.
      await chrome.storage.local.set({ unfinishedTreeLooks: 1, 'snapshotPart:7': { left: 'over' } });

      disconnection = askWorker({ type: 'disconnect' });

      // Long enough for the disconnection, if it didn't wait.
      await delay(50);

      return errorResponse('UNAVAILABLE');
    }),
  );

  vi.spyOn(console, 'warn').mockReturnValue(undefined);

  await storedPairing.set({ status: 'paired', deviceId, token: 'secret' });

  fakeChrome.fireAlarm('daily-snapshot');

  await waitUntil(() => {
    expect(disconnection).toBeDefined();
  });

  await disconnection;

  await delay(100);

  expect(await chrome.storage.local.get(null)).toEqual({});
});

test('disconnecting forgets the token and what waited to be sent', async () => {
  await storedPairing.set({ status: 'paired', deviceId, token: 'secret' });

  await createOutbox().append([oldEvent]);

  expect(await askWorker({ type: 'disconnect' })).toEqual({ ok: true });

  expect(await chrome.storage.local.get(null)).toEqual({});
});
