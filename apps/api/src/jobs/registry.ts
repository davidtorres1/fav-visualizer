import type { DbPool } from '../db/client.ts';
import type { Clock } from '../lib/clock.ts';
import type { BookmarksService } from '../modules/bookmarks/service.ts';
import { fetchContentJob } from '../modules/content/jobs.ts';
import type { ContentService } from '../modules/content/service.ts';
import type { CheckScheduler } from '../modules/linkcheck/check-scheduler.ts';
import { checkLinkJob, scanDueLinksJob } from '../modules/linkcheck/jobs.ts';
import type { LinkcheckService } from '../modules/linkcheck/service.ts';
import { drainTaggingJob } from '../modules/tagging/jobs.ts';
import type { LlmClient } from '../modules/tagging/llm-client.ts';
import type { TaggingService } from '../modules/tagging/service.ts';
import { pruneJob, purgeTrashJob } from './maintenance.ts';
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
  checkScheduler: Pick<CheckScheduler, 'enqueueDue'>;
  linkcheckService: Pick<LinkcheckService, 'checkBookmark'>;
  bookmarksService: Pick<BookmarksService, 'purgeTrashedBefore'>;
  taggingService: Pick<TaggingService, 'tagNextChunk'>;
  /** Null without an API key. */
  llmClient: LlmClient | null;
  db: DbPool;
  clock: Clock;
}

/**
 * Thrown by a job that would fail the same way again, once it has recorded why.
 * Any other error is retried.
 */
export class PermanentJobError extends Error {
  override name = 'PermanentJobError';
}

/** The handlers of all modules. */
export function createJobHandlers({
  contentService,
  checkScheduler,
  linkcheckService,
  taggingService,
  llmClient,
  ...maintenanceDeps
}: JobHandlerDeps): Required<JobHandlers<Pick<JobPayloads, QueueName>>> {
  return {
    'content.fetch': fetchContentJob(contentService),
    'linkcheck.check': checkLinkJob(linkcheckService),
    'linkcheck.scan': scanDueLinksJob(checkScheduler),
    'maintenance.prune': pruneJob(maintenanceDeps),
    'tagging.drain': drainTaggingJob(taggingService, llmClient),
    'trash.purge': purgeTrashJob(maintenanceDeps),
  };
}
