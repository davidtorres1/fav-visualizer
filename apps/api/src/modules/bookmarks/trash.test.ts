import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import type { BookmarkDetail, BookmarkPage, ErrorEnvelope, Op, SourceKind } from '@fav/shared';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createBookmark, createDevice, createPlacement, createSession } from '../../../test/helpers/seed.ts';
import { createSimDevice } from '../../../test/helpers/sim-device.ts';
import { newId } from '../../lib/ids.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';
import { createNotifier } from '../realtime/notifier.ts';
import { bookmarksRepo } from './repo.ts';
import { createBookmarksService } from './service.ts';

const testApp = await buildTestApp();

const { app, db, clock } = testApp;

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

const callAsWeb = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, cookies: webCookies, ...(payload === undefined ? {} : { payload }) });

afterEach(async () => {
  await db`delete from bookmarks`;
  await db`delete from devices`;
  await db`delete from sources`;
});

async function pairSimDevice() {
  const seededDevice = await createDevice(db);

  return { ...seededDevice, ...createSimDevice(testApp, seededDevice) };
}

type SimDevice = Awaited<ReturnType<typeof pairSimDevice>>;

/** Op ids rise over the whole table, so tests can't know them. */
const withoutIds = (ops: Op[]) => ops.map((op) => ({ ...op, id: undefined }));

const readStatus = async (bookmarkId: string) =>
  (await db<{ status: string; trashReason: string | null }[]>`
    select status, trash_reason from bookmarks where id = ${bookmarkId}`)[0];

const countOps = async () => (await db`select 1 from sync_ops`).length;

let nextNodeId = 500;

/** Does what the extension would do with its waiting ops, and acks them. Returns the types of what it did. */
async function applyOps(device: SimDevice): Promise<string[]> {
  const { ops } = await device.pullOps();

  await device.ackOps(
    ...ops.map((op) => ({
      opId: op.id,
      status: 'applied' as const,
      ...(op.type === 'create' ? { nodeId: String(nextNodeId++) } : {}),
    })),
  );

  return ops.map((op) => op.type);
}

const countPlacements = async (bookmarkId: string) =>
  (await db`select 1 from placements where bookmark_id = ${bookmarkId}`).length;

