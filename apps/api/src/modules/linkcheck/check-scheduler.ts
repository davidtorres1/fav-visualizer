import type { Db, DbPool } from '../../db/client.ts';
import type { JobQueue } from '../../jobs/job-queue.ts';
import type { Clock } from '../../lib/clock.ts';
import { ownerOfUrl, sourceDefinitions } from '../sources/registry.ts';
import type { SourceUrlRules } from '../sources/source-definition.ts';
import { linkcheckRepo, type LinkToCheck } from './repo.ts';

const PAUSE_PER_HOST_MS = 2_000;

/** After a long time off, everything is due. A scan every 10 minutes still gets through 14,000 a day. */
const MAX_PER_SCAN = 100;

/** By when a check that got lost is planned again. */
const LOST_AFTER_MS = 24 * 60 * 60 * 1000;

/** Ahead of the weekly ones: someone is waiting. */
const CHECK_NOW_PRIORITY = 1;

export interface CheckSchedulerDeps {
  db: DbPool;
  clock: Clock;
  jobQueue: Pick<JobQueue, 'enqueue'>;
  /** Tests bring their own. */
  definitions?: SourceUrlRules[];
}

export type CheckScheduler = ReturnType<typeof createCheckScheduler>;

/** Decides when links are checked. The worker does the checks (service.ts). */
export function createCheckScheduler({
  db,
  clock,
  jobQueue,
  definitions = Object.values(sourceDefinitions),
}: CheckSchedulerDeps) {
  /** Pages of some sources can't be seen without logging in, so checks would call them dead. */
  function isCheckable({ normalizedUrl }: LinkToCheck): boolean {
    const ownerKind = ownerOfUrl(normalizedUrl, definitions);

    return definitions.find(({ kind }) => kind === ownerKind)?.linkCheck ?? true;
  }

  async function enqueueChecks(transaction: Db, linksToCheck: LinkToCheck[], priority: number): Promise<number> {
    const checkableLinks = linksToCheck.filter(isCheckable);

    const countByHost = new Map<string, number>();

    const currentTime = clock.now().getTime();

    const checkJobs = checkableLinks.map(({ id, url }) => {
      const { host } = new URL(url);

      const earlierCount = countByHost.get(host) ?? 0;

      countByHost.set(host, earlierCount + 1);

      return {
        data: { bookmarkId: id },
        priority,
        // One at a time per host, however long each takes.
        singletonKey: host,
        ...(earlierCount === 0 ? {} : { startAfter: new Date(currentTime + earlierCount * PAUSE_PER_HOST_MS) }),
      };
    });

    await jobQueue.enqueue(transaction, 'linkcheck.check', checkJobs);

    return checkJobs.length;
  }

  return {
    /** Plans the first check of new bookmarks, of those that can be checked. */
    async planFirstChecks(transaction: Db, newLinks: LinkToCheck[]) {
      const checkableIds = newLinks.filter(isCheckable).map(({ id }) => id);

      await linkcheckRepo(transaction).insertNew(checkableIds, clock.now());
    },

    async enqueueDue(): Promise<number> {
      return db.begin(async (transaction) => {
        const currentTime = clock.now();

        const dueLinks = await linkcheckRepo(transaction).takeDue(
          currentTime,
          new Date(currentTime.getTime() + LOST_AFTER_MS),
          MAX_PER_SCAN,
        );

        return enqueueChecks(transaction, dueLinks, 0);
      });
    },

    /** Whenever the next check is planned. Returns how many of them can be checked. */
    async checkNow(bookmarkIds: string[]): Promise<number> {
      return db.begin(async (transaction) => {
        const chosenLinks = await linkcheckRepo(transaction).listActive(bookmarkIds);

        return enqueueChecks(transaction, chosenLinks, CHECK_NOW_PRIORITY);
      });
    },
  };
}
