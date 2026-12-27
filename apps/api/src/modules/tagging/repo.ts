import type { Db } from '../../db/client.ts';

export interface PendingBookmark {
  id: string;
  title: string;
  url: string;
  folderPath: string[] | null;
  description: string | null;
  excerpt: string | null;
}

export interface TaggingCounts {
  pending: number;
  done: number;
  failed: number;
  /** Of those pending, the ones whose page was fetched. */
  ready: number;
  lastTaggedAt: Date | null;
}

export function taggingRepo(db: Db) {
  return {
    /** The latest first. Only those whose page was fetched, or couldn't be. */
    async listReady(limit: number): Promise<PendingBookmark[]> {
      return db<PendingBookmark[]>`
        select b.id, b.title, b.url, c.description, c.excerpt,
          (
            select p.folder_path from placements p
            where p.bookmark_id = b.id and p.folder_path <> '{}'
            order by p.date_added, p.id
            limit 1
          ) as folder_path
        from bookmarks b
        join page_content c on c.bookmark_id = b.id
        where b.tagging_status = 'pending' and b.status = 'active'
        order by b.created_at desc, b.id
        limit ${limit}`;
    },

    /** Those that still wait, locked. The others were deleted meanwhile. */
    async lockPending(bookmarkIds: string[]): Promise<Set<string>> {
      const pendingRows = await db<{ id: string }[]>`
        select id from bookmarks
        where id = any(${bookmarkIds}::uuid[]) and tagging_status = 'pending'
        order by id
        for no key update`;

      return new Set(pendingRows.map(({ id }) => id));
    },

    async setDone(bookmarkIds: string[], taggedAt: Date) {
      await db`
        update bookmarks
        set tagging_status = 'done', tagging_error = null, tagged_at = ${taggedAt}, updated_at = ${taggedAt}
        where id = any(${bookmarkIds}::uuid[])`;
    },

    async setFailed(bookmarkIds: string[], taggingError: string, currentTime: Date) {
      await db`
        update bookmarks
        set tagging_status = 'failed', tagging_error = ${taggingError}, updated_at = ${currentTime}
        where id = any(${bookmarkIds}::uuid[]) and tagging_status = 'pending'`;
    },

    /** Not those in the trash. Returns the ids of the others. */
    async setPending(bookmarkIds: string[], currentTime: Date): Promise<string[]> {
      const pendingRows = await db<{ id: string }[]>`
        update bookmarks
        set tagging_status = 'pending', tagging_error = null, updated_at = ${currentTime}
        where id = any(${bookmarkIds}::uuid[]) and status = 'active'
        returning id`;

      return pendingRows.map(({ id }) => id);
    },

    async count(): Promise<TaggingCounts> {
      const [taggingCounts] = await db<[TaggingCounts]>`
        select count(*) filter (where b.tagging_status = 'pending')::int as pending,
               count(*) filter (where b.tagging_status = 'done')::int as done,
               count(*) filter (where b.tagging_status = 'failed')::int as failed,
               count(*) filter (
                 where b.tagging_status = 'pending'
                   and exists (select 1 from page_content c where c.bookmark_id = b.id)
               )::int as ready,
               max(b.tagged_at) as last_tagged_at
        from bookmarks b
        where b.status = 'active'`;

      return taggingCounts;
    },
  };
}
