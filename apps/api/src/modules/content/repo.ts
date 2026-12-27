import type { Db } from '../../db/client.ts';

export interface ContentTarget {
  url: string;
  title: string;
  /** Null for content that isn't there yet. */
  origin: 'fetch' | 'source' | null;
  /** Where a browser has it, if any does. */
  folderPath: string[] | null;
}

export interface FetchedContent {
  fetchedAt: Date;
  httpStatus: number | null;
  finalUrl: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  faviconUrl: string | null;
  imageUrl: string | null;
  excerpt: string | null;
  contentHash: Buffer | null;
  fetchError: string | null;
  blocked: boolean;
}

export interface ContentFromSource {
  savedAt: Date;
  siteName: string;
  imageUrl: string | null;
  excerpt: string | null;
  contentHash: Buffer | null;
}

export function contentRepo(db: Db) {
  return {
    async findTarget(bookmarkId: string): Promise<ContentTarget | null> {
      const [contentTarget] = await db<ContentTarget[]>`
        select b.url, b.title, c.origin,
          (
            select p.folder_path from placements p
            where p.bookmark_id = b.id and p.folder_path <> '{}'
            order by p.date_added, p.id
            limit 1
          ) as folder_path
        from bookmarks b
        left join page_content c on c.bookmark_id = b.id
        where b.id = ${bookmarkId}`;

      return contentTarget ?? null;
    },

    /**
     * Returns false when the bookmark is gone, has content from its source, or
     * has a good page that this failure would replace.
     */
    async saveFetched(bookmarkId: string, fetchedContent: FetchedContent): Promise<boolean> {
      // First, as when it's deleted: in the other order, each could wait for the other.
      const [lockedBookmark] = await db`select id from bookmarks where id = ${bookmarkId} for no key update`;

      if (!lockedBookmark) {
        return false;
      }

      const {
        fetchedAt, httpStatus, finalUrl, title, description, siteName, faviconUrl, imageUrl, excerpt, contentHash,
        fetchError, blocked,
      } = fetchedContent;

      // A paywalled one still has its title.
      const isPage = fetchError === null && (!blocked || title !== null);

      const savedRows = await db`
        insert into page_content (
          bookmark_id, origin, fetched_at, http_status, final_url, title, description, site_name, favicon_url,
          image_url, excerpt, content_hash, fetch_error, blocked
        )
        values (
          ${bookmarkId}, 'fetch', ${fetchedAt}, ${httpStatus}, ${finalUrl}, ${title}, ${description}, ${siteName},
          ${faviconUrl}, ${imageUrl}, ${excerpt}, ${contentHash}, ${fetchError}, ${blocked}
        )
        on conflict (bookmark_id) do update set
          fetched_at = excluded.fetched_at,
          http_status = excluded.http_status,
          final_url = excluded.final_url,
          title = excluded.title,
          description = excluded.description,
          site_name = excluded.site_name,
          favicon_url = excluded.favicon_url,
          image_url = excluded.image_url,
          excerpt = excluded.excerpt,
          content_hash = excluded.content_hash,
          fetch_error = excluded.fetch_error,
          blocked = excluded.blocked
        where page_content.origin = 'fetch'
          and (${isPage} or page_content.fetch_error is not null or page_content.blocked)`;

      return savedRows.count > 0;
    },

    /** Replaces what was fetched. The caller holds `lockBookmarkWrites`. */
    async saveFromSource(
      bookmarkId: string,
      { savedAt, siteName, imageUrl, excerpt, contentHash }: ContentFromSource,
    ) {
      await db`
        insert into page_content (bookmark_id, origin, fetched_at, site_name, image_url, excerpt, content_hash)
        values (${bookmarkId}, 'source', ${savedAt}, ${siteName}, ${imageUrl}, ${excerpt}, ${contentHash})
        on conflict (bookmark_id) do update set
          origin = excluded.origin,
          fetched_at = excluded.fetched_at,
          http_status = null,
          final_url = null,
          title = null,
          description = null,
          site_name = excluded.site_name,
          favicon_url = null,
          image_url = excluded.image_url,
          excerpt = excluded.excerpt,
          content_hash = excluded.content_hash,
          fetch_error = null,
          blocked = false`;
    },

    async listWithoutContent(): Promise<{ id: string; url: string }[]> {
      return db<{ id: string; url: string }[]>`
        select b.id, b.url
        from bookmarks b
        where not exists (select 1 from page_content c where c.bookmark_id = b.id)
        order by b.created_at desc, b.id`;
    },
  };
}
