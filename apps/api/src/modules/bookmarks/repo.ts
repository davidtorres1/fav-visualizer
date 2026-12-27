import type { BookmarkTag, FlaggedReason, SourceKind } from '@fav/shared';
import type { Db } from '../../db/client.ts';
import { chunkList } from '../../lib/chunk-list.ts';

export type TrashReason = 'user' | 'cleanup' | 'source_removed';

export type BookmarkStateRow = { id: string; normalizedUrl: string } & (
  | { status: 'active'; trashedAt: null; trashReason: null }
  | { status: 'trashed'; trashedAt: Date; trashReason: TrashReason }
);

export interface BookmarkDetailRow {
  id: string;
  url: string;
  title: string;
  domain: string;
  status: 'active' | 'trashed';
  lowValueAt: Date | null;
  createdAt: Date;
  tags: BookmarkTag[];
  taggingStatus: 'pending' | 'done' | 'failed';
  taggingError: string | null;
  taggedAt: Date | null;
  faviconUrl: string | null;
  imageUrl: string | null;
  description: string | null;
  /** Null until its page was fetched, or its source sent the content. */
  fetchedAt: Date | null;
  excerpt: string | null;
  blocked: boolean | null;
  fetchError: string | null;
  /** Null unless its link is flagged, and the user didn't dismiss that. */
  flaggedReason: FlaggedReason | null;
  failingSince: Date | null;
  /** Null until the first check. */
  lastCheckedAt: Date | null;
  lastOutcome: string | null;
  consecutiveFailures: number | null;
  nextCheckAt: Date | null;
}

/** The tags of the bookmark with this id, by name. */
export const tagsOfBookmark = (db: Db, bookmarkId: ReturnType<Db>) => db`
  (
    select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'source', bt.source) order by t.name), '[]')
    from bookmark_tags bt
    join tags t on t.id = bt.tag_id
    where bt.bookmark_id = ${bookmarkId}
  )`;

export interface BookmarkPlacementRow {
  sourceId: string;
  sourceName: string;
  externalId: string;
  folderPath: string[];
  url: string;
  title: string;
}

export interface NewBookmark {
  id: string;
  normalizedUrl: string;
  url: string;
  title: string;
  domain: string;
  createdAt: Date;
  updatedAt: Date;
}

