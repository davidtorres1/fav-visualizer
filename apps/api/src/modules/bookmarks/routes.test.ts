import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  BookmarkDetail,
  BookmarkPage,
  type BookmarkSummary,
  FolderTrees,
  Placement,
  type ErrorEnvelope,
} from '@fav/shared';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createBookmark, createDevice, createPlacement, createSession } from '../../../test/helpers/seed.ts';
import { newId } from '../../lib/ids.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';

const placementExample: Placement = {
  sourceId: newId(),
  sourceName: 'Work Chrome',
  kind: 'browser',
  nodeId: '10',
  folderPath: ['Bookmarks bar'],
  url: 'https://example.com/',
  title: 'Example',
};

const { app, db } = await buildTestApp(
  {},
  {
    extraRoutes: (extraApp) => {
      extraApp.get(
        '/probe/placement',
        { config: { auth: 'none' }, schema: { response: { 200: Type.Object({ placements: Type.Array(Placement) }) } } },
        () => ({ placements: [{ ...placementExample, parentExternalId: '9' }] }),
      );

      return Promise.resolve();
    },
  },
);

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

const callAsWeb = (url: string) => app.inject({ method: 'GET', url, cookies: webCookies });

async function listTitles(listQuery: string): Promise<string[]> {
  const listResponse = await callAsWeb(`/v1/bookmarks?${listQuery}`);

  assert.equal(listResponse.statusCode, 200, listResponse.body);

  return listResponse.json<BookmarkPage>().items.map(({ title }) => title);
}

const workChrome = await createDevice(db, { name: 'Work Chrome' });

const homeBrave = await createDevice(db, { name: 'Home Brave' });

const emptyEdge = await createDevice(db, { name: 'Empty Edge' });

const oldChrome = await createDevice(db, { name: 'Old Chrome', revokedAt: new Date() });

const guideId = await createBookmark(db, {
  url: 'https://ops.example/guide',
  title: 'Kubernetes guide',
  createdAt: new Date('2026-01-02T00:00:00Z'),
});

const recipeId = await createBookmark(db, { url: 'https://food.example/1', title: 'R & D recipes' });

const trashedId = await createBookmark(db, { title: 'In the trash', trashedAt: new Date() });

const place = (bookmarkId: string, sourceId: string, folderPath: string[], externalId?: string) =>
  createPlacement(db, { bookmarkId, sourceId, folderPath, ...(externalId && { externalId }) });

await place(guideId, workChrome.sourceId, ['Bookmarks bar', 'Dev', 'Ops'], '10');

await place(guideId, workChrome.sourceId, ['Bookmarks bar', 'Dev'], '11');

await place(guideId, homeBrave.sourceId, ['Other bookmarks'], '12');

await place(recipeId, workChrome.sourceId, ['Bookmarks bar', 'A / B'], '13');

await place(trashedId, workChrome.sourceId, ['Bookmarks bar', 'Trashed only'], '14');

await place(recipeId, oldChrome.sourceId, ['Bookmarks bar'], '15');

