import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookmarkPage, GraphResponse } from '@fav/shared';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createBookmark, createSession, createTag, tagBookmark } from '../../../test/helpers/seed.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';

const { app, db } = await buildTestApp();

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

const get = (url: string) => app.inject({ url, cookies: webCookies });

test('without tags there is nothing but untagged bookmarks', async () => {
  await createBookmark(db);

  assert.deepEqual((await get('/v1/graph')).json(), { clusters: [], edges: [], untagged: 1 });
});

test('counts the bookmarks of each tag, and those that two tags share', async () => {
  const tagIds = {
    css: await createTag(db, 'css'),
    web: await createTag(db, 'web'),
    food: await createTag(db, 'food'),
    spam: await createTag(db, 'spam', { blockedAt: new Date() }),
    unused: await createTag(db, 'unused'),
  };

  const addBookmark = async (tagNames: (keyof typeof tagIds)[], trashedAt?: Date) => {
    const bookmarkId = await createBookmark(db, trashedAt && { trashedAt });

    for (const tagName of tagNames) {
      await tagBookmark(db, bookmarkId, tagIds[tagName]);
    }

    return bookmarkId;
  };

  await addBookmark(['css', 'web']);

  await addBookmark(['web', 'css', 'food']);

  await addBookmark(['food', 'spam']);

  await addBookmark(['web']);

  await addBookmark(['css', 'web', 'food'], new Date());

  const { clusters, edges, untagged } = (await get('/v1/graph')).json<GraphResponse>();

  assert.deepEqual(clusters.map(({ name, size }) => [name, size]), [['web', 3], ['css', 2], ['food', 2]]);
  assert.equal(untagged, 1);

  const nameOf = (tagId: string) => clusters.find((cluster) => cluster.tagId === tagId)!.name;

  assert.ok(edges.every(({ a, b }) => a < b));
  assert.deepEqual(
    edges.map(({ a, b, weight }) => `${[nameOf(a), nameOf(b)].sort().join('-')} ${weight}`).sort(),
    ['css-food 1', 'css-web 2', 'food-web 1'],
  );

  const firstPage = (await get(`/v1/graph/clusters/${tagIds.web}?limit=2`)).json<BookmarkPage>();

  const secondPage = (
    await get(`/v1/graph/clusters/${tagIds.web}?limit=2&cursor=${encodeURIComponent(firstPage.nextCursor!)}`)
  ).json<BookmarkPage>();

  assert.deepEqual([firstPage.items.length, secondPage.items.length, secondPage.nextCursor], [2, 1, null]);
  assert.equal(new Set([...firstPage.items, ...secondPage.items].map(({ id }) => id)).size, 3);
  assert.ok(firstPage.items.every(({ tags }) => tags.some(({ name }) => name === 'web')));
});

test('checks the address of a cluster', async () => {
  assert.equal((await get('/v1/graph/clusters/nonsense')).statusCode, 400);
  assert.equal((await app.inject('/v1/graph')).statusCode, 401);
});
