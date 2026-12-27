import type { QueueOptions } from 'pg-boss';

export interface QueueDefinition {
  options: Omit<QueueOptions, 'policy'>;
  /**
   * `singleton`: jobs with the same `singletonKey` wait for each other. `stately`:
   * and at most one of them waits; adding another does nothing. Can't be changed
   * once the queue exists.
   */
  policy?: 'singleton' | 'stately';
  /** How many of its jobs a worker does at the same time. */
  concurrency: number;
  /** Creates a job without data at these times (UTC). */
  cron?: string;
}

/** For problems that pass: 5 more attempts, over 15 to 30 minutes (TD §7 "Jobs"). */
export const TRANSIENT_RETRIES = {
  retryLimit: 5,
  retryDelay: 30,
  retryBackoff: true,
} satisfies QueueOptions;

/** What each job is about. Ids only: a job reads the rest when it runs. */
export interface JobPayloads {
  'content.fetch': { bookmarkId: string };
  'linkcheck.check': { bookmarkId: string };
  /** Scheduled jobs come without data. */
  'linkcheck.scan': null;
  'maintenance.prune': null;
  /** Nothing in it: the job looks for what there is to do. */
  'tagging.drain': object | null;
  'trash.purge': null;
}

export type QueueName = keyof JobPayloads;

/** Every queue, with its retries and schedule. */
export const queueDefinitions: Record<QueueName, QueueDefinition> = {
  'content.fetch': { options: { ...TRANSIENT_RETRIES, expireInSeconds: 120 }, concurrency: 4 },
  'linkcheck.check': {
    options: { ...TRANSIENT_RETRIES, expireInSeconds: 120 },
    policy: 'singleton',
    concurrency: 6,
  },
  // The next one makes up for one that failed.
  'linkcheck.scan': { options: { retryLimit: 0 }, concurrency: 1, cron: '*/10 * * * *' },
  'maintenance.prune': { options: { ...TRANSIENT_RETRIES, expireInSeconds: 900 }, concurrency: 1, cron: '40 3 * * *' },
  // Hourly for what was left behind, such as after the LLM was away for long.
  'tagging.drain': {
    options: { ...TRANSIENT_RETRIES, expireInSeconds: 900 },
    policy: 'stately',
    concurrency: 1,
    cron: '25 * * * *',
  },
  'trash.purge': { options: { ...TRANSIENT_RETRIES, expireInSeconds: 900 }, concurrency: 1, cron: '10 3 * * *' },
};