describe('GET /v1/bookmarks', () => {
  test('lists active bookmarks, newest first', async () => {
    const listResponse = await callAsWeb('/v1/bookmarks');

    const bookmarkPage = listResponse.json<BookmarkPage>();

    assert.equal(listResponse.statusCode, 200);
    assert.deepEqual([...Value.Errors(BookmarkPage, bookmarkPage)], []);
    assert.deepEqual(bookmarkPage, {
      items: [
        {
          id: guideId,
          url: 'https://ops.example/guide',
          title: 'Kubernetes guide',
          domain: 'ops.example',
          tags: [],
          status: 'active',
          lowValue: false,
          sourceIds: [workChrome.sourceId, homeBrave.sourceId].toSorted(),
          createdAt: '2026-01-02T00:00:00.000Z',
        },
        bookmarkPage.items[1],
      ],
      nextCursor: null,
    });
    assert.equal(bookmarkPage.items[1]?.id, recipeId);
  });

  test('searches, filters and sorts', async () => {
    assert.deepEqual(await listTitles('q=kubernets'), ['Kubernetes guide']);
    assert.deepEqual(await listTitles('status=trashed'), ['In the trash']);
    assert.deepEqual(await listTitles('sort=title'), ['Kubernetes guide', 'R & D recipes']);
    assert.deepEqual(await listTitles('sort=relevance'), ['Kubernetes guide', 'R & D recipes']);
    assert.deepEqual(await listTitles(`sourceId=${homeBrave.sourceId}`), ['Kubernetes guide']);
    assert.deepEqual(await listTitles('folder=Bookmarks%20bar&folder=A%20%2F%20B'), ['R & D recipes']);
    assert.deepEqual(await listTitles('folder=Other%20bookmarks'), ['Kubernetes guide']);
    assert.deepEqual(await listTitles(`tag=${newId()}`), []);
  });

  test('signs in the search are harmless', async () => {
    assert.deepEqual(await listTitles(`q=${encodeURIComponent('R & D')}`), ['R & D recipes']);
    assert.deepEqual(await listTitles(`q=${encodeURIComponent("'; drop table bookmarks; --")}`), []);
    assert.deepEqual(await listTitles(`q=${encodeURIComponent("%'&\u0000")}`), []);
    assert.deepEqual(await listTitles(`q=${encodeURIComponent('kubernetes\u0000 (guide)!')}`), ['Kubernetes guide']);
    assert.deepEqual(await listTitles('q=%20%20'), ['Kubernetes guide', 'R & D recipes']);
  });

  test('a search sorts by relevance, not by date', async () => {
    const olderId = await createBookmark(db, {
      url: 'https://older.example/',
      title: 'Zebra',
      createdAt: new Date('2020-01-01T00:00:00Z'),
    });

    const newerId = await createBookmark(db, { url: 'https://newer.example/', title: 'All sorts of zebras and more' });

    assert.deepEqual(await listTitles('q=zebra'), ['Zebra', 'All sorts of zebras and more']);
    assert.deepEqual(await listTitles('q=zebra&sort=created'), ['All sorts of zebras and more', 'Zebra']);

    await db`delete from bookmarks where id = any(${[olderId, newerId]}::uuid[])`;
  });

  test('pages with a cursor', async () => {
    const firstPage = (await callAsWeb('/v1/bookmarks?limit=1')).json<BookmarkPage>();

    assert.deepEqual(
      firstPage.items.map(({ id }) => id),
      [guideId],
    );
    assert.ok(firstPage.nextCursor);

    const lastPage = (await callAsWeb(`/v1/bookmarks?limit=1&cursor=${firstPage.nextCursor}`)).json<BookmarkPage>();

    assert.deepEqual(
      lastPage.items.map(({ id }) => id),
      [recipeId],
    );
    assert.equal(lastPage.nextCursor, null);
  });

  test('refuses a bad limit, sort, filter or cursor', async () => {
    for (const badQuery of ['limit=500', 'limit=Infinity', 'limit=-Infinity', 'sort=foo', 'color=red', 'cursor=nonsense', 'tag=postgres']) {
      const listResponse = await callAsWeb(`/v1/bookmarks?${badQuery}`);

      assert.equal(listResponse.statusCode, 400, badQuery);
      assert.equal(listResponse.json<ErrorEnvelope>().error.code, 'VALIDATION_FAILED');
    }
  });
});

