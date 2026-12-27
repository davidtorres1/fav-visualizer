import { MAX_TAGS_PER_BOOKMARK, normalizeTagName, type Tag } from '@fav/shared';
import type { Db, DbPool } from '../../db/client.ts';
import { writeBookmarksAlone } from '../../db/locks.ts';
import { AppError } from '../../lib/app-error.ts';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import type { Notifier } from '../realtime/notifier.ts';
import { tagsRepo, type TagRow } from './repo.ts';

export interface TagsServiceDeps {
  db: DbPool;
  clock: Clock;
  notifier: Notifier;
}

/** What the user decided about the tags of a bookmark, which the LLM has to respect. */
export interface ChosenTags {
  userTagIds: Set<string>;
  excludedTagIds: Set<string>;
}

export type TagsService = ReturnType<typeof createTagsService>;

/** The vocabulary, and the tags the user sets by hand (TD §3 "tags"). All changes wait for each other. */
export function createTagsService({ db, clock, notifier }: TagsServiceDeps) {
  async function requireTag(transaction: Db, tagId: string): Promise<TagRow> {
    const [tagRow] = await tagsRepo(transaction).list(tagId);

    if (!tagRow) {
      throw new AppError('NOT_FOUND', 404, 'This tag doesn’t exist.');
    }

    return tagRow;
  }

  /** One that can be changed. Of a blocked one, only the name is left. */
  async function requireUsableTag(transaction: Db, tagId: string): Promise<TagRow> {
    const tagRow = await requireTag(transaction, tagId);

    if (tagRow.isBlocked) {
      throw tagBlocked(tagRow.name);
    }

    return tagRow;
  }

  /** Any bookmark may have the tag, and lists show it. */
  async function announceVocabularyChange(transaction: Db) {
    await notifier.notify(transaction, { type: 'bookmarks_changed', ids: [] });
  }

  /** The ids of the tags with these names. Creates those that don't exist. */
  async function resolveNames(transaction: Db, typedNames: string[]): Promise<string[]> {
    const wantedNames = [...new Set(typedNames.map(requireTagName))];

    const repo = tagsRepo(transaction);

    const namedTags = await repo.findByNames(wantedNames);

    const blockedTag = namedTags.find(({ isBlocked }) => isBlocked);

    if (blockedTag) {
      throw tagBlocked(blockedTag.wantedName);
    }

    const knownNames = new Set(namedTags.map(({ wantedName }) => wantedName));

    const newTags = wantedNames.filter((wantedName) => !knownNames.has(wantedName)).map((name) => ({ id: newId(), name }));

    // Two names may stand for one tag.
    const tagIds = [...new Set([...namedTags, ...newTags].map(({ id }) => id))];

    if (tagIds.length > MAX_TAGS_PER_BOOKMARK) {
      throw new AppError('TAG_LIMIT_EXCEEDED', 422, `A bookmark can have up to ${MAX_TAGS_PER_BOOKMARK} tags.`);
    }

    await repo.insert(newTags, 'user', clock.now());

    return tagIds;
  }

  return {
    async list(): Promise<Tag[]> {
      return (await tagsRepo(db).list()).map(toTag);
    },

    /** The old name stays as an alias. */
    async rename(tagId: string, typedName: string): Promise<Tag> {
      return writeBookmarksAlone(db, async (transaction) => {
        const repo = tagsRepo(transaction);

        const { name: oldName } = await requireUsableTag(transaction, tagId);

        const newName = requireTagName(typedName);

        const [nameOwner] = await repo.findByNames([newName]);

        if (nameOwner?.isBlocked) {
          throw tagBlocked(newName);
        }

        if (nameOwner && nameOwner.id !== tagId) {
          throw new AppError(
            'TAG_EXISTS',
            409,
            nameOwner.name === newName
              ? `There’s already a tag “${newName}”.`
              : `“${newName}” is another name of the tag “${nameOwner.name}”.`,
            { existingId: nameOwner.id },
          );
        }

        if (newName !== oldName) {
          // Back to an earlier name, maybe.
          await repo.removeAlias(newName);

          await repo.rename(tagId, newName);

          await repo.addAlias(tagId, oldName);

          await announceVocabularyChange(transaction);
        }

        return toTag(await requireTag(transaction, tagId));
      });
    },

    /** Returns the tag that remains, which is found by both names. */
    async merge(sourceTagId: string, targetTagId: string): Promise<Tag> {
      if (sourceTagId.toLowerCase() === targetTagId.toLowerCase()) {
        throw new AppError('INVALID_MERGE', 422, 'A tag can’t be merged into itself.');
      }

      return writeBookmarksAlone(db, async (transaction) => {
        const repo = tagsRepo(transaction);

        const { name: sourceName } = await requireUsableTag(transaction, sourceTagId);

        await requireUsableTag(transaction, targetTagId);

        await repo.merge(sourceTagId, targetTagId);

        await repo.addAlias(targetTagId, sourceName);

        await announceVocabularyChange(transaction);

        return toTag(await requireTag(transaction, targetTagId));
      });
    },

    /** Without `isBlocking`, the tag may come back, also one that was blocked before. */
    async delete(tagId: string, { isBlocking }: { isBlocking: boolean }) {
      await writeBookmarksAlone(db, async (transaction) => {
        const repo = tagsRepo(transaction);

        await requireTag(transaction, tagId);

        await (isBlocking ? repo.block(tagId, clock.now()) : repo.delete(tagId));

        await announceVocabularyChange(transaction);
      });
    },

    /** Those that weren't there become the user's own, and those that go don't come back by themselves. */
    async setForBookmark(bookmarkId: string, typedNames: string[]) {
      await writeBookmarksAlone(db, async (transaction) => {
        const [lockedBookmark] = await transaction`
          select id from bookmarks where id = ${bookmarkId} for no key update`;

        if (!lockedBookmark) {
          throw new AppError('NOT_FOUND', 404, 'This bookmark doesn’t exist.');
        }

        const repo = tagsRepo(transaction);

        const wantedIds = await resolveNames(transaction, typedNames);

        const currentIds = (await repo.listOfBookmark(bookmarkId)).map(({ id }) => id);

        const addedIds = wantedIds.filter((tagId) => !currentIds.includes(tagId));

        const removedIds = currentIds.filter((tagId) => !wantedIds.includes(tagId));

        await repo.unlink(bookmarkId, removedIds);

        await repo.link(bookmarkId, addedIds, clock.now());

        if (addedIds.length + removedIds.length > 0) {
          await notifier.notify(transaction, { type: 'bookmarks_changed', ids: [bookmarkId] });
        }
      });
    },

    /** Every tag, the blocked ones too. */
    async readVocabulary(transaction: Db): Promise<TagRow[]> {
      return tagsRepo(transaction).list();
    },

    /** For each of the bookmarks. */
    async readChosenTags(transaction: Db, bookmarkIds: string[]): Promise<Map<string, ChosenTags>> {
      const chosenTags = new Map<string, ChosenTags>(
        bookmarkIds.map((bookmarkId) => [bookmarkId, { userTagIds: new Set(), excludedTagIds: new Set() }]),
      );

      const repo = tagsRepo(transaction);

      for (const { bookmarkId, tagId } of await repo.listUserTags(bookmarkIds)) {
        chosenTags.get(bookmarkId)?.userTagIds.add(tagId);
      }

      for (const { bookmarkId, tagId } of await repo.listExclusions(bookmarkIds)) {
        chosenTags.get(bookmarkId)?.excludedTagIds.add(tagId);
      }

      return chosenTags;
    },

    async createLlmTags(transaction: Db, newTags: { id: string; name: string }[]) {
      await tagsRepo(transaction).insert(newTags, 'llm', clock.now());
    },

    /** Of all the bookmarks, also those without a new link. */
    async replaceLlmTags(transaction: Db, bookmarkIds: string[], tagLinks: { bookmarkId: string; tagId: string }[]) {
      const repo = tagsRepo(transaction);

      await repo.deleteLlmLinks(bookmarkIds);

      await repo.insertLlmLinks(tagLinks, clock.now());
    },

    /** For a bookmark that is being created. The caller holds `lockBookmarkWrites`. */
    async addToNewBookmark(transaction: Db, bookmarkId: string, typedNames: string[]) {
      await tagsRepo(transaction).link(bookmarkId, await resolveNames(transaction, typedNames), clock.now());
    },
  };
}

function requireTagName(typedName: string): string {
  const tagName = normalizeTagName(typedName);

  if (tagName === null) {
    throw new AppError('VALIDATION_FAILED', 400, 'A tag needs a letter or a digit, and up to 50 characters.');
  }

  return tagName;
}

const tagBlocked = (tagName: string) =>
  new AppError('TAG_BLOCKED', 422, `The tag “${tagName}” is blocked. Allow it on the Tags page to use it again.`);

const toTag = ({ isBlocked, ...tagRow }: TagRow): Tag => ({ ...tagRow, blocked: isBlocked });
