import { MAX_SOURCE_ITEMS, XHandle, XId, type XPost } from '@fav/shared';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import type { RunOptions, RunResult } from '../reader.ts';
import type { CapturedResponse } from './page-messages.ts';
import { parseTimeline, type ParsedTimeline } from './parse-timeline.ts';

/** What can happen in the tab with X's bookmarks page. */
export type PageEvent =
  | { type: 'response'; capturedResponse: CapturedResponse }
  | { type: 'closed' }
  /** X asks to sign in. */
  | { type: 'login' }
  /** The tab went to another page. */
  | { type: 'left' }
  /** Nothing, for as long as was asked. */
  | { type: 'quiet' };

export interface BookmarksPage {
  nextEvent(maxWaitMs: number): Promise<PageEvent>;
  /** To the end of what's loaded. */
  scroll(): Promise<void>;
  /** Also when it's closed already. */
  close(): Promise<void>;
}

export interface XRunDeps {
  openPage: () => Promise<BookmarksPage>;
  readUploadedPostIds: (accountId: string) => Promise<Set<string>>;
}

/** About as fast as a person who skims through the list. */
const SCROLL_EVERY_MS = 1_500;

const MAX_RUN_MS = 10 * 60_000;

/** After this long without an answer, scrolling on is no use. */
const MAX_SILENCE_MS = 60_000;

/** One is not enough: X may repeat a part, or have one with only deleted posts. */
const KNOWN_RESPONSES_TO_STOP = 2;

const XAccount = Type.Object({ id: XId, handle: XHandle });
type XAccount = Static<typeof XAccount>;

/** Why a run stops: `null` when it's done. */
interface RunEnd {
  problem: string | null;
  reachedEnd: boolean;
}

