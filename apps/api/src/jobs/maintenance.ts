import type { DbPool } from '../db/client.ts';
import { lockBookmarkWrites } from '../db/locks.ts';
import type { Clock } from '../lib/clock.ts';
import type { BookmarksService } from '../modules/bookmarks/service.ts';

// The daily housekeeping (TD §3 "jobs"). In batches, each a transaction of its
// own, so that nobody waits long for a lock. What one run misses, the next finds.

const DAY_MS = 24 * 60 * 60 * 1000;

const TRASH_DAYS = 30;

const EVENT_DAYS = 30;

const OP_DAYS = 30;

const LINK_CHECK_DAYS = 90;

const ABANDONED_SNAPSHOT_DAYS = 1;

const BATCH_SIZE = 5_000;

const daysBefore = (clock: Clock, days: number) => new Date(clock.now().getTime() - days * DAY_MS);

/** `trash.purge`: deletes for good what has been in the trash long enough. */
export const purgeTrashJob =
  ({ clock, bookmarksService }: { clock: Clock; bookmarksService: Pick<BookmarksService, 'purgeTrashedBefore'> }) =>
  async () => {
    await bookmarksService.purgeTrashedBefore(daysBefore(clock, TRASH_DAYS));
  };

/** `maintenance.prune`: deletes rows that only had a use for a while. */
export const pruneJob =
  ({ db, clock, batchSize = BATCH_SIZE }: { db: DbPool; clock: Clock; batchSize?: number }) =>
  async () => {
    const eventsBefore = daysBefore(clock, EVENT_DAYS);

    await repeatUntilEmpty(
      () => db`
        delete from sync_events
        where (device_id, event_id) in (
          select device_id, event_id from sync_events where received_at < ${eventsBefore} limit ${batchSize}
        )`,
    );

    const opsBefore = daysBefore(clock, OP_DAYS);

    // Those that a browser still has to do have no `acked_at`.
    await repeatUntilEmpty(
      () => db`
        delete from sync_ops
        where id in (select id from sync_ops where acked_at < ${opsBefore} limit ${batchSize})`,
    );

    const checksBefore = daysBefore(clock, LINK_CHECK_DAYS);

    await repeatUntilEmpty(
      () => db`
        delete from link_checks
        where id in (select id from link_checks where checked_at < ${checksBefore} limit ${batchSize})`,
    );

    await deleteAbandonedSnapshots(db, daysBefore(clock, ABANDONED_SNAPSHOT_DAYS));

    await db`delete from ws_tickets where expires_at <= ${clock.now()}`;
  };

/**
 * Each as a whole, and never while its last part arrives, which takes the same
 * lock. With some of its rows gone, those bookmarks would look deleted in the
 * browser, and go to the trash.
 */
async function deleteAbandonedSnapshots(db: DbPool, lastPartBefore: Date) {
  const abandonedSnapshots = await db<{ deviceId: string; snapshotId: string }[]>`
    select device_id, snapshot_id
    from sync_snapshot_nodes
    group by device_id, snapshot_id
    having max(received_at) < ${lastPartBefore}`;

  for (const { deviceId, snapshotId } of abandonedSnapshots) {
    await db.begin(async (transaction) => {
      await lockBookmarkWrites(transaction);

      await transaction`
        delete from sync_snapshot_nodes
        where device_id = ${deviceId} and snapshot_id = ${snapshotId}
          and not exists (
            select 1 from sync_snapshot_nodes
            where device_id = ${deviceId} and snapshot_id = ${snapshotId} and received_at >= ${lastPartBefore}
          )`;
    });
  }
}

async function repeatUntilEmpty(deleteBatch: () => PromiseLike<{ count: number }>) {
  while ((await deleteBatch()).count > 0) {
    // Until nothing is left.
  }
}
