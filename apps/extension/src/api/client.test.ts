import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { installFakeChrome } from '../../test/fake-chrome/index.ts';
import { API_ORIGIN, errorResponse, mswServer } from '../../test/msw.ts';
import { storedPairing } from '../storage/pairing.ts';
import { pairBrowser, sendEvents, sendSnapshotPart } from './client.ts';

const deviceId = '0190b6c4-7e3a-7c1d-8f2e-123456789abc';

const pairedState = { status: 'paired', deviceId, token: 'secret' } as const;

beforeEach(async () => {
  installFakeChrome();

  await storedPairing.set(pairedState);
});

const onEvents = (respond: (request: Request) => Response | Promise<Response>) => {
  mswServer.use(http.post(`${API_ORIGIN}/v1/sync/events`, ({ request }) => respond(request)));
};

test('sends the token and the body, and returns the answer', async () => {
  let sentRequest: Request | undefined;

  onEvents((request) => {
    sentRequest = request.clone();

    return HttpResponse.json({ accepted: 0, duplicates: 0 });
  });

  expect(await sendEvents({ events: [] })).toEqual({ accepted: 0, duplicates: 0 });
  expect(sentRequest?.headers.get('authorization')).toBe('Bearer secret');
  expect(await sentRequest?.json()).toEqual({ events: [] });
});

test('an answer that breaks off is a lost connection', async () => {
  const brokenBody = new ReadableStream({
    start(streamController) {
      streamController.enqueue(new TextEncoder().encode('{"accepted":'));

      setTimeout(() => {
        streamController.error(new TypeError('terminated'));
      }, 5);
    },
  });

  // Not MSW: it can't lose the connection after the headers.
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(brokenBody)));

  await expect(sendEvents({ events: [] })).rejects.toMatchObject({ code: 'UNAVAILABLE' });
});

test('does not follow a redirect to another host', async () => {
  const otherHost = vi.fn(() => HttpResponse.json({ accepted: 0, duplicates: 0 }));

  mswServer.use(http.post('http://elsewhere.test/', otherHost));

  onEvents(() => HttpResponse.redirect('http://elsewhere.test/', 307));

  await expect(sendEvents({ events: [] })).rejects.toMatchObject({ code: 'UNAVAILABLE' });

  expect(otherHost).not.toHaveBeenCalled();
});

test('understands a refusal with fields it does not know', async () => {
  onEvents(() =>
    HttpResponse.json(
      { error: { code: 'DEVICE_REVOKED', message: 'Revoked.', requestId: 'req-test', addedLater: true } },
      { status: 401 },
    ),
  );

  await expect(sendEvents({ events: [] })).rejects.toMatchObject({ code: 'DEVICE_REVOKED' });

  expect(await storedPairing.get()).toEqual({ status: 'revoked' });
});

test('ignores answer fields it does not know', async () => {
  onEvents(() => HttpResponse.json({ accepted: 1, duplicates: 0, addedLater: true }));

  expect(await sendEvents({ events: [] })).toEqual({ accepted: 1, duplicates: 0 });
});

test('gives up before Chrome stops the worker', async () => {
  const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort());

  onEvents(() => HttpResponse.json({ accepted: 0, duplicates: 0 }));

  await expect(sendEvents({ events: [] })).rejects.toMatchObject({ code: 'UNAVAILABLE' });

  expect(timeoutSpy.mock.lastCall?.[0]).toBeLessThan(30_000);
});

test('accepts both answers to a snapshot part', async () => {
  const snapshotPart = { snapshotId: deviceId, part: 1, totalParts: 2, nodes: [] };

  mswServer.use(http.post(`${API_ORIGIN}/v1/sync/snapshot`, () => HttpResponse.json({ received: 0 }, { status: 202 })));

  expect(await sendSnapshotPart(snapshotPart)).toEqual({ received: 0 });

  const doneResponse = { created: 1, updated: 2, removed: 3 };

  mswServer.use(http.post(`${API_ORIGIN}/v1/sync/snapshot`, () => HttpResponse.json(doneResponse)));

  expect(await sendSnapshotPart(snapshotPart)).toEqual(doneResponse);
});

test('pairing works without a token, and passes on the server’s message', async () => {
  await storedPairing.clear();

  let sentAuthorization: string | null = 'not called';

  mswServer.use(
    http.post(`${API_ORIGIN}/v1/devices/pair`, ({ request }) => {
      sentAuthorization = request.headers.get('authorization');

      return errorResponse('PAIRING_CODE_INVALID', 'That code is wrong or expired.');
    }),
  );

  await expect(
    pairBrowser({ code: 'ABCD-2345', name: 'Chrome', browser: 'chrome', extensionVersion: '0.1.0' }),
  ).rejects.toMatchObject({ code: 'PAIRING_CODE_INVALID', message: 'That code is wrong or expired.' });

  expect(sentAuthorization).toBeNull();
  expect(await storedPairing.get()).toEqual({ status: 'unpaired' });
});

test.each(['DEVICE_REVOKED', 'UNAUTHENTICATED'] as const)('%s clears the token', async (errorCode) => {
  onEvents(() => errorResponse(errorCode));

  await expect(sendEvents({ events: [] })).rejects.toMatchObject({ code: errorCode });

  expect(await storedPairing.get()).toEqual({ status: 'revoked' });
});

test('a late refusal of the old token leaves a new pairing alone', async () => {
  const newPairing = { ...pairedState, token: 'newer' };

  onEvents(async () => {
    await storedPairing.set(newPairing);

    return errorResponse('DEVICE_REVOKED');
  });

  await expect(sendEvents({ events: [] })).rejects.toMatchObject({ code: 'DEVICE_REVOKED' });

  expect(await storedPairing.get()).toEqual(newPairing);
});

test.each([
  ['no connection', () => HttpResponse.error(), 'UNAVAILABLE'],
  ['an answer that is not JSON', () => HttpResponse.html('<h1>Log in to Wi-Fi</h1>'), 'INTERNAL'],
  ['a success with an unknown shape', () => HttpResponse.json({ ok: true }), 'INTERNAL'],
  ['an error page from a proxy', () => new HttpResponse('Bad gateway', { status: 502 }), 'INTERNAL'],
  ['an error from the server', () => errorResponse('RATE_LIMITED'), 'RATE_LIMITED'],
])('%s is an ApiError and keeps the token', async (_description, respond, errorCode) => {
  onEvents(respond);

  await expect(sendEvents({ events: [] })).rejects.toMatchObject({ name: 'ApiError', code: errorCode });

  expect(await storedPairing.get()).toEqual(pairedState);
});

test('without a pairing nothing is sent', async () => {
  await storedPairing.clear();

  await expect(sendEvents({ events: [] })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

  expect(await storedPairing.get()).toEqual({ status: 'unpaired' });
});
