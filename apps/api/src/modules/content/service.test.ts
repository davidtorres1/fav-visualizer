import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';
import { backfillContent } from '../../../scripts/content-backfill.ts';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createFakeFetcher, createFakeJobQueue, createMemoryLogger, fetchedPage } from '../../../test/helpers/fakes.ts';
import { createBookmark, createDevice, createPlacement, createSession } from '../../../test/helpers/seed.ts';
import { createSimDevice } from '../../../test/helpers/sim-device.ts';
import { waitUntil } from '../../../test/helpers/wait-until.ts';
import { createJobQueue } from '../../jobs/job-queue.ts';
import type { FailedFetch, FetchResult } from '../../lib/http-fetcher.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';
import { createNotifier } from '../realtime/notifier.ts';
import { createDrainScheduler } from '../tagging/drain-scheduler.ts';
import { createFetchScheduler } from './fetch-scheduler.ts';
import { fetchContentJob } from './jobs.ts';
import type { FetchedContent } from './repo.ts';
import { createContentService } from './service.ts';

const testApp = await buildTestApp();

const { app, db, databaseUrl, clock, enqueuedJobs } = testApp;

const { jobQueue: drainQueue, enqueuedJobs: enqueuedDrains } = createFakeJobQueue();

const drainScheduler = createDrainScheduler({ clock, jobQueue: drainQueue });

const PAGE_URL = 'https://page.example/post';

const sha256 = (text: string) => createHash('sha256').update(text).digest();

const failedFetch = (errorKind: FailedFetch['errorKind']): FailedFetch => ({
  outcome: 'error',
  errorKind,
  message: 'Technical details',
  finalUrl: PAGE_URL,
  redirectChain: [],
});

/** Runs the job as the worker does. */
async function runJob(bookmarkId: string, fetchResult: FetchResult, { isLast = false } = {}) {
  const { httpFetcher, fetchedUrls } = createFakeFetcher(fetchResult);

  const contentService = createContentService({ db, clock, notifier: createNotifier(), httpFetcher, drainScheduler });

  await fetchContentJob(contentService)({ bookmarkId }, { isLast });

  return fetchedUrls;
}

async function readContent(bookmarkId: string) {
  const [contentRow] = await db<(FetchedContent & { bookmarkId: string; origin: string })[]>`select * from page_content where bookmark_id = ${bookmarkId}`;

  return contentRow;
}

/** One that a browser has in a folder. */
async function createFiledBookmark(title: string) {
  const { sourceId } = await createDevice(db);

  const url = `https://page.example/${encodeURIComponent(title)}`;

  const bookmarkId = await createBookmark(db, { url, title });

  await createPlacement(db, { bookmarkId, sourceId, title, folderPath: ['Bookmarks bar', 'Recipes'] });

  return { bookmarkId, url };
}

