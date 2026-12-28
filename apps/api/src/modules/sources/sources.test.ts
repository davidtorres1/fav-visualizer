import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import {
  BookmarkDetail,
  SourceList,
  type BookmarkPage,
  type SourceSyncResponse,
  type XPost,
  type XSyncBatch,
} from '@fav/shared';
import { Value } from 'typebox/value';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createBookmark, createDevice, createSession } from '../../../test/helpers/seed.ts';
import { createSimDevice } from '../../../test/helpers/sim-device.ts';
import { newId } from '../../lib/ids.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';
import { sourceDefinitions } from './registry.ts';

const testApp = await buildTestApp();

const { app, db, clock, enqueuedJobs } = testApp;

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

afterEach(async () => {
  await db`delete from bookmarks`;
  await db`delete from devices`;
  await db`delete from sources`;

  enqueuedJobs.length = 0;
});

const callAsWeb = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, cookies: webCookies, ...(payload === undefined ? {} : { payload }) });

const makePost = (postId: string, postFields: Partial<XPost> = {}): XPost => ({
  postId,
  url: `https://x.com/jack/status/${postId}`,
  authorHandle: 'jack',
  authorName: 'Jack',
  text: `Text of post ${postId}`,
  postedAt: '2026-01-01T10:00:00.000Z',
  links: [],
  media: [],
  ...postFields,
});

async function pairSimDevice() {
  const seededDevice = await createDevice(db);

  return { ...seededDevice, ...createSimDevice(testApp, seededDevice) };
}

/** Sends one batch, by default the only one of a complete run. */
async function syncPosts(
  deviceToken: string,
  posts: XPost[],
  batchFields: Partial<XSyncBatch> = {},
): Promise<SourceSyncResponse> {
  const syncResponse = await app.inject({
    method: 'POST',
    url: '/v1/sources/sync',
    headers: { authorization: `Bearer ${deviceToken}` },
    payload: {
      kind: 'x',
      runId: newId(),
      account: { id: '12', handle: 'me' },
      items: posts,
      final: true,
      reachedEnd: true,
      ...batchFields,
    },
  });

  assert.equal(syncResponse.statusCode, 200, syncResponse.body);

  return syncResponse.json<SourceSyncResponse>();
}

const listBookmarks = async (query = '') =>
  (await callAsWeb('GET', `/v1/bookmarks${query}`)).json<BookmarkPage>().items;

/** In the order of the list. */
const listPostIds = async () => (await listBookmarks()).map(({ url }) => url.split('/').at(-1));

const readDetail = async (bookmarkId: string) =>
  (await callAsWeb('GET', `/v1/bookmarks/${bookmarkId}`)).json<BookmarkDetail>();

const countOps = async () => (await db`select 1 from sync_ops`).length;

const readTombstones = async () =>
  (await db<{ externalId: string }[]>`select external_id from placements where bookmark_id is null`).map(
    ({ externalId }) => externalId,
  );

