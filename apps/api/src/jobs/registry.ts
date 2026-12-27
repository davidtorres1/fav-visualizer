import type { JobPayloads, QueueName } from './queues.ts';

/** What a worker does with each job. Every one must be safe to run twice. */
export type JobHandlers<Payloads = JobPayloads> = {
  [Name in keyof Payloads]?: (jobData: Payloads[Name]) => Promise<void>;
};

/**
 * Thrown by a job that would fail the same way again, once it has recorded why.
 * Any other error is retried.
 */
export class PermanentJobError extends Error {
  override name = 'PermanentJobError';
}

/** The handlers of all modules. */
export function createJobHandlers(): JobHandlers<Pick<JobPayloads, QueueName>> {
  return {};
}
