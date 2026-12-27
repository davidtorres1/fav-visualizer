import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { CleanupPage, type BookmarkDetail, type BookmarkPage, type CleanupReason, type FlaggedReason } from '@fav/shared';
import { Value } from 'typebox/value';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createFakeFetcher, fetchedPage } from '../../../test/helpers/fakes.ts';
import { createBookmark, createDevice, createPlacement, createSession } from '../../../test/helpers/seed.ts';
import { createSimDevice } from '../../../test/helpers/sim-device.ts';
import { newId } from '../../lib/ids.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';
import { createLinkcheckService } from '../linkcheck/service.ts';
import { createNotifier } from '../realtime/notifier.ts';

const testApp = await buildTestApp();

const { app, db, clock } = testApp;

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

const HOUR_MS = 60 * 60 * 1000;

const hoursAgo = (hours: number) => new Date(clock.now().getTime() - hours * HOUR_MS);

/** A bookmark whose link fails in this way. */
async function createFlagged(flaggedReason: FlaggedReason, failingSince: Date, { trashedAt = null as Date | null } = {}) {
  const bookmarkId = await createBookmark(db, { trashedAt });

  const lastOutcome = flaggedReason === 'dead' ? 'http_error' : flaggedReason;

  await db`
    insert into link_health (
      bookmark_id, next_check_at, last_checked_at, last_outcome, consecutive_failures, failing_since,
      flagged_at, flagged_reason
    )
    values (
      ${bookmarkId}, ${clock.now()}, ${clock.now()}, ${lastOutcome}, 3, ${failingSince}, ${clock.now()},
      ${flaggedReason}
    )`;

  return bookmarkId;
}

async function markLowValue(bookmarkId: string, markedAt: Date) {
  await db`update bookmarks set low_value_at = ${markedAt} where id = ${bookmarkId}`;

  return bookmarkId;
}

async function listQueue(queryString = ''): Promise<CleanupPage> {
  const listResponse = await app.inject({ url: `/v1/cleanup?${queryString}`, cookies: webCookies });

  assert.equal(listResponse.statusCode, 200, listResponse.body);

  const cleanupPage = listResponse.json<CleanupPage>();

  assert.deepEqual([...Value.Errors(CleanupPage, cleanupPage)], []);

  return cleanupPage;
}

const listQueuedIds = async (queryString?: string) => (await listQueue(queryString)).items.map(({ bookmark }) => bookmark.id);

const send = (action: 'approve' | 'dismiss', ids: string[]) =>
  app.inject({ method: 'POST', url: `/v1/cleanup/${action}`, cookies: webCookies, payload: { ids } });

async function getDetail(bookmarkId: string) {
  return (await app.inject({ url: `/v1/bookmarks/${bookmarkId}`, cookies: webCookies })).json<BookmarkDetail>();
}

beforeEach(async () => {
  await db`delete from bookmarks`;
});

describe('the queue', () => {
  test('has the bookmarks of each reason, the latest first, and counts them', async () => {
    const parkedId = await createFlagged('parked', hoursAgo(4));

    const deadId = await createFlagged('dead', hoursAgo(1));

    const lowValueId = await markLowValue(await createBookmark(db), hoursAgo(3));

    const homepageId = await createFlagged('homepage_redirect', hoursAgo(2));

    const offsiteId = await createFlagged('offsite_redirect', hoursAgo(5));

    // Neither of these.
    await createBookmark(db);
    await createFlagged('dead', hoursAgo(1), { trashedAt: clock.now() });

    const { items, counts, nextCursor } = await listQueue();

    assert.deepEqual(
      items.map(({ bookmark, reason, since, lastOutcome }) => ({ id: bookmark.id, reason, since, lastOutcome })),
      [
        { id: deadId, reason: 'dead', since: hoursAgo(1).toISOString(), lastOutcome: 'http_error' },
        {
          id: homepageId,
          reason: 'homepage_redirect',
          since: hoursAgo(2).toISOString(),
          lastOutcome: 'homepage_redirect',
        },
        { id: lowValueId, reason: 'low_value', since: hoursAgo(3).toISOString(), lastOutcome: undefined },
        { id: parkedId, reason: 'parked', since: hoursAgo(4).toISOString(), lastOutcome: 'parked' },
        { id: offsiteId, reason: 'offsite_redirect', since: hoursAgo(5).toISOString(), lastOutcome: 'offsite_redirect' },
      ],
    );
    assert.deepEqual(counts, { dead: 1, homepage_redirect: 1, low_value: 1, parked: 1, offsite_redirect: 1 });
    assert.equal(nextCursor, null);
  });

  test('filters by reason, with counts that match', async () => {
    const deadIds = [await createFlagged('dead', hoursAgo(1)), await createFlagged('dead', hoursAgo(2))];

    // Has both reasons, and counts for its link.
    deadIds.push(await markLowValue(await createFlagged('dead', hoursAgo(3)), hoursAgo(1)));

    const lowValueId = await markLowValue(await createBookmark(db), hoursAgo(1));

    assert.deepEqual(await listQueuedIds('reason=dead'), deadIds);
    assert.deepEqual(await listQueuedIds('reason=low_value'), [lowValueId]);

    const { counts } = await listQueue('reason=parked');

    for (const reason of Object.keys(counts) as CleanupReason[]) {
      assert.equal((await listQueue(`reason=${reason}`)).items.length, counts[reason], reason);
    }
  });

  test('comes in pages, also when several have the same date', async () => {
    const allIds = await Promise.all(Array.from({ length: 5 }, () => createFlagged('dead', hoursAgo(1))));

    const pagedIds: string[] = [];

    let cursorQuery: string | null = '';

    while (cursorQuery !== null) {
      const { items, nextCursor }: CleanupPage = await listQueue(`limit=2${cursorQuery}`);

      pagedIds.push(...items.map(({ bookmark }) => bookmark.id));

      cursorQuery = nextCursor && `&cursor=${nextCursor}`;
    }

    assert.deepEqual(pagedIds, allIds.toSorted().toReversed());

    const badResponse = await app.inject({ url: '/v1/cleanup?cursor=nonsense', cookies: webCookies });

    assert.equal(badResponse.statusCode, 400);
  });
});

