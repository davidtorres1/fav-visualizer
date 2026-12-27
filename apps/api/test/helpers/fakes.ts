import type { AppDeps } from '../../src/app.ts';
import { createLogger } from '../../src/lib/logger.ts';
import type { FetchedResponse, FetchResult, HttpFetcher } from '../../src/lib/http-fetcher.ts';
import type { BookmarkToTag, LlmClient, TagChunkRequest } from '../../src/modules/tagging/llm-client.ts';

export type LoggedLine = Record<string, unknown>;

/** The real logger, redaction included, writing to an array. */
export function createMemoryLogger() {
  const loggedLines: LoggedLine[] = [];

  const memoryDestination = {
    write: (jsonLine: string) => {
      loggedLines.push(JSON.parse(jsonLine) as LoggedLine);
    },
  };

  return { loggedLines, logger: createLogger({ LOG_LEVEL: 'info' }, memoryDestination) };
}

export interface EnqueuedJob {
  queueName: string;
  data: object;
  startAfter?: Date;
  priority?: number;
  singletonKey?: string;
}

/** Only remembers the jobs, also those of a transaction that fails. */
export function createFakeJobQueue() {
  const enqueuedJobs: EnqueuedJob[] = [];

  const jobQueue: AppDeps['jobQueue'] = {
    start: async () => {},
    stop: async () => {},
    enqueue: async (_transaction, queueName, newJobs) => {
      enqueuedJobs.push(...newJobs.map((newJob) => ({ queueName, ...newJob })));
    },
  };

  return { jobQueue, enqueuedJobs };
}

/** A page that answers. */
export const fetchedPage = (html: string, overrides: Partial<FetchedResponse> = {}): FetchedResponse => ({
  outcome: 'response',
  status: 200,
  finalUrl: 'https://page.example/',
  redirectChain: [],
  headers: { 'content-type': 'text/html; charset=utf-8' },
  body: Buffer.from(html),
  isTruncated: false,
  ...overrides,
});

/** Answers with the results in order, and with the last one from then on. */
export function createFakeFetcher(...fetchResults: FetchResult[]) {
  const fetchedUrls: string[] = [];

  const httpFetcher: HttpFetcher = {
    fetch: async (url) => {
      fetchedUrls.push(url);

      return fetchResults[Math.min(fetchedUrls.length, fetchResults.length) - 1]!;
    },
  };

  return { httpFetcher, fetchedUrls };
}

/** Tags each bookmark as `chooseTags` says, and remembers what it was asked. */
export function createFakeLlm(chooseTags: (bookmarkToTag: BookmarkToTag, chunkNumber: number) => string[]) {
  const chunkRequests: TagChunkRequest[] = [];

  const llmClient: LlmClient = {
    tagChunk: async (chunkRequest) => {
      chunkRequests.push(chunkRequest);

      return {
        results: chunkRequest.bookmarks.map((bookmarkToTag) => ({
          bookmarkId: bookmarkToTag.id,
          tags: chooseTags(bookmarkToTag, chunkRequests.length),
        })),
      };
    },
  };

  return { llmClient, chunkRequests };
}