describe('deleting', () => {
  test('scenario 2: removes every copy from every browser, and repeating it changes nothing', async () => {
    const [work, home] = [await pairSimDevice(), await pairSimDevice()];

    const bookmarkId = await createBookmark(db);

    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '10' });
    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '11' });
    await createPlacement(db, { bookmarkId, sourceId: home.sourceId, externalId: '10' });

    assert.equal((await callAsWeb('DELETE', `/v1/bookmarks/${bookmarkId}`)).statusCode, 204);
    assert.equal((await callAsWeb('DELETE', `/v1/bookmarks/${bookmarkId}`)).statusCode, 204);

    assert.deepEqual({ ...(await readStatus(bookmarkId)) }, { status: 'trashed', trashReason: 'user' });

    const { ops: workOps } = await work.pullOps();

    assert.deepEqual(withoutIds(workOps), [
      { id: undefined, type: 'remove', bookmarkId, nodeId: '10' },
      { id: undefined, type: 'remove', bookmarkId, nodeId: '11' },
    ]);
    assert.equal((await home.pullOps()).ops.length, 1);

    const workResults = workOps.map(({ id }) => ({ opId: id, status: 'applied' as const }));

    await work.ackOps(...workResults);
    await work.ackOps(...workResults);

    assert.equal(await countPlacements(bookmarkId), 1);

    // Its own reason stays: it isn't an orphan that a browser may bring back.
    await home.sendEvents(home.removed({ nodeId: '10' }));

    assert.deepEqual({ ...(await readStatus(bookmarkId)) }, { status: 'trashed', trashReason: 'user' });

    const trashPage = (await callAsWeb('GET', '/v1/bookmarks?status=trashed')).json<BookmarkPage>();

    assert.deepEqual(
      trashPage.items.map(({ id }) => id),
      [bookmarkId],
    );
  });

  test('in bulk, counts only what was not in the trash yet', async () => {
    const [firstId, secondId, trashedId] = [
      await createBookmark(db),
      await createBookmark(db),
      await createBookmark(db, { trashedAt: new Date('2026-01-01T00:00:00Z') }),
    ];

    const response = await callAsWeb('POST', '/v1/bookmarks/bulk-delete', {
      ids: [firstId, secondId, trashedId, newId(), firstId],
    });

    assert.deepEqual(response.json(), { trashed: 2 });
  });

  test('refuses an unknown bookmark, and an empty or oversized list', async () => {
    const response = await callAsWeb('DELETE', `/v1/bookmarks/${newId()}`);

    assert.equal(response.statusCode, 404);
    assert.equal(response.json<ErrorEnvelope>().error.code, 'NOT_FOUND');

    for (const ids of [[], Array.from({ length: 501 }, newId)]) {
      assert.equal((await callAsWeb('POST', '/v1/bookmarks/bulk-delete', { ids })).statusCode, 400);
    }
  });

  test('is undone when the ops cannot be stored', async () => {
    const bookmarkId = await createBookmark(db);

    const failToQueue = () => Promise.reject(new Error('No ops'));

    const failingService = createBookmarksService({
      db,
      clock,
      notifier: createNotifier(),
      fetchScheduler: { scheduleFetches: failToQueue },
      checkScheduler: { planFirstChecks: failToQueue },
      tagsService: { addToNewBookmark: failToQueue },
      opsService: {
        enqueueCreateOps: failToQueue,
        enqueueRemoveOps: failToQueue,
        enqueueRestoreOps: failToQueue,
        enqueueUpdateOps: failToQueue,
      },
    });

    await assert.rejects(failingService.deleteOne(bookmarkId), /No ops/);

    assert.equal((await readStatus(bookmarkId))?.status, 'active');
  });
});

describe('restoring', () => {
  test('puts it back where each browser had it, or else in the app folder', async () => {
    const [work, home] = [await pairSimDevice(), await pairSimDevice()];

    const bookmarkId = await createBookmark(db, { url: 'https://a.example/', title: 'A' });

    await work.sendEvents(work.created({ nodeId: '10', url: 'https://a.example/', parentNodeId: '42' }));

    await callAsWeb('DELETE', `/v1/bookmarks/${bookmarkId}`);

    await applyOps(work);

    // The browser's own report of the removal, too.
    await work.sendEvents(work.removed({ nodeId: '10' }));

    const response = await callAsWeb('POST', `/v1/bookmarks/${bookmarkId}/restore`);

    assert.equal(response.json<BookmarkDetail>().status, 'active');

    const createOp = { id: undefined, type: 'create', bookmarkId, url: 'https://a.example/', title: 'A' };

    assert.deepEqual(withoutIds((await work.pullOps()).ops), [{ ...createOp, parentNodeId: '42' }]);
    assert.deepEqual(withoutIds((await home.pullOps()).ops), [createOp]);
  });

  test('while a browser is offline: it ends up with one copy, and the bookmark stays', async () => {
    const work = await pairSimDevice();

    await work.sendEvents(work.created({ nodeId: '10', url: 'https://a.example/' }));

    const [bookmark] = await db<{ id: string }[]>`select id from bookmarks`;

    const bookmarkId = bookmark!.id;

    for (let round = 0; round < 2; round++) {
      await callAsWeb('DELETE', `/v1/bookmarks/${bookmarkId}`);
      await callAsWeb('POST', `/v1/bookmarks/${bookmarkId}/restore`);
    }

    const [removeOp, createOp, ...otherOps] = (await work.pullOps()).ops;

    assert.deepEqual([removeOp?.type, createOp?.type, otherOps.length], ['remove', 'create', 0]);

    await work.ackOps({ opId: removeOp!.id, status: 'applied' });

    // Between the two, the browser has no copy.
    await work.sendEvents(work.removed({ nodeId: '10' }));
    await work.sendSnapshot([]);

    assert.equal((await readStatus(bookmarkId))?.status, 'active');

    await work.ackOps({ opId: createOp!.id, status: 'applied', nodeId: '900' });

    assert.equal(await countPlacements(bookmarkId), 1);
    assert.equal((await readStatus(bookmarkId))?.status, 'active');
  });

  test('a browser that could not remove its copy does not get another', async () => {
    const work = await pairSimDevice();

    const bookmarkId = await createBookmark(db);

    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '10' });

    await callAsWeb('DELETE', `/v1/bookmarks/${bookmarkId}`);

    const [removeOp] = (await work.pullOps()).ops;

    await work.ackOps({ opId: removeOp!.id, status: 'failed', error: 'Managed bookmarks' });

    await callAsWeb('POST', `/v1/bookmarks/${bookmarkId}/restore`);

    assert.deepEqual((await work.pullOps()).ops, []);
  });

  test('does nothing to an active bookmark, and refuses an unknown one', async () => {
    await pairSimDevice();

    const bookmarkId = await createBookmark(db);

    const response = await callAsWeb('POST', `/v1/bookmarks/${bookmarkId}/restore`);

    assert.equal(response.json<BookmarkDetail>().id, bookmarkId);
    assert.equal(await countOps(), 0);
    assert.equal((await callAsWeb('POST', `/v1/bookmarks/${newId()}/restore`)).statusCode, 404);
  });
});