test('a flagged bookmark says so in lists and in its details, until it is dismissed', async () => {
  const deadId = await createFlagged('dead', hoursAgo(1));

  const parkedId = await createFlagged('parked', hoursAgo(1));

  const readDeadList = async () =>
    (await app.inject({ url: '/v1/bookmarks?flag=dead', cookies: webCookies }))
      .json<BookmarkPage>()
      .items.map(({ id, health }) => ({ id, health }));

  const health = { flaggedReason: 'dead', since: hoursAgo(1).toISOString() };

  assert.deepEqual(await readDeadList(), [{ id: deadId, health }]);

  const bookmarkDetail = await getDetail(deadId);

  assert.deepEqual(bookmarkDetail.health, health);
  assert.deepEqual(bookmarkDetail.linkHealth, {
    lastOutcome: 'http_error',
    lastCheckedAt: clock.now().toISOString(),
    consecutiveFailures: 3,
    nextCheckAt: clock.now().toISOString(),
  });

  await send('dismiss', [deadId, parkedId]);

  assert.deepEqual(await readDeadList(), []);
  assert.equal('health' in (await getDetail(deadId)), false);
  assert.equal((await getDetail(deadId)).linkHealth?.consecutiveFailures, 3);
  assert.equal('linkHealth' in (await getDetail(await createBookmark(db))), false);
});

describe('approving', () => {
  test('moves them to the trash and removes them from the browsers', async () => {
    const seededDevice = await createDevice(db);

    const deadId = await createFlagged('dead', hoursAgo(1));

    const lowValueId = await markLowValue(await createBookmark(db), hoursAgo(1));

    // Works again since the user opened the page.
    const healthyId = await createBookmark(db);

    await createPlacement(db, { bookmarkId: deadId, sourceId: seededDevice.sourceId, externalId: '10' });

    const approveResponse = await send('approve', [deadId, lowValueId, healthyId, newId()]);

    assert.deepEqual(approveResponse.json(), { trashed: 2 });

    const trashedRows = await db`
      select id, trash_reason from bookmarks where status = 'trashed' order by array_position(${[deadId, lowValueId]}::uuid[], id)`;

    assert.deepEqual([...trashedRows], [
      { id: deadId, trashReason: 'cleanup' },
      { id: lowValueId, trashReason: 'cleanup' },
    ]);

    const { ops } = await createSimDevice(testApp, seededDevice).pullOps();

    assert.deepEqual(ops.map((op) => ({ ...op, id: undefined })), [
      { id: undefined, type: 'remove', bookmarkId: deadId, nodeId: '10' },
    ]);
    assert.deepEqual(await listQueuedIds(), []);
  });
});

describe('dismissing', () => {
  test('takes them off the queue, and clears a low-value mark', async () => {
    const deadId = await createFlagged('dead', hoursAgo(1));

    const lowValueId = await markLowValue(await createBookmark(db), hoursAgo(1));

    const bothId = await markLowValue(await createFlagged('parked', hoursAgo(1)), hoursAgo(1));

    const keptId = await createFlagged('dead', hoursAgo(1));

    const dismissResponse = await send('dismiss', [deadId, lowValueId, bothId, newId()]);

    assert.deepEqual(dismissResponse.json(), { dismissed: 3 });
    assert.deepEqual(await listQueuedIds(), [keptId]);
    assert.equal((await getDetail(lowValueId)).lowValue, false);
    assert.equal((await getDetail(bothId)).lowValue, false);
  });

  test('they come back when their link fails in another way', async () => {
    const bookmarkId = await createFlagged('dead', hoursAgo(1));

    await send('dismiss', [bookmarkId]);

    const checkAgain = (finalUrl: string, status: number) =>
      createLinkcheckService({
        db,
        clock,
        notifier: createNotifier(),
        httpFetcher: createFakeFetcher(fetchedPage('', { finalUrl, status })).httpFetcher,
      }).checkBookmark(bookmarkId);

    await checkAgain('https://example.com/', 500);

    assert.deepEqual(await listQueuedIds(), []);

    await checkAgain('https://example.com/', 200);

    assert.deepEqual(await listQueuedIds('reason=homepage_redirect'), [bookmarkId]);
  });
});

test('they all need a session, and ids to work on', async () => {
  assert.equal((await app.inject('/v1/cleanup')).statusCode, 401);

  for (const action of ['approve', 'dismiss'] as const) {
    assert.equal((await send(action, [])).statusCode, 400);

    const loggedOutResponse = await app.inject({
      method: 'POST',
      url: `/v1/cleanup/${action}`,
      payload: { ids: [newId()] },
    });

    assert.equal(loggedOutResponse.statusCode, 401);
  }
});
