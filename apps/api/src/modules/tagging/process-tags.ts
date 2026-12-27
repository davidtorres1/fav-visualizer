import { MAX_TAGS_PER_BOOKMARK, normalizeTagName } from '@fav/shared';

/** What decides which tags a bookmark gets. Names as `normalizeTagName` gives them. */
export interface TagRules {
  /** The id for each name. */
  existingTags: ReadonlyMap<string, string>;
  /** The id of the tag that each other name stands for. */
  aliases: ReadonlyMap<string, string>;
  /** Names that must not be used, aliases of blocked tags included. */
  blocked: ReadonlySet<string>;
  /** Ids of the tags that the user took off this bookmark. */
  exclusions: ReadonlySet<string>;
  /** Ids of the user's own tags on this bookmark, which stay. */
  userTags: ReadonlySet<string>;
}

export interface ProcessedTags {
  linkedTagIds: string[];
  newTagNames: string[];
}

/** Turns what the LLM answered into the tags to save, besides the user's own (TD §3 "tagging"). */
export function processTags(
  rawNames: string[],
  { existingTags, aliases, blocked, exclusions, userTags }: TagRules,
): ProcessedTags {
  const linkedTagIds = new Set<string>();

  const newTagNames = new Set<string>();

  for (const rawName of rawNames) {
    if (userTags.size + linkedTagIds.size + newTagNames.size >= MAX_TAGS_PER_BOOKMARK) {
      break;
    }

    const tagName = normalizeTagName(rawName);

    if (tagName === null || blocked.has(tagName)) {
      continue;
    }

    const tagId = existingTags.get(tagName) ?? aliases.get(tagName);

    if (tagId === undefined) {
      newTagNames.add(tagName);
    } else if (!exclusions.has(tagId) && !userTags.has(tagId)) {
      linkedTagIds.add(tagId);
    }
  }

  return { linkedTagIds: [...linkedTagIds], newTagNames: [...newTagNames] };
}
