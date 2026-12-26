import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { testDbConfig } from '../../test/helpers/test-db.ts';
import { createDb } from './client.ts';

const testDbPool = createDb(testDbConfig, 'fav-api');

after(() => testDbPool.end());

describe('createDb', () => {
  test('parses int8 as a number', async () => {
    const [resultRow] = await testDbPool<{ n: number; count: number }[]>`
      select 1::int8 as n, (select count(*) from generate_series(1, 3)) as count`;

    assert.equal(resultRow?.n, 1);
    assert.equal(resultRow?.count, 3);
  });

  test('refuses an int8 that a number would round', async () => {
    await assert.rejects(testDbPool`select 9007199254740993::int8 as n`, RangeError);
  });

  test('camelCases result columns and snake_cases insert keys', async () => {
    const [resultRow] = await testDbPool<{ someColumn: number }[]>`select 1 as some_column`;

    assert.deepEqual({ ...resultRow }, { someColumn: 1 });

    // Temporary tables live on one connection, so reserve it.
    const reservedConnection = await testDbPool.reserve();

    try {
      await reservedConnection`create temporary table camel_check (created_at timestamptz, display_name text)`;

      const insertedValues = { createdAt: new Date('2026-12-23T10:00:00Z'), displayName: 'A' };

      await reservedConnection`insert into camel_check ${reservedConnection(insertedValues, 'createdAt', 'displayName')}`;

      const [storedRow] = await reservedConnection<{ createdAt: Date; displayName: string }[]>`
        select created_at, display_name from camel_check`;

      assert.deepEqual({ ...storedRow }, insertedValues);
    } finally {
      reservedConnection.release();
    }
  });

  test('sets the per-connection settings', async () => {
    const [resultRow] = await testDbPool<{ statementTimeout: string; idleTimeout: string; appName: string }[]>`
      select current_setting('statement_timeout') as statement_timeout,
             current_setting('idle_in_transaction_session_timeout') as idle_timeout,
             current_setting('application_name') as app_name`;

    assert.deepEqual({ ...resultRow }, { statementTimeout: '10s', idleTimeout: '30s', appName: 'fav-api' });
  });
});