describe('GET /v1/bookmarks/:id', () => {
  test('has every copy, with its browser and folder', async () => {
    const detailResponse = await callAsWeb(`/v1/bookmarks/${guideId}`);

    const bookmarkDetail = detailResponse.json<BookmarkDetail>();

    assert.equal(detailResponse.statusCode, 200);
    assert.deepEqual([...Value.Errors(BookmarkDetail, bookmarkDetail)], []);
    assert.deepEqual(
      bookmarkDetail.placements.map((placement) =>
        placement.kind === 'browser' ? [placement.sourceName, placement.nodeId, placement.folderPath] : placement.kind,
      ),
      [
        ['Home Brave', '12', ['Other bookmarks']],
        ['Work Chrome', '11', ['Bookmarks bar', 'Dev']],
        ['Work Chrome', '10', ['Bookmarks bar', 'Dev', 'Ops']],
      ],
    );
    assert.deepEqual(bookmarkDetail.tagging, { status: 'pending' });
    assert.equal(bookmarkDetail.sourceIds.length, 2);
  });

  test('has what its page says, also in the list, once that was fetched', async () => {
    const [fullId, bareId] = [await createBookmark(db, { title: 'Full page' }), await createBookmark(db, { title: 'Bare page' })];

    const pageTags = {
      faviconUrl: 'https://ops.example/icon.png',
      imageUrl: 'https://ops.example/preview.png',
      description: 'All about clusters',
    };

    const fetchedAt = '2026-02-01T00:00:00.000Z';

    await db`
      insert into page_content (
        bookmark_id, origin, fetched_at, title, favicon_url, image_url, description, excerpt, content_hash
      )
      values (
        ${fullId}, 'fetch', ${fetchedAt}, 'Another title', ${pageTags.faviconUrl}, ${pageTags.imageUrl},
        ${pageTags.description}, 'Long text', sha256('Long text')
      )`;

    await db`
      insert into page_content (bookmark_id, origin, fetched_at, fetch_error, blocked)
      values (${bareId}, 'fetch', ${fetchedAt}, 'No answer', true)`;

    const fullDetail = (await callAsWeb(`/v1/bookmarks/${fullId}`)).json<BookmarkDetail>();

    const bareDetail = (await callAsWeb(`/v1/bookmarks/${bareId}`)).json<BookmarkDetail>();

    const { items: listedBookmarks } = (await callAsWeb('/v1/bookmarks?q=page&sort=title')).json<BookmarkPage>();

    assert.deepEqual([...Value.Errors(BookmarkDetail, fullDetail)], []);
    assert.deepEqual([...Value.Errors(BookmarkDetail, bareDetail)], []);
    assert.deepEqual(fullDetail.content, { fetchedAt, excerpt: 'Long text', blocked: false });
    assert.deepEqual(bareDetail.content, { fetchedAt, blocked: true, fetchError: 'No answer' });

    const readTags = ({ title, faviconUrl, imageUrl, description }: BookmarkSummary) => ({
      title,
      faviconUrl,
      imageUrl,
      description,
    });

    assert.deepEqual(readTags(fullDetail), { title: 'Full page', ...pageTags });
    assert.deepEqual(listedBookmarks.map(readTags), [
      { title: 'Bare page', faviconUrl: undefined, imageUrl: undefined, description: undefined },
      { title: 'Full page', ...pageTags },
    ]);

    const withoutContent = (await callAsWeb(`/v1/bookmarks/${guideId}`)).json<BookmarkDetail>();

    assert.deepEqual(
      ['content', 'faviconUrl', 'imageUrl', 'description'].filter((fieldName) => fieldName in withoutContent),
      [],
    );

    await db`delete from bookmarks where id in (${fullId}, ${bareId})`;
  });

  test('has the low-value mark and why tagging failed', async () => {
    const failedId = await createBookmark(db, { title: 'Failed', trashedAt: new Date() });

    await db`
      update bookmarks set low_value_at = now(), tagging_status = 'failed', tagging_error = 'Invalid output'
      where id = ${failedId}`;

    const { lowValue, tagging } = (await callAsWeb(`/v1/bookmarks/${failedId}`)).json<BookmarkDetail>();

    assert.equal(lowValue, true);
    assert.deepEqual(tagging, { status: 'failed', error: 'Invalid output' });

    await db`delete from bookmarks where id = ${failedId}`;
  });

  test('also shows a trashed bookmark, and 404 for an unknown one', async () => {
    assert.equal((await callAsWeb(`/v1/bookmarks/${trashedId}`)).json<BookmarkDetail>().status, 'trashed');

    const unknownResponse = await callAsWeb(`/v1/bookmarks/${newId()}`);

    assert.equal(unknownResponse.statusCode, 404);
    assert.equal(unknownResponse.json<ErrorEnvelope>().error.code, 'NOT_FOUND');
  });
});

test('GET /v1/folders nests the folders of each connected browser and counts their bookmarks', async () => {
  const foldersResponse = await callAsWeb('/v1/folders');

  const folderTrees = foldersResponse.json<FolderTrees>();

  assert.equal(foldersResponse.statusCode, 200);
  assert.deepEqual([...Value.Errors(FolderTrees, folderTrees)], []);
  assert.deepEqual(folderTrees, {
    sources: [
      { sourceId: emptyEdge.sourceId, name: 'Empty Edge', tree: [] },
      {
        sourceId: homeBrave.sourceId,
        name: 'Home Brave',
        tree: [{ name: 'Other bookmarks', count: 1, children: [] }],
      },
      {
        sourceId: workChrome.sourceId,
        name: 'Work Chrome',
        tree: [
          {
            name: 'Bookmarks bar',
            count: 2,
            children: [
              { name: 'A / B', count: 1, children: [] },
              // The same bookmark is in both, and counts once.
              { name: 'Dev', count: 1, children: [{ name: 'Ops', count: 1, children: [] }] },
            ],
          },
        ],
      },
    ],
  });
});

test('an undeclared field of a placement is dropped', async () => {
  assert.deepEqual((await app.inject('/probe/placement')).json(), { placements: [placementExample] });
});

test('they all need a session', async () => {
  for (const url of ['/v1/bookmarks', `/v1/bookmarks/${guideId}`, '/v1/folders']) {
    assert.equal((await app.inject(url)).statusCode, 401);
  }
});
