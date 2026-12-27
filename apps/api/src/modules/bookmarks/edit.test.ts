import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import type { BookmarkDetail, BookmarkPage, ErrorEnvelope, Op } from '@fav/shared';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createBookmark, createDevice, createPlacement, createSession } from '../../../test/helpers/seed.ts';
import { createSimDevice } from '../../../test/helpers/sim-device.ts';
import { newId } from '../../lib/ids.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';

const testApp = await buildTestApp();

const { app, db, clock } = testApp;

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

const callAsWeb = (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, cookies: webCookies, ...(payload === undefined ? {} : { payload }) });

afterEach(async () => {
  await db`delete from bookmarks`;
  await db`delete from devices`;
  await db`delete from sources`;
});

async function pairSimDevice() {
  const seededDevice = await createDevice(db);

  return { ...seededDevice, ...createSimDevice(testApp, seededDevice) };
}

/** Op ids rise over the whole table, so tests can't know them. */
const withoutIds = (ops: Op[]) => ops.map((op) => ({ ...op, id: undefined }));

const readTitle = async (bookmarkId: string) =>
  (await db<{ title: string; titleUpdatedAt: Date | null }[]>`
    select title, title_updated_at from bookmarks where id = ${bookmarkId}`)[0];

describe('creating', () => {
  test('adds the bookmark, and one create op without a folder for each browser', async () => {
    const [work, home] = [await pairSimDevice(), await pairSimDevice()];

    const response = await callAsWeb('POST', '/v1/bookmarks', {
      url: '  https://Example.com/Año?utm_source=x ',
      title: '  My page ',
      tags: ['ignored'],
    });

    assert.equal(response.statusCode, 201, response.body);

    const newBookmark = response.json<BookmarkDetail>();

    const { id: bookmarkId, url, title } = newBookmark;

    assert.deepEqual(
      { url, title, domain: newBookmark.domain, status: newBookmark.status, createdAt: newBookmark.createdAt },
      {
        url: 'https://example.com/A%C3%B1o?utm_source=x',
        title: 'My page',
        domain: 'example.com',
        status: 'active',
        createdAt: clock.now().toISOString(),
      },
    );

    for (const device of [work, home]) {
      const { ops } = await device.pullOps();

      assert.deepEqual(withoutIds(ops), [{ id: undefined, type: 'create', bookmarkId, url, title }]);
    }
  });

  test('without a title, uses the URL', async () => {
    const response = await callAsWeb('POST', '/v1/bookmarks', { url: 'https://a.example/x' });

    assert.equal(response.json<BookmarkDetail>().title, 'https://a.example/x');
  });

  test('with a title cut inside an emoji or a URL longer than a title may be, still makes a valid op', async () => {
    const work = await pairSimDevice();

    const longUrl = `https://a.example/${'x'.repeat(2_000)}`;

    await callAsWeb('POST', '/v1/bookmarks', { url: longUrl });
    await callAsWeb('POST', '/v1/bookmarks', { url: 'https://b.example/', title: 'a\u0000b\ud83d' });

    // Pulling checks each op against its schema.
    assert.deepEqual(
      (await work.pullOps()).ops.map((op) => op.type === 'create' && op.title),
      [longUrl.slice(0, 1_000), 'ab\ufffd'],
    );
  });

  test('refuses a URL there is already, also in the trash, and adds nothing', async () => {
    await pairSimDevice();

    const existingId = await createBookmark(db, { url: 'https://a.example/page' });

    const addVariant = async () => {
      const response = await callAsWeb('POST', '/v1/bookmarks', { url: 'http://www.a.example/page/?utm_source=x' });

      assert.equal(response.statusCode, 409);

      const { code, details } = response.json<ErrorEnvelope>().error;

      return { code, details };
    };

    assert.deepEqual(await addVariant(), { code: 'BOOKMARK_EXISTS', details: { existingId, status: 'active' } });

    await callAsWeb('DELETE', `/v1/bookmarks/${existingId}`);

    assert.deepEqual(await addVariant(), { code: 'BOOKMARK_EXISTS', details: { existingId, status: 'trashed' } });
    assert.equal((await db`select 1 from bookmarks`).length, 1);
    assert.equal((await db`select 1 from sync_ops`).length, 0);
  });

  test('of two at the same time, one wins', async () => {
    const responses = await Promise.all(
      Array.from({ length: 4 }, () => callAsWeb('POST', '/v1/bookmarks', { url: 'https://a.example/' })),
    );

    assert.deepEqual(responses.map(({ statusCode }) => statusCode).sort(), [201, 409, 409, 409]);
  });

  test('refuses what is not a web address', async () => {
    for (const url of ['ftp://x', 'hello', 'javascript:alert(1)', `https://a.example/${'ñ'.repeat(2_000)}`]) {
      const response = await callAsWeb('POST', '/v1/bookmarks', { url });

      assert.equal(response.statusCode, 422, url);
      assert.equal(response.json<ErrorEnvelope>().error.code, 'INVALID_URL');
    }
  });
});

