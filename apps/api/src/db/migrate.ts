import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ReservedSql } from "postgres";
import { ConfigError, loadMigrationConfig } from "../config.ts";
import { createLogger } from "../lib/logger.ts";
import { installBossSchema } from "./boss-schema.ts";
import { createDb, type DbPool } from "./client.ts";

// The runner from TD §4.1 "Migrations". The only other file allowed to use
// `.unsafe`: it runs whole migration files, which are static SQL.

export const MIGRATIONS_DIR = fileURLToPath(
  new URL("./migrations/", import.meta.url),
);

export const MIGRATION_FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/;

const NO_TRANSACTION = "-- migrate:no-transaction";

// Any fixed key works, as long as every runner uses the same one.
const LOCK_KEY = 7_216_480_391;

export interface MigrationFile {
  version: number;
  name: string;
  file: string;
  sql: string;
  checksum: string;
  transactional: boolean;
}

export interface AppliedMigration {
  version: number;
  name: string;
}

export class MigrationError extends Error {
  override name = "MigrationError";
}

if (import.meta.main) {
  await runMigrationsCommand().catch((startupError: unknown) => {
    // A config error is a message for a person, not a stack trace.
    console.error(
      startupError instanceof ConfigError ? startupError.message : startupError,
    );

    process.exitCode = 1;
  });
}

async function runMigrationsCommand() {
  const migrationConfig = loadMigrationConfig();

  const migrationLogger = createLogger(migrationConfig);

  const ownerPool = createDb(
    { DATABASE_URL: migrationConfig.MIGRATION_DATABASE_URL },
    "fav-migrate",
    {
      statementTimeoutMs: 0,
    },
  );

  try {
    const appliedMigrations = await migrate(ownerPool, {
      onApplied: (appliedMigration) =>
        migrationLogger.info(
          { version: appliedMigration.version, name: appliedMigration.name },
          "migration applied",
        ),
    });

    await installBossSchema(migrationConfig.MIGRATION_DATABASE_URL);

    migrationLogger.info(
      appliedMigrations.length
        ? `${appliedMigrations.length} migration(s) applied`
        : "database is up to date",
    );
  } catch (runError) {
    migrationLogger.error({ err: runError }, "migration failed");

    process.exitCode = 1;
  } finally {
    await ownerPool.end();
  }
}

/**
 * Applies pending migrations in order, each in its own transaction unless its
 * first line is `-- migrate:no-transaction`. An advisory lock makes runners
 * that start at once take turns, so each file is applied exactly once.
 */
export async function migrate(
  dbPool: DbPool,
  {
    dir: migrationsDir = MIGRATIONS_DIR,
    onApplied,
  }: {
    dir?: string;
    onApplied?: (appliedMigration: AppliedMigration) => void;
  } = {},
): Promise<AppliedMigration[]> {
  // Read the files first, so a misnamed one fails before touching the DB.
  const migrationFiles = await readMigrations(migrationsDir);

  // A session lock belongs to one connection, so keep one for the whole run.
  const lockConnection = await dbPool.reserve();

  try {
    await lockConnection`select pg_advisory_lock(${LOCK_KEY})`;

    try {
      const pendingMigrations = await findPendingMigrations(
        lockConnection,
        migrationFiles,
      );

      const appliedMigrations: AppliedMigration[] = [];

      for (const pendingMigration of pendingMigrations) {
        await applyMigration(lockConnection, pendingMigration);

        const appliedMigration = {
          version: pendingMigration.version,
          name: pendingMigration.name,
        };

        appliedMigrations.push(appliedMigration);

        onApplied?.(appliedMigration);
      }

      return appliedMigrations;
    } finally {
      await lockConnection`select pg_advisory_unlock(${LOCK_KEY})`;
    }
  } finally {
    lockConnection.release();
  }
}

