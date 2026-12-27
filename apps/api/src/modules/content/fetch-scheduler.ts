import type { Db } from '../../db/client.ts';
import type { JobQueue } from '../../jobs/job-queue.ts';
import type { Clock } from '../../lib/clock.ts';

/** So that importing thousands of bookmarks doesn't look like an attack to a site that has many of them. */
const PAUSE_PER_HOST_MS = 2_000;

export interface FetchSchedulerDeps {
  clock: Clock;
  jobQueue: Pick<JobQueue, 'enqueue'>;
}

export type FetchScheduler = ReturnType<typeof createFetchScheduler>;

export interface PageToFetch {
  /** The bookmark's. */
  id: string;
  url: string;
}

/** Has the worker fetch pages. Apart from the content service, which only the worker needs. */
export function createFetchScheduler({ clock, jobQueue }: FetchSchedulerDeps) {
  return {
    /** Once the transaction commits. The first page of each site right away, the next ones a while apart. */
    async scheduleFetches(transaction: Db, pagesToFetch: PageToFetch[]) {
      const countByHost = new Map<string, number>();

      const currentTime = clock.now().getTime();

      const fetchJobs = pagesToFetch.map(({ id, url }) => {
        const { host } = new URL(url);

        const earlierCount = countByHost.get(host) ?? 0;

        countByHost.set(host, earlierCount + 1);

        return {
          data: { bookmarkId: id },
          ...(earlierCount === 0 ? {} : { startAfter: new Date(currentTime + earlierCount * PAUSE_PER_HOST_MS) }),
        };
      });

      await jobQueue.enqueue(transaction, 'content.fetch', fetchJobs);
    },
  };
}
