import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { BookmarkDetail, TaggingStatus } from '@fav/shared';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createFakeJobQueue, createFakeLlm } from '../../../test/helpers/fakes.ts';
import { createBookmark, createSession, createTag, tagBookmark } from '../../../test/helpers/seed.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';
import { createNotifier } from '../realtime/notifier.ts';
import { createTagsService } from '../tags/service.ts';
import { createDrainScheduler } from './drain-scheduler.ts';
import { drainTaggingJob } from './jobs.ts';
import { LlmOutputError, type LlmClient } from './llm-client.ts';
import { createTaggingService } from './service.ts';

const { app, db, clock, enqueuedJobs: appJobs } = await buildTestApp();

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

const { jobQueue, enqueuedJobs } = createFakeJobQueue();

const baseDeps = { db, clock, notifier: createNotifier() };

const taggingService = createTaggingService({
  ...baseDeps,
  tagsService: createTagsService(baseDeps),
  drainScheduler: createDrainScheduler({ clock, jobQueue }),
});

beforeEach(async () => {
  await db`delete from tags`;
  await db`delete from bookmarks`;

  enqueuedJobs.length = 0;
  appJobs.length = 0;
});

/** One whose page was fetched. */
async function createReadyBookmark(title: string, createdAt = new Date('2026-01-01T00:00:00Z')) {
  const bookmarkId = await createBookmark(db, { title, createdAt });

  await db`
    insert into page_content (bookmark_id, origin, excerpt, content_hash)
    values (${bookmarkId}, 'fetch', ${`Text of ${title}`}, sha256('Text'))`;

  return bookmarkId;
}

/** Does jobs as long as each asks for another. Returns how many it took. */
async function drain(llmClient: LlmClient) {
  let jobCount = 0;

  do {
    enqueuedJobs.length = 0;

    await drainTaggingJob(taggingService, llmClient)();

    jobCount++;
  } while (enqueuedJobs.length > 0);

  return jobCount;
}

async function getDetail(bookmarkId: string) {
  const { tags, tagging } = (await app.inject({ url: `/v1/bookmarks/${bookmarkId}`, cookies: webCookies })).json<BookmarkDetail>();

  return { tags: tags.map(({ name, source }) => `${name}/${source}`), tagging };
}

const retag = (bookmarkIds: string[]) =>
  app.inject({ method: 'POST', url: '/v1/bookmarks/retag', cookies: webCookies, payload: { ids: bookmarkIds } });

const readStatus = async () =>
  (await app.inject({ url: '/v1/tagging/status', cookies: webCookies })).json<TaggingStatus>();

test('a backlog is done in chunks, each knowing the tags of the ones before', async () => {
  for (let index = 0; index < 120; index++) {
    await createReadyBookmark(`Bookmark ${index}`);
  }

  const { llmClient, chunkRequests } = createFakeLlm((_bookmark, chunkNumber) => [`Topic ${chunkNumber}`, 'shared']);

  assert.equal(await drain(llmClient), 3);
  assert.deepEqual(chunkRequests.map(({ bookmarks }) => bookmarks.length), [40, 40, 40]);
  assert.deepEqual(
    chunkRequests.map(({ tags }) => [...tags].sort()),
    [[], ['shared', 'topic-1'], ['shared', 'topic-1', 'topic-2']],
  );

  const status = await readStatus();

  assert.deepEqual(status, {
    pending: 0, done: 120, failed: 0, running: false, lastRunAt: clock.now().toISOString(),
  });
});

test('tells the LLM what is known, the latest bookmark first', async () => {
  const cssId = await createTag(db, 'css', { aliases: ['stylesheet'] });

  await createTag(db, 'spam', { blockedAt: new Date(), aliases: ['junk'] });

  const olderId = await createReadyBookmark('Older');

  await createReadyBookmark('Newer', new Date('2026-02-01T00:00:00Z'));

  await db`insert into bookmark_tag_exclusions values (${olderId}, ${cssId})`;

  const { llmClient, chunkRequests } = createFakeLlm(() => ['css', 'junk']);

  await drain(llmClient);

  const [{ bookmarks, ...vocabulary }] = chunkRequests as [(typeof chunkRequests)[0]];

  assert.deepEqual(bookmarks.map(({ title, excerpt, rejectedTags }) => [title, excerpt, rejectedTags]), [
    ['Newer', 'Text of Newer', []],
    ['Older', 'Text of Older', ['css']],
  ]);
  assert.deepEqual(vocabulary, {
    tags: ['css'],
    aliases: [{ alias: 'stylesheet', tag: 'css' }],
    blockedNames: ['spam', 'junk'],
  });

  const { tags, tagging } = await getDetail(olderId);

  // It said so anyway.
  assert.deepEqual([tags, tagging.status], [[], 'done']);
});

