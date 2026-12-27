import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, describe, test } from 'node:test';
import type { BookmarkDetail, ErrorEnvelope, WsTicketResponse } from '@fav/shared';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createBookmark, createDevice, createPlacement, createSession } from '../../../test/helpers/seed.ts';
import { createSimDevice } from '../../../test/helpers/sim-device.ts';
import { openTestSocket } from '../../../test/helpers/test-socket.ts';
import { newId } from '../../lib/ids.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';
import { createNotifier } from './notifier.ts';

const testApp = await buildTestApp();

const { app, db, clock, loggedLines } = testApp;

await app.listen({ host: '127.0.0.1', port: 0 });

const serverAddress = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;

const openSockets: Awaited<ReturnType<typeof openTestSocket>>[] = [];

after(() => {
  for (const { socket } of openSockets) {
    socket.terminate();
  }
});

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

const callAsWeb = (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, cookies: webCookies, ...(payload === undefined ? {} : { payload }) });

type Credentials = { cookies: Record<string, string> } | { headers: { authorization: string } };

async function newTicket(credentials: Credentials = { cookies: webCookies }): Promise<string> {
  const response = await app.inject({ method: 'POST', url: '/v1/ws-ticket', ...credentials });

  assert.equal(response.statusCode, 200, response.body);

  return response.json<WsTicketResponse>().ticket;
}

async function connect(ticket: string) {
  const testSocket = await openTestSocket(`ws://${serverAddress}/v1/ws?ticket=${ticket}`);

  openSockets.push(testSocket);

  return testSocket;
}

const connectWeb = async () => connect(await newTicket());

/** A paired browser with its socket open. */
async function connectDevice() {
  const seededDevice = await createDevice(db);

  const testSocket = await connect(
    await newTicket({ headers: { authorization: `Bearer ${seededDevice.deviceToken}` } }),
  );

  return { ...seededDevice, ...createSimDevice(testApp, seededDevice), ...testSocket };
}

