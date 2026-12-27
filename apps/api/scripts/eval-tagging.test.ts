import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFakeLlm } from '../test/helpers/fakes.ts';
import { evaluateTagging, formatReport, readFixtures } from './eval-tagging.ts';

test('reports how much tags are reused, and which are nearly the same', async () => {
  const bookmarks = (await readFixtures()).slice(0, 20);

  const { llmClient, chunkRequests } = createFakeLlm((_bookmark, chunkNumber) =>
    chunkNumber === 1 ? ['Programming', 'web'] : ['programing'],
  );

  const taggingReport = await evaluateTagging(llmClient, bookmarks);

  assert.deepEqual(chunkRequests.map(({ tags }) => tags), [[], ['programming', 'web']]);
  assert.deepEqual(
    { ...taggingReport, tagsByTitle: [] },
    {
      bookmarkCount: 20,
      tagsPerBookmark: 1.5,
      vocabularySize: 3,
      reuseRate: 0.9,
      nearDuplicates: [['programing', 'programming']],
      tagCounts: [['programming', 10], ['web', 10], ['programing', 10]],
      tagsByTitle: [],
    },
  );
  assert.match(formatReport(taggingReport), /Reuse rate: +90 %/);
});

test('the fixtures are about 50 different bookmarks', async () => {
  const bookmarks = await readFixtures();

  assert.ok(bookmarks.length >= 45);
  assert.equal(new Set(bookmarks.map(({ url }) => url)).size, bookmarks.length);
});
