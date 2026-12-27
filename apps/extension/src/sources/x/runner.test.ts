import type { XSyncBatch } from '@fav/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RunMode } from '../reader.ts';
import { runXReader, type PageEvent } from './runner.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const signedIn = { id: '12', handle: 'me' };

const postEntry = (postId: string) => ({
  entryId: `tweet-${postId}`,
  content: {
    itemContent: {
      tweet_results: {
        result: {
          __typename: 'Tweet',
          rest_id: postId,
          core: { user_results: { result: { core: { name: 'Ada', screen_name: 'ada' } } } },
          legacy: { created_at: 'Thu Jan 01 10:00:00 +0000 2026', full_text: `Post ${postId}`, entities: {} },
        },
      },
    },
  },
});

const cursorEntry = (value: string) => ({ entryId: 'cursor-bottom', content: { cursorType: 'Bottom', value } });

/** Part `partNumber` of the list, which asks for what follows the part before it. */
function makePart(partNumber: number, entries: unknown[], account: unknown = signedIn, status = 200): PageEvent {
  const variables = JSON.stringify(partNumber === 1 ? { count: 20 } : { count: 20, cursor: `after-${partNumber - 1}` });

  return {
    type: 'response',
    capturedResponse: {
      type: 'x-response',
      requestUrl: `https://x.com/i/api/graphql/abc/Bookmarks?variables=${encodeURIComponent(variables)}`,
      status,
      body: JSON.stringify({
        data: {
          bookmark_timeline_v2: {
            timeline: { instructions: [{ entries: [...entries, cursorEntry(`after-${partNumber}`)] }] },
          },
        },
      }),
      account,
    },
  };
}

const idRange = (firstId: number, count: number) => Array.from({ length: count }, (_unused, index) => `${firstId + index}`);

/** Runs against a page that plays these events, and then stays quiet. */
async function runWith(
  mode: RunMode,
  pageEvents: PageEvent[],
  { uploadedIds = [], signal = new AbortController().signal }: { uploadedIds?: string[]; signal?: AbortSignal } = {},
) {
  const sentBatches: XSyncBatch[] = [];

  const waitingEvents = [...pageEvents];

  const page = {
    nextEvent: vi.fn(async (maxWaitMs: number): Promise<PageEvent> => {
      const nextEvent = waitingEvents.shift();

      if (!nextEvent) {
        await vi.advanceTimersByTimeAsync(maxWaitMs);
      }

      return nextEvent ?? { type: 'quiet' };
    }),
    scroll: vi.fn(async () => Promise.resolve()),
    close: vi.fn(async () => Promise.resolve()),
  };

  const onProgress = vi.fn<(itemCount: number) => Promise<void>>().mockResolvedValue(undefined);

  const runResult = await runXReader(
    {
      mode,
      signal,
      onProgress,
      send: async (sourceBatch) => {
        sentBatches.push(sourceBatch);

        return Promise.resolve();
      },
    },
    { openPage: async () => Promise.resolve(page), readUploadedPostIds: async () => Promise.resolve(new Set(uploadedIds)) },
  );

  expect(page.close).toHaveBeenCalledOnce();

  return { runResult, sentBatches, page, onProgress, unreadEvents: waitingEvents.length };
}

const listPostIds = (sentBatches: XSyncBatch[]) => sentBatches.flatMap(({ items }) => items.map(({ postId }) => postId));

describe('a full run', () => {
  test('reads on until X has no more, and only then says that it saw everything', async () => {
    const { runResult, sentBatches, page, onProgress } = await runWith('full', [
      makePart(1, [postEntry('3'), postEntry('2')]),
      { type: 'quiet' },
      makePart(2, [postEntry('1')]),
      { type: 'quiet' },
      makePart(3, []),
    ]);

    expect(runResult).toEqual({ complete: true, items: 3 });
    expect(sentBatches).toMatchObject([{ kind: 'x', account: signedIn, final: true, reachedEnd: true }]);
    expect(listPostIds(sentBatches)).toEqual(['3', '2', '1']);
    expect(page.scroll).toHaveBeenCalledTimes(2);
    expect(onProgress.mock.calls.flat()).toEqual([2, 3, 3]);
  });

  test('does not stop at posts that were uploaded before', async () => {
    const { runResult } = await runWith(
      'full',
      [
        makePart(1, [postEntry('4')]),
        makePart(2, [postEntry('3')]),
        makePart(3, [postEntry('2')]),
        makePart(4, [postEntry('1')]),
        makePart(5, []),
      ],
      { uploadedIds: ['1', '2', '3', '4'] },
    );

    expect(runResult).toEqual({ complete: true, items: 4 });
  });

  test('sends batches of 200, and only the last one is final', async () => {
    const { sentBatches } = await runWith('full', [
      makePart(1, idRange(1, 200).map(postEntry)),
      makePart(2, idRange(201, 201).map(postEntry)),
      makePart(3, []),
    ]);

    expect(sentBatches.map(({ items, final, reachedEnd }) => [items.length, final, reachedEnd])).toEqual([
      [200, false, false],
      [200, false, false],
      [1, true, true],
    ]);

    expect(new Set(sentBatches.map(({ runId }) => runId)).size).toBe(1);
    expect(new Set(listPostIds(sentBatches)).size).toBe(401);
  });

  test('without the start of the list, or a part of it, the end does not count', async () => {
    const withGap = [makePart(1, [postEntry('3')]), makePart(3, [postEntry('1')]), makePart(4, [])];

    const withoutStart = [makePart(2, [postEntry('2')]), makePart(3, [])];

    for (const pageEvents of [withGap, withoutStart]) {
      const { runResult, sentBatches } = await runWith('full', pageEvents);

      expect(runResult.complete).toBe(false);
      expect(sentBatches.some(({ reachedEnd }) => reachedEnd)).toBe(false);
    }
  });

  test('a post that cannot be read, or an empty list, removes nothing', async () => {
    const strangePost = { entryId: 'tweet-2', content: { itemContent: { tweet_results: { result: { __typename: 'Tweet' } } } } };

    const strangeRun = await runWith('full', [makePart(1, [postEntry('3'), strangePost]), makePart(2, [])]);

    expect(strangeRun.runResult).toEqual({ complete: false, items: 1, reason: '1 post couldn’t be read.' });
    expect(strangeRun.sentBatches).toMatchObject([{ final: true, reachedEnd: false }]);

    const emptyRun = await runWith('full', [makePart(1, [])]);

    expect(emptyRun.runResult).toEqual({ complete: false, items: 0, reason: 'X shows no bookmarks.' });
    expect(emptyRun.sentBatches).toEqual([]);
  });
});

