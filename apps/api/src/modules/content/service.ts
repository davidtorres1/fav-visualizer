import type { DbPool } from '../../db/client.ts';
import type { Clock } from '../../lib/clock.ts';
import type { FetchedResponse, FetchErrorKind, FetchResult, HttpFetcher } from '../../lib/http-fetcher.ts';
import type { Notifier } from '../realtime/notifier.ts';
import type { DrainScheduler } from '../tagging/drain-scheduler.ts';
import { decodeBody } from './decode-body.ts';
import { cutToExcerpt, extract, hashExcerpt, NO_CONTENT, type ExtractedPage } from './extract.ts';
import { contentRepo, type ContentTarget } from './repo.ts';

/** Sites answer these to programs, or to people who aren't logged in. 999 is LinkedIn's. */
const BLOCKED_STATUSES = new Set([401, 402, 403, 407, 429, 451, 999]);

const HTML_TYPES = new Set(['', 'text/html', 'application/xhtml+xml', 'application/xml', 'text/xml']);

/** Shown with the bookmark. */
const FETCH_PROBLEMS: Record<FetchErrorKind, string> = {
  invalid_url: 'The site redirects to something that isn’t a web address.',
  blocked_address: 'The address is inside a private network.',
  dns: 'The site’s name can’t be found.',
  connection: 'The site can’t be reached.',
  tls: 'The site’s certificate isn’t valid.',
  timeout: 'The site took too long to answer.',
  too_many_redirects: 'The site redirects too many times.',
};

const PASSING_PROBLEMS = new Set<FetchErrorKind>(['connection', 'timeout']);

export interface ContentServiceDeps {
  db: DbPool;
  clock: Clock;
  notifier: Notifier;
  httpFetcher: HttpFetcher;
  drainScheduler: Pick<DrainScheduler, 'scheduleDrain'>;
}

export type ContentService = ReturnType<typeof createContentService>;

export interface FetchOutcome {
  /** One that may be gone in a while. */
  problemToRetry: string | null;
}

interface ReadPage extends ExtractedPage {
  fetchError: string | null;
  canRetry: boolean;
}

/** What the pages of bookmarks say (TD §3 "content"). */
export function createContentService({ db, clock, notifier, httpFetcher, drainScheduler }: ContentServiceDeps) {
  return {
    /** Fetches a bookmark's page and stores it, or what the bookmark itself says when that fails. */
    async fetchContent(bookmarkId: string): Promise<FetchOutcome> {
      const contentTarget = await contentRepo(db).findTarget(bookmarkId);

      // Deleted for good meanwhile, or its source sent the content.
      if (!contentTarget || contentTarget.origin === 'source') {
        return { problemToRetry: null };
      }

      const fetchResult = await httpFetcher.fetch(contentTarget.url);

      const { canRetry, ...readPage } = readFetched(fetchResult);

      const excerpt = readPage.excerpt ?? describeTarget(contentTarget, readPage);

      await db.begin(async (transaction) => {
        const isSaved = await contentRepo(transaction).saveFetched(bookmarkId, {
          ...readPage,
          excerpt,
          contentHash: hashExcerpt(excerpt),
          fetchedAt: clock.now(),
          httpStatus: fetchResult.outcome === 'response' ? fetchResult.status : null,
          finalUrl: fetchResult.finalUrl,
        });

        if (isSaved) {
          await notifier.notify(transaction, { type: 'bookmarks_changed', ids: [bookmarkId] });

          // Now there's something to go by.
          await drainScheduler.scheduleDrain(transaction);
        }
      });

      return { problemToRetry: canRetry ? readPage.fetchError : null };
    },
  };
}

function readFetched(fetchResult: FetchResult): ReadPage {
  if (fetchResult.outcome === 'error') {
    const { errorKind } = fetchResult;

    return { ...NO_CONTENT, fetchError: FETCH_PROBLEMS[errorKind], canRetry: PASSING_PROBLEMS.has(errorKind) };
  }

  const { status } = fetchResult;

  if (status >= 200 && status < 300) {
    return { ...readResponse(fetchResult), canRetry: false };
  }

  // The text of an error page says nothing about the bookmark.
  return {
    ...NO_CONTENT,
    blocked: BLOCKED_STATUSES.has(status),
    fetchError: `The site answered with an error (${status}).`,
    canRetry: status === 429 || (status >= 500 && status !== 999),
  };
}

function readResponse({ headers, body, finalUrl }: FetchedResponse): ExtractedPage & { fetchError: string | null } {
  const contentType = headers['content-type'] ?? '';

  const mediaType = contentType.split(';')[0]!.trim().toLowerCase();

  if (HTML_TYPES.has(mediaType)) {
    return { ...extract(decodeBody(body, contentType), finalUrl), fetchError: null };
  }

  if (mediaType === 'text/plain') {
    return { ...NO_CONTENT, excerpt: cutToExcerpt(decodeBody(body, contentType)), fetchError: null };
  }

  // An image is its own preview. There's nothing to read in it, or in a PDF, and that's no error.
  return { ...NO_CONTENT, imageUrl: mediaType.startsWith('image/') ? finalUrl : null, fetchError: null };
}

/** For a page without text: what is known anyway. */
function describeTarget(
  { title, url, folderPath }: ContentTarget,
  { blocked, fetchError }: { blocked: boolean; fetchError: string | null },
) {
  // A page that works but has no text, such as an app, is only described by its tags.
  if (!blocked && fetchError === null) {
    return null;
  }

  return cutToExcerpt([title, url, (folderPath ?? []).join(' / ')].join(' '));
}
