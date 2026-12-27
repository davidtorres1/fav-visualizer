import type { DbPool } from '../../db/client.ts';
import type { Clock } from '../../lib/clock.ts';
import type { FetchResult, HttpFetcher } from '../../lib/http-fetcher.ts';
import type { Notifier } from '../realtime/notifier.ts';
import { classify } from './classify.ts';
import { applyOutcome } from './flag-rule.ts';
import { mayBeParked } from './parked-domains.ts';
import { linkcheckRepo } from './repo.ts';

const CHECK_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export interface LinkcheckServiceDeps {
  db: DbPool;
  clock: Clock;
  notifier: Notifier;
  httpFetcher: HttpFetcher;
}

export type LinkcheckService = ReturnType<typeof createLinkcheckService>;

/** Checks whether the pages of bookmarks still answer (TD §3 "linkcheck"). */
export function createLinkcheckService({ db, clock, notifier, httpFetcher }: LinkcheckServiceDeps) {
  return {
    async checkBookmark(bookmarkId: string) {
      const [checkedLink] = await linkcheckRepo(db).listActive([bookmarkId]);

      // Deleted meanwhile. One that comes back from the trash is due then.
      if (!checkedLink) {
        return;
      }

      const startedAt = performance.now();

      const fetchResult = await fetchPage(httpFetcher, checkedLink.url);

      const durationMs = Math.round(performance.now() - startedAt);

      const outcome = classify(checkedLink.url, fetchResult);

      await db.begin(async (transaction) => {
        const repo = linkcheckRepo(transaction);

        const linkState = await repo.lockState(bookmarkId);

        // Deleted for good during the check.
        if (!linkState) {
          return;
        }

        const checkedAt = clock.now();

        await repo.saveCheck(
          bookmarkId,
          {
            checkedAt,
            outcome,
            httpStatus: fetchResult.outcome === 'response' ? fetchResult.status : null,
            finalUrl: fetchResult.finalUrl,
            durationMs,
          },
          applyOutcome(linkState, outcome, checkedAt),
          new Date(checkedAt.getTime() + CHECK_INTERVAL_MS),
        );

        await notifier.notify(transaction, { type: 'bookmarks_changed', ids: [bookmarkId] });
      });
    },
  };
}

/** Asks only for the headers when they're enough, which spares both sides the page. */
async function fetchPage(httpFetcher: HttpFetcher, url: string): Promise<FetchResult> {
  const headResult = await httpFetcher.fetch(url, { method: 'HEAD' });

  if (headResult.outcome === 'error') {
    // Some servers don't answer HEAD at all. A name that doesn't exist won't for GET either.
    return ['dns', 'blocked_address', 'invalid_url'].includes(headResult.errorKind) ? headResult : httpFetcher.fetch(url);
  }

  const isAnswered = headResult.status >= 200 && headResult.status < 300;

  return isAnswered && !mayBeParked(headResult.headers) ? headResult : httpFetcher.fetch(url);
}
