import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { BookmarkDetail, BookmarkPage, ErrorEnvelope, Tag, TagList } from '@fav/shared';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createBookmark, createSession, createTag, tagBookmark } from '../../../test/helpers/seed.ts';
import { newId } from '../../lib/ids.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';

const { app, db } = await buildTestApp();

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

beforeEach(async () => {
  await db`delete from tags`;
  await db`delete from bookmarks`;
});

async function call(method: 'GET' | 'PATCH' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, cookies: webCookies, ...(payload && { payload }) });
}

const readError = (errorResponse: { statusCode: number; json: <Body>() => Body }) => {
  const { code, details } = errorResponse.json<ErrorEnvelope>().error;

  return [errorResponse.statusCode, code, ...(details === undefined ? [] : [details])];
};

const listTags = async () => (await call('GET', '/v1/tags')).json<TagList>().items;

const setTags = (bookmarkId: string, tagNames: string[]) =>
  call('PUT', `/v1/bookmarks/${bookmarkId}/tags`, { tags: tagNames });

/** Like `css/user`. */
async function tagsOf(bookmarkId: string) {
  const bookmarkDetail = (await call('GET', `/v1/bookmarks/${bookmarkId}`)).json<BookmarkDetail>();

  return bookmarkDetail.tags.map(({ name, source }) => `${name}/${source}`);
}

async function exclusionsOf(bookmarkId: string) {
  const excludedTags = await db<{ name: string }[]>`
    select t.name from bookmark_tag_exclusions e join tags t on t.id = e.tag_id
    where e.bookmark_id = ${bookmarkId} order by t.name`;

  return excludedTags.map(({ name }) => name);
}

test('lists the tags with their counts, without those of bookmarks in the trash', async () => {
  const [cssId, unusedId] = [await createTag(db, 'css'), await createTag(db, 'unused', { createdBy: 'user' })];

  await tagBookmark(db, await createBookmark(db), cssId);

  await tagBookmark(db, await createBookmark(db, { trashedAt: new Date() }), cssId);

  assert.deepEqual(await listTags(), [
    { id: cssId, name: 'css', count: 1, createdBy: 'llm', aliases: [], blocked: false },
    { id: unusedId, name: 'unused', count: 0, createdBy: 'user', aliases: [], blocked: false },
  ]);
});

test('a renamed tag keeps its old name as an alias, and can go back', async () => {
  const tagId = await createTag(db, 'js');

  const renamed = await call('PATCH', `/v1/tags/${tagId}`, { name: ' JavaScript ' });

  assert.equal(renamed.statusCode, 200);

  const [{ name, aliases }] = (await listTags()) as [Tag];

  assert.deepEqual([name, aliases], ['javascript', ['js']]);

  const renamedBack = await call('PATCH', `/v1/tags/${tagId}`, { name: 'js' });

  assert.deepEqual([renamedBack.json<Tag>().name, renamedBack.json<Tag>().aliases], ['js', ['javascript']]);

  assert.deepEqual((await call('PATCH', `/v1/tags/${tagId}`, { name: 'JS' })).json<Tag>().aliases, ['javascript']);
});

test('a name that is taken, also as an alias, says by which tag', async () => {
  const [cssId, jsId] = [await createTag(db, 'css'), await createTag(db, 'javascript', { aliases: ['js'] })];

  for (const takenName of ['JavaScript', 'js']) {
    assert.deepEqual(readError(await call('PATCH', `/v1/tags/${cssId}`, { name: takenName })), [
      409,
      'TAG_EXISTS',
      { existingId: jsId },
    ]);
  }

  assert.deepEqual(readError(await call('PATCH', `/v1/tags/${cssId}`, { name: '!!' })), [400, 'VALIDATION_FAILED']);

  assert.deepEqual(readError(await call('PATCH', `/v1/tags/${newId()}`, { name: 'other' })), [404, 'NOT_FOUND']);
});

test('merging moves the bookmarks and names, and keeps one link where there were two', async () => {
  const [jsId, javascriptId] = [await createTag(db, 'js', { aliases: ['ecmascript'] }), await createTag(db, 'javascript')];

  const [onlyJs, both, removedJs, removedJavascript] = [
    await createBookmark(db), await createBookmark(db), await createBookmark(db), await createBookmark(db),
  ];

  await tagBookmark(db, onlyJs, jsId);
  await tagBookmark(db, both, jsId, 'user');
  await tagBookmark(db, both, javascriptId);
  await tagBookmark(db, removedJavascript, jsId);

  await db`insert into bookmark_tag_exclusions values (${removedJs}, ${jsId}), (${removedJavascript}, ${javascriptId})`;

  const merged = await call('POST', `/v1/tags/${jsId}/merge`, { intoTagId: javascriptId });

  assert.deepEqual(merged.json(), {
    id: javascriptId,
    name: 'javascript',
    count: 2,
    createdBy: 'llm',
    aliases: ['ecmascript', 'js'],
    blocked: false,
  });
  assert.equal((await listTags()).length, 1);
  assert.deepEqual(await tagsOf(onlyJs), ['javascript/llm']);
  // The user's own stays the user's own.
  assert.deepEqual(await tagsOf(both), ['javascript/user']);
  // What the user took off doesn't come back under the other name.
  assert.deepEqual(await exclusionsOf(removedJs), ['javascript']);
  assert.deepEqual(await tagsOf(removedJavascript), []);
});

