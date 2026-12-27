import {
  normalizeUrl,
  registrableDomain,
  type BookmarkDetail,
  type BookmarkListQuery,
  type BookmarkPage,
  type BookmarkSummary,
  type CreateBookmarkRequest,
  type FolderTrees,
  type UpdateBookmarkRequest,
} from '@fav/shared';
import type { Db, DbPool } from '../../db/client.ts';
import { withTxRetry } from '../../db/errors.ts';
import { lockBookmarkWrites } from '../../db/locks.ts';
import { AppError } from '../../lib/app-error.ts';
import { cleanText } from '../../lib/clean-text.ts';
import type { Clock } from '../../lib/clock.ts';
import { encodeCursor } from '../../lib/cursor.ts';
import { newId } from '../../lib/ids.ts';
import type { FetchScheduler } from '../content/fetch-scheduler.ts';
import type { CheckScheduler } from '../linkcheck/check-scheduler.ts';
import type { Notifier } from '../realtime/notifier.ts';
import { readOnlyKinds } from '../sources/registry.ts';
import type { OpsService } from '../sync/ops-service.ts';
import { decodeBookmarkCursor, type BookmarkSort } from './cursor.ts';
import { readFolderTrees } from './folders.ts';
import { bookmarksRepo, type BookmarkStateRow, type TrashReason } from './repo.ts';
import { bookmarkSearchRepo, type BookmarkListRow } from './search-repo.ts';

/** More would only make the search slower: each word has to match. */
const MAX_SEARCH_WORDS = 10;

const DEFAULT_PAGE_SIZE = 50;

const PURGE_BATCH_SIZE = 500;

const MAX_TITLE_LENGTH = 1_000;

/** Encoding makes some addresses longer than what was typed. */
const MAX_URL_LENGTH = 4_096;

