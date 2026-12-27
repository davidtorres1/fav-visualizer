import type { Db } from '../../db/client.ts';

export type TrashReason = 'user' | 'cleanup' | 'source_removed';

export type BookmarkStateRow = { id: string; title: string; titleUpdatedAt: Date | null } & (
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
  const stateColumns = db`id, title, title_updated_at, status, trashed_at, trash_reason`;

  return {
    async findStateByUrl(normalizedUrl: string): Promise<BookmarkStateRow | null> {
      // By hash, which is what bookmarks_url_uq indexes.
      const [bookmarkState] = await db<BookmarkStateRow[]>`
        select ${stateColumns} from bookmarks where md5(normalized_url) = md5(${normalizedUrl})`;

      return bookmarkState ?? null;
    },

    async insert(newBookmark: NewBookmark) {
      await db`
        insert into bookmarks
          ${db(newBookmark, 'id', 'normalizedUrl', 'url', 'title', 'domain', 'createdAt', 'updatedAt')}`;
    },

    async setTitle(bookmarkId: string, title: string, editedAt: Date, currentTime: Date) {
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

    async restore(bookmarkId: string, currentTime: Date) {
      await db`
        update bookmarks
        set status = 'active', trashed_at = null, trash_reason = null, updated_at = ${currentTime}
        where id = ${bookmarkId} and status = 'trashed'`;
    },
  };
}
