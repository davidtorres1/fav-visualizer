import type { BookmarkTag, FlaggedReason } from '@fav/shared';
import type { Db } from '../../db/client.ts';
import type { BookmarkCursor, BookmarkSort } from './cursor.ts';
import { tagsOfBookmark } from './repo.ts';

export interface BookmarkFilters {
  /** The words to look for. All of them must match. */
  searchWords: string[];
  status: 'active' | 'trashed';
  domain?: string | undefined;
  sourceId?: string | undefined;
  /** Folder names from the root down. Includes subfolders. */
  folderPath?: string[] | undefined;
  /** Any of them is enough. */
  tagIds?: string[] | undefined;
  flag?: 'dead' | 'low_value' | 'untagged' | undefined;
}

export interface PageRequest {
  sort: BookmarkSort;
  /** Where the previous page ended. Must be for the same sort. */
  after: BookmarkCursor | null;
  limit: number;
}

export interface BookmarkListRow {
  id: string;
  url: string;
  title: string;
  domain: string;
  status: 'active' | 'trashed';
  lowValueAt: Date | null;
  createdAt: Date;
  faviconUrl: string | null;
  imageUrl: string | null;
  description: string | null;
  /** Null unless its link is flagged, and the user didn't dismiss that. */
  flaggedReason: FlaggedReason | null;
  failingSince: Date | null;
  tags: BookmarkTag[];
  sourceIds: string[];
}

export interface FoundBookmarks {
  bookmarkRows: BookmarkListRow[];
  /** Null on the last page. */
  nextCursor: BookmarkCursor | null;
}

