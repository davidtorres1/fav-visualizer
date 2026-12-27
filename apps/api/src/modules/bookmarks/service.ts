import {
  registrableDomain,
  type BookmarkDetail,
  type BookmarkListQuery,
  type BookmarkPage,
  type BookmarkSummary,
  type FolderTrees,
} from '@fav/shared';
import type { Db, DbPool } from '../../db/client.ts';
import { AppError } from '../../lib/app-error.ts';
import { cleanText } from '../../lib/clean-text.ts';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import { decodeCursor, encodeCursor, type BookmarkSort } from './cursor.ts';
import { readFolderTrees } from './folders.ts';
import { bookmarksRepo, type BookmarkStateRow, type TrashReason } from './repo.ts';
import { bookmarkSearchRepo, type BookmarkListRow } from './search-repo.ts';

/** More would only make the search slower: each word has to match. */
const MAX_SEARCH_WORDS = 10;

const DEFAULT_PAGE_SIZE = 50;

export type BookmarksService = ReturnType<typeof createBookmarksService>;

export interface IncomingBookmark {
  normalizedUrl: string;
  url: string;
  title: string;
  /** When its source says it was saved. */
  addedAt: Date;
}

/**
 * The merged bookmarks (TD §3 "bookmarks"). Methods that take a transaction
 * are for other modules' writes; the caller holds `lockBookmarkWrites`.
 */
export function createBookmarksService({ db, clock }: { db: DbPool; clock: Clock }) {
  return {
    async list(listQuery: BookmarkListQuery): Promise<BookmarkPage> {
      const searchWords = splitWords(listQuery.q ?? '');

      // Only signs, such as `&`: nothing to look for, so nothing is found.
      if (searchWords.length === 0 && listQuery.q?.trim()) {
        return { items: [], nextCursor: null };
      }

      const sort = chooseSort(listQuery.sort, { hasWords: searchWords.length > 0 });

      const { bookmarkRows, nextCursor } = await bookmarkSearchRepo(db).search(
        {
          searchWords,
          status: listQuery.status ?? 'active',
          domain: listQuery.domain && cleanText(listQuery.domain),
          sourceId: listQuery.sourceId,
          folderPath: listQuery.folder?.map(cleanText),
          tagIds: listQuery.tag,
          flag: listQuery.flag,
        },
        {
          sort,
          after: listQuery.cursor === undefined ? null : decodeCursor(listQuery.cursor, sort),
          limit: listQuery.limit ?? DEFAULT_PAGE_SIZE,
        },
      );

      return { items: bookmarkRows.map(toSummary), nextCursor: nextCursor && encodeCursor(nextCursor) };
    },

    async getDetail(bookmarkId: string): Promise<BookmarkDetail> {
      const repo = bookmarksRepo(db);

      const [detailRow, placementRows] = await Promise.all([
        repo.findDetail(bookmarkId),
        repo.listBrowserPlacements(bookmarkId),
      ]);

      if (!detailRow) {
        throw new AppError('NOT_FOUND', 404, 'This bookmark doesn’t exist.');
      }

      const { taggingStatus, taggingError, taggedAt } = detailRow;

      return {
        ...toSummary({ ...detailRow, sourceIds: [...new Set(placementRows.map(({ sourceId }) => sourceId))] }),
        placements: placementRows.map(({ externalId, ...placementRow }) => ({
          ...placementRow,
          kind: 'browser',
          nodeId: externalId,
        })),
        tagging: {
          status: taggingStatus,
          ...(taggingError === null ? {} : { error: taggingError }),
          ...(taggedAt === null ? {} : { taggedAt: taggedAt.toISOString() }),
        },
      };
    },

    async listFolders(): Promise<FolderTrees> {
      return readFolderTrees(db);
    },

    /** The bookmarks that exist for these URLs, by normalized URL. */
    async findStatesByUrl(transaction: Db, normalizedUrls: string[]): Promise<Map<string, BookmarkStateRow>> {
      const bookmarkStates = await bookmarksRepo(transaction).findStatesByUrl(normalizedUrls);

      return new Map(bookmarkStates.map((bookmarkState) => [bookmarkState.normalizedUrl, bookmarkState]));
    },

    /** Adds bookmarks for URLs seen for the first time. Returns their ids by normalized URL. */
    async createFromSource(transaction: Db, incomingBookmarks: IncomingBookmark[]): Promise<Map<string, string>> {
      const currentTime = clock.now();

      const newBookmarks = incomingBookmarks.map(({ normalizedUrl, url, title, addedAt }) => ({
        id: newId(),
        normalizedUrl,
        url,
        title,
        // normalizeUrl accepted the URL, so it has a host.
        domain: registrableDomain(url)!,
        // The date the user saved it, unless the browser's clock runs ahead.
        createdAt: addedAt < currentTime ? addedAt : currentTime,
        updatedAt: currentTime,
      }));

      await bookmarksRepo(transaction).insertMany(newBookmarks);

      return new Map(newBookmarks.map((newBookmark) => [newBookmark.normalizedUrl, newBookmark.id]));
    },

    async setTitleFromSource(transaction: Db, bookmarkId: string, title: string, editedAt: Date) {
      const currentTime = clock.now();

      // A browser clock that runs ahead must not win over every later edit.
      const cappedEditedAt = editedAt < currentTime ? editedAt : currentTime;

      await bookmarksRepo(transaction).setTitle(bookmarkId, title, cappedEditedAt, currentTime);
    },

    async trash(transaction: Db, bookmarkIds: string[], trashReason: TrashReason): Promise<string[]> {
      return bookmarksRepo(transaction).trash(bookmarkIds, trashReason, clock.now());
    },

    /** For a title nobody edited before, when the time of this edit isn't known either. */
    async setUndatedTitleFromSource(transaction: Db, bookmarkId: string, title: string) {
      await bookmarksRepo(transaction).setTitle(bookmarkId, title, null, clock.now());
    },

    async restoreFromSource(transaction: Db, bookmarkIds: string[]) {
      await bookmarksRepo(transaction).restore(bookmarkIds, clock.now());
    },
  };
}

/** Letters and digits only: the signs between them aren't part of what's compared. */
function splitWords(searchText: string): string[] {
  const allWords = searchText.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

  return [...new Set(allWords)].slice(0, MAX_SEARCH_WORDS);
}

function chooseSort(wantedSort: BookmarkSort | undefined, { hasWords }: { hasWords: boolean }): BookmarkSort {
  if (hasWords) {
    return wantedSort ?? 'relevance';
  }

  // Without words, everything is equally relevant.
  return wantedSort === undefined || wantedSort === 'relevance' ? 'created' : wantedSort;
}

function toSummary({ id, url, title, domain, status, lowValueAt, createdAt, sourceIds }: BookmarkListRow): BookmarkSummary {
  return {
    id,
    url,
    title,
    domain,
    // Filled in from M6 on.
    tags: [],
    status,
    lowValue: lowValueAt !== null,
    sourceIds,
    createdAt: createdAt.toISOString(),
  };
}
