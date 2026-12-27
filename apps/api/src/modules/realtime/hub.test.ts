import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { describe, test, type TestContext } from 'node:test';
import { setImmediate as setImmediatePromise } from 'node:timers/promises';
import { pino } from 'pino';
import type { WebSocket } from 'ws';
import { createDb, type DbPool } from '../../db/client.ts';
import { createHub } from './hub.ts';
import type { Caller } from './tickets.ts';

test('a database that accepts connections but never answers does not hold up the start', async () => {
  const silentDatabase = createServer();

  await new Promise<void>((resolve) => silentDatabase.listen(0, '127.0.0.1', resolve));

  const { port } = silentDatabase.address() as AddressInfo;

  const db = createDb({ DATABASE_URL: `postgres://nobody:none@127.0.0.1:${port}/none` }, 'fav-api');

  const hub = createHub({
    db,
    logger: pino({ enabled: false }),
    authService: { listActiveSessions: () => Promise.resolve([]) },
    devicesService: { listConnected: () => Promise.resolve([]) },
  });

  const startedAt = Date.now();

  await hub.start();

  assert.ok(Date.now() - startedAt < 8_000);

  hub.stop();

  await db.end({ timeout: 0 });

  silentDatabase.close();
});

describe('every 30 s', () => {
  const session = { type: 'session', sessionHash: Buffer.from('aa', 'hex') } satisfies Caller;

  class FakeSocket extends EventEmitter {
    bufferedAmount = 0;
    readonly calls: string[] = [];

    send() {
      this.calls.push('send');
    }

    close(closeCode: number) {
      this.calls.push(`close ${closeCode}`);
    }

    terminate() {
      this.calls.push('terminate');
    }
  }

  /** A hub that hears what `announce` says, on a clock that only the test moves. */
  async function startTestHub(testContext: TestContext) {
    testContext.mock.timers.enable({ apis: ['setInterval', 'Date'] });

    const activeSessions = [session.sessionHash];

    let announce: (payload: string) => void = () => {};

    const hub = createHub({
      db: {
        listen: (_channel: string, onPayload: (payload: string) => void) => {
          announce = onPayload;

          return Promise.resolve();
        },
      } as unknown as DbPool,
      logger: pino({ enabled: false }),
      authService: { listActiveSessions: () => Promise.resolve([...activeSessions]) },
      devicesService: { listConnected: () => Promise.resolve([]) },
    });

    await hub.start();

    testContext.after(() => {
      hub.stop();
    });

    const socket = new FakeSocket();

    hub.add(socket as unknown as WebSocket, session);

    await setImmediatePromise();

    return { socket, activeSessions, announce, passTime: (elapsedMs: number) => testContext.mock.timers.tick(elapsedMs) };
  }

  test('closes the socket of a login that expired', async (testContext) => {
    const { socket, activeSessions, passTime } = await startTestHub(testContext);

    passTime(30_000);

    await setImmediatePromise();

    assert.deepEqual(socket.calls, []);

    activeSessions.length = 0;

    passTime(30_000);

    await setImmediatePromise();

    assert.deepEqual(socket.calls, ['close 1008']);
  });

  test('drops a socket that has been silent for long, not one that pings', async (testContext) => {
    const { socket, passTime } = await startTestHub(testContext);

    passTime(60_000);

    socket.emit('message', Buffer.from('{"type":"ping"}'), false);

    passTime(60_000);

    assert.deepEqual(socket.calls, ['send']);

    passTime(30_000);

    assert.deepEqual(socket.calls, ['send', 'terminate']);
  });

  test('drops a socket that never reads', async (testContext) => {
    const { socket, announce } = await startTestHub(testContext);

    socket.bufferedAmount = 1_048_577;

    announce('{"type":"devices_changed"}');

    assert.deepEqual(socket.calls, ['terminate']);
  });
});