/** The query behind the bookmark list (TD §5 "Search"). */
export function bookmarkSearchRepo(db: Db) {
  /** What a list shows besides the columns of the bookmark, which are in `page`. */
  const detailsOfPage = db`
    c.favicon_url, c.image_url, c.description,
    case when h.dismissed_at is null then h.flagged_reason end as flagged_reason, h.failing_since,
    ${tagsOfBookmark(db, db`page.id`)} as tags,
    array(select distinct p.source_id from placements p where p.bookmark_id = page.id order by 1) as source_ids`;

  const joinsOfPage = db`
    left join page_content c on c.bookmark_id = page.id
    left join link_health h on h.bookmark_id = page.id`;

  return {
    async listByIds(bookmarkIds: string[]): Promise<BookmarkListRow[]> {
      return db<BookmarkListRow[]>`
        select page.id, page.url, page.title, page.domain, page.status, page.low_value_at, page.created_at,
               ${detailsOfPage}
        from bookmarks page
        ${joinsOfPage}
        where page.id = any(${bookmarkIds}::uuid[])`;
    },

    async search(filters: BookmarkFilters, { sort, after, limit }: PageRequest): Promise<FoundBookmarks> {
      // Dates as text: a `Date` would drop the microseconds, and with them rows between pages.
      const sortKeys = {
        created: db`to_char(b.created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        title: db`lower(b.title)`,
        relevance: relevanceOf(filters.searchWords),
      } satisfies Record<BookmarkSort, unknown>;

      const orders = {
        created: db`created_at desc, id desc`,
        title: db`sort_key asc, id asc`,
        relevance: db`sort_key desc, id desc`,
      } satisfies Record<BookmarkSort, unknown>;

      // One more than the page, to know whether there's another.
      const foundRows = await db<(BookmarkListRow & { sortKey: string | number })[]>`
        with matching as (
          select b.id, b.url, b.title, b.domain, b.status, b.low_value_at, b.created_at,
                 ${sortKeys[sort]} as sort_key
          from bookmarks b
          where b.status = ${filters.status} ${conditionsOf(filters)}
        ),
        page as (
          select id, url, title, domain, status, low_value_at, created_at, sort_key
          from matching
          ${after ? afterCursor(after) : db``}
          order by ${orders[sort]}
          limit ${limit + 1}
        )
        select page.id, page.url, page.title, page.domain, page.status, page.low_value_at, page.created_at, page.sort_key,
               ${detailsOfPage}
        from page
        ${joinsOfPage}
        order by ${orders[sort]}`;

      const bookmarkRows = foundRows.slice(0, limit);

      const lastRow = bookmarkRows.at(-1);

      return {
        bookmarkRows,
        nextCursor:
          lastRow && foundRows.length > limit
            ? ({ sort, key: lastRow.sortKey, id: lastRow.id } as BookmarkCursor)
            : null,
      };
    },
  };

  function conditionsOf({ searchWords, domain, sourceId, folderPath, tagIds, flag }: BookmarkFilters) {
    // `%>` finds typos and beginnings of words, inside a title of any length.
    const wordConditions = searchWords.map(
      (searchWord) => db`
        and (
          b.search_title %> ${withoutAccents(searchWord)}
          or b.normalized_url %> ${searchWord}
          or b.search @@ plainto_tsquery('simple', ${withoutAccents(searchWord)})
        )`,
    );

    return db`
      ${joinFragments(wordConditions)}
      ${domain === undefined ? db`` : db`and b.domain = ${domain}`}
      ${
        sourceId === undefined && folderPath === undefined
          ? db``
          : db`
            and exists (
              select 1
              from placements p
              where p.bookmark_id = b.id
                ${sourceId === undefined ? db`` : db`and p.source_id = ${sourceId}`}
                ${
                  folderPath === undefined
                    ? db``
                    : db`and p.folder_path[1:${folderPath.length}::int] = ${folderPath}::text[]`
                }
            )`
      }
      ${flag === 'low_value' ? db`and b.low_value_at is not null` : db``}
      ${
        flag === 'dead'
          ? db`
            and exists (
              select 1
              from link_health h
              where h.bookmark_id = b.id and h.flagged_reason = 'dead' and h.dismissed_at is null
            )`
          : db``
      }
      ${
        flag === 'untagged'
          ? db`and not exists (select 1 from bookmark_tags bt where bt.bookmark_id = b.id)`
          : db``
      }
      ${
        tagIds === undefined
          ? db``
          : db`
            and exists (
              select 1 from bookmark_tags bt where bt.bookmark_id = b.id and bt.tag_id = any(${tagIds}::uuid[])
            )`
      }`;
  }

  /**
   * How well the words match, about 0 to 2: mostly how close each is to a word of
   * the title (or, for half as much, of the URL), then exact words and short titles.
   */
  function relevanceOf(searchWords: string[]) {
    const wordScores = searchWords.map(
      (searchWord) => db`
        + greatest(
            word_similarity(${withoutAccents(searchWord)}, b.search_title),
            word_similarity(${searchWord}, b.normalized_url) / 2
          ) / ${searchWords.length}::float8`,
    );

    const searchText = searchWords.join(' ');

    return db`(
      0::float8 ${joinFragments(wordScores)}
      + ts_rank(b.search, plainto_tsquery('simple', ${withoutAccents(searchText)})) / 2
      + similarity(b.search_title, ${withoutAccents(searchText)}) / 4
    )`;
  }

  /** As the `search_title` column has it (migration 0004). */
  function withoutAccents(searchText: string) {
    return db`unaccent(lower(${searchText}::text))`;
  }

  /** postgres.js joins a list of fragments, but takes an empty one for a value. */
  function joinFragments<Fragment>(fragments: Fragment[]) {
    return fragments.length === 0 ? db`` : fragments;
  }

  function afterCursor({ sort, key, id }: BookmarkCursor) {
    switch (sort) {
      case 'created':
        return db`where (created_at, id) < (${key}::text::timestamptz, ${id}::uuid)`;
      case 'title':
        return db`where (sort_key, id) > (${key}, ${id}::uuid)`;
      case 'relevance':
        return db`where (sort_key, id) < (${key}::float8, ${id}::uuid)`;
    }
  }
}