describe('tickets', () => {
  test('one lets a client in once, and only for 30 seconds', async () => {
    const ticket = await newTicket();

    await connect(ticket);

    await assert.rejects(connect(ticket), /Refused with 401/);

    const lateTicket = await newTicket();

    clock.advance(30_000);

    await assert.rejects(connect(lateTicket), /Refused with 401/);
    await assert.rejects(connect('made-up'), /Refused with 401/);
  });

  test('of two clients using one at the same time, one gets in', async () => {
    const ticket = await newTicket();

    const attempts = await Promise.allSettled([connect(ticket), connect(ticket)]);

    assert.deepEqual(attempts.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
  });

  test('need a login or a paired browser, and are stored and logged as hashes only', async () => {
    const response = await app.inject({ method: 'POST', url: '/v1/ws-ticket' });

    assert.equal(response.json<ErrorEnvelope>().error.code, 'UNAUTHENTICATED');

    const { deviceToken } = await createDevice(db, { revokedAt: new Date() });

    const revokedResponse = await app.inject({
      method: 'POST',
      url: '/v1/ws-ticket',
      headers: { authorization: `Bearer ${deviceToken}` },
      cookies: webCookies,
    });

    assert.equal(revokedResponse.json<ErrorEnvelope>().error.code, 'DEVICE_REVOKED');

    const ticket = await newTicket();

    await connect(ticket);

    const [storedTickets] = await db<{ text: string }[]>`select json_agg(t)::text as text from ws_tickets t`;

    assert.doesNotMatch(storedTickets!.text + JSON.stringify(loggedLines), new RegExp(ticket));
  });

  test('an ordinary request to the socket address does not use one up', async () => {
    const ticket = await newTicket();

    assert.equal((await app.inject({ method: 'GET', url: `/v1/ws?ticket=${ticket}` })).statusCode, 404);

    await connect(ticket);
  });
});

describe('messages from clients', () => {
  test('a ping is answered', async () => {
    const web = await connectWeb();

    web.socket.send('{"type":"ping"}');

    assert.deepEqual(await web.takeMessages(), [{ type: 'pong' }]);
  });

  test('anything else closes the socket', async () => {
    for (const badMessage of ['hello', '{"type":"ops_available"}', 'null', Buffer.from('{"type":"ping"}')]) {
      const { socket, closed } = await connectWeb();

      socket.send(badMessage);

      assert.equal((await closed).code, 1008);
    }

    const chattyClient = await connectWeb();

    chattyClient.socket.send('x'.repeat(2_000));

    assert.equal((await chattyClient.closed).code, 1009);
  });
});

describe('announcements', () => {
  test('deleting a bookmark reaches the browsers that have it, and the web app', async () => {
    const [work, home, other, web] = [
      await connectDevice(),
      await connectDevice(),
      await connectDevice(),
      await connectWeb(),
    ];

    const bookmarkId = await createBookmark(db);

    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '10' });
    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '11' });
    await createPlacement(db, { bookmarkId, sourceId: home.sourceId, externalId: '10' });

    await callAsWeb('DELETE', `/v1/bookmarks/${bookmarkId}`);

    assert.deepEqual(await work.takeMessages(), [{ type: 'ops_available' }]);
    assert.deepEqual(await home.takeMessages(), [{ type: 'ops_available' }]);
    assert.deepEqual(await other.takeMessages(), []);
    assert.deepEqual(await web.takeMessages(), [
      { type: 'devices_changed' },
      { type: 'bookmarks_changed', ids: [bookmarkId] },
    ]);

    // Nothing changes, so nobody hears about it.
    await callAsWeb('DELETE', `/v1/bookmarks/${bookmarkId}`);

    assert.deepEqual(await work.takeMessages(), []);
    assert.deepEqual(await web.takeMessages(), []);
  });

  test('a transaction that fails announces nothing', async () => {
    const web = await connectWeb();

    await assert.rejects(
      db.begin(async (transaction) => {
        await createNotifier().notify(transaction, { type: 'devices_changed' });

        throw new Error('Rolled back');
      }),
    );

    assert.deepEqual(await web.takeMessages(), []);
  });

  test('every other change in the app reaches the web app, with its id', async () => {
    const web = await connectWeb();

    const addResponse = await callAsWeb('POST', '/v1/bookmarks', { url: 'https://added.example/' });

    const { id: bookmarkId } = addResponse.json<BookmarkDetail>();

    const changedMessage = { type: 'bookmarks_changed', ids: [bookmarkId] };

    const takeBookmarkMessages = async () =>
      (await web.takeMessages()).filter(({ type }) => type === 'bookmarks_changed');

    assert.deepEqual(await takeBookmarkMessages(), [changedMessage]);

    await callAsWeb('PATCH', `/v1/bookmarks/${bookmarkId}`, { title: 'New' });

    assert.deepEqual(await takeBookmarkMessages(), [changedMessage]);

    await callAsWeb('POST', '/v1/bookmarks/bulk-delete', { ids: [bookmarkId] });

    assert.deepEqual(await takeBookmarkMessages(), [changedMessage]);

    await callAsWeb('POST', `/v1/bookmarks/${bookmarkId}/restore`);

    assert.deepEqual(await takeBookmarkMessages(), [changedMessage]);

    await callAsWeb('DELETE', `/v1/bookmarks/${bookmarkId}`);
    await callAsWeb('DELETE', '/v1/trash');

    assert.deepEqual(await takeBookmarkMessages(), [changedMessage, { type: 'bookmarks_changed', ids: [] }]);
  });

  test('what browsers report reaches the web app: events, snapshots and acks', async () => {
    const [work, web] = [await connectDevice(), await connectWeb()];

    await work.sendEvents(work.created({ nodeId: '1', url: 'https://reported.example/' }));

    const [bookmark] = await db<{ id: string }[]>`select id from bookmarks where url = 'https://reported.example/'`;

    const changedMessage = { type: 'bookmarks_changed', ids: [bookmark!.id] };

    assert.deepEqual(await web.takeMessages(), [changedMessage]);

    await work.sendEvents(work.moved({ nodeId: '1' }));

    assert.deepEqual(await web.takeMessages(), [changedMessage]);

    const sameNode = work.node({
      nodeId: '1',
      url: 'https://reported.example/',
      parentNodeId: '2',
      folderPath: ['Other bookmarks'],
    });

    await work.sendSnapshot([sameNode]);

    assert.deepEqual(await web.takeMessages(), []);

    await work.sendSnapshot([{ ...sameNode, title: 'Renamed' }]);

    assert.deepEqual(await web.takeMessages(), [changedMessage]);

    await callAsWeb('DELETE', `/v1/bookmarks/${bookmark!.id}`);

    await web.takeMessages();

    const [removeOp] = (await work.pullOps()).ops;

    await work.ackOps({ opId: removeOp!.id, status: 'applied' });

    assert.deepEqual(await web.takeMessages(), [changedMessage, { type: 'devices_changed' }]);
  });

  test('more ids than fit are announced without any', async () => {
    const web = await connectWeb();

    const ids = Array.from({ length: 500 }, newId);

    await createNotifier().notify(db, { type: 'bookmarks_changed', ids });
    await createNotifier().notify(db, { type: 'bookmarks_changed', ids: ids.slice(0, 150) });

    assert.deepEqual(await web.takeMessages(), [
      { type: 'bookmarks_changed', ids: [] },
      { type: 'bookmarks_changed', ids: ids.slice(0, 150) },
    ]);
  });

  test('after the database connection was lost, everyone is told to look again', async () => {
    const [work, web] = [await connectDevice(), await connectWeb()];

    const stoppedListeners = await db`
      select pg_terminate_backend(pid) from pg_stat_activity
      where datname = current_database() and query ilike 'listen%'`;

    assert.equal(stoppedListeners.length, 1);

    // It listens again after a short pause.
    for (let attempt = 0; attempt < 50; attempt++) {
      const [webMessages, workMessages] = [await web.takeMessages(), await work.takeMessages()];

      if (webMessages.length > 0) {
        assert.deepEqual(webMessages, [{ type: 'bookmarks_changed', ids: [] }, { type: 'devices_changed' }]);
        assert.deepEqual(workMessages, [{ type: 'ops_available' }]);

        return;
      }
    }

    assert.fail('Nothing came');
  });
});

describe('closing', () => {
  test('a disconnected browser loses its socket, and the web app hears about it', async () => {
    const [work, home, web] = [await connectDevice(), await connectDevice(), await connectWeb()];

    await callAsWeb('DELETE', `/v1/devices/${work.deviceId}`);

    assert.equal((await work.closed).code, 1008);
    assert.deepEqual(await home.takeMessages(), []);
    assert.deepEqual(await web.takeMessages(), [
      { type: 'devices_changed' },
      { type: 'bookmarks_changed', ids: [] },
    ]);
  });

  test('logging out closes the sockets of that login only', async () => {
    const otherCookies = { [SESSION_COOKIE]: await createSession(db) };

    const [web, otherWeb] = [await connectWeb(), await connect(await newTicket({ cookies: otherCookies }))];

    await app.inject({ method: 'POST', url: '/v1/auth/logout', cookies: otherCookies });

    assert.equal((await otherWeb.closed).code, 1008);

    web.socket.send('{"type":"ping"}');

    assert.deepEqual(await web.takeMessages(), [{ type: 'pong' }]);
  });
});