export async function readMigrations(
  migrationsDir: string,
): Promise<MigrationFile[]> {
  const sqlFileNames = (await readdir(migrationsDir))
    .filter((fileName) => fileName.endsWith(".sql"))
    .sort();

  const migrationFiles: MigrationFile[] = [];

  for (const fileName of sqlFileNames) {
    const nameMatch = MIGRATION_FILE.exec(fileName);

    if (!nameMatch) {
      throw new MigrationError(
        `${fileName}: migration files are named NNNN_name.sql (lowercase, digits, _)`,
      );
    }

    const fileVersion = Number(nameMatch[1]);

    if (migrationFiles.at(-1)?.version === fileVersion) {
      throw new MigrationError(
        `${fileName}: version ${nameMatch[1]} is used by two files`,
      );
    }

    const fileSql = await readFile(path.join(migrationsDir, fileName), "utf8");

    migrationFiles.push({
      version: fileVersion,
      name: nameMatch[2]!,
      file: fileName,
      sql: fileSql,
      checksum: createHash("sha256").update(fileSql).digest("hex"),
      transactional: fileSql.split("\n", 1)[0]!.trim() !== NO_TRANSACTION,
    });
  }

  return migrationFiles;
}

async function findPendingMigrations(
  lockConnection: ReservedSql<{ bigint: number }>,
  migrationFiles: MigrationFile[],
) {
  // Checked first instead of `create table if not exists`, which logs a notice on every run.
  const [{ exists: tableExists } = { exists: false }] = await lockConnection<
    { exists: boolean }[]
  >`
    select to_regclass('schema_migrations') is not null as exists`;

  if (!tableExists) {
    await lockConnection`
      create table schema_migrations (
        version int constraint schema_migrations_pk primary key,
        name text not null,
        checksum text not null,
        applied_at timestamptz not null default now()
      )`;
  }

  const appliedRows = await lockConnection<
    { version: number; name: string; checksum: string }[]
  >`
    select version, name, checksum from schema_migrations order by version`;

  const filesByVersion = new Map(
    migrationFiles.map((migrationFile) => [migrationFile.version, migrationFile]),
  );

  for (const appliedRow of appliedRows) {
    const appliedFileName = `${String(appliedRow.version).padStart(4, "0")}_${appliedRow.name}.sql`;

    const matchingFile = filesByVersion.get(appliedRow.version);

    if (!matchingFile) {
      throw new MigrationError(
        `${appliedFileName} was applied, but the file is missing.`,
      );
    }

    if (matchingFile.checksum !== appliedRow.checksum) {
      throw new MigrationError(
        `${matchingFile.file} was changed after it was applied. Migrations are forward-only: ` +
          "undo the edit and put the change in a new migration (pnpm db:new <name>).",
      );
    }
  }

  const newestVersion = appliedRows.at(-1)?.version ?? 0;

  const pendingMigrations = migrationFiles.filter(
    (migrationFile) => migrationFile.version > newestVersion,
  );

  const skippedMigration = migrationFiles.find(
    (migrationFile) =>
      migrationFile.version < newestVersion &&
      !appliedRows.some(
        (appliedRow) => appliedRow.version === migrationFile.version,
      ),
  );

  if (skippedMigration) {
    throw new MigrationError(
      `${skippedMigration.file} is older than the newest applied migration. Renumber it after ${String(newestVersion).padStart(4, "0")}.`,
    );
  }

  return pendingMigrations;
}

async function applyMigration(
  lockConnection: ReservedSql<{ bigint: number }>,
  migrationFile: MigrationFile,
) {
  const recordApplied = () => lockConnection`
    insert into schema_migrations (version, name, checksum)
    values (${migrationFile.version}, ${migrationFile.name}, ${migrationFile.checksum})`;

  try {
    if (!migrationFile.transactional) {
      await lockConnection.unsafe(migrationFile.sql);

      await recordApplied();

      return;
    }

    await lockConnection.unsafe("begin");

    try {
      // No parameters, so this goes over the simple protocol: several statements are fine.
      await lockConnection.unsafe(migrationFile.sql);

      await recordApplied();

      await lockConnection.unsafe("commit");
    } catch (statementError) {
      await lockConnection.unsafe("rollback");

      throw statementError;
    }
  } catch (applyError) {
    const failureReason =
      applyError instanceof Error ? applyError.message : String(applyError);

    throw new MigrationError(`${migrationFile.file} failed: ${failureReason}`, {
      cause: applyError,
    });
  }
}
