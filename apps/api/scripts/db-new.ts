import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MIGRATION_FILE, MIGRATIONS_DIR } from '../src/db/migrate.ts';

const MIGRATION_TEMPLATE = `-- Runs in one transaction. To run it outside one (CREATE INDEX CONCURRENTLY),
-- replace this comment with a first line that reads: -- migrate:no-transaction
-- and keep the file to one statement: Postgres runs several in one implicit transaction.
-- Name every constraint (TD §4.1 "Constraint errors").

`;

/** Creates the next numbered migration file (`pnpm db:new <name>`) and returns its path. */
export async function createMigrationFile(migrationsDir: string, migrationName: string): Promise<string> {
  const fileSlug = migrationName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!fileSlug) {
    throw new Error('Usage: pnpm db:new <name>');
  }

  const existingVersions = (await readdir(migrationsDir))
    .map((fileName) => MIGRATION_FILE.exec(fileName)?.[1])
    .filter((versionDigits) => versionDigits !== undefined)
    .map(Number);

  const nextVersion = Math.max(0, ...existingVersions) + 1;

  if (nextVersion > 9999) {
    throw new Error('No migration numbers left (0001–9999).');
  }

  const migrationPath = path.join(migrationsDir, `${String(nextVersion).padStart(4, '0')}_${fileSlug}.sql`);

  // 'wx' refuses to overwrite, in case two people create one at once.
  await writeFile(migrationPath, MIGRATION_TEMPLATE, { flag: 'wx' });

  return migrationPath;
}

if (import.meta.main) {
  try {
    const createdPath = await createMigrationFile(MIGRATIONS_DIR, process.argv.slice(2).join(' '));

    console.log(`Created ${path.relative(process.cwd(), createdPath)}`);
  } catch (creationError) {
    console.error(creationError instanceof Error ? creationError.message : creationError);

    process.exitCode = 1;
  }
}
