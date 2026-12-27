import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { PostgresError } from 'postgres';
import { createFreshDatabase, testDbConfig } from '../../test/helpers/test-db.ts';
import { createDb, type DbPool } from './client.ts';
import { migrate } from './migrate.ts';

// The real migration files, on an empty database (TD §8 "Migrations").
describe('migrations', () => {
  let freshDatabase: Awaited<ReturnType<typeof createFreshDatabase>>;
  let ownerPool: DbPool;
  let appPool: DbPool;

  before(async () => {
    freshDatabase = await createFreshDatabase();

    ownerPool = createDb({ DATABASE_URL: freshDatabase.url }, 'fav-migrate', { statementTimeoutMs: 0 });

    const appDatabaseUrl = new URL(testDbConfig.DATABASE_URL);

    appDatabaseUrl.pathname = new URL(freshDatabase.url).pathname;

    appPool = createDb({ DATABASE_URL: appDatabaseUrl.href }, 'fav-api');

    await migrate(ownerPool);
  });

  after(async () => {
    await Promise.all([ownerPool.end(), appPool.end()]);

    await freshDatabase.drop();
  });

  test('every file applies to an empty database, once', async () => {
    assert.deepEqual(await migrate(ownerPool), []);
  });

  test('the app role can write sessions but not drop the table', async () => {
    const sessionHash = randomBytes(32);

    await appPool`insert into sessions (id_hash, expires_at) values (${sessionHash}, now() + interval '1 day')`;

    const storedSessions = await appPool<{ idHash: Uint8Array }[]>`select id_hash from sessions`;

    assert.equal(storedSessions.length, 1);
    assert.deepEqual(Buffer.from(storedSessions[0]!.idHash), sessionHash);

    await assert.rejects(
      appPool`drop table sessions`,
      (thrownError) => thrownError instanceof PostgresError && thrownError.code === '42501',
    );
  });
});
