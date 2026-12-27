import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { PostgresError, type ReservedSql } from 'postgres';
import { testDbConfig } from '../../test/helpers/test-db.ts';
import { AppError } from '../lib/app-error.ts';
import { createDb, type Db } from './client.ts';
import { mapDbErrors, withTxRetry } from './errors.ts';

const testDbPool = createDb(testDbConfig, 'fav-api');

after(() => testDbPool.end());

describe('mapDbErrors', () => {
  let reservedConnection: ReservedSql<{ bigint: number }>;

  const tagConstraintMap = {
    tags_name_uq: () => new AppError('TAG_EXISTS', 409, 'A tag with this name already exists.'),
  };

  before(async () => {
    reservedConnection = await testDbPool.reserve();

    await reservedConnection`
      create temporary table tags (
        name text constraint tags_name_uq unique,
        slug text constraint tags_slug_uq unique
      )`;

    await reservedConnection`insert into tags (name, slug) values ('css', 'css')`;
  });

  after(() => reservedConnection.release());

  test('turns a violation of a mapped constraint into its AppError', async () => {
    await assert.rejects(
      mapDbErrors(reservedConnection`insert into tags (name, slug) values ('css', 'css-2')`, tagConstraintMap),
      (thrownError) =>
        thrownError instanceof AppError && thrownError.code === 'TAG_EXISTS' && thrownError.status === 409,
    );
  });

  test('rethrows a violation of a constraint the map does not name', async () => {
    await assert.rejects(
      mapDbErrors(reservedConnection`insert into tags (name, slug) values ('html', 'css')`, tagConstraintMap),
      (thrownError) =>
        thrownError instanceof PostgresError &&
        thrownError.code === '23505' &&
        thrownError.constraint_name === 'tags_slug_uq',
    );
  });

  test('rethrows errors that are not about a constraint', async () => {
    await assert.rejects(mapDbErrors(reservedConnection`select 1 / 0`, tagConstraintMap), (thrownError) => {
      return thrownError instanceof PostgresError && thrownError.code === '22012';
    });
  });

  test('returns the result when nothing fails', async () => {
    const tagRows = await mapDbErrors(reservedConnection<{ name: string }[]>`select name from tags`, tagConstraintMap);

    assert.deepEqual(
      tagRows.map((tagRow) => tagRow.name),
      ['css'],
    );
  });
});

describe('withTxRetry', () => {
  // The same errors Postgres raises for a real conflict, without staging one.
  const failWithConflict = (
    activeTransaction: Db,
    conflictKind: 'serialization_failure' | 'deadlock_detected',
  ) =>
    conflictKind === 'serialization_failure'
      ? activeTransaction`do $$ begin raise exception 'forced' using errcode = 'serialization_failure'; end $$`
      : activeTransaction`do $$ begin raise exception 'forced' using errcode = 'deadlock_detected'; end $$`;

  test('retries a serialization failure', async () => {
    let attemptCount = 0;

    const retryResult = await withTxRetry(() =>
      testDbPool.begin(async (activeTransaction) => {
        attemptCount++;

        if (attemptCount === 1) {
          await failWithConflict(activeTransaction, 'serialization_failure');
        }

        return 'committed';
      }),
    );

    assert.equal(retryResult, 'committed');
    assert.equal(attemptCount, 2);
  });

  test('retries a deadlock', async () => {
    let attemptCount = 0;

    await withTxRetry(() =>
      testDbPool.begin(async (activeTransaction) => {
        attemptCount++;

        if (attemptCount === 1) {
          await failWithConflict(activeTransaction, 'deadlock_detected');
        }
      }),
    );

    assert.equal(attemptCount, 2);
  });

  test('gives up after 3 attempts', async () => {
    let attemptCount = 0;

    await assert.rejects(
      withTxRetry(() =>
        testDbPool.begin(async (activeTransaction) => {
          attemptCount++;

          await failWithConflict(activeTransaction, 'serialization_failure');
        }),
      ),
      (thrownError) => thrownError instanceof PostgresError && thrownError.code === '40001',
    );

    assert.equal(attemptCount, 3);
  });

  test('does not retry other errors', async () => {
    let attemptCount = 0;

    await assert.rejects(
      withTxRetry(() =>
        testDbPool.begin(async (activeTransaction) => {
          attemptCount++;

          await activeTransaction`select 1 / 0`;
        }),
      ),
      (thrownError) => thrownError instanceof PostgresError && thrownError.code === '22012',
    );

    assert.equal(attemptCount, 1);
  });
});
