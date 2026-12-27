import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import type { ErrorEnvelope, Op } from '@fav/shared';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { respondAfterLockWait } from '../../../test/helpers/locked-writes.ts';
import { createBookmark, createDevice, createPlacement, createSession } from '../../../test/helpers/seed.ts';
import { createSimDevice } from '../../../test/helpers/sim-device.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';
import { createNotifier } from '../realtime/notifier.ts';
import { createOpsService } from './ops-service.ts';

const testApp = await buildTestApp();

const { app, db, clock } = testApp;

const opsService = createOpsService({ db, clock, notifier: createNotifier() });

afterEach(async () => {
  await db`delete from bookmarks`;
  await db`delete from devices`;
  await db`delete from sources`;
});

async function pairSimDevice(options?: Parameters<typeof createDevice>[1]) {
  const seededDevice = await createDevice(db, options);

  return { ...seededDevice, ...createSimDevice(testApp, seededDevice) };
}

/** Queues `remove` ops for new bookmarks that the browser has. Returns their node ids. */
async function queueRemoves(sourceId: string, removeCount: number): Promise<string[]> {
  const nodeIds = Array.from({ length: removeCount }, (_unused, index) => String(index + 100));

  for (const nodeId of nodeIds) {
    const bookmarkId = await createBookmark(db);

    await createPlacement(db, { bookmarkId, sourceId, externalId: nodeId });

    await opsService.enqueueRemoveOps(db, [bookmarkId]);
  }

  return nodeIds;
}

const listNodeIds = (ops: Op[]) => ops.map((op) => (op.type === 'create' ? null : op.nodeId));

/** Op ids rise over the whole table, so tests can't know them. */
const withoutIds = (ops: Op[]) => ops.map((op) => ({ ...op, id: undefined }));

const readOpStatuses = async () =>
  (await db<{ status: string }[]>`select status from sync_ops order by id`).map(({ status }) => status);

const readPlacements = async () =>
  (
    await db`
      select bookmark_id, source_id, external_id, parent_external_id, folder_path, url, title
      from placements order by external_id`
  ).map((placementRow) => ({ ...placementRow }));

describe('enqueueing', () => {
  test('remove and update go to every placement, create to every browser, and none to a disconnected one', async () => {
    const [work, home, old] = [
      await pairSimDevice(),
      await pairSimDevice(),
      await pairSimDevice({ revokedAt: new Date() }),
    ];

    const bookmarkId = await createBookmark(db, { url: 'https://a.example/' });

    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '10' });
    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '11' });
    await createPlacement(db, { bookmarkId, sourceId: old.sourceId, externalId: '12' });

    await opsService.enqueueUpdateOps(db, [{ bookmarkId, title: 'New title' }]);
    await opsService.enqueueRemoveOps(db, [bookmarkId]);
    await opsService.enqueueCreateOps(
      db,
      { id: bookmarkId, url: 'https://a.example/', title: 'New title' },
      { parentNodeIdByDevice: new Map([[home.deviceId, '5']]) },
    );

    const { ops: workOps, hasMore } = await work.pullOps();

    assert.equal(hasMore, false);
    assert.deepEqual(
      withoutIds(workOps),
      [
        { id: undefined, type: 'update', bookmarkId, nodeId: '10', title: 'New title' },
        { id: undefined, type: 'update', bookmarkId, nodeId: '11', title: 'New title' },
        { id: undefined, type: 'remove', bookmarkId, nodeId: '10' },
        { id: undefined, type: 'remove', bookmarkId, nodeId: '11' },
        { id: undefined, type: 'create', bookmarkId, url: 'https://a.example/', title: 'New title' },
      ],
    );

    const { ops: homeOps } = await home.pullOps();

    assert.deepEqual(
      withoutIds(homeOps),
      [{ id: undefined, type: 'create', bookmarkId, url: 'https://a.example/', title: 'New title', parentNodeId: '5' }],
    );

    assert.equal((await db`select 1 from sync_ops where device_id = ${old.deviceId}`).length, 0);
  });

  test('a read-only source never gets any', async () => {
    const [xSource] = await db<{ id: string }[]>`
      insert into sources (id, kind, name, account_id) values (gen_random_uuid(), 'x', 'X', '1') returning id`;

    const bookmarkId = await createBookmark(db);

    await createPlacement(db, { bookmarkId, sourceId: xSource!.id });

    await opsService.enqueueRemoveOps(db, [bookmarkId]);
    await opsService.enqueueUpdateOps(db, [{ bookmarkId, title: 'New title' }]);
    await opsService.enqueueCreateOps(db, { id: bookmarkId, url: 'https://a.example/', title: 'A' });

    assert.deepEqual(await readOpStatuses(), []);
  });
});

