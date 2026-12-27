import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createFakeJobQueue } from '../../test/helpers/fakes.ts';
import { createBookmark, createDevice, createPlacement, createSession } from '../../test/helpers/seed.ts';
import { createTestDb } from '../../test/helpers/test-db.ts';
import { lockBookmarkWrites } from '../db/locks.ts';
import { createFakeClock } from '../lib/clock.ts';
import { newId } from '../lib/ids.ts';
import { hashSecret, newSecret } from '../lib/secrets.ts';
import { createBookmarksService } from '../modules/bookmarks/service.ts';
import { createFetchScheduler } from '../modules/content/fetch-scheduler.ts';
import { createCheckScheduler } from '../modules/linkcheck/check-scheduler.ts';
import { createNotifier } from '../modules/realtime/notifier.ts';
import { sourceDefinitions } from '../modules/sources/registry.ts';
import { createOpsService } from '../modules/sync/ops-service.ts';
import { createTagsService } from '../modules/tags/service.ts';
import { pruneJob, purgeTrashJob } from './maintenance.ts';

const { db } = await createTestDb();

const clock = createFakeClock(new Date('2026-06-01T00:00:00Z'));

const serviceDeps = { db, clock, notifier: createNotifier(), jobQueue: createFakeJobQueue().jobQueue };

const bookmarksService = createBookmarksService({
  ...serviceDeps,
  opsService: createOpsService(serviceDeps),
  tagsService: createTagsService(serviceDeps),
  fetchScheduler: createFetchScheduler(serviceDeps),
  checkScheduler: createCheckScheduler(serviceDeps),
});

const daysAgo = (days: number) => new Date(clock.now().getTime() - days * 24 * 60 * 60 * 1000);

const purgeTrash = purgeTrashJob({ clock, bookmarksService });

// Smaller than what the test has, so that it takes several.
const prune = pruneJob({ db, clock, batchSize: 2 });

/** With everything that hangs on a bookmark. */
async function createFullBookmark(sourceId: string, trashedAt: Date | null) {
  const bookmarkId = await createBookmark(db, { trashedAt });

  await createPlacement(db, { bookmarkId, sourceId });

  await db`
    insert into page_content (bookmark_id, origin, excerpt, content_hash)
    values (${bookmarkId}, 'fetch', 'Text', ${createHash('sha256').update('Text').digest()})`;

  await db`insert into link_health (bookmark_id, next_check_at) values (${bookmarkId}, now())`;

  await db`
    insert into link_checks (bookmark_id, checked_at, outcome, duration_ms)
    values (${bookmarkId}, ${daysAgo(1)}, 'ok', 5)`;

  return bookmarkId;
}

async function countRowsOf(bookmarkId: string) {
  const [rowCounts] = await db`
    select (select count(*)::int from bookmarks where id = ${bookmarkId}) as bookmarks,
           (select count(*)::int from placements where bookmark_id = ${bookmarkId}) as placements,
           (select count(*)::int from page_content where bookmark_id = ${bookmarkId}) as contents,
           (select count(*)::int from link_health where bookmark_id = ${bookmarkId}) as health,
           (select count(*)::int from link_checks where bookmark_id = ${bookmarkId}) as checks`;

  return Object.values<unknown>(rowCounts!);
}

test('purges what has been in the trash for 30 days, with all that belongs to it', async () => {
  const { sourceId } = await createDevice(db);

  const expiredId = await createFullBookmark(sourceId, daysAgo(31));

  const recentId = await createFullBookmark(sourceId, daysAgo(29));

  const activeId = await createFullBookmark(sourceId, null);

  await purgeTrash();

  assert.deepEqual(await countRowsOf(expiredId), [0, 0, 0, 0, 0]);
  assert.deepEqual(await countRowsOf(recentId), [1, 1, 1, 1, 1]);
  assert.deepEqual(await countRowsOf(activeId), [1, 1, 1, 1, 1]);
});

test('a copy in a source that the app cannot change stays as a tombstone', async (testContext) => {
  const { sourceId } = await createDevice(db);

  const expiredId = await createBookmark(db, { trashedAt: daysAgo(31) });

  const placementId = await createPlacement(db, { bookmarkId: expiredId, sourceId });

  // The only kind there is so far, for this test without writes.
  const { writes: originalWrites } = sourceDefinitions.browser;

  testContext.after(() => {
    sourceDefinitions.browser.writes = originalWrites;
  });

  sourceDefinitions.browser.writes = { create: false, remove: false, updateTitle: false };

  await purgeTrash();

  assert.deepEqual([...(await db`select id, bookmark_id from placements where id = ${placementId}`)], [
    { id: placementId, bookmarkId: null },
  ]);
  assert.equal((await db`select 1 from bookmarks where id = ${expiredId}`).length, 0);
});