test('emptying the trash deletes for good, but browsers still remove their copies', async () => {
  const work = await pairSimDevice();

  const [activeId, deletedId] = [await createBookmark(db), await createBookmark(db)];

  await createPlacement(db, { bookmarkId: deletedId, sourceId: work.sourceId, externalId: '10' });

  await callAsWeb('DELETE', `/v1/bookmarks/${deletedId}`);

  assert.deepEqual((await callAsWeb('DELETE', '/v1/trash')).json(), { deleted: 1 });
  assert.deepEqual((await callAsWeb('DELETE', '/v1/trash')).json(), { deleted: 0 });

  assert.equal((await callAsWeb('GET', `/v1/bookmarks/${deletedId}`)).statusCode, 404);
  assert.equal((await callAsWeb('GET', `/v1/bookmarks/${activeId}`)).statusCode, 200);
  assert.deepEqual(await applyOps(work), ['remove']);
});

test('emptying the trash keeps a tombstone for copies that the app cannot remove', async () => {
  const [xSource] = await db<{ id: string }[]>`
    insert into sources (id, kind, name, account_id) values (${newId()}, 'x', 'X', '1') returning id`;

  const [trashedId, activeId] = [
    await createBookmark(db, { trashedAt: new Date() }),
    await createBookmark(db),
  ];

  await createPlacement(db, { bookmarkId: trashedId, sourceId: xSource!.id, externalId: '1' });
  await createPlacement(db, { bookmarkId: activeId, sourceId: xSource!.id, externalId: '2' });

  const purgedCount = await bookmarksRepo(db).purgeTrash(['x'] as string[] as SourceKind[], {
    trashedBefore: null,
    limit: null,
  });

  assert.equal(purgedCount, 1);

  const leftPlacements = await db`select external_id, bookmark_id from placements order by external_id`;

  assert.deepEqual(
    leftPlacements.map((leftPlacement) => ({ ...leftPlacement })),
    [
      { externalId: '1', bookmarkId: null },
      { externalId: '2', bookmarkId: activeId },
    ],
  );
});

test('a browser cannot delete, restore or empty the trash', async () => {
  const { deviceToken } = await createDevice(db);

  const bookmarkId = await createBookmark(db);

  for (const [method, url] of [
    ['DELETE', `/v1/bookmarks/${bookmarkId}`],
    ['POST', `/v1/bookmarks/${bookmarkId}/restore`],
    ['POST', '/v1/bookmarks/bulk-delete'],
    ['DELETE', '/v1/trash'],
  ] as const) {
    const response = await app.inject({ method, url, headers: { authorization: `Bearer ${deviceToken}` } });

    assert.equal(response.statusCode, 401);
  }
});
