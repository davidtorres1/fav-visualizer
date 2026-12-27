import type { Db } from '../../db/client.ts';
import type { JobQueue } from '../../jobs/job-queue.ts';
import type { Clock } from '../../lib/clock.ts';

/** Pages that are fetched at about the same time are tagged in one request. */
const GATHER_FOR_MS = 5_000;

export interface DrainSchedulerDeps {
  clock: Clock;
  jobQueue: Pick<JobQueue, 'enqueue'>;
}

export type DrainScheduler = ReturnType<typeof createDrainScheduler>;

/** Has the worker tag what waits for it. Asking again before that changes nothing. */
export function createDrainScheduler({ clock, jobQueue }: DrainSchedulerDeps) {
  return {
    async scheduleDrain(transaction: Db) {
      await jobQueue.enqueue(transaction, 'tagging.drain', [
        { data: {}, startAfter: new Date(clock.now().getTime() + GATHER_FOR_MS) },
      ]);
    },

    /** For the next part of the same backlog. */
    async continueDrain(transaction: Db) {
      await jobQueue.enqueue(transaction, 'tagging.drain', [{ data: {} }]);
    },
  };
}