test('purges more than one batch', async () => {
  await db`
    insert into bookmarks (id, normalized_url, url, title, domain, status, trashed_at, trash_reason)
    select uuidv7(), 'https://example.com/old/' || n, 'https://example.com/old/' || n, 'Old', 'example.com',
           'trashed', ${daysAgo(40)}, 'user'
    from generate_series(1, 1200) as n`;

  await purgeTrash();

  assert.equal((await db`select 1 from bookmarks where trashed_at < ${daysAgo(30)}`).length, 0);
});

test('an old snapshot is deleted as a whole, and not while its last part arrives', async () => {
  const { deviceId } = await createDevice(db);

  const snapshotId = newId();

  await db`
    insert into sync_snapshot_nodes (
      device_id, snapshot_id, part, node_id, parent_node_id, url, title, folder_path, date_added, received_at
    )
    select ${deviceId}, ${snapshotId}, 1, n, '1', 'https://a.example/' || n, 'A', '{}', now(), ${daysAgo(2)}
    from generate_series(1, 9) as n`;

  let pruning: Promise<void> | undefined;

  const stagedCounts = await db.begin(async (transaction) => {
    await lockBookmarkWrites(transaction);

    pruning = prune();

    const countStaged = async () =>
      (await transaction`select 1 from sync_snapshot_nodes where snapshot_id = ${snapshotId}`).length;

    const countBefore = await countStaged();

    await delay(150);

    return `${countBefore}, then ${await countStaged()}`;
  });

  await pruning;

  assert.equal(stagedCounts, '9, then 9');
  assert.equal((await db`select 1 from sync_snapshot_nodes where snapshot_id = ${snapshotId}`).length, 0);
});

test('prunes old events, acked ops, link checks, abandoned snapshots and expired tickets', async () => {
  const { deviceId } = await createDevice(db);

  const bookmarkId = await createBookmark(db);

  for (const days of [31, 31, 31, 29]) {
    await db`insert into sync_events (device_id, event_id, received_at) values (${deviceId}, ${newId()}, ${daysAgo(days)})`;

    await db`
      insert into sync_ops (device_id, type, bookmark_id, payload, status, created_at, acked_at)
      values (${deviceId}, 'remove', ${bookmarkId}, '{}', 'applied', ${daysAgo(days)}, ${daysAgo(days)})`;
  }

  // A browser that was off for months still has to do it.
  await db`
    insert into sync_ops (device_id, type, bookmark_id, payload, created_at)
    values (${deviceId}, 'remove', ${bookmarkId}, '{}', ${daysAgo(200)})`;

  await db`delete from link_checks`;

  for (const days of [91, 91, 91, 89]) {
    await db`
      insert into link_checks (bookmark_id, checked_at, outcome, duration_ms)
      values (${bookmarkId}, ${daysAgo(days)}, 'ok', 5)`;
  }

  const [abandonedId, slowId] = [newId(), newId()];

  const snapshotParts: [snapshotId: string, part: number, days: number][] = [
    [abandonedId, 1, 3],
    [abandonedId, 2, 2],
    [abandonedId, 3, 2],
    [slowId, 1, 2],
    [slowId, 2, 0.5],
  ];

  for (const [snapshotId, part, days] of snapshotParts) {
    await db`
      insert into sync_snapshot_nodes (
        device_id, snapshot_id, part, node_id, parent_node_id, url, title, folder_path, date_added, received_at
      )
      values (
        ${deviceId}, ${snapshotId}, ${part}, ${String(part)}, '1', 'https://a.example/', 'A', '{}', now(), ${daysAgo(days)}
      )`;
  }

  const sessionHash = hashSecret(await createSession(db));

  for (const expiresAt of [daysAgo(1), daysAgo(-1)]) {
    await db`
      insert into ws_tickets (ticket_hash, session_hash, expires_at)
      values (${hashSecret(newSecret())}, ${sessionHash}, ${expiresAt})`;
  }

  await prune();

  assert.deepEqual([...(await db`select received_at from sync_events`)], [{ receivedAt: daysAgo(29) }]);
  assert.deepEqual(
    [...(await db`select status, created_at from sync_ops order by created_at`)],
    [
      { status: 'pending', createdAt: daysAgo(200) },
      { status: 'applied', createdAt: daysAgo(29) },
    ],
  );
  assert.deepEqual([...(await db`select checked_at from link_checks`)], [{ checkedAt: daysAgo(89) }]);
  assert.deepEqual(
    [...(await db`select snapshot_id, part from sync_snapshot_nodes order by part`)],
    [
      { snapshotId: slowId, part: 1 },
      { snapshotId: slowId, part: 2 },
    ],
  );
  assert.deepEqual([...(await db`select expires_at from ws_tickets`)], [{ expiresAt: daysAgo(-1) }]);
});
