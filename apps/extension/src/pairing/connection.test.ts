import type { SyncEvent } from '@fav/shared';
import { delay, http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { installFakeChrome } from '../../test/fake-chrome/index.ts';
import { API_ORIGIN, errorResponse, mswServer } from '../../test/msw.ts';
import background from '../background.ts';
import { askWorker } from '../messages.ts';
import { storedOpCursor } from '../storage/op-cursor.ts';
import { createOutbox } from '../storage/outbox.ts';
import { storedPairing } from '../storage/pairing.ts';
import { storedSnapshotRequest } from '../storage/sync-state.ts';
import { storedConnectAttempt } from './connect-attempt.ts';

const deviceId = '0190b6c4-7e3a-7c1d-8f2e-123456789abc';

const oldEvent: SyncEvent = {
  eventId: deviceId,
  occurredAt: '2026-12-26T10:00:00.000Z',
  type: 'removed',
  nodeId: '7',
};

beforeEach(() => {
  installFakeChrome();

  // As when Chrome starts the worker.
  void background.main();
});

test('a valid code stores the token, asks for a snapshot and forgets the previous pairing', async () => {
  await createOutbox().append([oldEvent]);

  await storedOpCursor.set(42);

  vi.stubGlobal('navigator', { userAgentData: { brands: [{ brand: 'Chromium' }, { brand: 'Brave' }] } });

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
  expect(await storedSnapshotRequest.get()).toBe(true);
  expect(await storedOpCursor.get()).toBe(0);
  expect(await createOutbox().readOldest(10)).toEqual([]);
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
  expect(await storedSnapshotRequest.get()).toBe(false);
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

test('disconnecting forgets the token and what waited to be sent', async () => {
  await storedPairing.set({ status: 'paired', deviceId, token: 'secret' });

  await createOutbox().append([oldEvent]);

  expect(await askWorker({ type: 'disconnect' })).toEqual({ ok: true });

  expect(await chrome.storage.local.get(null)).toEqual({});
});