export interface BookmarksServiceDeps {
  db: DbPool;
  clock: Clock;
  notifier: Notifier;
  fetchScheduler: FetchScheduler;
  checkScheduler: Pick<CheckScheduler, 'planFirstChecks'>;
  opsService: Pick<OpsService, 'enqueueCreateOps' | 'enqueueRemoveOps' | 'enqueueRestoreOps' | 'enqueueUpdateOps'>;
}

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
export function createBookmarksService({
  db,
  clock,
  notifier,
  opsService,
  fetchScheduler,
  checkScheduler,
}: BookmarksServiceDeps) {
  /** Runs `write` with the writes of browsers waiting. */
  function writeAlone<WriteResult>(write: (transaction: Db) => Promise<WriteResult>): Promise<WriteResult> {
    return withTxRetry(async () => {
      const writeResult = await db.begin(async (transaction) => {
        await lockBookmarkWrites(transaction);

        // In an object, because `begin` would unwrap an array.
        return { result: await write(transaction) };
      });

      return writeResult.result as WriteResult;
    });
  }

  async function announceChanges(transaction: Db, bookmarkIds: string[]) {
    if (bookmarkIds.length > 0) {
      await notifier.notify(transaction, { type: 'bookmarks_changed', ids: bookmarkIds });
    }
  }

  /** Moves bookmarks to the trash and removes them from every browser. Returns how many weren't there yet. */
  async function trashInApp(transaction: Db, bookmarkIds: string[], trashReason: TrashReason): Promise<number> {
    const trashedIds = await bookmarksRepo(transaction).trash(bookmarkIds, trashReason, clock.now());

    await opsService.enqueueRemoveOps(transaction, trashedIds);

    await announceChanges(transaction, trashedIds);

    return trashedIds.length;
  }

  const trashForUser = (bookmarkIds: string[]) =>
    writeAlone((transaction) => trashInApp(transaction, bookmarkIds, 'user'));

  function purgeTrash(purgedPart: Parameters<ReturnType<typeof bookmarksRepo>['purgeTrash']>[1]): Promise<number> {
    return writeAlone(async (transaction) => {
      const deletedCount = await bookmarksRepo(transaction).purgeTrash(readOnlyKinds(), purgedPart);

      if (deletedCount > 0) {
        await notifier.notify(transaction, { type: 'bookmarks_changed', ids: [] });
      }

      return deletedCount;
    });
  }

  /** Adds bookmarks for URLs seen for the first time. Returns their ids by normalized URL. */
  async function createFromSource(transaction: Db, incomingBookmarks: IncomingBookmark[]): Promise<Map<string, string>> {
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

    await fetchScheduler.scheduleFetches(transaction, newBookmarks);

    await checkScheduler.planFirstChecks(
      transaction,
      newBookmarks.map(({ id }) => id),
    );

    return new Map(newBookmarks.map((newBookmark) => [newBookmark.normalizedUrl, newBookmark.id]));
  }

  async function getDetail(bookmarkId: string): Promise<BookmarkDetail> {
    const repo = bookmarksRepo(db);

    const [detailRow, placementRows] = await Promise.all([
      repo.findDetail(bookmarkId),
      repo.listBrowserPlacements(bookmarkId),
    ]);

    if (!detailRow) {
      throw bookmarkNotFound();
    }

    const { lastOutcome, lastCheckedAt, consecutiveFailures, nextCheckAt } = detailRow;

    const { taggingStatus, taggingError, taggedAt, fetchedAt, excerpt, blocked, fetchError } = detailRow;

    return {
      ...toSummary({ ...detailRow, sourceIds: [...new Set(placementRows.map(({ sourceId }) => sourceId))] }),
      placements: placementRows.map(({ externalId, ...placementRow }) => ({
        ...placementRow,
        kind: 'browser',
        nodeId: externalId,
      })),
      ...(fetchedAt === null
        ? {}
        : {
            content: {
              fetchedAt: fetchedAt.toISOString(),
              ...(excerpt === null ? {} : { excerpt }),
              blocked: blocked === true,
              ...(fetchError === null ? {} : { fetchError }),
            },
          }),
      ...(lastCheckedAt === null
        ? {}
        : {
            linkHealth: {
              lastOutcome: lastOutcome!,
              lastCheckedAt: lastCheckedAt.toISOString(),
              consecutiveFailures: consecutiveFailures!,
              nextCheckAt: nextCheckAt!.toISOString(),
            },
          }),
      tagging: {
        status: taggingStatus,
        ...(taggingError === null ? {} : { error: taggingError }),
        ...(taggedAt === null ? {} : { taggedAt: taggedAt.toISOString() }),
      },
    };
  }

  return {
    getDetail,

    createFromSource,

    writeAlone,

    /** Adds a bookmark, and puts it in the fav-visualizer folder of every browser. */
    async createOne({ url: typedUrl, title: typedTitle }: CreateBookmarkRequest): Promise<BookmarkDetail> {
      const { normalizedUrl, url } = parseTypedUrl(typedUrl);

      const title = typedTitle === undefined ? url.slice(0, MAX_TITLE_LENGTH) : cleanText(typedTitle).trim();

      const newBookmarkId = await writeAlone(async (transaction) => {
        const [existingBookmark] = await bookmarksRepo(transaction).findStatesByUrl([normalizedUrl]);

        if (existingBookmark) {
          throw new AppError('BOOKMARK_EXISTS', 409, 'You already have a bookmark with this URL.', {
            existingId: existingBookmark.id,
            status: existingBookmark.status,
          });
        }

        const newBookmarkIds = await createFromSource(transaction, [
          { normalizedUrl, url, title, addedAt: clock.now() },
        ]);

        const bookmarkId = newBookmarkIds.get(normalizedUrl)!;

        await opsService.enqueueCreateOps(transaction, { id: bookmarkId, url, title });

        await announceChanges(transaction, [bookmarkId]);

        return bookmarkId;
      });

      return getDetail(newBookmarkId);
    },

    /** A new title also goes to every browser. The low-value mark is only for this app. */
    async edit(bookmarkId: string, { title: typedTitle, lowValue }: UpdateBookmarkRequest): Promise<BookmarkDetail> {
      await writeAlone(async (transaction) => {
        const repo = bookmarksRepo(transaction);

        const detailRow = await repo.findDetail(bookmarkId);

        if (!detailRow) {
          throw bookmarkNotFound();
        }

        const currentTime = clock.now();

        const newTitle = typedTitle === undefined ? detailRow.title : cleanText(typedTitle).trim();

        const isTitleNew = newTitle !== detailRow.title;

        const isMarkNew = lowValue !== undefined && lowValue !== (detailRow.lowValueAt !== null);

        if (isTitleNew) {
          await repo.setTitle(bookmarkId, newTitle, currentTime, currentTime);
        }

        // The copies of a trashed one are on their way out.
        if (isTitleNew && detailRow.status === 'active') {
          await opsService.enqueueUpdateOps(transaction, [{ bookmarkId, title: newTitle }]);
        }

        if (isMarkNew) {
          await repo.setLowValue([bookmarkId], lowValue ? currentTime : null, currentTime);
        }

        if (isTitleNew || isMarkNew) {
          await announceChanges(transaction, [bookmarkId]);
        }
      });

      return getDetail(bookmarkId);
    },

    /** Deleting one that is in the trash already changes nothing. */
    async deleteOne(bookmarkId: string): Promise<void> {
      if ((await trashForUser([bookmarkId])) === 0 && !(await bookmarksRepo(db).findDetail(bookmarkId))) {
        throw bookmarkNotFound();
      }
    },

    async deleteMany(bookmarkIds: string[]): Promise<number> {
      return trashForUser(bookmarkIds);
    },

    /** Takes a bookmark out of the trash and puts it back in the browsers. Does nothing to an active one. */
    async restoreOne(bookmarkId: string): Promise<BookmarkDetail> {
      await writeAlone(async (transaction) => {
        const repo = bookmarksRepo(transaction);

        const [restoredId] = await repo.restore([bookmarkId], clock.now());

        if (restoredId !== undefined) {
          await opsService.enqueueRestoreOps(transaction, (await repo.findDetail(restoredId))!);

          await announceChanges(transaction, [restoredId]);
        }
      });

      return getDetail(bookmarkId);
    },

    /** The browsers still get the `remove` ops that are waiting. */
    async emptyTrash(): Promise<number> {
      return purgeTrash({ trashedBefore: null, limit: null });
    },

    /** In several transactions, so that syncs don't wait long. */
    async purgeTrashedBefore(trashedBefore: Date) {
      while ((await purgeTrash({ trashedBefore, limit: PURGE_BATCH_SIZE })) > 0) {
        // Until nothing is left.
      }
    },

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
          after: listQuery.cursor === undefined ? null : decodeBookmarkCursor(listQuery.cursor, sort),
          limit: listQuery.limit ?? DEFAULT_PAGE_SIZE,
        },
      );

      return { items: bookmarkRows.map(toSummary), nextCursor: nextCursor && encodeCursor(nextCursor) };
    },

    /** Those of the bookmarks that exist, by id. */
    async readSummaries(bookmarkIds: string[]): Promise<Map<string, BookmarkSummary>> {
      const bookmarkRows = await bookmarkSearchRepo(db).listByIds(bookmarkIds);

      return new Map(bookmarkRows.map((bookmarkRow) => [bookmarkRow.id, toSummary(bookmarkRow)]));
    },

    /** Deletes what the user approved in the cleanup queue. */
    async trashFromCleanup(transaction: Db, bookmarkIds: string[]): Promise<number> {
      return trashInApp(transaction, bookmarkIds, 'cleanup');
    },

    /** Takes the user's mark away. Announces all of them, marked or not. */
    async clearLowValue(transaction: Db, bookmarkIds: string[]) {
      await bookmarksRepo(transaction).setLowValue(bookmarkIds, null, clock.now());

      await announceChanges(transaction, bookmarkIds);
    },

    async listFolders(): Promise<FolderTrees> {
      return readFolderTrees(db);
    },

    /** False once it was deleted for good. */
    async exists(transaction: Db, bookmarkId: string): Promise<boolean> {
      return (await bookmarksRepo(transaction).findDetail(bookmarkId)) !== null;
    },

    /** The bookmarks that exist for these URLs, by normalized URL. */
    async findStatesByUrl(transaction: Db, normalizedUrls: string[]): Promise<Map<string, BookmarkStateRow>> {
      const bookmarkStates = await bookmarksRepo(transaction).findStatesByUrl(normalizedUrls);

      return new Map(bookmarkStates.map((bookmarkState) => [bookmarkState.normalizedUrl, bookmarkState]));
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

    /** For titles nobody edited before, when the time of these edits isn't known either. */
    async setUndatedTitlesFromSource(transaction: Db, titleEdits: { bookmarkId: string; title: string }[]) {
      await bookmarksRepo(transaction).setUndatedTitles(titleEdits, clock.now());
    },

    async restoreFromSource(transaction: Db, bookmarkIds: string[]) {
      await bookmarksRepo(transaction).restore(bookmarkIds, clock.now());
    },
  };
}

