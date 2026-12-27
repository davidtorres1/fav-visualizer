import { ConfigError, loadConfig } from './config.ts';
import { createDb } from './db/client.ts';
import { createJobQueue } from './jobs/job-queue.ts';
import { createJobHandlers } from './jobs/registry.ts';
import { createLogger } from './lib/logger.ts';
import { closeOnSignal } from './lib/shutdown.ts';

/** Longer than the job queue waits for running jobs. */
const SHUTDOWN_DEADLINE_MS = 25_000;

/** Some jobs go through every bookmark. */
const STATEMENT_TIMEOUT_MS = 60_000;

async function startWorker() {
  const workerConfig = loadConfig();

  const workerLogger = createLogger(workerConfig);

  const db = createDb(workerConfig, 'fav-worker', { statementTimeoutMs: STATEMENT_TIMEOUT_MS });

  const jobQueue = createJobQueue('fav-worker', { config: workerConfig, logger: workerLogger });

  closeOnSignal(workerLogger, SHUTDOWN_DEADLINE_MS, async () => {
    await jobQueue.stop();

    await db.end({ timeout: 5 });
  });

  await jobQueue.work(createJobHandlers());

  workerLogger.info('doing jobs');
}

try {
  await startWorker();
} catch (startupError) {
  // A config error is a message for a person, not a stack trace.
  console.error(startupError instanceof ConfigError ? startupError.message : startupError);

  // Exit even if a pool still holds a connection.
  process.exit(1);
}
