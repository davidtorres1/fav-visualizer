import { randomBytes } from 'node:crypto';
import { installBossSchema } from '../../src/db/boss-schema.ts';
import { createDb } from '../../src/db/client.ts';
import { migrate } from '../../src/db/migrate.ts';
import {
  asOwner,
  databaseNamePrefix,
  databaseUrl,
  dropDatabase,
  RUN_ID_ENV,
  templateDatabaseName,
  testMigrationDbConfig,
} from './test-db.ts';

// Loaded once per run through `node --test --test-global-setup` (TD §8).

const runId = randomBytes(4).toString('hex');

/** Migrates one template database, which every test file clones. */
export async function globalSetup() {
  const templateName = templateDatabaseName(runId);

  await asOwner((ownerPool) => ownerPool`create database ${ownerPool(templateName)}`);

  const templateUrl = databaseUrl(testMigrationDbConfig.DATABASE_URL, templateName);

  // Closed again before any test starts: Postgres can't clone a database in use.
  const templatePool = createDb(
    { DATABASE_URL: templateUrl },
    'fav-migrate',
    { statementTimeoutMs: 0, maxConnections: 1 },
  );

  try {
    await migrate(templatePool);

    await installBossSchema(templateUrl);
  } catch (migrationError) {
    await templatePool.end();

    await dropDatabase(templateName);

    throw migrationError;
  }

  await templatePool.end();

  // Test files run in child processes, which inherit this.
  process.env[RUN_ID_ENV] = runId;
}

/** Drops the template and whatever a crashed test file left behind. */
export async function globalTeardown() {
  const leftoverDatabases = await asOwner(
    (ownerPool) => ownerPool<{ datname: string }[]>`
      select datname from pg_database where starts_with(datname, ${databaseNamePrefix(runId)})`,
  );

  for (const { datname } of leftoverDatabases) {
    await dropDatabase(datname);
  }

  await dropDatabase(templateDatabaseName(runId));
}