function parseTypedUrl(typedUrl: string): { normalizedUrl: string; url: string } {
  const normalizedResult = normalizeUrl(typedUrl);

  // As a browser would store it: that's what the copies will have.
  const url = URL.parse(typedUrl.trim())?.href;

  if (!normalizedResult.ok || url === undefined || url.length > MAX_URL_LENGTH) {
    throw new AppError('INVALID_URL', 422, 'This isn’t a web address. It should start with http:// or https://.');
  }

  return { normalizedUrl: normalizedResult.key, url };
}

function bookmarkNotFound() {
  return new AppError('NOT_FOUND', 404, 'This bookmark doesn’t exist.');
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

function toSummary(bookmarkRow: BookmarkListRow): BookmarkSummary {
  const { id, url, title, domain, faviconUrl, imageUrl, description, status, lowValueAt, createdAt, sourceIds } =
    bookmarkRow;

  const { flaggedReason, failingSince } = bookmarkRow;

  return {
    id,
    url,
    title,
    domain,
    ...(faviconUrl === null ? {} : { faviconUrl }),
    ...(imageUrl === null ? {} : { imageUrl }),
    ...(description === null ? {} : { description }),
    // Filled in from M6 on.
    tags: [],
    status,
    lowValue: lowValueAt !== null,
    ...(flaggedReason === null
      ? {}
      : { health: { flaggedReason, since: failingSince!.toISOString() } }),
    sourceIds,
    createdAt: createdAt.toISOString(),
  };
}