describe('editing the title', () => {
  test('changes it everywhere, once', async () => {
    const work = await pairSimDevice();

    const bookmarkId = await createBookmark(db, { title: 'Old' });

    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '10' });
    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '11' });

    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await callAsWeb('PATCH', `/v1/bookmarks/${bookmarkId}`, { title: ' New ' });

      assert.equal(response.json<BookmarkDetail>().title, 'New');
    }

    assert.deepEqual({ ...(await readTitle(bookmarkId)) }, { title: 'New', titleUpdatedAt: clock.now() });
    assert.deepEqual(withoutIds((await work.pullOps()).ops), [
      { id: undefined, type: 'update', bookmarkId, nodeId: '10', title: 'New' },
      { id: undefined, type: 'update', bookmarkId, nodeId: '11', title: 'New' },
    ]);
  });

  test('also reaches a browser that was still adding the bookmark', async () => {
    const work = await pairSimDevice();

    const bookmarkId = (await callAsWeb('POST', '/v1/bookmarks', { url: 'https://a.example/' })).json<BookmarkDetail>()
      .id;

    const [createOp] = (await work.pullOps()).ops;

    await callAsWeb('PATCH', `/v1/bookmarks/${bookmarkId}`, { title: 'New' });

    await work.ackOps({ opId: createOp!.id, status: 'applied', nodeId: '900' });

    assert.deepEqual(withoutIds((await work.pullOps()).ops), [
      { id: undefined, type: 'update', bookmarkId, nodeId: '900', title: 'New' },
    ]);
  });

  test('in the trash, reaches a browser that could not remove its copy, once restored', async () => {
    const work = await pairSimDevice();

    const bookmarkId = await createBookmark(db);

    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '10' });

    await callAsWeb('DELETE', `/v1/bookmarks/${bookmarkId}`);

    const [removeOp] = (await work.pullOps()).ops;

    await work.ackOps({ opId: removeOp!.id, status: 'failed' });

    await callAsWeb('PATCH', `/v1/bookmarks/${bookmarkId}`, { title: 'New' });
    await callAsWeb('POST', `/v1/bookmarks/${bookmarkId}/restore`);

    assert.deepEqual(withoutIds((await work.pullOps()).ops), [
      { id: undefined, type: 'update', bookmarkId, nodeId: '10', title: 'New' },
    ]);
  });

  test('needs a session, and so does adding', async () => {
    for (const [method, url] of [
      ['POST', '/v1/bookmarks'],
      ['PATCH', `/v1/bookmarks/${newId()}`],
    ] as const) {
      const response = await app.inject({ method, url, payload: { url: 'https://a.example/', title: 'A' } });

      assert.equal(response.json<ErrorEnvelope>().error.code, 'UNAUTHENTICATED');
    }
  });

  test('leaves the browsers alone for a bookmark in the trash', async () => {
    const work = await pairSimDevice();

    const bookmarkId = await createBookmark(db, { trashedAt: new Date() });

    await createPlacement(db, { bookmarkId, sourceId: work.sourceId });

    await callAsWeb('PATCH', `/v1/bookmarks/${bookmarkId}`, { title: 'New' });

    assert.equal((await readTitle(bookmarkId))?.title, 'New');
    assert.deepEqual((await work.pullOps()).ops, []);
  });

  test('refuses an empty title, a URL and an unknown bookmark', async () => {
    const bookmarkId = await createBookmark(db);

    for (const payload of [{ title: '' }, { title: ' \u0000 ' }, { title: '\u200b\u3164' }, {}, { title: 'A', url: 'https://b.example/' }]) {
      assert.equal((await callAsWeb('PATCH', `/v1/bookmarks/${bookmarkId}`, payload)).statusCode, 400);
    }

    assert.equal((await callAsWeb('PATCH', `/v1/bookmarks/${newId()}`, { title: 'A' })).statusCode, 404);
  });
});

describe('marking as low value', () => {
  test('shows in the list and its filter until the mark is taken away, and never reaches the browsers', async () => {
    const work = await pairSimDevice();

    const [markedId, otherId] = [await createBookmark(db), await createBookmark(db)];

    await createPlacement(db, { bookmarkId: markedId, sourceId: work.sourceId });

    const listLowValue = async () => {
      const listResponse = await app.inject({ url: '/v1/bookmarks?flag=low_value', cookies: webCookies });

      return listResponse.json<BookmarkPage>().items.map(({ id, lowValue }) => ({ id, lowValue }));
    };

    const markResponse = await callAsWeb('PATCH', `/v1/bookmarks/${markedId}`, { lowValue: true });

    assert.equal(markResponse.statusCode, 200);
    assert.equal(markResponse.json<BookmarkDetail>().lowValue, true);
    assert.deepEqual(await listLowValue(), [{ id: markedId, lowValue: true }]);

    const readMark = () => db`select low_value_at, title_updated_at from bookmarks where id = ${markedId}`;

    const [firstMark] = await readMark();

    assert.deepEqual(firstMark, { lowValueAt: clock.now(), titleUpdatedAt: null });

    clock.advance(1_000);

    // Marked already, so it keeps its date.
    await callAsWeb('PATCH', `/v1/bookmarks/${markedId}`, { lowValue: true });

    assert.deepEqual((await readMark())[0], firstMark);

    await callAsWeb('PATCH', `/v1/bookmarks/${otherId}`, { lowValue: true });
    await callAsWeb('PATCH', `/v1/bookmarks/${markedId}`, { lowValue: false });

    assert.deepEqual(await listLowValue(), [{ id: otherId, lowValue: true }]);
    assert.deepEqual((await work.pullOps()).ops, []);
  });

  test('goes together with a new title', async () => {
    const work = await pairSimDevice();

    const bookmarkId = await createBookmark(db);

    await createPlacement(db, { bookmarkId, sourceId: work.sourceId, externalId: '10' });

    const editResponse = await callAsWeb('PATCH', `/v1/bookmarks/${bookmarkId}`, { title: 'New', lowValue: true });

    const { title, lowValue } = editResponse.json<BookmarkDetail>();

    assert.deepEqual({ title, lowValue }, { title: 'New', lowValue: true });
    assert.deepEqual(withoutIds((await work.pullOps()).ops), [
      { id: undefined, type: 'update', bookmarkId, nodeId: '10', title: 'New' },
    ]);
  });
});