/** Reads the bookmarks of whoever is signed in to X, and says why if it had to stop early (TD §3.2 "Stop rules"). */
export async function runXReader(
  { mode, send, onProgress, signal }: RunOptions<'x'>,
  { openPage, readUploadedPostIds }: XRunDeps,
): Promise<RunResult> {
  const runId = crypto.randomUUID();

  const startedAt = Date.now();

  const seenPostIds = new Set<string>();

  const unsentPosts: XPost[] = [];

  /** Cursors that lead on from what was read. */
  const knownCursors = new Set<string>();

  let account: XAccount | null = null;

  let uploadedPostIds = new Set<string>();

  let knownResponsesInARow = 0;

  let unreadablePosts = 0;

  let lastAnswerAt = startedAt;

  const page = await openPage();

  try {
    const { problem, reachedEnd } = await readUntilTheEnd();

    if (account !== null && seenPostIds.size > 0 && !signal.aborted) {
      await sendPosts(account, { final: true, reachedEnd });
    }

    return { complete: problem === null, items: seenPostIds.size, ...(problem === null ? {} : { reason: problem }) };
  } finally {
    await page.close();
  }

  async function readUntilTheEnd(): Promise<RunEnd> {
    for (;;) {
      const pageEvent = await page.nextEvent(SCROLL_EVERY_MS);

      if (signal.aborted) {
        return stopEarly('It was stopped.');
      }

      if (Date.now() - startedAt > MAX_RUN_MS) {
        return stopEarly('It took more than 10 minutes.');
      }

      const runEnd = pageEvent.type === 'response' ? await readResponse(pageEvent.capturedResponse) : judgeEvent(pageEvent.type);

      if (runEnd !== null) {
        return runEnd;
      }

      if (pageEvent.type === 'quiet') {
        await page.scroll();
      }
    }
  }

  function judgeEvent(eventType: Exclude<PageEvent['type'], 'response'>): RunEnd | null {
    switch (eventType) {
      case 'closed':
        return stopEarly('Its tab was closed.');
      case 'login':
        return stopEarly('X asks you to sign in. Sign in at x.com, then try again.');
      case 'left':
        return stopEarly('Its tab went to another page.');
      case 'quiet':
        return Date.now() - lastAnswerAt > MAX_SILENCE_MS
          ? stopEarly('X stopped loading posts. Try again, and keep its tab in front.')
          : null;
    }
  }

  async function readResponse({ requestUrl, status, body, account: shownAccount }: CapturedResponse): Promise<RunEnd | null> {
    if (status === 429) {
      return stopEarly('X wants you to wait. Try again in 15 minutes.');
    }

    // The page tries again by itself.
    if (status < 200 || status > 299) {
      return null;
    }

    lastAnswerAt = Date.now();

    const parsedTimeline = parseTimeline(parseJson(body));

    if (!parsedTimeline.isRecognized) {
      return stopEarly('X’s format was not recognized. It may have changed.');
    }

    if (Value.Check(XAccount, shownAccount)) {
      if (account !== null && account.id !== shownAccount.id) {
        return stopEarly('Another account signed in to X.');
      }

      if (account === null) {
        uploadedPostIds = await readUploadedPostIds(shownAccount.id);
      }

      // Without what else the page says.
      account = { id: shownAccount.id, handle: shownAccount.handle };
    }

    const isNextPart = followsWhatWasRead(requestUrl, parsedTimeline);

    await takePosts(parsedTimeline);

    if (parsedTimeline.end && isNextPart) {
      return judgeEnd();
    }

    if (mode === 'new' && knownResponsesInARow >= KNOWN_RESPONSES_TO_STOP) {
      return account === null ? stopEarly(NO_ACCOUNT) : { problem: null, reachedEnd: false };
    }

    return null;
  }

  /**
   * Whether every part before this one was read too. Otherwise the end of the list
   * doesn't mean much, and posts that were missed would count as removed.
   */
  function followsWhatWasRead(requestUrl: string, { nextCursor }: ParsedTimeline): boolean {
    const requestedCursor = readCursor(requestUrl);

    const isNextPart = requestedCursor === null ? knownCursors.size === 0 : knownCursors.has(requestedCursor);

    if (isNextPart && nextCursor !== null) {
      knownCursors.add(nextCursor);
    }

    return isNextPart;
  }

  async function takePosts(parsedTimeline: ParsedTimeline) {
    const newPosts = parsedTimeline.posts.filter(({ postId }) => !seenPostIds.has(postId));

    for (const { postId } of newPosts) {
      seenPostIds.add(postId);
    }

    unsentPosts.push(...newPosts);

    unreadablePosts += parsedTimeline.unreadablePosts;

    knownResponsesInARow = newPosts.some(({ postId }) => !uploadedPostIds.has(postId)) ? 0 : knownResponsesInARow + 1;

    await onProgress(seenPostIds.size);

    // One stays for the last batch, which can't be told apart yet.
    while (account !== null && unsentPosts.length > MAX_SOURCE_ITEMS) {
      await sendPosts(account, { final: false, reachedEnd: false });
    }
  }

  function judgeEnd(): RunEnd {
    if (account === null) {
      return stopEarly(NO_ACCOUNT);
    }

    // It would remove everything, and may as well be a hiccup of X.
    if (seenPostIds.size === 0) {
      return stopEarly('X shows no bookmarks.');
    }

    // Those would count as removed.
    if (unreadablePosts > 0) {
      return stopEarly(`${unreadablePosts} ${unreadablePosts === 1 ? 'post' : 'posts'} couldn’t be read.`);
    }

    return { problem: null, reachedEnd: true };
  }

  async function sendPosts(postsAccount: XAccount, runState: { final: boolean; reachedEnd: boolean }) {
    await send({
      kind: 'x',
      runId,
      account: postsAccount,
      items: unsentPosts.splice(0, MAX_SOURCE_ITEMS),
      ...runState,
    });
  }
}

const NO_ACCOUNT = 'X doesn’t say which account is signed in.';

const stopEarly = (problem: string): RunEnd => ({ problem, reachedEnd: false });

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Null for the first part of the list, or when it can't be told. */
function readCursor(requestUrl: string): string | null {
  const variables = parseJson(URL.parse(requestUrl, 'https://x.com')?.searchParams.get('variables') ?? '');

  const cursor = typeof variables === 'object' && variables !== null && 'cursor' in variables ? variables.cursor : null;

  return typeof cursor === 'string' ? cursor : null;
}
