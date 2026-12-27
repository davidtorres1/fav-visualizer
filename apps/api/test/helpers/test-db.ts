import { randomUUID } from 'node:crypto';
import { createDb } from '../../src/db/client.ts';

// Grows into the per-file test databases of task 1.12. Until then, DB tests
// run against fav_test as the app role, using temporary tables.
export const testDbConfig = {
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://fav_app:fav_app@localhost:5433/fav_test',
};

/** The owner role, which can create databases and run migrations. */
export const testMigrationDbConfig = {
  DATABASE_URL:
    process.env.TEST_MIGRATION_DATABASE_URL ?? 'postgres://fav_owner:fav_owner@localhost:5433/fav_test',
};

/** A new, empty database owned by `fav_owner`. Call `drop()` when done. */
export async function createFreshDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const ownerPool = createDb(testMigrationDbConfig, 'fav-migrate');

  // The fav_test_ prefix lets the harness (1.12) check that none are left behind.
  const databaseName = `fav_test_${randomUUID().replaceAll('-', '').slice(0, 16)}`;

  await ownerPool`create database ${ownerPool(databaseName)}`;

  const databaseUrl = new URL(testMigrationDbConfig.DATABASE_URL);

  databaseUrl.pathname = `/${databaseName}`;

  return {
    url: databaseUrl.href,
    drop: async () => {
      await ownerPool`drop database if exists ${ownerPool(databaseName)} with (force)`;

      await ownerPool.end();
    },
  };
}