describe('a run for new posts', () => {
  test('stops after two answers in a row without any', async () => {
    const { runResult, sentBatches, unreadEvents } = await runWith(
      'new',
      [
        makePart(1, [postEntry('9'), postEntry('8')]),
        makePart(2, [postEntry('7')]),
        makePart(3, [postEntry('6'), postEntry('5')]),
        makePart(4, [postEntry('4')]),
        makePart(5, [postEntry('3')]),
        makePart(6, [postEntry('2')]),
      ],
      { uploadedIds: ['7', '5', '4', '3', '2', '1'] },
    );

    expect(runResult).toEqual({ complete: true, items: 7 });
    expect(unreadEvents).toBe(1);
    expect(sentBatches).toMatchObject([{ final: true, reachedEnd: false }]);
  });
});

describe('a run stops early, keeps what it read and never says that it saw everything', () => {
  const firstPart = makePart(1, [postEntry('1')]);

  const earlyStops: [string, PageEvent[], RegExp][] = [
    ['when its tab is closed', [firstPart, { type: 'closed' }], /tab was closed/],
    ['when X asks for a login', [firstPart, { type: 'login' }], /sign in/],
    ['when its tab goes elsewhere', [firstPart, { type: 'left' }], /another page/],
    ['when X wants it to wait', [firstPart, makePart(2, [], signedIn, 429)], /wait/],
    ['when X stops answering', [firstPart], /stopped loading/],
    ['when someone else signs in', [firstPart, makePart(2, [postEntry('2')], { id: '13', handle: 'other' })], /Another account/],
    [
      'when the format is new',
      [
        firstPart,
        {
          type: 'response',
          capturedResponse: { type: 'x-response', requestUrl: '', status: 200, body: '<html>', account: signedIn },
        },
      ],
      /format was not recognized/,
    ],
  ];

  test.for(earlyStops)('%s', async ([, pageEvents, expectedReason]) => {
    const { runResult, sentBatches } = await runWith('full', pageEvents);

    expect(runResult).toMatchObject({ complete: false, items: 1 });
    expect(runResult.reason).toMatch(expectedReason);
    expect(listPostIds(sentBatches)).toEqual(['1']);
    expect(sentBatches).toMatchObject([{ final: true, reachedEnd: false }]);
  });

  test('after 10 minutes', async () => {
    // One every 30 seconds, forever.
    const slowEvents = Array.from({ length: 40 }, (_unused, partIndex) => [
      makePart(partIndex + 1, [postEntry(`${partIndex + 1}`)]),
      ...Array.from({ length: 1 }, (): PageEvent => ({ type: 'quiet' })),
    ]).flat();

    const waitingEvents = [...slowEvents];

    const runResult = await runXReader(
      { mode: 'full', signal: new AbortController().signal, onProgress: async () => {}, send: async () => {} },
      {
        openPage: async () =>
          Promise.resolve({
            nextEvent: async () => {
              await vi.advanceTimersByTimeAsync(15_000);

              return waitingEvents.shift()!;
            },
            scroll: async () => {},
            close: async () => {},
          }),
        readUploadedPostIds: async () => Promise.resolve(new Set<string>()),
      },
    );

    expect(runResult).toMatchObject({ complete: false, reason: 'It took more than 10 minutes.' });
  });

  test('when X does not say who is signed in, nothing is sent', async () => {
    const { runResult, sentBatches } = await runWith('full', [
      makePart(1, [postEntry('1')], { id: null, handle: null }),
      makePart(2, [], null),
    ]);

    expect(runResult).toMatchObject({ complete: false, reason: 'X doesn’t say which account is signed in.' });
    expect(sentBatches).toEqual([]);
  });

  test('when it is stopped, nothing more is sent', async () => {
    const { runResult, sentBatches } = await runWith('full', [firstPart], { signal: AbortSignal.abort() });

    expect(runResult.complete).toBe(false);
    expect(sentBatches).toEqual([]);
  });
});