test('waits for the page, and leaves the trash alone', async () => {
  const unfetchedId = await createBookmark(db);

  const trashedId = await createReadyBookmark('Trashed');

  await db`update bookmarks set status = 'trashed', trashed_at = now(), trash_reason = 'user' where id = ${trashedId}`;

  const { llmClient, chunkRequests } = createFakeLlm(() => ['css']);

  await drain(llmClient);

  assert.deepEqual(chunkRequests, []);
  assert.equal((await getDetail(unfetchedId)).tagging.status, 'pending');
});

test('after a problem of the service, the bookmarks still wait', async () => {
  const bookmarkId = await createReadyBookmark('A');

  const failingClient: LlmClient = { tagChunk: () => Promise.reject(new Error('Overloaded')) };

  await assert.rejects(drainTaggingJob(taggingService, failingClient)(), /Overloaded/);

  assert.deepEqual((await getDetail(bookmarkId)).tagging, { status: 'pending' });

  await drainTaggingJob(taggingService, null)();

  assert.equal((await getDetail(bookmarkId)).tagging.status, 'pending');
});

test('an answer that cannot be used is recorded, and the rest goes on', async () => {
  const bookmarkId = await createReadyBookmark('A');

  await drain({ tagChunk: () => Promise.reject(new LlmOutputError('The answer isn’t JSON.')) });

  assert.deepEqual((await getDetail(bookmarkId)).tagging, { status: 'failed', error: 'The answer isn’t JSON.' });
  assert.equal((await readStatus()).failed, 1);
});

test('choosing again keeps what the user set, and nothing else', async () => {
  const [mineId, oldId, removedId] = [
    await createTag(db, 'mine', { createdBy: 'user' }), await createTag(db, 'old'), await createTag(db, 'removed'),
  ];

  const bookmarkId = await createReadyBookmark('A');

  await tagBookmark(db, bookmarkId, mineId, 'user');

  await tagBookmark(db, bookmarkId, oldId);

  await db`insert into bookmark_tag_exclusions values (${bookmarkId}, ${removedId})`;

  await db`update bookmarks set tagging_status = 'done', tagged_at = now()`;

  const retagged = await retag([bookmarkId, await createBookmark(db, { trashedAt: new Date() })]);

  assert.deepEqual([retagged.statusCode, retagged.json()], [202, { queued: 1 }]);
  assert.deepEqual(appJobs.map(({ queueName }) => queueName), ['tagging.drain']);
  assert.deepEqual((await getDetail(bookmarkId)).tags, ['mine/user']);

  await drain(createFakeLlm(() => ['removed', 'new', 'newer', 'newest']).llmClient);

  assert.deepEqual((await getDetail(bookmarkId)).tags, ['mine/user', 'new/llm', 'newer/llm']);
});

test('changes during the request count', async () => {
  const [keptId, deletedId] = [await createReadyBookmark('Kept'), await createReadyBookmark('Deleted')];

  const { llmClient } = createFakeLlm(() => ['first', 'second', 'third']);

  await drain({
    tagChunk: async (chunkRequest) => {
      await tagBookmark(db, keptId, await createTag(db, 'mine'), 'user');

      await createTag(db, 'primary', { aliases: ['first'] });

      await db`delete from bookmarks where id = ${deletedId}`;

      return llmClient.tagChunk(chunkRequest);
    },
  });

  assert.deepEqual((await getDetail(keptId)).tags, ['mine/user', 'primary/llm', 'second/llm']);
});

test('very long pages go in smaller chunks', async () => {
  for (let index = 0; index < 12; index++) {
    const bookmarkId = await createReadyBookmark(`Long ${index}`);

    await db`update page_content set excerpt = ${'漢'.repeat(8_000)} where bookmark_id = ${bookmarkId}`;
  }

  const { llmClient, chunkRequests } = createFakeLlm(() => ['kanji']);

  assert.equal(await drain(llmClient), 2);
  assert.deepEqual(chunkRequests.map(({ bookmarks }) => bookmarks.length), [6, 6]);
});

test('a new bookmark can come with tags, or not at all', async () => {
  const add = (url: string, tags: string[]) =>
    app.inject({ method: 'POST', url: '/v1/bookmarks', cookies: webCookies, payload: { url, tags } });

  const added = (await add('https://tagged.example/', ['Recipes', 'food'])).json<BookmarkDetail>();

  assert.deepEqual(added.tags.map(({ name, source }) => `${name}/${source}`), ['food/user', 'recipe/user']);

  const refused = await add('https://many.example/', ['a', 'b', 'c', 'd']);

  assert.equal(refused.statusCode, 422);
  assert.match(refused.body, /TAG_LIMIT_EXCEEDED/);
  assert.equal((await db`select 1 from bookmarks where domain = 'many.example'`).length, 0);
});