describe('pulling', () => {
  test('ops come in order, page by page, and only the pending ones of this browser', async () => {
    const [work, home] = [await pairSimDevice(), await pairSimDevice()];

    const workNodeIds = await queueRemoves(work.sourceId, 5);

    await queueRemoves(home.sourceId, 1);

    const pulledOps: Op[] = [];

    let after = 0;

    for (const expectedMore of [true, true, false]) {
      const { ops, hasMore } = await work.pullOps({ after, limit: 2 });

      assert.equal(hasMore, expectedMore);

      pulledOps.push(...ops);

      after = ops.at(-1)!.id;
    }

    assert.deepEqual(listNodeIds(pulledOps), workNodeIds);
    assert.deepEqual(await work.pullOps({ after }), { ops: [], hasMore: false });

    await work.ackOps({ opId: pulledOps[0]!.id, status: 'applied' });

    // From the start again: only what is still pending.
    assert.deepEqual(listNodeIds((await work.pullOps()).ops), workNodeIds.slice(1));
  });

  test('only a paired browser may', async () => {
    const sessionSecret = await createSession(db);

    const response = await app.inject({
      method: 'GET',
      url: '/v1/sync/ops',
      cookies: { [SESSION_COOKIE]: sessionSecret },
    });

    assert.equal(response.statusCode, 401);
    assert.equal(response.json<ErrorEnvelope>().error.code, 'UNAUTHENTICATED');
  });
});

test('a page that is exactly full says that there are no more', async () => {
  const work = await pairSimDevice();

  await queueRemoves(work.sourceId, 2);

  const { ops, hasMore } = await work.pullOps({ limit: 2 });

  assert.deepEqual([ops.length, hasMore], [2, false]);
});

