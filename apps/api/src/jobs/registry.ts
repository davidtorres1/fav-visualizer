import { fetchContentJob } from '../modules/content/jobs.ts';
import type { ContentService } from '../modules/content/service.ts';
import type { JobPayloads, QueueName } from './queues.ts';

export interface JobAttempt {
  /** After an error now, the job goes to the dead-letter queue. */
  isLast: boolean;
}

/** What a worker does with each job. Every one must be safe to run twice. */
export type JobHandlers<Payloads = JobPayloads> = {
  [Name in keyof Payloads]?: (jobData: Payloads[Name], jobAttempt: JobAttempt) => Promise<void>;
};

export interface JobHandlerDeps {
  contentService: Pick<ContentService, 'fetchContent'>;
}

/**
 * Thrown by a job that would fail the same way again, once it has recorded why.
 * Any other error is retried.
 */
export class PermanentJobError extends Error {
  override name = 'PermanentJobError';
}

/** The handlers of all modules. */
export function createJobHandlers({ contentService }: JobHandlerDeps): Required<JobHandlers<Pick<JobPayloads, QueueName>>> {
  return { 'content.fetch': fetchContentJob(contentService) };
}