export function bookmarksRepo(db: Db) {
  return {
    async findStatesByUrl(normalizedUrls: string[]): Promise<BookmarkStateRow[]> {
      // By hash, which is what bookmarks_url_uq indexes.
      return db<BookmarkStateRow[]>`
        select id, normalized_url, status, trashed_at, trash_reason
        from bookmarks
        where md5(normalized_url) in (select md5(wanted_url) from unnest(${normalizedUrls}::text[]) as wanted_url)`;
    },

    async findDetail(bookmarkId: string): Promise<BookmarkDetailRow | null> {
      const [detailRow] = await db<BookmarkDetailRow[]>`
        select b.id, b.url, b.title, b.domain, b.status, b.low_value_at, b.created_at,
               ${tagsOfBookmark(db, db`b.id`)} as tags,
               b.tagging_status, b.tagging_error, b.tagged_at,
               c.favicon_url, c.image_url, c.description, c.fetched_at, c.excerpt, c.blocked, c.fetch_error,
               case when h.dismissed_at is null then h.flagged_reason end as flagged_reason, h.failing_since,
               h.last_checked_at, h.last_outcome, h.consecutive_failures, h.next_check_at
        from bookmarks b
        left join page_content c on c.bookmark_id = b.id
        left join link_health h on h.bookmark_id = b.id
        where b.id = ${bookmarkId}`;

      return detailRow ?? null;
    },

    async listBrowserPlacements(bookmarkId: string): Promise<BookmarkPlacementRow[]> {
      return db<BookmarkPlacementRow[]>`
        select p.source_id, s.name as source_name, p.external_id, p.folder_path, p.url, p.title
        from placements p
        join sources s on s.id = p.source_id
        where p.bookmark_id = ${bookmarkId} and s.kind = 'browser'
        order by s.name, s.id, p.folder_path, p.external_id`;
    },

    async insertMany(newBookmarks: NewBookmark[]) {
      for (const bookmarkChunk of chunkList(newBookmarks, 2_000)) {
        await db`
          insert into bookmarks
            ${db(bookmarkChunk, 'id', 'normalizedUrl', 'url', 'title', 'domain', 'createdAt', 'updatedAt')}`;
      }
    },

    async setTitle(bookmarkId: string, title: string, editedAt: Date | null, currentTime: Date) {
      await db`
        update bookmarks set title = ${title}, title_updated_at = ${editedAt}, updated_at = ${currentTime}
        where id = ${bookmarkId}`;
    },

    /** Null takes the mark away. Returns the ids of those that changed. */
    async setLowValue(bookmarkIds: string[], lowValueAt: Date | null, currentTime: Date): Promise<string[]> {
      const changedRows = await db<{ id: string }[]>`
        update bookmarks set low_value_at = ${lowValueAt}, updated_at = ${currentTime}
        where id = any(${bookmarkIds}::uuid[]) and low_value_at is distinct from ${lowValueAt}::timestamptz
        returning id`;

      return changedRows.map(({ id }) => id);
    },

    async setUndatedTitles(titleEdits: { bookmarkId: string; title: string }[], currentTime: Date) {
      // Each one is indexed again with the text of its page. All in one statement could take too long.
      for (const editChunk of chunkList(titleEdits, 500)) {
        await db`
          update bookmarks set title = edited.title, title_updated_at = null, updated_at = ${currentTime}
          from unnest(
            ${editChunk.map(({ bookmarkId }) => bookmarkId)}::uuid[],
            ${editChunk.map(({ title }) => title)}::text[]
          ) as edited (bookmark_id, title)
          where bookmarks.id = edited.bookmark_id`;
      }
    },

    async trash(bookmarkIds: string[], trashReason: TrashReason, currentTime: Date): Promise<string[]> {
      const trashedRows = await db<{ id: string }[]>`
        update bookmarks
        set status = 'trashed', trashed_at = ${currentTime}, trash_reason = ${trashReason}, updated_at = ${currentTime}
        where id = any(${bookmarkIds}::uuid[]) and status = 'active'
        returning id`;

      return trashedRows.map((trashedRow) => trashedRow.id);
    },

    async restore(bookmarkIds: string[], currentTime: Date): Promise<string[]> {
      const restoredRows = await db<{ id: string }[]>`
        update bookmarks
        set status = 'active', trashed_at = null, trash_reason = null, updated_at = ${currentTime}
        where id = any(${bookmarkIds}::uuid[]) and status = 'trashed'
        returning id`;

      return restoredRows.map((restoredRow) => restoredRow.id);
    },

    /**
     * Deletes bookmarks in the trash for good. Copies in sources of the kinds the
     * app can't remove from stay as tombstones, so that they don't come back.
     */
    async purgeTrash(
      readOnlyKinds: SourceKind[],
      { trashedBefore, limit }: { trashedBefore: Date; limit: number } | { trashedBefore: null; limit: null },
    ): Promise<number> {
      const purgedBookmarks = await db<{ id: string }[]>`
        select id from bookmarks
        where status = 'trashed' ${trashedBefore === null ? db`` : db`and trashed_at < ${trashedBefore}`}
        limit ${limit}
        for update`;

      const purgedIds = purgedBookmarks.map(({ id }) => id);

      await db`
        update placements p
        set bookmark_id = null
        from bookmarks b, sources s
        where b.id = p.bookmark_id and s.id = p.source_id
          and b.id = any(${purgedIds}::uuid[]) and s.kind = any(${readOnlyKinds}::text[])`;

      await db`delete from bookmarks where id = any(${purgedIds}::uuid[])`;

      return purgedIds.length;
    },
  };
}
