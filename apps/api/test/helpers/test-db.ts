import { randomBytes } from 'node:crypto';
import { after } from 'node:test';
import { createDb, type DbPool } from '../../src/db/client.ts';
import { waitUntil } from './wait-until.ts';

/** The shared fav_test database, as the app role. Only for tests that write no permanent tables. */
export const testDbConfig = {
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://fav_app:fav_app@localhost:5433/fav_test',
};

/** The owner role, which can create databases and run migrations. */
export const testMigrationDbConfig = {
  DATABASE_URL:
    process.env.TEST_MIGRATION_DATABASE_URL ?? 'postgres://fav_owner:fav_owner@localhost:5433/fav_test',
};

// Files run in parallel against a server with 100 connections.
const TEST_POOL_SIZE = 4;

/**
 * Set by global-setup.ts for the whole run. Every database of a run carries
 * its id, so runs can overlap and teardown finds what a crashed file left.
 */
export const RUN_ID_ENV = 'FAV_TEST_RUN_ID';

export const templateDatabaseName = (runId: string) => `fav_test_template_${runId}`;

export const databaseNamePrefix = (runId: string) => `fav_test_${runId}_`;

function newDatabaseName(): string {
  return databaseNamePrefix(process.env[RUN_ID_ENV] ?? 'manual') + randomBytes(6).toString('hex');
}

export function databaseUrl(baseUrl: string, databaseName: string): string {
  const changedUrl = new URL(baseUrl);

  changedUrl.pathname = `/${databaseName}`;

  return changedUrl.href;
}

/** Runs one admin statement as `fav_owner` on its own short-lived connection. */
export async function asOwner<QueryResult>(
  runStatement: (ownerPool: DbPool) => Promise<QueryResult>,
): Promise<QueryResult> {
  const ownerPool = createDb(testMigrationDbConfig, 'fav-migrate', { maxConnections: 1 });

  try {
    return await runStatement(ownerPool);
  } finally {
    await ownerPool.end();
  }
}

/** Runs statements as `fav_owner` inside a test's own database, for what the app role may not do. */
export async function asOwnerOf<QueryResult>(
  testPool: DbPool,
  runStatement: (ownerPool: DbPool) => Promise<QueryResult>,
): Promise<QueryResult> {
  const [currentDatabase] = await testPool<{ name: string }[]>`select current_database() as name`;

  const ownerPool = createDb(
    { DATABASE_URL: databaseUrl(testMigrationDbConfig.DATABASE_URL, currentDatabase!.name) },
    'fav-migrate',
    { maxConnections: 1 },
  );

  try {
    return await runStatement(ownerPool);
  } finally {
    await ownerPool.end();
  }
}

export async function dropDatabase(databaseName: string) {
  // The owner may not stop a cleaning process of Postgres itself, which is gone soon.
  await waitUntil(async () => {
    await asOwner((ownerPool) => ownerPool`drop database if exists ${ownerPool(databaseName)} with (force)`);
  });
}

/** A new, empty database owned by `fav_owner`, for migration tests. Call `drop()` when done. */
export async function createFreshDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const databaseName = newDatabaseName();

  await asOwner((ownerPool) => ownerPool`create database ${ownerPool(databaseName)}`);

  return {
    url: databaseUrl(testMigrationDbConfig.DATABASE_URL, databaseName),
    drop: () => dropDatabase(databaseName),
  };
}

export interface TestDb {
  /** Connected as the app role, like the real API. */
  db: DbPool;
  url: string;
  close: () => Promise<void>;
}

/**
 * This file's own migrated database, cloned from the run's template
 * (TD §8). Call it at the top level of a test file: it's dropped after the file.
 */
export async function createTestDb(): Promise<TestDb> {
  const testDb = await cloneTemplate();

  after(testDb.close);

  return testDb;
}

/** `createTestDb` without the automatic drop, for helpers that order their own cleanup. */
export async function cloneTemplate(): Promise<TestDb> {
  const runId = process.env[RUN_ID_ENV];

  if (!runId) {
    throw new Error(
      'No template database. Run tests with `pnpm --filter @fav/api test`, or `test:file <path>` for some of them: both load test/helpers/global-setup.ts.',
    );
  }

  const databaseName = newDatabaseName();

  await asOwner(
    (ownerPool) =>
      ownerPool`create database ${ownerPool(databaseName)} template ${ownerPool(templateDatabaseName(runId))}`,
  );

  const url = databaseUrl(testDbConfig.DATABASE_URL, databaseName);

  const db = createDb({ DATABASE_URL: url }, 'fav-api', { maxConnections: TEST_POOL_SIZE });

  return {
    db,
    url,
    close: async () => {
      await db.end({ timeout: 5 });

      await dropDatabase(databaseName);
    },
  };
}
