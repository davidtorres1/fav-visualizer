import type { Db } from '../../db/client.ts';
import type { LinkOutcome } from './classify.ts';
import { HEALTHY_LINK, type LinkState } from './flag-rule.ts';

export interface LinkToCheck {
  id: string;
  url: string;
  normalizedUrl: string;
}

export interface LinkCheck {
  checkedAt: Date;
  outcome: LinkOutcome;
  httpStatus: number | null;
  finalUrl: string;
  durationMs: number;
}

export function linkcheckRepo(db: Db) {
  return {
    /** Plans the first check of each at a random moment of the next week, which spreads the later ones too. */
    async insertNew(bookmarkIds: string[], currentTime: Date) {
      await db`
        insert into link_health (bookmark_id, next_check_at)
        select new_id, ${currentTime}::timestamptz + random() * interval '7 days'
        from unnest(${bookmarkIds}::uuid[]) as new_id`;
    },

    /** The longest due first. They aren't due again until `retryAt`, by when they should have been checked. */
    async takeDue(currentTime: Date, retryAt: Date, limit: number): Promise<LinkToCheck[]> {
      return db<LinkToCheck[]>`
        update link_health h
        set next_check_at = ${retryAt}
        from (
          select due.bookmark_id, b.url, b.normalized_url
          from link_health due
          join bookmarks b on b.id = due.bookmark_id
          where due.next_check_at <= ${currentTime} and b.status = 'active'
          order by due.next_check_at
          limit ${limit}
          for update of due skip locked
        ) as taken
        where h.bookmark_id = taken.bookmark_id
        returning h.bookmark_id as id, taken.url, taken.normalized_url`;
    },

    async listActive(bookmarkIds: string[]): Promise<LinkToCheck[]> {
      return db<LinkToCheck[]>`
        select id, url, normalized_url from bookmarks
        where id = any(${bookmarkIds}::uuid[]) and status = 'active'`;
    },

    /** Null when the bookmark is gone. Other checks of the link wait until the transaction ends. */
    async lockState(bookmarkId: string): Promise<LinkState | null> {
      // First, as when it's deleted: in the other order, each could wait for the other.
      const [lockedBookmark] = await db`select id from bookmarks where id = ${bookmarkId} for key share`;

      if (!lockedBookmark) {
        return null;
      }

      const [linkState] = await db<LinkState[]>`
        select consecutive_failures, failing_since, flagged_at, flagged_reason, dismissed_at
        from link_health
        where bookmark_id = ${bookmarkId}
        for update`;

      return linkState ?? HEALTHY_LINK;
    },

    /** For a bookmark that `lockState` found. */
    async saveCheck(
      bookmarkId: string,
      { checkedAt, outcome, httpStatus, finalUrl, durationMs }: LinkCheck,
      { consecutiveFailures, failingSince, flaggedAt, flaggedReason, dismissedAt }: LinkState,
      nextCheckAt: Date,
    ) {
      await db`
        insert into link_health (
          bookmark_id, next_check_at, last_checked_at, last_outcome, consecutive_failures, failing_since,
          flagged_at, flagged_reason, dismissed_at
        )
        values (
          ${bookmarkId}, ${nextCheckAt}, ${checkedAt}, ${outcome}, ${consecutiveFailures}, ${failingSince},
          ${flaggedAt}, ${flaggedReason}, ${dismissedAt}
        )
        on conflict (bookmark_id) do update set
          next_check_at = excluded.next_check_at,
          last_checked_at = excluded.last_checked_at,
          last_outcome = excluded.last_outcome,
          consecutive_failures = excluded.consecutive_failures,
          failing_since = excluded.failing_since,
          flagged_at = excluded.flagged_at,
          flagged_reason = excluded.flagged_reason,
          dismissed_at = excluded.dismissed_at`;

      await db`
        insert into link_checks (bookmark_id, checked_at, outcome, http_status, final_url, duration_ms)
        values (${bookmarkId}, ${checkedAt}, ${outcome}, ${httpStatus}, ${finalUrl}, ${durationMs})`;
    },
  };
}
