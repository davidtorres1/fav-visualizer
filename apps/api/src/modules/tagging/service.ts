import type { TaggingStatus } from '@fav/shared';
import type { Db, DbPool } from '../../db/client.ts';
import { writeBookmarksAlone } from '../../db/locks.ts';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import type { Notifier } from '../realtime/notifier.ts';
import type { TagsService } from '../tags/service.ts';
import type { DrainScheduler } from './drain-scheduler.ts';
import { LlmOutputError, type LlmClient, type TagChunkRequest, type TagChunkResponse } from './llm-client.ts';
import { processTags } from './process-tags.ts';
import { taggingRepo, type PendingBookmark } from './repo.ts';

/** One request's worth. Each sees the tags that the ones before created. */
const CHUNK_SIZE = 40;

/** Well inside what the model takes at once, with room for the vocabulary. */
const MAX_CHUNK_TOKENS = 100_000;

/** Longer without a result, and it's not running anymore. */
const RUNNING_FOR_MS = 3 * 60 * 1000;

export interface TaggingServiceDeps {
  db: DbPool;
  clock: Clock;
  notifier: Notifier;
  tagsService: Pick<TagsService, 'readVocabulary' | 'readChosenTags' | 'createLlmTags' | 'replaceLlmTags'>;
  drainScheduler: DrainScheduler;
}

export type TaggingService = ReturnType<typeof createTaggingService>;

