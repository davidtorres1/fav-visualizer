import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeviceList, ErrorEnvelope } from '@fav/shared';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { asOwnerOf } from '../../../test/helpers/test-db.ts';
import { respondAfterLockWait } from '../../../test/helpers/locked-writes.ts';
import { createDevice, createSession } from '../../../test/helpers/seed.ts';
import { createSimDevice } from '../../../test/helpers/sim-device.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';

const testApp = await buildTestApp();

const { app, db, clock } = testApp;

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

const callAsWeb = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, cookies: webCookies, ...(payload === undefined ? {} : { payload }) });

async function pairSimDevice() {
  const seededDevice = await createDevice(db);

  return { ...seededDevice, ...createSimDevice(testApp, seededDevice) };
}

const countRows = async (deviceId: string) => {
  const [rowCounts] = await db<{ sources: number; ops: number; placements: number; staged: number }[]>`
    select (select count(*) from sources where device_id = ${deviceId}) as sources,
           (select count(*) from sync_ops where device_id = ${deviceId}) as ops,
           (select count(*) from placements p join sources s on s.id = p.source_id
            where s.device_id = ${deviceId}) as placements,
           (select count(*) from sync_snapshot_nodes where device_id = ${deviceId}) as staged`;

  return { ...rowCounts };
};

test('scenario 8: a browser disconnected mid-sync loses its copies and ops, and its bookmarks stay', async () => {
  const [work, home] = [await pairSimDevice(), await pairSimDevice()];

  await work.sendEvents(work.created({ nodeId: '1', url: 'https://a.example/' }));
  await home.sendEvents(home.created({ nodeId: '1', url: 'https://b.example/' }));

  await callAsWeb('POST', '/v1/bookmarks', { url: 'https://c.example/' });

  await work.postSnapshotPart({
    snapshotId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc',
    part: 1,
    totalParts: 2,
    nodes: [work.node({ nodeId: '1', url: 'https://a.example/' })],
  });

  // Its events were authenticated already, and wait for their turn.
  const eventsResponse = await respondAfterLockWait(
    db,
    () => work.postEvents([work.created({ nodeId: '2', url: 'https://d.example/' })]),
    async () => {
      await db`update devices set revoked_at = ${clock.now()} where id = ${work.deviceId}`;
    },
  );

  assert.equal(eventsResponse.json<ErrorEnvelope>().error.code, 'DEVICE_REVOKED');

  assert.equal((await callAsWeb('DELETE', `/v1/devices/${work.deviceId}`)).statusCode, 204);

  const nextResponse = await work.postEvents([]);

  assert.equal(nextResponse.statusCode, 401);
  assert.equal(nextResponse.json<ErrorEnvelope>().error.code, 'DEVICE_REVOKED');

  assert.deepEqual(await countRows(work.deviceId), { sources: 0, ops: 0, placements: 0, staged: 0 });
  assert.deepEqual(await countRows(home.deviceId), { sources: 1, ops: 1, placements: 1, staged: 0 });

  const bookmarkRows = await db<{ url: string; status: string }[]>`select url, status from bookmarks order by url`;

  assert.deepEqual(
    bookmarkRows.map(({ url, status }) => [url, status]),
    [
      ['https://a.example/', 'active'],
      ['https://b.example/', 'active'],
      ['https://c.example/', 'active'],
    ],
  );
});

test('disconnecting waits for a batch being applied', async () => {
  const work = await pairSimDevice();

  const response = await respondAfterLockWait(
    db,
    () => callAsWeb('DELETE', `/v1/devices/${work.deviceId}`),
    async () => {
      const [device] = await db<{ revokedAt: Date | null }[]>`
        select revoked_at from devices where id = ${work.deviceId}`;

      assert.equal(device?.revokedAt, null);
    },
  );

  assert.equal(response.statusCode, 204);
});

test('the list counts what waits and what failed, per browser', async () => {
  const [work, home] = [await pairSimDevice(), await pairSimDevice()];

  for (const url of ['https://x.example/', 'https://y.example/', 'https://z.example/']) {
    await callAsWeb('POST', '/v1/bookmarks', { url });
  }

  const [failedOp, appliedOp] = (await work.pullOps()).ops;

  await work.ackOps(
    { opId: failedOp!.id, status: 'failed' },
    { opId: appliedOp!.id, status: 'applied', nodeId: '9' },
  );

  const { items } = (await callAsWeb('GET', '/v1/devices')).json<DeviceList>();

  const readCounts = (deviceId: string) => {
    const listedDevice = items.find((device) => device.id === deviceId)!;

    return [listedDevice.pendingOps, listedDevice.failedOps];
  };

  assert.deepEqual([readCounts(work.deviceId), readCounts(home.deviceId)], [
    [1, 1],
    [3, 0],
  ]);
});

test('a snapshot part that was on its way leaves nothing behind', async () => {
  const work = await pairSimDevice();

  await asOwnerOf(db, (owner) => owner`
    create function revoke_first() returns trigger language plpgsql as $$
    begin
      update devices set revoked_at = now() where id = new.id;
      return new;
    end $$`);

  // Recording the call is the last step of its authentication.
  await asOwnerOf(db, (owner) => owner`
    create trigger revoke_first after update of last_seen_at on devices
    for each row execute function revoke_first()`);

  const partResponse = await work.postSnapshotPart({
    snapshotId: '0190b6c4-7e3a-7c1d-8f2e-123456789abd',
    part: 1,
    totalParts: 2,
    nodes: [work.node({ nodeId: '1', url: 'https://a.example/' })],
  });

  await asOwnerOf(db, (owner) => owner`drop trigger revoke_first on devices`);

  assert.equal(partResponse.json<ErrorEnvelope>().error.code, 'DEVICE_REVOKED');
  assert.equal((await countRows(work.deviceId)).staged, 0);
});
