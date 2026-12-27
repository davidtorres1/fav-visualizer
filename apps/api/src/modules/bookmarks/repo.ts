import type { Db } from '../../db/client.ts';
import { chunkList } from '../../lib/chunk-list.ts';

export type TrashReason = 'user' | 'cleanup' | 'source_removed';

export type BookmarkStateRow = { id: string; normalizedUrl: string } & (
  | { status: 'active'; trashedAt: null; trashReason: null }
  | { status: 'trashed'; trashedAt: Date; trashReason: TrashReason }
);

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

    async trash(bookmarkIds: string[], trashReason: TrashReason, currentTime: Date): Promise<string[]> {
      const trashedRows = await db<{ id: string }[]>`
        update bookmarks
        set status = 'trashed', trashed_at = ${currentTime}, trash_reason = ${trashReason}, updated_at = ${currentTime}
        where id = any(${bookmarkIds}::uuid[]) and status = 'active'
        returning id`;

      return trashedRows.map((trashedRow) => trashedRow.id);
    },

    async restore(bookmarkIds: string[], currentTime: Date) {
      await db`
        update bookmarks
        set status = 'active', trashed_at = null, trash_reason = null, updated_at = ${currentTime}
        where id = any(${bookmarkIds}::uuid[]) and status = 'trashed'`;
    },
  };
}
