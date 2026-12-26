import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { PostgresError, type ReservedSql } from 'postgres';
import { testDbConfig } from '../../test/helpers/test-db.ts';
import { AppError } from '../lib/app-error.ts';
import { createDb, type Db } from './client.ts';
import { mapDbErrors, withTxRetry } from './errors.ts';

const db = createDb(testDbConfig, 'fav-api');

after(() => db.end());

describe('mapDbErrors', () => {
  let conn: ReservedSql<{ bigint: number }>;

  const map = {
    tags_name_uq: () => new AppError('TAG_EXISTS', 409, 'A tag with this name already exists.'),
  };

  before(async () => {
    conn = await db.reserve();

    await conn`
      create temporary table tags (
        name text constraint tags_name_uq unique,
        slug text constraint tags_slug_uq unique
      )`;

    await conn`insert into tags (name, slug) values ('css', 'css')`;
  });

  after(() => conn.release());

  test('turns a violation of a mapped constraint into its AppError', async () => {
    await assert.rejects(
      mapDbErrors(conn`insert into tags (name, slug) values ('css', 'css-2')`, map),
      (error) => error instanceof AppError && error.code === 'TAG_EXISTS' && error.status === 409,
    );
  });

  test('rethrows a violation of a constraint the map does not name', async () => {
    await assert.rejects(
      mapDbErrors(conn`insert into tags (name, slug) values ('html', 'css')`, map),
      (error) =>
        error instanceof PostgresError && error.code === '23505' && error.constraint_name === 'tags_slug_uq',
    );
  });

  test('rethrows errors that are not about a constraint', async () => {
    await assert.rejects(mapDbErrors(conn`select 1 / 0`, map), (error) => {
      return error instanceof PostgresError && error.code === '22012';
    });
  });

  test('returns the result when nothing fails', async () => {
    const rows = await mapDbErrors(conn<{ name: string }[]>`select name from tags`, map);

    assert.deepEqual(
      rows.map((row) => row.name),
      ['css'],
    );
  });
});

describe('withTxRetry', () => {
  // The same errors Postgres raises for a real conflict, without staging one.
  const failWith = (tx: Db, error: 'serialization_failure' | 'deadlock_detected') =>
    error === 'serialization_failure'
      ? tx`do $$ begin raise exception 'forced' using errcode = 'serialization_failure'; end $$`
      : tx`do $$ begin raise exception 'forced' using errcode = 'deadlock_detected'; end $$`;

  test('retries a serialization failure', async () => {
    let calls = 0;

    const result = await withTxRetry(() =>
      db.begin(async (tx) => {
        calls++;

        if (calls === 1) await failWith(tx, 'serialization_failure');

        return 'committed';
      }),
    );

    assert.equal(result, 'committed');
    assert.equal(calls, 2);
  });

  test('retries a deadlock', async () => {
    let calls = 0;

    await withTxRetry(() =>
      db.begin(async (tx) => {
        calls++;

        if (calls === 1) await failWith(tx, 'deadlock_detected');
      }),
    );

    assert.equal(calls, 2);
  });

  test('gives up after 3 attempts', async () => {
    let calls = 0;

    await assert.rejects(
      withTxRetry(() =>
        db.begin(async (tx) => {
          calls++;

          await failWith(tx, 'serialization_failure');
        }),
      ),
      (error) => error instanceof PostgresError && error.code === '40001',
    );

    assert.equal(calls, 3);
  });

  test('does not retry other errors', async () => {
    let calls = 0;

    await assert.rejects(
      withTxRetry(() =>
        db.begin(async (tx) => {
          calls++;

          await tx`select 1 / 0`;
        }),
      ),
      (error) => error instanceof PostgresError && error.code === '22012',
    );

    assert.equal(calls, 1);
  });
});