describe('fetching', () => {
  test('stores every field, and the same ones when it runs twice', async () => {
    const bookmarkId = await createBookmark(db, { url: PAGE_URL });

    const wholePage = fetchedPage(
      `<html><head>
        <title>Bread</title>
        <meta name="description" content="How to bake">
        <meta property="og:site_name" content="Bakers">
        <meta property="og:image" content="/loaf.jpg">
      </head><body>Flour and water</body></html>`,
      { finalUrl: 'https://www.page.example/post' },
    );

    assert.deepEqual(await runJob(bookmarkId, wholePage), [PAGE_URL]);

    const storedContent = await readContent(bookmarkId);

    assert.deepEqual(storedContent, {
      bookmarkId,
      origin: 'fetch',
      fetchedAt: clock.now(),
      httpStatus: 200,
      finalUrl: 'https://www.page.example/post',
      title: 'Bread',
      description: 'How to bake',
      siteName: 'Bakers',
      faviconUrl: 'https://www.page.example/favicon.ico',
      imageUrl: 'https://www.page.example/loaf.jpg',
      excerpt: 'Flour and water',
      contentHash: sha256('Flour and water'),
      fetchError: null,
      blocked: false,
    });

    await runJob(bookmarkId, wholePage);

    assert.deepEqual(await readContent(bookmarkId), storedContent);
  });

  test('a blocked page: what the bookmark says itself', async () => {
    const blockedPages = [
      fetchedPage('<html><head><title>Just a moment...</title></head></html>'),
      fetchedPage('<title>Forbidden for you</title>', { status: 403 }),
    ];

    for (const blockedPage of blockedPages) {
      const { bookmarkId, url } = await createFiledBookmark(`Secret pie ${blockedPage.status}`);

      await runJob(bookmarkId, blockedPage);

      const { blocked, title, excerpt, contentHash, httpStatus } = (await readContent(bookmarkId))!;

      const fallbackText = `Secret pie ${blockedPage.status} ${url} Bookmarks bar / Recipes`;

      assert.deepEqual(
        { blocked, title, excerpt, contentHash, httpStatus },
        { blocked: true, title: null, excerpt: fallbackText, contentHash: sha256(fallbackText), httpStatus: blockedPage.status },
      );
    }
  });

  test('a site that does not exist is recorded, and not tried again', async () => {
    const { bookmarkId, url } = await createFiledBookmark('Gone');

    await runJob(bookmarkId, failedFetch('dns'));

    const { fetchError, excerpt, httpStatus, blocked } = (await readContent(bookmarkId))!;

    assert.deepEqual(
      { fetchError, excerpt, httpStatus, blocked },
      {
        fetchError: 'The site’s name can’t be found.',
        excerpt: `Gone ${url} Bookmarks bar / Recipes`,
        httpStatus: null,
        blocked: false,
      },
    );

    await runJob(bookmarkId, fetchedPage('<title>Not found</title>', { status: 404 }));

    assert.equal((await readContent(bookmarkId))?.fetchError, 'The site answered with an error (404).');
    assert.equal((await readContent(bookmarkId))?.title, null);
  });

  test('a problem that may pass is recorded and tried again, until the last attempt', async () => {
    const bookmarkId = await createBookmark(db);

    const passingProblems = [failedFetch('timeout'), failedFetch('connection'), fetchedPage('', { status: 503 })];

    for (const passingProblem of passingProblems) {
      await assert.rejects(runJob(bookmarkId, passingProblem), /Page of/);

      assert.notEqual((await readContent(bookmarkId))?.fetchError, null);
    }

    await runJob(bookmarkId, passingProblems[0]!, { isLast: true });

    await runJob(bookmarkId, fetchedPage('Back again'));

    const { fetchError, excerpt } = (await readContent(bookmarkId))!;

    assert.deepEqual({ fetchError, excerpt }, { fetchError: null, excerpt: 'Back again' });
  });

  test('content from the source is neither fetched nor replaced', async () => {
    const bookmarkId = await createBookmark(db);

    await db`
      insert into page_content (bookmark_id, origin, excerpt, content_hash)
      values (${bookmarkId}, 'source', 'A post', ${sha256('A post')})`;

    const contentBefore = await readContent(bookmarkId);

    assert.deepEqual(await runJob(bookmarkId, fetchedPage('Something else')), []);
    assert.deepEqual(await readContent(bookmarkId), contentBefore);
  });

  test('content from the source that arrives during the fetch stays', async () => {
    const bookmarkId = await createBookmark(db);

    const contentService = createContentService({
      drainScheduler,
      db,
      clock,
      notifier: createNotifier(),
      httpFetcher: {
        fetch: async () => {
          await db`insert into page_content (bookmark_id, origin, title) values (${bookmarkId}, 'source', 'A post')`;

          return fetchedPage('<title>A page</title>');
        },
      },
    });

    await contentService.fetchContent(bookmarkId);

    const { origin, title } = (await readContent(bookmarkId))!;

    assert.deepEqual({ origin, title }, { origin: 'source', title: 'A post' });
  });

  test('a failure does not replace a page that was read, but a newer page does', async () => {
    const bookmarkId = await createBookmark(db);

    await runJob(bookmarkId, fetchedPage('First'));

    for (const failure of [fetchedPage('', { status: 403 }), fetchedPage('<title>Just a moment...</title>'), failedFetch('dns')]) {
      await runJob(bookmarkId, failure);

      assert.equal((await readContent(bookmarkId))?.excerpt, 'First');
    }

    await runJob(bookmarkId, fetchedPage('Second'));

    assert.equal((await readContent(bookmarkId))?.excerpt, 'Second');
  });

  test('a bookmark that is gone is no problem, before or during the fetch', async () => {
    const bookmarkId = await createBookmark(db);

    const contentService = createContentService({
      drainScheduler,
      db,
      clock,
      notifier: createNotifier(),
      httpFetcher: {
        fetch: async () => {
          await db`delete from bookmarks where id = ${bookmarkId}`;

          return fetchedPage('Too late');
        },
      },
    });

    for (let round = 0; round < 2; round++) {
      assert.deepEqual(await contentService.fetchContent(bookmarkId), { problemToRetry: null });
    }

    assert.equal(await readContent(bookmarkId), undefined);
  });

  test('other kinds of files', async () => {
    const readAs = async (contentType: string, body: string) => {
      const bookmarkId = await createBookmark(db);

      await runJob(bookmarkId, fetchedPage(body, { headers: { 'content-type': contentType } }));

      const { excerpt, imageUrl, fetchError, blocked } = (await readContent(bookmarkId))!;

      return { excerpt, imageUrl, fetchError, blocked };
    };

    const nothingRead = { excerpt: null, imageUrl: null, fetchError: null, blocked: false };

    assert.deepEqual(await readAs('application/pdf', '%PDF-1.7 junk'), nothingRead);
    assert.deepEqual(await readAs('image/png', 'junk'), { ...nothingRead, imageUrl: 'https://page.example/' });
    assert.deepEqual(await readAs('text/plain; charset=utf-8', '<b> is\n bold'), { ...nothingRead, excerpt: '<b> is bold' });
  });
});

