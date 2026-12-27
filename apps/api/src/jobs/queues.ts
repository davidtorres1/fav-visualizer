import type { QueueOptions } from 'pg-boss';

export interface QueueDefinition {
  options: QueueOptions;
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
}

export type QueueName = keyof JobPayloads;

/** Every queue, with its retries and schedule. */
export const queueDefinitions: Record<QueueName, QueueDefinition> = {
  'content.fetch': { options: { ...TRANSIENT_RETRIES, expireInSeconds: 120 }, concurrency: 4 },
};