describe('POST /v1/sources/sync', () => {
  test('imports posts with their text, the latest saved first', async () => {
    const { deviceToken } = await createDevice(db);

    const photoUrl = 'https://pbs.twimg.com/media/a.jpg';

    const longPost = makePost('30', {
      text: `A long story\n\nabout zebras. ${'word '.repeat(40)}`,
      links: ['https://example.com/a'],
      media: [
        { type: 'video', url: 'https://video.twimg.com/a.mp4' },
        { type: 'photo', url: photoUrl },
      ],
    });

    assert.deepEqual(await syncPosts(deviceToken, [longPost, makePost('20')]), { created: 2, updated: 0, removed: 0 });

    const [latestBookmark, olderBookmark] = await listBookmarks();

    assert.equal(olderBookmark!.title, '@jack: Text of post 20');
    assert.match(latestBookmark!.title, /^@jack: A long story about zebras\. word .*…$/);
    assert.equal(latestBookmark!.imageUrl, photoUrl);

    const bookmarkDetail = await readDetail(latestBookmark!.id);

    assert.deepEqual([...Value.Errors(BookmarkDetail, bookmarkDetail)], []);
    assert.match(bookmarkDetail.content!.excerpt!, /^A long story/);
    assert.equal(bookmarkDetail.linkHealth, undefined);

    const [placement] = bookmarkDetail.placements;

    const { postId, ...postFields } = longPost;

    assert.deepEqual(placement, {
      kind: 'x',
      sourceId: placement!.sourceId,
      sourceName: 'X (@me)',
      postId,
      ...postFields,
    });

    // By a word that only its text has.
    assert.deepEqual((await listBookmarks('?q=zebras')).map(({ id }) => id), [latestBookmark!.id]);
  });

  test('keeps the order of X over all batches of a run', async () => {
    const { deviceToken } = await createDevice(db);

    const runId = newId();

    for (const [batchIndex, postIds] of [['60', '50'], ['40', '30'], ['20', '10']].entries()) {
      await syncPosts(deviceToken, postIds.map((postId) => makePost(postId)), { runId, final: batchIndex === 2 });

      clock.advance(30_000);
    }

    assert.deepEqual(await listPostIds(), ['60', '50', '40', '30', '20', '10']);
  });

  test('puts what an interrupted run missed below what it read, and what is new above', async () => {
    const { deviceToken } = await createDevice(db);

    await syncPosts(deviceToken, [makePost('50'), makePost('40')], { reachedEnd: false });

    clock.advance(60_000);

    const runId = newId();

    await syncPosts(deviceToken, [makePost('80'), makePost('70')], { runId, final: false });

    clock.advance(30_000);

    const middlePosts = ['60', '50', '40', '30'].map((postId) => makePost(postId));

    await syncPosts(deviceToken, middlePosts, { runId, final: false });

    clock.advance(30_000);

    await syncPosts(deviceToken, [makePost('20')], { runId });

    assert.deepEqual(await listPostIds(), ['80', '70', '60', '50', '40', '30', '20']);
  });

  test('a known post that was saved again does not take new ones down with it', async () => {
    const { deviceToken } = await createDevice(db);

    await syncPosts(deviceToken, [makePost('30'), makePost('20'), makePost('10')]);

    clock.advance(60_000);

    await syncPosts(deviceToken, ['20', '40', '30', '10'].map((postId) => makePost(postId)));

    assert.equal((await listPostIds())[0], '40');
  });

  test('has new posts tagged, and never fetches or checks their pages', async () => {
    const { deviceToken } = await createDevice(db);

    await syncPosts(deviceToken, [makePost('20')]);

    assert.deepEqual(
      enqueuedJobs.map(({ queueName }) => queueName),
      ['tagging.drain'],
    );

    assert.equal((await db`select 1 from link_health`).length, 0);
  });

  test('stores metadata that its definition allows', async () => {
    const { deviceToken } = await createDevice(db);

    await syncPosts(deviceToken, [makePost('20')]);

    const [storedPlacement] = await db<{ metadata: unknown }[]>`select metadata from placements`;

    assert.deepEqual([...Value.Errors(sourceDefinitions.x.metadata, storedPlacement!.metadata)], []);
  });

  test('the same batch again changes nothing', async () => {
    const { deviceToken } = await createDevice(db);

    const runId = newId();

    const posts = [makePost('30'), makePost('20')];

    await syncPosts(deviceToken, posts, { runId });

    const placementsBefore = await db`select id, bookmark_id, metadata, updated_at from placements order by id`;

    clock.advance(1_000);

    assert.deepEqual(await syncPosts(deviceToken, posts, { runId }), { created: 0, updated: 0, removed: 0 });

    assert.deepEqual(await db`select id, bookmark_id, metadata, updated_at from placements order by id`, placementsBefore);
    assert.equal((await listBookmarks()).length, 2);
  });

  test('an edited post gets its new text, and its bookmark keeps the title', async () => {
    const { deviceToken } = await createDevice(db);

    await syncPosts(deviceToken, [makePost('20')]);

    const editedPost = makePost('20', { text: 'Corrected text' });

    assert.deepEqual(await syncPosts(deviceToken, [editedPost]), { created: 0, updated: 1, removed: 0 });

    const [bookmark] = await listBookmarks('?q=corrected');

    assert.equal(bookmark!.title, '@jack: Text of post 20');
    assert.equal((await readDetail(bookmark!.id)).content!.excerpt, 'Corrected text');
  });

  test('text that PostgreSQL cannot store is cleaned, and a post without text gets a title', async () => {
    const { deviceToken } = await createDevice(db);

    await syncPosts(deviceToken, [makePost('30', { text: 'a\u0000b' }), makePost('20', { text: '' })]);

    assert.deepEqual((await listBookmarks()).map(({ title }) => title), ['@jack: ab', 'Post by @jack']);
  });

  test('two accounts are two sources, and a complete run of one leaves the other alone', async () => {
    const { deviceToken } = await createDevice(db);

    await syncPosts(deviceToken, [makePost('20')]);
    await syncPosts(deviceToken, [makePost('30')], { account: { id: '13', handle: 'other' } });

    assert.equal((await listBookmarks()).length, 2);

    // Renamed on X since.
    await syncPosts(deviceToken, [makePost('20')], { account: { id: '12', handle: 'renamed' } });

    const accountNames = await db<{ name: string }[]>`select name from sources where kind = 'x' order by name`;

    assert.deepEqual(accountNames.map(({ name }) => name), ['X (@other)', 'X (@renamed)']);
  });

  test('only a browser may send one, and only valid ones', async () => {
    const { deviceToken } = await createDevice(db);

    const validBatch = {
      kind: 'x',
      runId: newId(),
      account: { id: '12', handle: 'me' },
      items: [],
      final: true,
      reachedEnd: false,
    };

    assert.equal((await callAsWeb('POST', '/v1/sources/sync', validBatch)).statusCode, 401);

    const invalidResponse = await app.inject({
      method: 'POST',
      url: '/v1/sources/sync',
      headers: { authorization: `Bearer ${deviceToken}` },
      payload: { ...validBatch, kind: 'browser' },
    });

    assert.equal(invalidResponse.statusCode, 400);
  });
});

