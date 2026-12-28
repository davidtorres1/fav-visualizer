import { readFile } from 'node:fs/promises';
import { normalizeTagName } from '@fav/shared';
import { createLlmClient } from '../src/modules/tagging/create-llm-client.ts';
import type { BookmarkToTag, LlmClient } from '../src/modules/tagging/llm-client.ts';

// Tags about 50 made-up bookmarks with the real model, and says how well the
// vocabulary holds together (TD §8 "LLM quality"). It costs a few cents, so it's
// only run by hand, after changing the prompt.

const FIXTURES_URL = new URL('../test/fixtures/eval-bookmarks.json', import.meta.url);

const CHUNK_SIZE = 10;

export interface TaggingReport {
  bookmarkCount: number;
  tagsPerBookmark: number;
  vocabularySize: number;
  /** How many of the tags were there already, or were used by another bookmark. */
  reuseRate: number;
  /** Tags that differ in one or two letters. */
  nearDuplicates: [string, string][];
  /** From the most used to the least. */
  tagCounts: [tagName: string, bookmarkCount: number][];
  tagsByTitle: [title: string, tagNames: string[]][];
}

/** In chunks that know the tags of the ones before, as in the first import. */
export async function evaluateTagging(llmClient: LlmClient, bookmarks: BookmarkToTag[]): Promise<TaggingReport> {
  const tagCounts = new Map<string, number>();

  const tagsByTitle: [string, string[]][] = [];

  for (let chunkStart = 0; chunkStart < bookmarks.length; chunkStart += CHUNK_SIZE) {
    const chunkBookmarks = bookmarks.slice(chunkStart, chunkStart + CHUNK_SIZE);

    const { results } = await llmClient.tagChunk({
      bookmarks: chunkBookmarks,
      tags: [...tagCounts.keys()],
      aliases: [],
      blockedNames: [],
    });

    for (const { bookmarkId, tags: rawNames } of results) {
      const tagNames = [...new Set(rawNames.flatMap((rawName) => normalizeTagName(rawName) ?? []))];

      tagsByTitle.push([chunkBookmarks.find(({ id }) => id === bookmarkId)!.title, tagNames]);

      for (const tagName of tagNames) {
        tagCounts.set(tagName, (tagCounts.get(tagName) ?? 0) + 1);
      }
    }
  }

  const useCount = [...tagCounts.values()].reduce((countSoFar, tagCount) => countSoFar + tagCount, 0);

  const allNames = [...tagCounts.keys()].sort();

  return {
    bookmarkCount: bookmarks.length,
    tagsPerBookmark: useCount / bookmarks.length,
    vocabularySize: tagCounts.size,
    reuseRate: useCount === 0 ? 0 : (useCount - tagCounts.size) / useCount,
    nearDuplicates: allNames.flatMap((tagName, index) =>
      allNames
        .slice(index + 1)
        .filter((otherName) => areNearDuplicates(tagName, otherName))
        .map((otherName): [string, string] => [tagName, otherName]),
    ),
    tagCounts: [...tagCounts].sort(([, oneCount], [, otherCount]) => otherCount - oneCount),
    tagsByTitle,
  };
}

/** Short names are different words more often than not: `go` and `git`. */
function areNearDuplicates(tagName: string, otherName: string): boolean {
  const longestLength = Math.max(tagName.length, otherName.length);

  return longestLength >= 5 && editDistance(tagName, otherName) <= (longestLength >= 9 ? 2 : 1);
}

function editDistance(fromText: string, toText: string): number {
  let previousRow = Array.from({ length: toText.length + 1 }, (_, index) => index);

  for (let fromIndex = 1; fromIndex <= fromText.length; fromIndex++) {
    const currentRow = [fromIndex];

    for (let toIndex = 1; toIndex <= toText.length; toIndex++) {
      currentRow.push(
        Math.min(
          previousRow[toIndex]! + 1,
          currentRow[toIndex - 1]! + 1,
          previousRow[toIndex - 1]! + (fromText[fromIndex - 1] === toText[toIndex - 1] ? 0 : 1),
        ),
      );
    }

    previousRow = currentRow;
  }

  return previousRow.at(-1)!;
}

export function formatReport(taggingReport: TaggingReport): string {
  const { bookmarkCount, tagsPerBookmark, vocabularySize, reuseRate, nearDuplicates, tagCounts, tagsByTitle } =
    taggingReport;

  return [
    ...tagsByTitle.map(([title, tagNames]) => `${tagNames.join(', ').padEnd(50)} ${title}`),
    '',
    `Vocabulary: ${tagCounts.map(([tagName, tagCount]) => `${tagName} (${tagCount})`).join(', ')}`,
    '',
    `Bookmarks:          ${bookmarkCount}`,
    `Tags per bookmark:  ${tagsPerBookmark.toFixed(2)}`,
    `Different tags:     ${vocabularySize}`,
    `Reuse rate:         ${Math.round(reuseRate * 100)} %`,
    `Near duplicates:    ${nearDuplicates.map((namePair) => namePair.join(' / ')).join(', ') || 'none'}`,
  ].join('\n');
}

export const readFixtures = async () => {
  const fixtures = JSON.parse(await readFile(FIXTURES_URL, 'utf8')) as Pick<BookmarkToTag, 'title' | 'url' | 'excerpt'>[];

  return fixtures.map(
    (fixture, index): BookmarkToTag => ({
      ...fixture,
      id: String(index),
      folderPath: [],
      description: null,
      rejectedTags: [],
    }),
  );
};

if (import.meta.main) {
  const llmClient = createLlmClient({
    TAGGING_PROVIDER: process.env.TAGGING_PROVIDER === 'claude-code' ? 'claude-code' : 'api',
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || undefined,
    CLAUDE_CODE_PATH: process.env.CLAUDE_CODE_PATH || 'claude',
  });

  if (llmClient) {
    console.log(formatReport(await evaluateTagging(llmClient, await readFixtures())));
  } else {
    console.error('Set ANTHROPIC_API_KEY or TAGGING_PROVIDER=claude-code first. This uses the real model, for a few cents.');

    process.exitCode = 1;
  }
}
