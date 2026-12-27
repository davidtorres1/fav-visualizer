import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processTags, type TagRules } from './process-tags.ts';

const EMPTY_RULES: TagRules = {
  existingTags: new Map([
    ['css', 'id-css'],
    ['database', 'id-database'],
    ['javascript', 'id-javascript'],
  ]),
  aliases: new Map([['js', 'id-javascript']]),
  blocked: new Set(['spam', 'junk']),
  exclusions: new Set(),
  userTags: new Set(),
};

test('turns names into tags', () => {
  const expectedResults: [
    description: string,
    rawNames: string[],
    tagRules: Partial<TagRules>,
    linkedTagIds: string[],
    newTagNames: string[],
  ][] = [
    ['an alias stands for its tag', ['JS'], {}, ['id-javascript'], []],
    ['a plural is the same tag', ['Databases'], {}, ['id-database'], []],
    ['a new name', ['Machine Learning'], {}, [], ['machine-learning']],
    ['blocked names go', ['spam', 'Junk', 'css'], {}, ['id-css'], []],
    ['tags the user took off go', ['css', 'js'], { exclusions: new Set(['id-javascript']) }, ['id-css'], []],
    ['each only once', ['js', 'JavaScript', 'Cats', 'cat'], {}, ['id-javascript'], ['cat']],
    ['three at most', ['css', 'one', 'two', 'three'], {}, ['id-css'], ['one', 'two']],
    ['the user’s own count', ['css', 'js'], { userTags: new Set(['id-a', 'id-b']) }, ['id-css'], []],
    ['the user’s own are not repeated', ['css', 'js'], { userTags: new Set(['id-css']) }, ['id-javascript'], []],
    ['no room left', ['css'], { userTags: new Set(['id-a', 'id-b', 'id-c']) }, [], []],
    ['names with nothing in them go', ['', '#', '🎉'], {}, [], []],
    ['a dropped one leaves its place', ['spam', '', 'one', 'two', 'three'], {}, [], ['one', 'two', 'three']],
  ];

  for (const [description, rawNames, tagRules, linkedTagIds, newTagNames] of expectedResults) {
    assert.deepEqual(processTags(rawNames, { ...EMPTY_RULES, ...tagRules }), { linkedTagIds, newTagNames }, description);
  }
});
