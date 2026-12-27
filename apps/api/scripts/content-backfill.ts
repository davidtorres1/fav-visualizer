import { ConfigError, loadConfig } from '../src/config.ts';
import { createDb, type DbPool } from '../src/db/client.ts';
import { createJobQueue, type JobQueue } from '../src/jobs/job-queue.ts';
import { systemClock, type Clock } from '../src/lib/clock.ts';
import { createLogger } from '../src/lib/logger.ts';
import { createFetchScheduler } from '../src/modules/content/fetch-scheduler.ts';
import { contentRepo } from '../src/modules/content/repo.ts';

// Has the worker fetch the page of every bookmark that has no content yet. Run
// it once for bookmarks from before the pages were fetched: again while the
// worker is still busy with them would only fetch those twice.

export interface BackfillDeps {
  db: DbPool;
  clock: Clock;
  jobQueue: Pick<JobQueue, 'enqueue'>;
}

/** Returns how many bookmarks had no content. */
export async function backfillContent({ db, ...schedulerDeps }: BackfillDeps): Promise<number> {
  return db.begin(async (transaction) => {
    const pagesToFetch = await contentRepo(transaction).listWithoutContent();

    await createFetchScheduler(schedulerDeps).scheduleFetches(transaction, pagesToFetch);

    return pagesToFetch.length;
  });
}

async function runBackfill() {
  const backfillConfig = loadConfig();

  const db = createDb(backfillConfig, 'fav-api', { maxConnections: 1 });

  const jobQueue = createJobQueue('fav-api', { config: backfillConfig, logger: createLogger(backfillConfig) });

  try {
    const pageCount = await backfillContent({ db, clock: systemClock, jobQueue });

    console.log(`${pageCount} page(s) for the worker to fetch.`);
  } finally {
    await jobQueue.stop();

    await db.end({ timeout: 5 });
  }
}

if (import.meta.main) {
  try {
    await runBackfill();
  } catch (backfillError) {
    console.error(backfillError instanceof ConfigError ? backfillError.message : backfillError);

    process.exitCode = 1;
  }
}
