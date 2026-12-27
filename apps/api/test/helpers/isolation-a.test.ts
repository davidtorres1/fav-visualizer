import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleepMs } from 'node:timers/promises';
import { hashSecret } from '../../src/lib/secrets.ts';
import { createTestDb } from './test-db.ts';

// isolation-a and isolation-b are the same on purpose: run in parallel, they
// insert the same unique row, which only works if each file has its own database.
const { db } = await createTestDb();

test('each test file has its own migrated database', async () => {
  await db`insert into sessions (id_hash, expires_at) values (${hashSecret('same in both files')}, now())`;

  // Long enough for the other file to insert its row meanwhile.
  await sleepMs(300);

  const [sessionCount] = await db<{ count: number }[]>`select count(*) from sessions`;

  assert.equal(sessionCount?.count, 1);
});
