import { CleanupReason, Uuid, type CleanupPage, type CleanupQuery } from '@fav/shared';
import { Type } from 'typebox';
import type { DbPool } from '../../db/client.ts';
import type { Clock } from '../../lib/clock.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { PreciseTimestamp } from '../../lib/precise-timestamp.ts';
import type { BookmarksService } from '../bookmarks/service.ts';
import { cleanupRepo } from './repo.ts';

const DEFAULT_PAGE_SIZE = 50;

const CleanupCursor = Type.Object({ since: PreciseTimestamp, id: Uuid });

export interface CleanupServiceDeps {
  db: DbPool;
  clock: Clock;
  bookmarksService: Pick<BookmarksService, 'readSummaries' | 'writeAlone' | 'trashFromCleanup' | 'clearLowValue'>;
}

export type CleanupService = ReturnType<typeof createCleanupService>;

/** The bookmarks that may be deleted, for the user to decide (TD §3 "cleanup"). */
export function createCleanupService({ db, clock, bookmarksService }: CleanupServiceDeps) {
  return {
    async list({ reason, cursor, limit = DEFAULT_PAGE_SIZE }: CleanupQuery): Promise<CleanupPage> {
      const repo = cleanupRepo(db);

      const [queuedRows, reasonCounts] = await Promise.all([
        // One more than the page, to know whether there's another.
        repo.list(reason, cursor === undefined ? null : decodeCursor(cursor, CleanupCursor), limit + 1),
        repo.countByReason(),
      ]);

      const pageRows = queuedRows.slice(0, limit);

      const summaryById = await bookmarksService.readSummaries(pageRows.map(({ id }) => id));

      const lastRow = pageRows.at(-1);

      const counts = Object.fromEntries(CleanupReason.enum.map((anyReason) => [anyReason, 0])) as CleanupPage['counts'];

      for (const { reason: countedReason, itemCount } of reasonCounts) {
        counts[countedReason] = itemCount;
      }

      return {
        items: pageRows.flatMap(({ id, reason: itemReason, since, lastOutcome }) => {
          const bookmark = summaryById.get(id);

          // Deleted for good in between.
          return bookmark
            ? [
                {
                  bookmark,
                  reason: itemReason,
                  since: since.toISOString(),
                  ...(lastOutcome === null ? {} : { lastOutcome }),
                },
              ]
            : [];
        }),
        nextCursor:
          lastRow && queuedRows.length > limit ? encodeCursor({ since: lastRow.sinceKey, id: lastRow.id }) : null,
        counts,
      };
    },

    /** Moves them to the trash. One whose link works again meanwhile stays: the reason to delete it is gone. */
    async approve(bookmarkIds: string[]): Promise<number> {
      return bookmarksService.writeAlone(async (transaction) =>
        bookmarksService.trashFromCleanup(transaction, await cleanupRepo(transaction).filterQueued(bookmarkIds)),
      );
    },

    /** Keeps them, until their link fails in another way or the user marks them again. */
    async dismiss(bookmarkIds: string[]): Promise<number> {
      return bookmarksService.writeAlone(async (transaction) => {
        const repo = cleanupRepo(transaction);

        const queuedIds = await repo.filterQueued(bookmarkIds);

        await repo.dismissFlags(queuedIds, clock.now());

        // Those that have both reasons lose both, or they'd stay in the queue.
        await bookmarksService.clearLowValue(transaction, queuedIds);

        return queuedIds.length;
      });
    },
  };
}