describe('scenarios with X', () => {
  test('10: the same post saved on X and in Chrome is one bookmark with two copies', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(
      chrome.created({ nodeId: '10', url: 'https://twitter.com/a/status/1', title: 'Saved in Chrome' }),
    );

    await syncPosts(chrome.deviceToken, [makePost('1', { url: 'https://x.com/b/status/1' })]);

    const [bookmark, ...otherBookmarks] = await listBookmarks();

    assert.deepEqual(otherBookmarks, []);
    assert.equal(bookmark!.title, 'Saved in Chrome');

    const bookmarkDetail = await readDetail(bookmark!.id);

    assert.deepEqual(bookmarkDetail.placements.map(({ kind }) => kind).sort(), ['browser', 'x']);
    assert.equal(bookmarkDetail.content!.excerpt, 'Text of post 1');

    // Its other copy keeps it.
    await syncPosts(chrome.deviceToken, []);

    assert.equal((await listBookmarks()).length, 1);
  });

  test('11: a post deleted in the app stays away, also after the trash was emptied', async () => {
    const chrome = await pairSimDevice();

    await syncPosts(chrome.deviceToken, [makePost('20')]);

    const [bookmark] = await listBookmarks();

    await callAsWeb('PATCH', `/v1/bookmarks/${bookmark!.id}`, { title: 'My title' });
    await callAsWeb('DELETE', `/v1/bookmarks/${bookmark!.id}`);

    assert.equal(await countOps(), 0);

    assert.deepEqual(await syncPosts(chrome.deviceToken, [makePost('20')]), { created: 0, updated: 0, removed: 0 });
    assert.deepEqual(await listBookmarks(), []);

    await callAsWeb('DELETE', '/v1/trash');

    assert.deepEqual(await readTombstones(), ['20']);

    // Also when its text is new.
    await syncPosts(chrome.deviceToken, [makePost('20', { text: 'Edited' })]);

    assert.deepEqual(await listBookmarks(), []);
    assert.deepEqual(await readTombstones(), ['20']);
  });

  test('12: only a complete run removes what it did not see', async () => {
    const { deviceToken } = await createDevice(db);

    await syncPosts(deviceToken, [makePost('30'), makePost('20')]);

    // Stopped early.
    await syncPosts(deviceToken, [makePost('30')], { reachedEnd: false });

    // Not the last part.
    await syncPosts(deviceToken, [makePost('30')], { final: false });

    assert.equal((await listBookmarks()).length, 2);

    assert.deepEqual(await syncPosts(deviceToken, [makePost('30')]), { created: 0, updated: 0, removed: 1 });

    assert.deepEqual((await listBookmarks()).map(({ title }) => title), ['@jack: Text of post 30']);

    const [trashedBookmark] = await db<{ trashReason: string }[]>`
      select trash_reason from bookmarks where status = 'trashed'`;

    assert.equal(trashedBookmark!.trashReason, 'source_removed');
  });

  test('12: a run counts as a whole, over all its batches', async () => {
    const { deviceToken } = await createDevice(db);

    await syncPosts(deviceToken, [makePost('30'), makePost('20'), makePost('10')]);

    const runId = newId();

    await syncPosts(deviceToken, [makePost('30')], { runId, final: false });

    assert.deepEqual(await syncPosts(deviceToken, [makePost('20')], { runId }), { created: 0, updated: 0, removed: 1 });
    assert.equal((await listBookmarks()).length, 2);
  });

  test('13: a post saved again comes back, from the trash or as a new one', async () => {
    const { deviceToken } = await createDevice(db);

    await syncPosts(deviceToken, [makePost('20')]);

    const [firstBookmark] = await listBookmarks();

    await syncPosts(deviceToken, []);

    assert.deepEqual(await listBookmarks(), []);

    await syncPosts(deviceToken, [makePost('20')]);

    assert.deepEqual((await listBookmarks()).map(({ id }) => id), [firstBookmark!.id]);

    // Deleted for good, which leaves a tombstone until a complete run doesn't see the post.
    await callAsWeb('DELETE', `/v1/bookmarks/${firstBookmark!.id}`);
    await callAsWeb('DELETE', '/v1/trash');
    await syncPosts(deviceToken, []);

    assert.deepEqual(await readTombstones(), []);

    assert.deepEqual(await syncPosts(deviceToken, [makePost('20')]), { created: 1, updated: 0, removed: 0 });
    assert.equal((await listBookmarks()).length, 1);
  });
});

