import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { installFakeChrome, type FakeChrome } from '../../test/fake-chrome/index.ts';
import { API_ORIGIN, errorResponse, mswServer } from '../../test/msw.ts';
import { startWorker } from '../../test/start-worker.ts';
import { waitUntil } from '../../test/wait-until.ts';
import { storedPairing } from '../storage/pairing.ts';
import { startLiveConnection } from './ws.ts';

const pairedState = { status: 'paired', deviceId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc', token: 'secret' } as const;

let fakeChrome: FakeChrome;

beforeEach(async () => {
  fakeChrome = installFakeChrome();

  vi.spyOn(console, 'warn').mockReturnValue(undefined);

  await storedPairing.set(pairedState);
});

const waitForSocket = (socketCount = 1) =>
  waitUntil(() => {
    expect(fakeChrome.openedSockets).toHaveLength(socketCount);

    return fakeChrome.openedSockets.at(-1)!;
  });

/** Counts the pulls. */
function mockEmptyOpsApi(respond: () => Response = () => HttpResponse.json({ ops: [], hasMore: false })) {
  const pulls = { count: 0 };

  mswServer.use(
    http.get(`${API_ORIGIN}/v1/sync/ops`, () => {
      pulls.count++;

      return respond();
    }),
  );

  return pulls;
}

const pause = (pauseMs: number) => new Promise((resolve) => setTimeout(resolve, pauseMs));

describe('the worker', () => {
  test('pulls once for three nudges at once, and once on opening', async () => {
    const pulls = mockEmptyOpsApi();

    await startWorker();

    const socket = await waitForSocket();

    expect(socket.url).toBe('ws://api.test/v1/ws?ticket=test-ticket');

    socket.acceptConnection();

    await waitUntil(() => {
      expect(pulls.count).toBe(1);
    });

    for (let nudge = 1; nudge <= 3; nudge++) {
      socket.receive({ type: 'ops_available' });
    }

    await waitUntil(() => {
      expect(pulls.count).toBe(2);
    });

    socket.receive({ type: 'pong' });
    socket.receive({ type: 'from_the_future' });

    await pause(300);

    expect(pulls.count).toBe(2);
  });

  test('still pulls on the alarm after the socket dropped', async () => {
    const pulls = mockEmptyOpsApi();

    await startWorker();

    (await waitForSocket()).drop();

    fakeChrome.fireAlarm('sync');

    await waitUntil(() => {
      expect(pulls.count).toBe(1);
    });
  });

  test('stops both once the server refuses the token', async () => {
    const pulls = mockEmptyOpsApi(() => errorResponse('DEVICE_REVOKED'));

    await startWorker();

    const socket = await waitForSocket();

    fakeChrome.fireAlarm('sync');

    await waitUntil(async () => {
      expect(await storedPairing.get()).toEqual({ status: 'revoked' });
      expect(socket.isClosed).toBe(true);
    });

    fakeChrome.fireAlarm('sync');

    await pause(1_300);

    expect(pulls.count).toBe(1);
    expect(fakeChrome.openedSockets).toHaveLength(1);
  });

  test('a refused ticket also shows that the browser was disconnected', async () => {
    mswServer.use(http.post(`${API_ORIGIN}/v1/ws-ticket`, () => errorResponse('DEVICE_REVOKED')));

    await startWorker();

    await waitUntil(async () => {
      expect(await storedPairing.get()).toEqual({ status: 'revoked' });
    });

    expect(fakeChrome.openedSockets).toHaveLength(0);
  });
});

/** Lets requests and `chrome.storage` answer. `waitUntil` would move the fake clock. */
async function settle() {
  for (let turn = 0; turn < 30; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const ticketResponse = (ticket: string) => Response.json({ ticket, expiresAt: '2026-12-26T10:00:00.000Z' });

async function passTime(elapsedMs: number) {
  await vi.advanceTimersByTimeAsync(elapsedMs);

  await settle();
}

describe('the connection', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  });

  // Before the check that the worker is idle, which needs real time.
  afterEach(async () => {
    await storedPairing.clear();

    vi.useRealTimers();
  });

  test('pings every 20 s, and starts over when nothing comes back', async () => {
    startLiveConnection({ onOpsAvailable: vi.fn() });

    const socket = await waitForSocket();

    socket.acceptConnection();

    await vi.advanceTimersByTimeAsync(20_000);

    expect(socket.sentMessages).toEqual([{ type: 'ping' }]);

    socket.receive({ type: 'pong' });

    await vi.advanceTimersByTimeAsync(20_000);

    expect(socket.sentMessages).toHaveLength(2);
    expect(socket.isClosed).toBe(false);

    await vi.advanceTimersByTimeAsync(20_000);

    expect(socket.isClosed).toBe(true);

    await waitForSocket(2);
  });

  test('waits longer after each failure, up to 30 s', async () => {
    // Not the fake API, whose own timers would stop with the fake clock.
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    startLiveConnection({ onOpsAvailable: vi.fn() });

    await settle();

    for (const [attemptIndex, retryDelay] of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000].entries()) {
      await passTime(retryDelay - 1);

      expect(fetchSpy).toHaveBeenCalledTimes(attemptIndex + 1);

      await passTime(1);

      expect(fetchSpy).toHaveBeenCalledTimes(attemptIndex + 2);
    }
  });

  test('comes back after a drop, and waits longer until the server has answered', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(ticketResponse('test-ticket')));

    startLiveConnection({ onOpsAvailable: vi.fn() });

    await settle();

    const { openedSockets } = fakeChrome;

    const dropAndCount = async (waitMs: number) => {
      openedSockets.at(-1)!.drop();

      const socketCount = openedSockets.length;

      await passTime(waitMs - 1);

      expect(openedSockets).toHaveLength(socketCount);

      await passTime(1);

      expect(openedSockets).toHaveLength(socketCount + 1);
    };

    await dropAndCount(1_000);

    // Opening alone proves nothing: this server closes right after.
    openedSockets.at(-1)!.acceptConnection();

    await dropAndCount(2_000);

    openedSockets.at(-1)!.acceptConnection();
    openedSockets.at(-1)!.receive({ type: 'pong' });

    await dropAndCount(1_000);
    await dropAndCount(2_000);

    // Someone else: the failures before don't count.
    await storedPairing.set({ ...pairedState, token: 'another' });

    await settle();

    await dropAndCount(1_000);
  });

  test('a ticket that arrives too late opens nothing', async () => {
    let answerFirst: (response: Response) => void = () => {};

    vi.spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(ticketResponse('second')))
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));

    startLiveConnection({ onOpsAvailable: vi.fn() });

    await settle();

    await storedPairing.set({ ...pairedState, token: 'another' });

    await settle();

    answerFirst(ticketResponse('first'));

    await settle();

    expect(fakeChrome.openedSockets.map(({ url }) => url)).toEqual(['ws://api.test/v1/ws?ticket=second']);
  });

  test('an unreadable message is ignored', async () => {
    startLiveConnection({ onOpsAvailable: vi.fn() });

    const socket = await waitForSocket();

    socket.dispatchEvent(new MessageEvent('message', { data: '{' }));

    expect(socket.isClosed).toBe(false);
  });

  test('follows the pairing', async () => {
    await storedPairing.clear();

    startLiveConnection({ onOpsAvailable: vi.fn() });

    await vi.advanceTimersByTimeAsync(60_000);

    expect(fakeChrome.openedSockets).toHaveLength(0);

    await storedPairing.set(pairedState);

    const firstSocket = await waitForSocket();

    await storedPairing.set({ ...pairedState, token: 'another' });

    await waitForSocket(2);

    expect(firstSocket.isClosed).toBe(true);
  });
});