describe('acking', () => {
  test('takes the largest request the schema allows, and node ids of plain characters only', async () => {
    const work = await pairSimDevice();

    await work.ackOps(
      ...Array.from({ length: 200 }, (_unused, index) => ({
        opId: index + 1_000_000,
        status: 'failed' as const,
        error: '\u0001'.repeat(1_000),
      })),
    );

    const response = await app.inject({
      method: 'POST',
      url: '/v1/sync/ops/ack',
      headers: { authorization: `Bearer ${work.deviceToken}` },
      payload: { results: [{ opId: 1, status: 'applied', nodeId: '\u0000' }] },
    });

    assert.equal(response.statusCode, 400);
  });

  test('a skipped create or update changes nothing', async () => {
    const work = await pairSimDevice();

    const bookmarkId = await createBookmark(db, { title: 'New' });

    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '10', title: 'Old' });

    await opsService.enqueueUpdateOps(db, [{ bookmarkId, title: 'New' }]);
    await opsService.enqueueCreateOps(db, { id: await createBookmark(db), url: 'https://a.example/', title: 'A' });

    const [updateOp, createOp] = (await work.pullOps()).ops;

    await work.ackOps(
      { opId: updateOp!.id, status: 'skipped' },
      { opId: createOp!.id, status: 'skipped', nodeId: '200' },
    );

    const titles = await db`select external_id, title from placements`;

    assert.deepEqual({ ...titles[0] }, { externalId: '10', title: 'Old' });
    assert.equal(titles.length, 1);
  });

  test('waits for other writes, and refuses a browser disconnected meanwhile', async () => {
    const work = await pairSimDevice();

    await queueRemoves(work.sourceId, 1);

    const [removeOp] = (await work.pullOps()).ops;

    const response = await respondAfterLockWait(
      db,
      () =>
        app.inject({
          method: 'POST',
          url: '/v1/sync/ops/ack',
          headers: { authorization: `Bearer ${work.deviceToken}` },
          payload: { results: [{ opId: removeOp!.id, status: 'applied' }] },
        }),
      () => db`update devices set revoked_at = now() where id = ${work.deviceId}`,
    );

    assert.equal(response.json<ErrorEnvelope>().error.code, 'DEVICE_REVOKED');
    assert.deepEqual(await readOpStatuses(), ['pending']);
  });

  test('stores the result once: a repeated ack changes nothing', async () => {
    const work = await pairSimDevice();

    await queueRemoves(work.sourceId, 3);

    const [firstOp, secondOp, thirdOp] = (await work.pullOps()).ops;

    await work.ackOps(
      { opId: firstOp!.id, status: 'applied' },
      { opId: secondOp!.id, status: 'skipped' },
      { opId: thirdOp!.id, status: 'failed', error: 'No \u0000such luck' },
    );

    const readOps = () => db`select status, error, acked_at from sync_ops order by id`;

    const storedOps = (await readOps()).map((opRow) => ({ ...opRow }));

    assert.deepEqual(storedOps, [
      { status: 'applied', error: null, ackedAt: clock.now() },
      { status: 'skipped', error: null, ackedAt: clock.now() },
      { status: 'failed', error: 'No such luck', ackedAt: clock.now() },
    ]);

    await work.ackOps({ opId: firstOp!.id, status: 'failed' }, { opId: thirdOp!.id, status: 'applied' });

    assert.deepEqual(
      (await readOps()).map((opRow) => ({ ...opRow })),
      storedOps,
    );

    // The copy whose removal failed is still there.
    assert.equal((await readPlacements()).length, 1);
  });

  test('a browser cannot ack the ops of another', async () => {
    const [work, home] = [await pairSimDevice(), await pairSimDevice()];

    await queueRemoves(home.sourceId, 1);

    const [homeOp] = (await home.pullOps()).ops;

    await work.ackOps({ opId: homeOp!.id, status: 'applied' }, { opId: 999_999_999, status: 'applied' });

    assert.deepEqual(await readOpStatuses(), ['pending']);
    assert.equal((await readPlacements()).length, 1);
  });

  test('an applied create makes exactly one placement, in the folder it went to', async () => {
    const work = await pairSimDevice();

    await db`update devices set app_folder_node_id = '77' where id = ${work.deviceId}`;

    const siblingId = await createBookmark(db);

    await createPlacement(db, {
      bookmarkId: siblingId,
      sourceId: work.sourceId,
      externalId: '1000',
      folderPath: ['Bookmarks bar'],
    });

    const [folderBookmark, looseBookmark] = [
      { id: await createBookmark(db), url: 'https://new.example/', title: 'New' },
      { id: await createBookmark(db), url: 'https://loose.example/', title: 'Loose' },
    ];

    await opsService.enqueueCreateOps(db, folderBookmark, {
      parentNodeIdByDevice: new Map([[work.deviceId, '1']]),
    });
    await opsService.enqueueCreateOps(db, looseBookmark);

    const [folderOp, appFolderOp] = (await work.pullOps()).ops;

    const opResults = [
      { opId: folderOp!.id, status: 'applied' as const, nodeId: '200' },
      { opId: appFolderOp!.id, status: 'applied' as const, nodeId: '201' },
    ];

    await work.ackOps(...opResults);
    await work.ackOps(...opResults);

    const { sourceId } = work;

    assert.deepEqual((await readPlacements()).slice(1), [
      {
        bookmarkId: folderBookmark.id,
        sourceId,
        externalId: '200',
        parentExternalId: '1',
        folderPath: ['Bookmarks bar'],
        url: 'https://new.example/',
        title: 'New',
      },
      {
        bookmarkId: looseBookmark.id,
        sourceId,
        externalId: '201',
        parentExternalId: '77',
        folderPath: [],
        url: 'https://loose.example/',
        title: 'Loose',
      },
    ]);
  });

  test('a create for a bookmark deleted meanwhile is taken back, also when it is gone for good', async () => {
    const work = await pairSimDevice();

    const trashedId = await createBookmark(db, { trashedAt: new Date() });

    const purgedId = await createBookmark(db);

    for (const bookmarkId of [trashedId, purgedId]) {
      await opsService.enqueueCreateOps(db, { id: bookmarkId, url: 'https://new.example/', title: 'New' });
    }

    await db`delete from bookmarks where id = ${purgedId}`;

    const [trashedOp, purgedOp] = (await work.pullOps()).ops;

    await work.ackOps(
      { opId: trashedOp!.id, status: 'applied', nodeId: '200' },
      { opId: purgedOp!.id, status: 'applied', nodeId: '201' },
    );

    const { ops } = await work.pullOps();

    assert.deepEqual(
      withoutIds(ops),
      [
        { id: undefined, type: 'remove', bookmarkId: trashedId, nodeId: '200' },
        { id: undefined, type: 'remove', bookmarkId: purgedId, nodeId: '201' },
      ],
    );
  });

  test('an applied update and remove bring the placement up to date', async () => {
    const work = await pairSimDevice();

    const bookmarkId = await createBookmark(db, { title: 'New' });

    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '10', title: 'Old' });

    await opsService.enqueueUpdateOps(db, [{ bookmarkId, title: 'New' }]);

    const [updateOp] = (await work.pullOps()).ops;

    await work.ackOps({ opId: updateOp!.id, status: 'applied' });

    assert.equal((await readPlacements())[0]?.title, 'New');

    await opsService.enqueueRemoveOps(db, [bookmarkId]);

    const [removeOp] = (await work.pullOps()).ops;

    await work.ackOps({ opId: removeOp!.id, status: 'skipped' });

    assert.deepEqual(await readPlacements(), []);
  });
});
