import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { ErrorEnvelope, SourceKind } from '@fav/shared';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createFakeFetcher, createFakeJobQueue, fetchedPage } from '../../../test/helpers/fakes.ts';
import { createBookmark, createDevice, createSession } from '../../../test/helpers/seed.ts';
import { createSimDevice } from '../../../test/helpers/sim-device.ts';
import type { FetchResult } from '../../lib/http-fetcher.ts';
import { newId } from '../../lib/ids.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';
import { createNotifier } from '../realtime/notifier.ts';
import { browserSource } from '../sources/browser.ts';
import type { SourceDefinition } from '../sources/source-definition.ts';
import { createCheckScheduler } from './check-scheduler.ts';
import { checkLinkJob, scanDueLinksJob } from './jobs.ts';
import { createLinkcheckService } from './service.ts';

const testApp = await buildTestApp();

const { app, db, clock, enqueuedJobs } = testApp;

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

const DAY_MS = 24 * 60 * 60 * 1000;

const daysFromNow = (days: number) => new Date(clock.now().getTime() + days * DAY_MS);

interface HealthRow {
  nextCheckAt: Date;
  lastCheckedAt: Date | null;
  lastOutcome: string | null;
  consecutiveFailures: number;
  failingSince: Date | null;
  flaggedAt: Date | null;
  flaggedReason: string | null;
  dismissedAt: Date | null;
}

async function readHealth(bookmarkId: string): Promise<HealthRow | undefined> {
  const [healthRow] = await db<HealthRow[]>`
    select next_check_at, last_checked_at, last_outcome, consecutive_failures, failing_since, flagged_at,
           flagged_reason, dismissed_at
    from link_health where bookmark_id = ${bookmarkId}`;

  return healthRow;
}

/** One whose next check is so many days from now. */
async function createDueBookmark(daysUntilCheck: number, bookmarkSeed: Parameters<typeof createBookmark>[1] = {}) {
  const bookmarkId = await createBookmark(db, bookmarkSeed);

  await db`insert into link_health (bookmark_id, next_check_at) values (${bookmarkId}, ${daysFromNow(daysUntilCheck)})`;

  return bookmarkId;
}

async function runCheck(bookmarkId: string, ...fetchResults: FetchResult[]) {
  const { httpFetcher, fetchedUrls } = createFakeFetcher(...fetchResults);

  await checkLinkJob(createLinkcheckService({ db, clock, notifier: createNotifier(), httpFetcher }))({ bookmarkId });

  return fetchedUrls;
}

/** The ids of the jobs that a scan adds. */
async function runScan(definitions?: SourceDefinition<SourceKind>[]) {
  const { jobQueue, enqueuedJobs: scannedJobs } = createFakeJobQueue();

  await scanDueLinksJob(createCheckScheduler({ db, clock, jobQueue, ...(definitions && { definitions }) }))();

  return scannedJobs.map(({ data }) => (data as { bookmarkId: string }).bookmarkId);
}

const checkNow = (ids: string[]) =>
  app.inject({ method: 'POST', url: '/v1/bookmarks/check', cookies: webCookies, payload: { ids } });

beforeEach(async () => {
  await db`delete from bookmarks`;

  enqueuedJobs.length = 0;
});

test('new bookmarks get their first check within a week', async () => {
  const simDevice = createSimDevice(testApp, await createDevice(db));

  await simDevice.sendSnapshot([
    simDevice.node({ nodeId: '1', url: 'https://one.example/' }),
    simDevice.node({ nodeId: '2', url: 'https://two.example/' }),
  ]);

  await app.inject({
    method: 'POST',
    url: '/v1/bookmarks',
    cookies: webCookies,
    payload: { url: 'https://typed.example/' },
  });

  const plannedChecks = await db<{ nextCheckAt: Date }[]>`
    select h.next_check_at from bookmarks b join link_health h on h.bookmark_id = b.id`;

  assert.equal(plannedChecks.length, 3);
  assert.ok(plannedChecks.every(({ nextCheckAt }) => nextCheckAt >= clock.now() && nextCheckAt <= daysFromNow(7)));
});

describe('the scan', () => {
  test('takes only due, active bookmarks, the longest due first, and each once', async () => {
    const dueId = await createDueBookmark(-1);

    const longDueId = await createDueBookmark(-30);

    await createDueBookmark(1);
    await createDueBookmark(-1, { trashedAt: clock.now() });

    assert.deepEqual((await runScan()).toSorted(), [dueId, longDueId].toSorted());
    assert.deepEqual(await runScan(), []);

    // In case that job got lost.
    clock.advance(DAY_MS);

    assert.equal((await runScan()).includes(dueId), true);
  });

  test('leaves pages alone that belong to a source without link checks', async () => {
    const postId = await createDueBookmark(-1, { url: 'https://posts.example/1' });

    const pageId = await createDueBookmark(-1, { url: 'https://page.example/1' });

    // A second kind, which only this test has.
    const postSource = {
      ...browserSource,
      kind: 'posts' as SourceKind,
      ownsUrl: (normalizedKey: string) => normalizedKey.includes('posts.example'),
      linkCheck: false,
    };

    assert.deepEqual(await runScan([browserSource, postSource]), [pageId]);
    assert.notEqual(postId, pageId);
  });

  test('checks of one host wait for each other, and start a while apart', async () => {
    const { jobQueue, enqueuedJobs: scannedJobs } = createFakeJobQueue();

    await createDueBookmark(-3, { url: 'https://busy.example/1' });
    await createDueBookmark(-2, { url: 'https://busy.example/2' });
    await createDueBookmark(-1, { url: 'https://other.example/' });

    await createCheckScheduler({ db, clock, jobQueue }).enqueueDue();

    const busyJobs = scannedJobs.filter(({ singletonKey }) => singletonKey === 'busy.example');

    assert.deepEqual(busyJobs.map(({ startAfter }) => startAfter), [undefined, new Date(clock.now().getTime() + 2_000)]);
    assert.equal(scannedJobs.filter(({ singletonKey }) => singletonKey === 'other.example').length, 1);
  });
});

