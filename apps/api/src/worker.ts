import { ConfigError, loadConfig } from './config.ts';
import { createDb } from './db/client.ts';
import { createJobQueue } from './jobs/job-queue.ts';
import { createJobHandlers } from './jobs/registry.ts';
import { systemClock } from './lib/clock.ts';
import { createLogger } from './lib/logger.ts';
import { createSafeFetcher } from './lib/safe-fetch.ts';
import { closeOnSignal } from './lib/shutdown.ts';
import { createBookmarksService } from './modules/bookmarks/service.ts';
import { createFetchScheduler } from './modules/content/fetch-scheduler.ts';
import { createContentService } from './modules/content/service.ts';
import { createCheckScheduler } from './modules/linkcheck/check-scheduler.ts';
import { createLinkcheckService } from './modules/linkcheck/service.ts';
import { createNotifier } from './modules/realtime/notifier.ts';
import { createOpsService } from './modules/sync/ops-service.ts';
import { createAnthropicClient } from './modules/tagging/anthropic-client.ts';
import { createDrainScheduler } from './modules/tagging/drain-scheduler.ts';
import { createTaggingService } from './modules/tagging/service.ts';
import { createTagsService } from './modules/tags/service.ts';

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

  const { ANTHROPIC_API_KEY: anthropicApiKey } = workerConfig;

  if (anthropicApiKey === undefined) {
    workerLogger.warn('no ANTHROPIC_API_KEY, so new bookmarks get no tags');
  }

  const baseDeps = { db, clock: systemClock, notifier: createNotifier(), httpFetcher: createSafeFetcher(), jobQueue };

  const serviceDeps = {
    ...baseDeps,
    tagsService: createTagsService(baseDeps),
    drainScheduler: createDrainScheduler(baseDeps),
  };

  const checkScheduler = createCheckScheduler(serviceDeps);

  const bookmarksService = createBookmarksService({
    ...serviceDeps,
    checkScheduler,
    fetchScheduler: createFetchScheduler(serviceDeps),
    opsService: createOpsService(serviceDeps),
  });

  await jobQueue.work(
    createJobHandlers({
      ...serviceDeps,
      bookmarksService,
      checkScheduler,
      contentService: createContentService(serviceDeps),
      linkcheckService: createLinkcheckService(serviceDeps),
      taggingService: createTaggingService(serviceDeps),
      llmClient: anthropicApiKey === undefined ? null : createAnthropicClient({ apiKey: anthropicApiKey }),
    }),
  );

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
