import type { CleanupReason } from '@fav/shared';
import type { Db } from '../../db/client.ts';

export interface QueuedRow {
  id: string;
  reason: CleanupReason;
  since: Date;
  lastOutcome: string | null;
  /** `since` with its microseconds, which a `Date` drops. */
  sinceKey: string;
}

export interface QueuePosition {
  since: string;
  id: string;
}

export function cleanupRepo(db: Db) {
  /** Active bookmarks with a link that is flagged and not dismissed, or marked by the user. */
  const cleanupQueue = db`
    select b.id, h.last_outcome,
           case when h.is_flagged then h.flagged_reason else 'low_value' end as reason,
           case when h.is_flagged then h.failing_since else b.low_value_at end as since
    from bookmarks b
    left join lateral (
      select last_outcome, flagged_reason, failing_since,
             flagged_at is not null and dismissed_at is null as is_flagged
      from link_health
      where bookmark_id = b.id
    ) h on true
    where b.status = 'active' and (h.is_flagged or b.low_value_at is not null)`;

  return {
    /** The latest first. */
    async list(reason: CleanupReason | undefined, after: QueuePosition | null, limit: number): Promise<QueuedRow[]> {
      return db<QueuedRow[]>`
        select id, reason, since, last_outcome,
               to_char(since at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as since_key
        from (${cleanupQueue}) as queue
        where true
          ${reason === undefined ? db`` : db`and reason = ${reason}`}
          ${after === null ? db`` : db`and (since, id) < (${after.since}::text::timestamptz, ${after.id}::uuid)`}
        order by since desc, id desc
        limit ${limit}`;
    },

    async countByReason(): Promise<{ reason: CleanupReason; itemCount: number }[]> {
      return db<{ reason: CleanupReason; itemCount: number }[]>`
        select reason, count(*)::int as item_count from (${cleanupQueue}) as queue group by reason`;
    },

    /** Those of the bookmarks that are in the queue. */
    async filterQueued(bookmarkIds: string[]): Promise<string[]> {
      const queuedRows = await db<{ id: string }[]>`
        select id from (${cleanupQueue}) as queue where id = any(${bookmarkIds}::uuid[])`;

      return queuedRows.map(({ id }) => id);
    },

    async dismissFlags(bookmarkIds: string[], currentTime: Date) {
      await db`
        update link_health set dismissed_at = ${currentTime}
        where bookmark_id = any(${bookmarkIds}::uuid[]) and flagged_at is not null and dismissed_at is null`;
    },
  };
}
