import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createFreshDatabase } from '../../test/helpers/test-db.ts';
import { createDb, type DbPool } from './client.ts';
import { migrate, MigrationError } from './migrate.ts';

let migrationsDir: string;
let freshDatabase: Awaited<ReturnType<typeof createFreshDatabase>>;
const openPools: DbPool[] = [];

function connectToFreshDatabase() {
  const freshPool = createDb({ DATABASE_URL: freshDatabase.url }, 'fav-migrate', { statementTimeoutMs: 0 });

  openPools.push(freshPool);

  return freshPool;
}

const writeMigration = (fileName: string, migrationSql: string) =>
  writeFile(path.join(migrationsDir, fileName), migrationSql);

async function recordedMigrations(dbPool: DbPool) {
  return dbPool<{ version: number; name: string; checksum: string; appliedAt: Date }[]>`
    select version, name, checksum, applied_at from schema_migrations order by version`;
}

beforeEach(async () => {
  migrationsDir = await mkdtemp(path.join(tmpdir(), 'fav-migrations-'));
  freshDatabase = await createFreshDatabase();
});

afterEach(async () => {
  await Promise.all(openPools.splice(0).map((openPool) => openPool.end()));
  await freshDatabase.drop();
  await rm(migrationsDir, { recursive: true });
});

