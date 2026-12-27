import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDb, type DbPool } from '../../src/db/client.ts';
import { migrate, MIGRATIONS_DIR } from '../../src/db/migrate.ts';
import { createFreshDatabase } from './test-db.ts';

/** Runs `check` on a database as it was before a migration. `applyRest` brings it up to date. */
export async function withOlderDb(
  firstMissingMigration: string,
  check: (ownerDb: DbPool, applyRest: () => Promise<unknown>) => Promise<void>,
) {
  const freshDatabase = await createFreshDatabase();

  const olderMigrations = await mkdtemp(path.join(tmpdir(), 'fav-migrations-'));

  const ownerPool = createDb({ DATABASE_URL: freshDatabase.url }, 'fav-migrate', { maxConnections: 1 });

  try {
    for (const fileName of (await readdir(MIGRATIONS_DIR)).filter((name) => name < firstMissingMigration)) {
      await copyFile(path.join(MIGRATIONS_DIR, fileName), path.join(olderMigrations, fileName));
    }

    await migrate(ownerPool, { dir: olderMigrations });

    await check(ownerPool, () => migrate(ownerPool));
  } finally {
    await ownerPool.end();

    await freshDatabase.drop();

    await rm(olderMigrations, { recursive: true });
  }
}
