import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { PostgresError } from 'postgres';
import { createDevice, createSession } from '../../test/helpers/seed.ts';
import { createTestDb } from '../../test/helpers/test-db.ts';
import { newId } from '../lib/ids.ts';
import { hashSecret } from '../lib/secrets.ts';

const { db } = await createTestDb();

function violates(constraintName: string) {
  return (thrownError: unknown) => {
    assert.ok(thrownError instanceof PostgresError, String(thrownError));
    assert.equal(thrownError.constraint_name, constraintName);

    return true;
  };
}

interface OpSeed {
  type?: string;
  status?: string;
  ackedAt?: Date | null;
}

async function insertOp(deviceId: string, { type = 'remove', status = 'pending', ackedAt = null }: OpSeed = {}) {
  const [opRow] = await db<{ id: number }[]>`
    insert into sync_ops (device_id, type, bookmark_id, payload, status, acked_at)
    values (${deviceId}, ${type}, ${newId()}, ${db.json({ nodeId: '1' })}, ${status}, ${ackedAt})
    returning id`;

  return opRow!.id;
}

test('ops get rising ids, which are numbers', async () => {
  const { deviceId } = await createDevice(db);

  const firstId = await insertOp(deviceId);

  const secondId = await insertOp(deviceId, { type: 'create' });

  assert.equal(typeof firstId, 'number');
  assert.ok(secondId > firstId);
});

test('type and status only take known values, and acked_at says whether it was acked', async () => {
  const { deviceId } = await createDevice(db);

  const ackedAt = new Date();

  await assert.rejects(insertOp(deviceId, { type: 'move' }), violates('sync_ops_type_check'));
  await assert.rejects(insertOp(deviceId, { status: 'lost', ackedAt }), violates('sync_ops_status_check'));
  await assert.rejects(insertOp(deviceId, { status: 'applied' }), violates('sync_ops_acked_consistent'));
  await assert.rejects(insertOp(deviceId, { ackedAt }), violates('sync_ops_acked_consistent'));

  await insertOp(deviceId, { status: 'applied', ackedAt });
});

test('the ops and tickets of a device go with it', async () => {
  const { deviceId } = await createDevice(db);

  await insertOp(deviceId);

  await db`insert into ws_tickets (ticket_hash, device_id, expires_at) values (${randomBytes(32)}, ${deviceId}, now())`;
  const sessionHash = hashSecret(await createSession(db));

  await db`insert into ws_tickets (ticket_hash, session_hash, expires_at) values (${randomBytes(32)}, ${sessionHash}, now())`;

  await db`delete from devices where id = ${deviceId}`;

  assert.equal((await db`select 1 from sync_ops where device_id = ${deviceId}`).length, 0);

  const leftTickets = await db<{ deviceId: string | null }[]>`select device_id from ws_tickets`;

  assert.deepEqual(
    leftTickets.map((leftTicket) => leftTicket.deviceId),
    [null],
  );

  await db`delete from sessions`;

  assert.equal((await db`select 1 from ws_tickets`).length, 0);
});

test('a ticket belongs to a browser or to a login', async () => {
  await assert.rejects(
    db`insert into ws_tickets (ticket_hash, expires_at) values (${randomBytes(32)}, now())`,
    violates('ws_tickets_one_owner'),
  );
});

test('a ticket is stored as a sha256', async () => {
  await createSession(db);

  await assert.rejects(
    db`
      insert into ws_tickets (ticket_hash, session_hash, expires_at)
      select ${randomBytes(16)}, id_hash, now() from sessions limit 1`,
    violates('ws_tickets_ticket_hash_sha256'),
  );
});