describe('scheduling', () => {
  test('new bookmarks are fetched, from a browser or from the app, and known ones are not', async () => {
    const simDevice = createSimDevice(testApp, await createDevice(db));

    enqueuedJobs.length = 0;

    await simDevice.sendEvents(simDevice.created({ nodeId: '10', url: 'https://event.example/' }));

    await simDevice.sendSnapshot([
      simDevice.node({ nodeId: '10', url: 'https://event.example/' }),
      simDevice.node({ nodeId: '11', url: 'https://snapshot.example/' }),
    ]);

    await app.inject({
      method: 'POST',
      url: '/v1/bookmarks',
      cookies: { [SESSION_COOKIE]: await createSession(db) },
      payload: { url: 'https://typed.example/' },
    });

    const newRows = await db<{ id: string }[]>`
      select id from bookmarks
      where url in ('https://event.example/', 'https://snapshot.example/', 'https://typed.example/')
      order by array_position(array['https://event.example/', 'https://snapshot.example/', 'https://typed.example/'], url)`;

    assert.deepEqual(
      enqueuedJobs,
      newRows.map(({ id }) => ({ queueName: 'content.fetch', data: { bookmarkId: id } })),
    );
  });

  test('pages of one site are fetched a while apart', async () => {
    const { jobQueue, enqueuedJobs: scheduledJobs } = createFakeJobQueue();

    await createFetchScheduler({ clock, jobQueue }).scheduleFetches(db, [
      { id: 'a', url: 'https://busy.example/1' },
      { id: 'b', url: 'https://other.example/' },
      { id: 'c', url: 'https://busy.example/2' },
      { id: 'd', url: 'https://busy.example/3' },
    ]);

    assert.deepEqual(
      scheduledJobs.map(({ startAfter }) => startAfter && startAfter.getTime() - clock.now().getTime()),
      [undefined, undefined, 2_000, 4_000],
    );
  });

  test('the backfill takes the bookmarks without content only', async () => {
    const { jobQueue, enqueuedJobs: scheduledJobs } = createFakeJobQueue();

    await db`delete from bookmarks`;

    const [fetchedId, missingId] = [await createBookmark(db), await createBookmark(db)];

    await runJob(fetchedId, fetchedPage('Text'));

    assert.equal(await backfillContent({ db, clock, jobQueue }), 1);
    assert.deepEqual(scheduledJobs, [{ queueName: 'content.fetch', data: { bookmarkId: missingId } }]);
  });

  test('through the real queue: the job runs once the bookmark is there, and its content is found', async () => {
    const jobQueue = createJobQueue('fav-worker', {
      config: { DATABASE_URL: databaseUrl },
      logger: createMemoryLogger().logger,
      pollingIntervalSeconds: 0.5,
    });

    try {
      const contentService = createContentService({
        drainScheduler,
        db,
        clock,
        notifier: createNotifier(),
        httpFetcher: createFakeFetcher(fetchedPage('Only in the text: marzipan')).httpFetcher,
      });

      await jobQueue.work({ 'content.fetch': fetchContentJob(contentService) });

      const fetchScheduler = createFetchScheduler({ clock, jobQueue });

      await assert.rejects(
        db.begin(async (transaction) => {
          await fetchScheduler.scheduleFetches(transaction, [{ id: PAGE_URL, url: PAGE_URL }]);

          throw new Error('Undone');
        }),
        /Undone/,
      );

      assert.equal((await db`select 1 from pgboss.job where name = 'content.fetch'`).length, 0);

      await db.begin(async (transaction) => {
        const bookmarkId = await createBookmark(transaction, { url: PAGE_URL });

        await fetchScheduler.scheduleFetches(transaction, [{ id: bookmarkId, url: PAGE_URL }]);
      });

      const webCookies = { [SESSION_COOKIE]: await createSession(db) };

      await waitUntil(async () => {
        const response = await app.inject({ url: '/v1/bookmarks?q=marzipan', cookies: webCookies });

        assert.equal(response.json<{ items: unknown[] }>().items.length, 1);
      });
    } finally {
      await jobQueue.stop();
    }
  });
});

test('a page that was read, or could not be, is ready for tagging', async () => {
  for (const fetchResult of [fetchedPage('<title>A page</title>'), failedFetch('dns')]) {
    enqueuedDrains.length = 0;

    await runJob(await createBookmark(db), fetchResult);

    assert.deepEqual(enqueuedDrains.map(({ queueName }) => queueName), ['tagging.drain']);
  }
});