describe('migrate', () => {
  test('applies files in order and records them', async () => {
    const firstMigrationSql = 'create table notes (id int primary key, body text not null);';

    await writeMigration('0001_init.sql', firstMigrationSql);
    // Only works if 0001 already ran.
    await writeMigration('0002_seed.sql', "insert into notes values (1, 'second'); insert into notes values (2, 'file');");

    const migrationPool = connectToFreshDatabase();

    assert.deepEqual(await migrate(migrationPool, { dir: migrationsDir }), [
      { version: 1, name: 'init' },
      { version: 2, name: 'seed' },
    ]);

    const recordedRows = await recordedMigrations(migrationPool);

    assert.deepEqual(
      recordedRows.map((recordedRow) => [recordedRow.version, recordedRow.name]),
      [
        [1, 'init'],
        [2, 'seed'],
      ],
    );
    assert.equal(recordedRows[0]?.checksum, createHash('sha256').update(firstMigrationSql).digest('hex'));
    assert.ok(recordedRows[0]?.appliedAt instanceof Date);

    const [{ count: noteCount } = { count: 0 }] = await migrationPool<{ count: number }[]>`select count(*) from notes`;

    assert.equal(noteCount, 2);
  });

  test('a second run applies nothing', async () => {
    await writeMigration('0001_init.sql', 'create table notes (id int);');

    const migrationPool = connectToFreshDatabase();

    await migrate(migrationPool, { dir: migrationsDir });

    assert.deepEqual(await migrate(migrationPool, { dir: migrationsDir }), []);
    assert.equal((await recordedMigrations(migrationPool)).length, 1);
  });

  test('applies only the new files on a later run', async () => {
    await writeMigration('0001_init.sql', 'create table notes (id int);');

    const migrationPool = connectToFreshDatabase();

    await migrate(migrationPool, { dir: migrationsDir });

    await writeMigration('0002_more.sql', 'alter table notes add column body text;');

    assert.deepEqual(await migrate(migrationPool, { dir: migrationsDir }), [{ version: 2, name: 'more' }]);
  });

  test('refuses to run when an applied file was edited', async () => {
    await writeMigration('0001_init.sql', 'create table notes (id int);');

    const migrationPool = connectToFreshDatabase();

    await migrate(migrationPool, { dir: migrationsDir });

    await writeMigration('0001_init.sql', 'create table notes (id bigint);');
    await writeMigration('0002_more.sql', 'create table more (id int);');

    await assert.rejects(migrate(migrationPool, { dir: migrationsDir }), (thrownError: Error) => {
      assert.ok(thrownError instanceof MigrationError);
      assert.match(thrownError.message, /0001_init\.sql was changed after it was applied/);
      assert.match(thrownError.message, /pnpm db:new/);

      return true;
    });

    assert.equal((await recordedMigrations(migrationPool)).length, 1, 'nothing else ran');
  });

  test('refuses to run when an applied file is missing', async () => {
    await writeMigration('0001_init.sql', 'create table notes (id int);');

    const migrationPool = connectToFreshDatabase();

    await migrate(migrationPool, { dir: migrationsDir });

    await rm(path.join(migrationsDir, '0001_init.sql'));

    await assert.rejects(
      migrate(migrationPool, { dir: migrationsDir }),
      /0001_init\.sql was applied, but the file is missing/,
    );
  });

  test('refuses a new file numbered below the newest applied one', async () => {
    await writeMigration('0001_init.sql', 'create table a (id int);');
    await writeMigration('0003_c.sql', 'create table c (id int);');

    const migrationPool = connectToFreshDatabase();

    await migrate(migrationPool, { dir: migrationsDir });

    await writeMigration('0002_b.sql', 'create table b (id int);');

    await assert.rejects(
      migrate(migrationPool, { dir: migrationsDir }),
      /0002_b\.sql is older than the newest applied migration/,
    );
  });

  test('two runners started at once apply each file exactly once', async () => {
    await writeMigration('0001_init.sql', 'create table runs (file int);');
    // Slow enough that the second runner arrives while the first holds the lock.
    await writeMigration('0002_slow.sql', 'select pg_sleep(0.3); insert into runs values (2);');

    const [firstRunnerPool, secondRunnerPool] = [connectToFreshDatabase(), connectToFreshDatabase()];

    const runnerResults = await Promise.all([
      migrate(firstRunnerPool, { dir: migrationsDir }),
      migrate(secondRunnerPool, { dir: migrationsDir }),
    ]);

    assert.deepEqual(runnerResults.map((appliedMigrations) => appliedMigrations.length).sort(), [0, 2]);
    assert.equal((await recordedMigrations(firstRunnerPool)).length, 2);

    const [{ count: runCount } = { count: 0 }] = await firstRunnerPool<{ count: number }[]>`select count(*) from runs`;

    assert.equal(runCount, 1);
  });

  test('a failing file rolls back and leaves no row', async () => {
    await writeMigration('0001_init.sql', 'create table notes (id int);');
    await writeMigration('0002_broken.sql', 'create table partial (id int); select 1 / 0;');

    const migrationPool = connectToFreshDatabase();

    await assert.rejects(migrate(migrationPool, { dir: migrationsDir }), (thrownError: Error) => {
      assert.ok(thrownError instanceof MigrationError);
      assert.match(thrownError.message, /0002_broken\.sql failed: division by zero/);

      return true;
    });

    assert.deepEqual(
      (await recordedMigrations(migrationPool)).map((recordedRow) => recordedRow.version),
      [1],
    );

    const [{ partial: partialTable } = { partial: 'x' }] = await migrationPool<{ partial: string | null }[]>`
      select to_regclass('partial')::text as partial`;

    assert.equal(partialTable, null);

    // Fixed, it applies on the next run.
    await writeMigration('0002_broken.sql', 'create table partial (id int);');

    assert.deepEqual(await migrate(migrationPool, { dir: migrationsDir }), [{ version: 2, name: 'broken' }]);
  });

  test('runs a no-transaction file outside a transaction', async () => {
    await writeMigration('0001_init.sql', 'create table notes (id int);');
    // CREATE INDEX CONCURRENTLY fails inside a transaction block.
    await writeMigration(
      '0002_index.sql',
      '-- migrate:no-transaction\ncreate index concurrently notes_id_idx on notes (id);',
    );

    const migrationPool = connectToFreshDatabase();

    assert.equal((await migrate(migrationPool, { dir: migrationsDir })).length, 2);

    const [{ index: createdIndex } = { index: null }] = await migrationPool<{ index: string | null }[]>`
      select to_regclass('notes_id_idx')::text as index`;

    assert.equal(createdIndex, 'notes_id_idx');
  });

  test('refuses misnamed and duplicate files before touching the database', async () => {
    await writeMigration('1_init.sql', 'create table notes (id int);');

    const migrationPool = connectToFreshDatabase();

    await assert.rejects(
      migrate(migrationPool, { dir: migrationsDir }),
      /1_init\.sql: migration files are named NNNN_name\.sql/,
    );

    await rm(path.join(migrationsDir, '1_init.sql'));
    await writeMigration('0001_a.sql', 'select 1;');
    await writeMigration('0001_b.sql', 'select 1;');

    await assert.rejects(
      migrate(migrationPool, { dir: migrationsDir }),
      /0001_b\.sql: version 0001 is used by two files/,
    );

    const [{ table: migrationsTable } = { table: 'x' }] = await migrationPool<{ table: string | null }[]>`
      select to_regclass('schema_migrations')::text as table`;

    assert.equal(migrationsTable, null);
  });
});