test('refuses to merge a tag into itself, or into one that is not there', async () => {
  const tagId = await createTag(db, 'css');

  for (const sameId of [tagId, tagId.toUpperCase()]) {
    assert.deepEqual(readError(await call('POST', `/v1/tags/${tagId}/merge`, { intoTagId: sameId })), [
      422,
      'INVALID_MERGE',
    ]);
  }

  assert.deepEqual(readError(await call('POST', `/v1/tags/${tagId}/merge`, { intoTagId: newId() })), [404, 'NOT_FOUND']);
});

test('a deleted tag may be used again, a blocked one only after it is allowed', async () => {
  const [cssId, spamId] = [await createTag(db, 'css'), await createTag(db, 'spam', { aliases: ['junk'] })];

  const bookmarkId = await createBookmark(db);

  await tagBookmark(db, bookmarkId, cssId);

  await tagBookmark(db, bookmarkId, spamId);

  assert.equal((await call('DELETE', `/v1/tags/${cssId}`)).statusCode, 204);

  assert.equal((await call('DELETE', `/v1/tags/${spamId}?block=true`)).statusCode, 204);

  assert.deepEqual(await tagsOf(bookmarkId), []);
  assert.deepEqual((await listTags()).map(({ name, blocked }) => [name, blocked]), [['spam', true]]);

  assert.equal((await setTags(bookmarkId, ['css'])).statusCode, 200);

  for (const blockedName of ['Spam', 'junk']) {
    assert.deepEqual(readError(await setTags(bookmarkId, ['css', blockedName])), [422, 'TAG_BLOCKED']);
  }

  assert.deepEqual(readError(await call('PATCH', `/v1/tags/${spamId}`, { name: 'other' })), [422, 'TAG_BLOCKED']);

  assert.equal((await call('DELETE', `/v1/tags/${spamId}`)).statusCode, 204);

  assert.equal((await setTags(bookmarkId, ['css', 'spam'])).statusCode, 200);
  assert.deepEqual(await tagsOf(bookmarkId), ['css/user', 'spam/user']);
});

test('setting tags adds the user’s own, and remembers which ones were taken off', async () => {
  const bookmarkId = await createBookmark(db);

  await tagBookmark(db, bookmarkId, await createTag(db, 'css'));

  await tagBookmark(db, bookmarkId, await createTag(db, 'design'));

  await createTag(db, 'javascript', { aliases: ['js'] });

  const updated = await setTags(bookmarkId, ['CSS', 'JS', 'New Things', 'javascript']);

  assert.deepEqual(
    updated.json<BookmarkDetail>().tags.map(({ name, source }) => `${name}/${source}`),
    ['css/llm', 'javascript/user', 'new-thing/user'],
  );
  assert.deepEqual(await exclusionsOf(bookmarkId), ['design']);

  await setTags(bookmarkId, ['design']);

  assert.deepEqual(await tagsOf(bookmarkId), ['design/user']);
  assert.deepEqual(await exclusionsOf(bookmarkId), ['css', 'javascript', 'new-thing']);
});

test('refuses more than three tags, empty names and bookmarks that are not there', async () => {
  const bookmarkId = await createBookmark(db);

  assert.deepEqual(readError(await setTags(bookmarkId, ['a', 'b', 'c', 'd'])), [422, 'TAG_LIMIT_EXCEEDED']);

  assert.deepEqual(readError(await setTags(bookmarkId, ['a', '#'])), [400, 'VALIDATION_FAILED']);

  assert.deepEqual(readError(await setTags(newId(), ['a'])), [404, 'NOT_FOUND']);

  assert.deepEqual(await listTags(), []);
});

test('changes at the same moment never leave more than three', async () => {
  const bookmarkId = await createBookmark(db);

  const setResponses = await Promise.all(
    Array.from({ length: 12 }, (_, index) => setTags(bookmarkId, [`a${index}`, `b${index}`, 'shared'])),
  );

  assert.deepEqual(new Set(setResponses.map(({ statusCode }) => statusCode)), new Set([200]));
  assert.equal((await tagsOf(bookmarkId)).length, 3);
});

test('lists filter by any of several tags, by none, and together with words', async () => {
  const [cssId, newsId] = [await createTag(db, 'css'), await createTag(db, 'news')];

  const bookmarkIds = {
    grid: await createBookmark(db, { title: 'Grid layout' }),
    paper: await createBookmark(db, { title: 'Morning paper' }),
    plain: await createBookmark(db, { title: 'Grid without tags' }),
  };

  await tagBookmark(db, bookmarkIds.grid, newsId);

  await tagBookmark(db, bookmarkIds.grid, cssId);

  await tagBookmark(db, bookmarkIds.paper, newsId);

  const findTitles = async (queryString: string) => {
    const { items } = (await call('GET', `/v1/bookmarks?${queryString}`)).json<BookmarkPage>();

    return items.map(({ title, tags }) => [title, ...tags.map(({ name }) => name)].join(' ')).sort();
  };

  const [taggedGrid, taggedPaper] = ['Grid layout css news', 'Morning paper news'];

  assert.deepEqual(await findTitles(`tag=${cssId}`), [taggedGrid]);
  assert.deepEqual(await findTitles(`tag=${cssId}&tag=${newsId}`), [taggedGrid, taggedPaper]);
  assert.deepEqual(await findTitles(`tag=${newsId}&q=grid`), [taggedGrid]);
  assert.deepEqual(await findTitles('flag=untagged'), ['Grid without tags']);
  assert.deepEqual(await findTitles(`tag=${newId()}`), []);
});