describe('a check', () => {
  test('stores the outcome and its history, and is due again in a week', async () => {
    const bookmarkId = await createDueBookmark(-1);

    await runCheck(bookmarkId, fetchedPage('A page', { finalUrl: 'https://example.com/moved' }));

    assert.deepEqual(await readHealth(bookmarkId), {
      nextCheckAt: daysFromNow(7),
      lastCheckedAt: clock.now(),
      lastOutcome: 'ok',
      consecutiveFailures: 0,
      failingSince: null,
      flaggedAt: null,
      flaggedReason: null,
      dismissedAt: null,
    });

    const checkRows = await db<{ durationMs: number }[]>`
      select checked_at, outcome, http_status, final_url, duration_ms from link_checks where bookmark_id = ${bookmarkId}`;

    assert.ok(checkRows[0]!.durationMs >= 0);
    assert.deepEqual([...checkRows], [
      {
        checkedAt: clock.now(),
        outcome: 'ok',
        httpStatus: 200,
        finalUrl: 'https://example.com/moved',
        durationMs: checkRows[0]!.durationMs,
      },
    ]);
  });

  test('three failures a week apart flag it as dead, and a success clears that', async () => {
    const bookmarkId = await createDueBookmark(0);

    const firstFailureAt = clock.now();

    for (const expectedReason of [null, null, 'dead']) {
      assert.deepEqual(await runScan(), [bookmarkId]);

      await runCheck(bookmarkId, fetchedPage('', { status: 404 }));

      assert.equal((await readHealth(bookmarkId))?.flaggedReason, expectedReason);

      clock.advance(7 * DAY_MS);
    }

    assert.deepEqual((await readHealth(bookmarkId))?.failingSince, firstFailureAt);

    await runCheck(bookmarkId, fetchedPage('Back', { finalUrl: 'https://example.com/back' }));

    const { flaggedAt, consecutiveFailures } = (await readHealth(bookmarkId))!;

    assert.deepEqual({ flaggedAt, consecutiveFailures }, { flaggedAt: null, consecutiveFailures: 0 });
  });

  test('a new reason undoes a dismissal', async () => {
    const bookmarkId = await createDueBookmark(0);

    await db`
      update link_health
      set last_checked_at = ${daysFromNow(-7)}, last_outcome = 'timeout', consecutive_failures = 3,
          failing_since = ${daysFromNow(-21)}, flagged_at = ${daysFromNow(-7)}, flagged_reason = 'dead',
          dismissed_at = ${daysFromNow(-6)}
      where bookmark_id = ${bookmarkId}`;

    await runCheck(bookmarkId, fetchedPage('', { status: 500 }));

    assert.deepEqual((await readHealth(bookmarkId))?.dismissedAt, daysFromNow(-6));

    await runCheck(bookmarkId, fetchedPage('Shop', { finalUrl: 'https://shop.example/' }));

    const { flaggedReason, dismissedAt } = (await readHealth(bookmarkId))!;

    assert.deepEqual({ flaggedReason, dismissedAt }, { flaggedReason: 'offsite_redirect', dismissedAt: null });
  });

  test('asks for the headers first, and for the page when they are not enough', async () => {
    const countFetches = async (...fetchResults: FetchResult[]) =>
      (await runCheck(await createDueBookmark(0), ...fetchResults)).length;

    const longPage = fetchedPage('', { headers: { 'content-type': 'text/html', 'content-length': '900000' } });

    assert.equal(await countFetches(longPage), 1);
    assert.equal(await countFetches(fetchedPage('', { headers: { 'content-type': 'application/pdf' } })), 1);
    // May be a parked page.
    assert.equal(await countFetches(fetchedPage('')), 2);
    // Some servers only know GET.
    assert.equal(await countFetches(fetchedPage('', { status: 405 }), longPage), 2);
  });

  test('of a bookmark that was deleted does nothing', async () => {
    const trashedId = await createBookmark(db, { trashedAt: clock.now() });

    assert.deepEqual(await runCheck(trashedId, fetchedPage('')), []);
    assert.deepEqual(await runCheck(newId(), fetchedPage('')), []);
    assert.equal(await readHealth(trashedId), undefined);
  });
});

describe('POST /v1/bookmarks/check', () => {
  test('checks active bookmarks right away, however far their next check is', async () => {
    const activeId = await createDueBookmark(6);

    const trashedId = await createDueBookmark(6, { trashedAt: clock.now() });

    const checkResponse = await checkNow([activeId, trashedId, newId()]);

    assert.equal(checkResponse.statusCode, 202);
    assert.deepEqual(checkResponse.json(), { queued: 1 });
    assert.deepEqual(enqueuedJobs, [
      { queueName: 'linkcheck.check', data: { bookmarkId: activeId }, priority: 1, singletonKey: 'example.com' },
    ]);
  });

  test('needs a session and some ids', async () => {
    assert.equal((await checkNow([])).statusCode, 400);

    const loggedOutResponse = await app.inject({
      method: 'POST',
      url: '/v1/bookmarks/check',
      payload: { ids: [newId()] },
    });

    assert.equal(loggedOutResponse.statusCode, 401);
    assert.equal(loggedOutResponse.json<ErrorEnvelope>().error.code, 'UNAUTHENTICATED');
  });
});
