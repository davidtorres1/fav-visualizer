import { after } from 'node:test';
import { hash as hashPassword } from 'argon2';
import { buildApp, type App, type AppDeps, type BuildAppOptions } from '../../src/app.ts';
import { loadConfig } from '../../src/config.ts';
import type { DbPool } from '../../src/db/client.ts';
import { createFakeClock, type FakeClock } from '../../src/lib/clock.ts';
import { createFakeJobQueue, createMemoryLogger, type EnqueuedJob, type LoggedLine } from './fakes.ts';
import { cloneTemplate } from './test-db.ts';

export const TEST_PASSWORD = 'correct horse battery staple';

// argon2id with its lowest cost, so logging in doesn't slow the tests down.
const testPasswordHash = await hashPassword(TEST_PASSWORD, { memoryCost: 1024, timeCost: 2, parallelism: 1 });

export interface TestApp {
  app: App;
  db: DbPool;
  databaseUrl: string;
  clock: FakeClock;
  loggedLines: LoggedLine[];
  /** What the app would have the worker do. */
  enqueuedJobs: EnqueuedJob[];
}

type AppOverrides = Partial<Omit<AppDeps, 'clock' | 'db' | 'logger'>> & { clock?: FakeClock };

/**
 * The real app on this file's own test database, with fakes for the rest.
 * Call it at the top level of a test file: it's closed and dropped after the file.
 */
export async function buildTestApp(
  appOverrides: AppOverrides = {},
  buildOptions: BuildAppOptions = {},
): Promise<TestApp> {
  const testDb = await cloneTemplate();

  const { loggedLines, logger } = createMemoryLogger();

  const clock = appOverrides.clock ?? createFakeClock();

  const { jobQueue, enqueuedJobs } = createFakeJobQueue();

  const appDeps: AppDeps = {
    jobQueue,
    config: loadConfig({ DATABASE_URL: testDb.url, APP_PASSWORD_HASH: testPasswordHash, NODE_ENV: 'test' }),
    ...appOverrides,
    logger,
    clock,
    db: testDb.db,
  };

  const app = await buildApp(appDeps, buildOptions).catch(async (buildError: unknown) => {
    await testDb.close();

    throw buildError;
  });

  after(async () => {
    await app.close();

    await testDb.close();
  });

  return { app, db: testDb.db, databaseUrl: testDb.url, clock, loggedLines, enqueuedJobs };
}