/** Tags chosen by an LLM (TD §3 "tagging"). */
export function createTaggingService({ db, clock, notifier, tagsService, drainScheduler }: TaggingServiceDeps) {
  async function announceProgress(transaction: Db) {
    const { pending, done } = await taggingRepo(transaction).count();

    await notifier.notify(transaction, { type: 'tagging_progress', pending, done });
  }

  async function saveResults({ results }: TagChunkResponse) {
    await writeBookmarksAlone(db, async (transaction) => {
      const repo = taggingRepo(transaction);

      const pendingIds = await repo.lockPending(results.map(({ bookmarkId }) => bookmarkId));

      // Read again: the user may have changed tags during the request.
      const vocabulary = await tagsService.readVocabulary(transaction);

      const chosenTags = await tagsService.readChosenTags(transaction, [...pendingIds]);

      const existingTags = new Map(
        vocabulary.flatMap(({ id, name, isBlocked }) => (isBlocked ? [] : [[name, id] as const])),
      );

      const aliases = new Map(
        vocabulary.flatMap(({ id, aliases: otherNames, isBlocked }) =>
          isBlocked ? [] : otherNames.map((otherName) => [otherName, id] as const),
        ),
      );

      const blocked = new Set(
        vocabulary.flatMap(({ name, aliases: otherNames, isBlocked }) => (isBlocked ? [name, ...otherNames] : [])),
      );

      const newTags: { id: string; name: string }[] = [];

      const tagLinks: { bookmarkId: string; tagId: string }[] = [];

      for (const { bookmarkId, tags: rawNames } of results) {
        if (!pendingIds.has(bookmarkId)) {
          continue;
        }

        const { linkedTagIds, newTagNames } = processTags(rawNames, {
          existingTags,
          aliases,
          blocked,
          exclusions: chosenTags.get(bookmarkId)!.excludedTagIds,
          userTags: chosenTags.get(bookmarkId)!.userTagIds,
        });

        for (const name of newTagNames) {
          const newTag = { id: newId(), name };

          newTags.push(newTag);

          // The next bookmark may have it too.
          existingTags.set(name, newTag.id);

          linkedTagIds.push(newTag.id);
        }

        tagLinks.push(...linkedTagIds.map((tagId) => ({ bookmarkId, tagId })));
      }

      await tagsService.createLlmTags(transaction, newTags);

      await tagsService.replaceLlmTags(transaction, [...pendingIds], tagLinks);

      await repo.setDone([...pendingIds], clock.now());

      await finishChunk(transaction, [...pendingIds]);
    });
  }

  async function saveFailure(bookmarkIds: string[], taggingError: string) {
    await writeBookmarksAlone(db, async (transaction) => {
      await taggingRepo(transaction).setFailed(bookmarkIds, taggingError, clock.now());

      await finishChunk(transaction, bookmarkIds);
    });
  }

  async function finishChunk(transaction: Db, bookmarkIds: string[]) {
    if (bookmarkIds.length > 0) {
      await notifier.notify(transaction, { type: 'bookmarks_changed', ids: bookmarkIds });
    }

    await announceProgress(transaction);

    if ((await taggingRepo(transaction).listReady(1)).length > 0) {
      await drainScheduler.continueDrain(transaction);
    }
  }

  async function buildRequest(pendingBookmarks: PendingBookmark[]): Promise<TagChunkRequest> {
    const vocabulary = await tagsService.readVocabulary(db);

    const chosenTags = await tagsService.readChosenTags(
      db,
      pendingBookmarks.map(({ id }) => id),
    );

    const usableTags = vocabulary.filter(({ isBlocked }) => !isBlocked).sort((oneTag, other) => other.count - oneTag.count);

    const nameById = new Map(usableTags.map(({ id, name }) => [id, name]));

    return {
      bookmarks: pendingBookmarks.map(({ folderPath, ...pendingBookmark }) => ({
        ...pendingBookmark,
        folderPath: folderPath ?? [],
        rejectedTags: [...chosenTags.get(pendingBookmark.id)!.excludedTagIds].flatMap(
          (tagId) => nameById.get(tagId) ?? [],
        ),
      })),
      tags: usableTags.map(({ name }) => name),
      aliases: usableTags.flatMap(({ name, aliases }) => aliases.map((alias) => ({ alias, tag: name }))),
      blockedNames: vocabulary.flatMap(({ name, aliases, isBlocked }) => (isBlocked ? [name, ...aliases] : [])),
    };
  }

  return {
    /** Tags the next bookmarks that wait for it, and has the rest done after them. */
    async tagNextChunk(llmClient: LlmClient) {
      const pendingBookmarks = fitChunk(await taggingRepo(db).listReady(CHUNK_SIZE));

      if (pendingBookmarks.length === 0) {
        return;
      }

      const chunkRequest = await buildRequest(pendingBookmarks);

      let chunkResponse: TagChunkResponse;

      try {
        chunkResponse = await llmClient.tagChunk(chunkRequest);
      } catch (llmError) {
        // Any other may pass. The bookmarks still wait, for the next attempt.
        if (!(llmError instanceof LlmOutputError)) {
          throw llmError;
        }

        await saveFailure(
          pendingBookmarks.map(({ id }) => id),
          llmError.message,
        );

        return;
      }

      await saveResults(chunkResponse);
    },

    /** Has the LLM choose again. The user's own tags stay, and those the user took off stay away. */
    async retag(bookmarkIds: string[]): Promise<number> {
      return writeBookmarksAlone(db, async (transaction) => {
        const pendingIds = await taggingRepo(transaction).setPending(bookmarkIds, clock.now());

        await tagsService.replaceLlmTags(transaction, pendingIds, []);

        if (pendingIds.length > 0) {
          await drainScheduler.continueDrain(transaction);

          await notifier.notify(transaction, { type: 'bookmarks_changed', ids: pendingIds });

          await announceProgress(transaction);
        }

        return pendingIds.length;
      });
    },

    async readStatus(): Promise<TaggingStatus> {
      const { pending, done, failed, ready, lastTaggedAt } = await taggingRepo(db).count();

      return {
        pending,
        done,
        failed,
        running: ready > 0 && lastTaggedAt !== null && clock.now().getTime() - lastTaggedAt.getTime() < RUNNING_FOR_MS,
        ...(lastTaggedAt === null ? {} : { lastRunAt: lastTaggedAt.toISOString() }),
      };
    },
  };
}

/** Pages in some scripts take many more tokens than others. */
function fitChunk(pendingBookmarks: PendingBookmark[]): PendingBookmark[] {
  let chunkTokens = 0;

  const firstTooMany = pendingBookmarks.findIndex(({ title, url, description, excerpt }) => {
    chunkTokens += estimateTokens([title, url, description, excerpt].join(' '));

    return chunkTokens > MAX_CHUNK_TOKENS;
  });

  return firstTooMany === -1 ? pendingBookmarks : pendingBookmarks.slice(0, Math.max(firstTooMany, 1));
}

/** On the safe side: about 3 letters each, and up to 2 for each sign of other scripts. */
function estimateTokens(text: string): number {
  const otherSigns = text.match(/[\u0250-\uFFFF]/g)?.length ?? 0;

  return (text.length - otherSigns) / 3 + otherSigns * 2;
}