describe('GET /v1/sources', () => {
  test('lists browsers and accounts, with what they have', async () => {
    const { deviceToken, deviceId, sourceId } = await createDevice(db, { name: 'Work Chrome' });

    await syncPosts(deviceToken, [makePost('30'), makePost('20')]);
    await syncPosts(deviceToken, [makePost('30'), makePost('20')], { reachedEnd: false });

    const [deletedBookmark] = await listBookmarks();

    await callAsWeb('DELETE', `/v1/bookmarks/${deletedBookmark!.id}`);

    const sourceList = (await callAsWeb('GET', '/v1/sources')).json<SourceList>();

    assert.deepEqual([...Value.Errors(SourceList, sourceList)], []);

    const browserItem = sourceList.items.find(({ kind }) => kind === 'browser');

    const xItem = sourceList.items.find(({ kind }) => kind === 'x');

    const syncedAt = clock.now().toISOString();

    assert.deepEqual(browserItem, { id: sourceId, kind: 'browser', name: 'Work Chrome', deviceId, placements: 0 });
    assert.deepEqual(xItem, {
      id: xItem!.id,
      kind: 'x',
      name: 'X (@me)',
      accountHandle: 'me',
      placements: 1,
      lastSyncedAt: syncedAt,
      lastFullSyncAt: syncedAt,
    });
  });

  test('needs a login', async () => {
    assert.equal((await app.inject({ method: 'GET', url: '/v1/sources' })).statusCode, 401);
  });
});

describe('DELETE /v1/sources/:id', () => {
  const readSourceId = async (kind: string) =>
    (await db<{ id: string }[]>`select id from sources where kind = ${kind}`)[0]!.id;

  test('forgets an account with its tombstones, and keeps the bookmarks', async () => {
    const { deviceToken } = await createDevice(db);

    await syncPosts(deviceToken, [makePost('30'), makePost('20')]);

    const [deletedBookmark] = await listBookmarks();

    await callAsWeb('DELETE', `/v1/bookmarks/${deletedBookmark!.id}`);
    await callAsWeb('DELETE', '/v1/trash');

    assert.equal((await callAsWeb('DELETE', `/v1/sources/${await readSourceId('x')}`)).statusCode, 204);

    assert.equal((await db`select 1 from placements`).length, 0);
    assert.equal((await listBookmarks()).length, 1);
  });

  test('disconnects a browser', async () => {
    const { deviceId, sourceId } = await createDevice(db);

    assert.equal((await callAsWeb('DELETE', `/v1/sources/${sourceId}`)).statusCode, 204);

    const [device] = await db<{ revokedAt: Date | null }[]>`select revoked_at from devices where id = ${deviceId}`;

    assert.notEqual(device!.revokedAt, null);
  });

  test('refuses one that does not exist', async () => {
    assert.equal((await callAsWeb('DELETE', `/v1/sources/${newId()}`)).statusCode, 404);
  });
});

test('a deleted bookmark that X has too comes back with the first sync', async () => {
  const { deviceToken } = await createDevice(db);

  const trashedId = await createBookmark(db, { url: 'https://twitter.com/jack/status/20', trashedAt: clock.now() });

  await syncPosts(deviceToken, [makePost('20')]);

  assert.deepEqual((await listBookmarks()).map(({ id }) => id), [trashedId]);
});
