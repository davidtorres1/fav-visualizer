import type { FastifyBaseLogger } from 'fastify';
import { PgBoss, type JobWithMetadata } from 'pg-boss';
import type { Config } from '../config.ts';
import { toBossDatabase } from '../db/boss-adapter.ts';
import type { AppName, Db } from '../db/client.ts';
import { queueDefinitions, type JobPayloads, type QueueDefinition } from './queues.ts';
import { PermanentJobError, type JobHandlers } from './registry.ts';

/** Where jobs end up that failed every attempt. */
const DEAD_LETTER_QUEUE = 'dead-letter';

const STOP_PATIENCE_MS = 20_000;

export interface NewJob<JobData> {
  data: JobData;
  /** Not before this moment. */
  startAfter?: Date;
  /** Higher goes first. 0 by default. */
  priority?: number;
  /** For queues with `isOneAtATimePerKey`. */
  singletonKey?: string;
}

export interface JobQueueDeps<Payloads> {
  config: Pick<Config, 'DATABASE_URL'>;
  logger: FastifyBaseLogger;
  /** Tests bring their own. */
  definitions?: Record<keyof Payloads & string, QueueDefinition>;
  pollingIntervalSeconds?: number;
}

export type JobQueue = ReturnType<typeof createJobQueue<JobPayloads>>;

/** pg-boss, with our queues. The API only adds jobs; the worker also calls `work`. */
export function createJobQueue<Payloads = JobPayloads>(
  appName: AppName,
  {
    config,
    logger,
    definitions = queueDefinitions as unknown as Record<keyof Payloads & string, QueueDefinition>,
    pollingIntervalSeconds = 2,
  }: JobQueueDeps<Payloads>,
) {
  const isWorker = appName === 'fav-worker';

  const boss = new PgBoss({
    connectionString: config.DATABASE_URL,
    application_name: appName,
    // Its own pool: a job is only added through ours when it belongs to a transaction.
    max: isWorker ? 4 : 1,
    // `pnpm db:migrate` does these. Our role can't.
    migrate: false,
    createSchema: false,
    // Once is enough, so the API leaves them to the worker.
    supervise: isWorker,
    schedule: isWorker,
  });

  boss.on('error', (bossError) => {
    logger.error({ err: bossError }, 'the job queue has a problem');
  });

  const definitionEntries = Object.entries(definitions) as [keyof Payloads & string, QueueDefinition][];

  let startedBoss: Promise<unknown> | undefined;

  async function startBoss() {
    await boss.start();

    await boss.createQueue(DEAD_LETTER_QUEUE);

    for (const [queueName, { options, isOneAtATimePerKey }] of definitionEntries) {
      const queueOptions = { ...options, deadLetter: DEAD_LETTER_QUEUE };

      await boss.createQueue(queueName, { ...queueOptions, policy: isOneAtATimePerKey ? 'singleton' : 'standard' });

      // For one that existed already, with older options.
      await boss.updateQueue(queueName, queueOptions);
    }
  }

  /** Once. After a failure, the next call tries again. */
  async function start() {
    startedBoss ??= startBoss().catch((startError: unknown) => {
      startedBoss = undefined;

      throw startError;
    });

    await startedBoss;
  }

  async function syncSchedules() {
    const cronByQueue = new Map(definitionEntries.flatMap(([queueName, { cron }]) => (cron ? [[queueName, cron]] : [])));

    for (const { name: scheduledName } of await boss.getSchedules()) {
      if (!cronByQueue.has(scheduledName as keyof Payloads & string)) {
        await boss.unschedule(scheduledName);
      }
    }

    for (const [queueName, cron] of cronByQueue) {
      await boss.schedule(queueName, cron);
    }
  }

  return {
    start,

    /** Adds jobs that only exist once the transaction commits. */
    async enqueue<Name extends keyof Payloads & string>(
      transaction: Db,
      queueName: Name,
      newJobs: NewJob<Payloads[Name] & object>[],
    ) {
      if (newJobs.length === 0) {
        return;
      }

      await start();

      await boss.insert(queueName, newJobs, { db: toBossDatabase(transaction) });
    },

    /** Starts doing jobs, and creating the scheduled ones. */
    async work(jobHandlers: JobHandlers<Payloads>) {
      await start();

      await boss.work(
        DEAD_LETTER_QUEUE,
        { includeMetadata: true, pollingIntervalSeconds },
        (deadJobs: JobWithMetadata[]) => {
          for (const { sourceName, sourceId, data, sourceOutput } of deadJobs) {
            logger.error({ queue: sourceName, jobId: sourceId, data, output: sourceOutput }, 'a job failed for good');
          }

          return Promise.resolve();
        },
      );

      for (const [queueName, { concurrency }] of definitionEntries) {
        const handleJob = jobHandlers[queueName];

        if (!handleJob) {
          continue;
        }

        await boss.work(
          queueName,
          { includeMetadata: true, localConcurrency: concurrency, pollingIntervalSeconds, burstWhenBatchFull: true },
          async ([job]: JobWithMetadata<Payloads[typeof queueName]>[]) => {
            try {
              await handleJob(job!.data, { isLast: job!.retryCount >= job!.retryLimit });
            } catch (jobError) {
              const isPermanent = jobError instanceof PermanentJobError;

              logger.warn(
                { err: jobError, queue: queueName, jobId: job!.id },
                isPermanent ? 'a job cannot be done' : 'a job failed, and may be tried again',
              );

              // Without an error, pg-boss doesn't retry it.
              if (!isPermanent) {
                throw jobError;
              }
            }
          },
        );
      }

      await syncSchedules();
    },

    /** Lets running jobs finish. The rest wait for the next start. */
    async stop() {
      if (startedBoss) {
        await startedBoss.catch(() => undefined);

        await boss.stop({ graceful: isWorker, timeout: STOP_PATIENCE_MS });
      }
    },
  };
}
