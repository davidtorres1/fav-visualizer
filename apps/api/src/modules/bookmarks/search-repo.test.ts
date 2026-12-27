import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { createBookmark, createDevice, createPlacement } from '../../../test/helpers/seed.ts';
import { createTestDb } from '../../../test/helpers/test-db.ts';
import { encodeCursor } from '../../lib/cursor.ts';
import { decodeBookmarkCursor, type BookmarkSort } from './cursor.ts';
import { bookmarkSearchRepo, type BookmarkFilters } from './search-repo.ts';

const { db } = await createTestDb();

const searchRepo = bookmarkSearchRepo(db);

async function findTitles(filters: Partial<BookmarkFilters>, sort: BookmarkSort = 'title'): Promise<string[]> {
  const { bookmarkRows } = await searchRepo.search(
    { searchWords: [], status: 'active', ...filters },
    { sort, after: null, limit: 50 },
  );

  return bookmarkRows.map(({ title }) => title);
}

const searchFor = (...searchWords: string[]) => findTitles({ searchWords }, 'relevance');

const workChrome = await createDevice(db, { name: 'Work Chrome' });

const homeBrave = await createDevice(db, { name: 'Home Brave' });

const kubernetesGuide = 'Running Kubernetes in production: a practical guide for small teams';

const guideId = await createBookmark(db, { url: 'https://ops.example/guide', title: kubernetesGuide });

const docsId = await createBookmark(db, { url: 'https://kubernetes.example/docs', title: 'Pods and services' });

const recipeId = await createBookmark(db, { url: 'https://food.example/1', title: 'Recetas de cocina' });

await createBookmark(db, { url: 'https://food.example/2', title: 'Old recipe', trashedAt: new Date() });

await createPlacement(db, {
  bookmarkId: guideId,
  sourceId: workChrome.sourceId,
  folderPath: ['Bookmarks bar', 'Dev', 'Ops'],
});

await createPlacement(db, { bookmarkId: guideId, sourceId: homeBrave.sourceId, folderPath: ['Other bookmarks'] });

await createPlacement(db, { bookmarkId: docsId, sourceId: workChrome.sourceId, folderPath: ['Bookmarks bar', 'Dev'] });

await createPlacement(db, { bookmarkId: recipeId, sourceId: homeBrave.sourceId, folderPath: ['Bookmarks bar'] });

describe('searching', () => {
  test('a typo finds a word inside a long title, best match first', async () => {
    assert.deepEqual(await searchFor('kubernets'), [kubernetesGuide, 'Pods and services']);
  });

  test('swapped letters and the beginning of a word are enough', async () => {
    assert.deepEqual(await searchFor('prodcution'), [kubernetesGuide]);
    assert.deepEqual(await searchFor('rece'), ['Recetas de cocina']);
  });

  test('accents make no difference, in the title or in the search', async () => {
    const musicId = await createBookmark(db, { url: 'https://yt.test/1', title: 'Música clásica' });

    assert.deepEqual(await searchFor('musica'), ['Música clásica']);
    assert.deepEqual(await searchFor('clásicá', 'MUSICA'), ['Música clásica']);

    await db`delete from bookmarks where id = ${musicId}`;
  });

  test('an exact word, a short title and the title over the URL rank higher', async () => {
    const rankedTitles = ['Zebra', 'Everything about the zebra and other striped animals', 'Zebras', 'Stripes'];

    for (const [titleIndex, title] of rankedTitles.entries()) {
      const urlWord = title === 'Stripes' ? 'zebra' : 'animal';

      await createBookmark(db, { url: `https://rank.test/${urlWord}/${titleIndex}`, title });
    }

    const foundTitles = await searchFor('zebra');

    assert.deepEqual(foundTitles[0], 'Zebra');
    assert.deepEqual(foundTitles.at(-1), 'Stripes');
    assert.deepEqual(foundTitles.toSorted(), rankedTitles.toSorted());

    await db`delete from bookmarks where domain = 'rank.test'`;
  });

  test('every word must match, in the title or in the URL', async () => {
    assert.deepEqual(await searchFor('kubernetes', 'pods'), ['Pods and services']);
    assert.deepEqual(await searchFor('kubernetes', 'cocina'), []);
  });

  test('a word in the domain matches', async () => {
    assert.deepEqual(await searchFor('food'), ['Recetas de cocina']);
  });
});

describe('filters', () => {
  test('each one narrows the list', async () => {
    assert.deepEqual(await findTitles({}), ['Pods and services', 'Recetas de cocina', kubernetesGuide]);
    assert.deepEqual(await findTitles({ status: 'trashed' }), ['Old recipe']);
    assert.deepEqual(await findTitles({ domain: 'ops.example' }), [kubernetesGuide]);
    assert.deepEqual(await findTitles({ sourceId: homeBrave.sourceId }), ['Recetas de cocina', kubernetesGuide]);
    assert.deepEqual(await findTitles({ flag: 'low_value' }), []);
  });

  test('a folder includes its subfolders, but not folders that only share the start of the name', async () => {
    assert.deepEqual(await findTitles({ folderPath: ['Bookmarks bar', 'Dev'] }), ['Pods and services', kubernetesGuide]);
    assert.deepEqual(await findTitles({ folderPath: ['Bookmarks bar', 'De'] }), []);
  });

  test('they combine, and source and folder must match in the same copy', async () => {
    assert.deepEqual(await findTitles({ searchWords: ['kubernets'], sourceId: homeBrave.sourceId }), [kubernetesGuide]);
    assert.deepEqual(
      await findTitles({ sourceId: homeBrave.sourceId, folderPath: ['Bookmarks bar', 'Dev'] }),
      [],
    );
  });
});

test('each bookmark lists its sources once', async () => {
  await createPlacement(db, { bookmarkId: guideId, sourceId: workChrome.sourceId, folderPath: ['Other bookmarks'] });

  const { bookmarkRows } = await searchRepo.search(
    { searchWords: [], status: 'active', domain: 'ops.example' },
    { sort: 'created', after: null, limit: 10 },
  );

  assert.deepEqual(bookmarkRows[0]?.sourceIds.toSorted(), [workChrome.sourceId, homeBrave.sourceId].toSorted());
});

describe('paging', () => {
  // Many ties, and dates that differ by less than a `Date` can hold.
  before(async () => {
    await db`
      insert into bookmarks (id, normalized_url, url, title, domain, created_at)
      select gen_random_uuid(), 'https://paged.test/' || n, 'https://paged.test/' || n,
             case when n % 3 = 0 then 'Ápaged Same title' else 'paged title ' || n % 50 end, 'paged.test',
             '2026-01-01T00:00:00Z'::timestamptz + (n / 2) * interval '1 microsecond'
      from generate_series(1, 120) as n`;
  });

  for (const sort of ['created', 'title', 'relevance'] as const) {
    test(`by ${sort} returns each of 120 bookmarks once, in order`, async () => {
      const filters = { searchWords: ['paged'], status: 'active' as const, domain: 'paged.test' };

      const wholeList = await searchRepo.search(filters, { sort, after: null, limit: 200 });

      const pagedIds: string[] = [];

      const pageSizes: number[] = [];

      let cursorText: string | null = null;

      do {
        const { bookmarkRows, nextCursor } = await searchRepo.search(filters, {
          sort,
          after: cursorText === null ? null : decodeBookmarkCursor(cursorText, sort),
          // Small enough to end inside a group of equal titles.
          limit: 25,
        });

        pagedIds.push(...bookmarkRows.map(({ id }) => id));

        pageSizes.push(bookmarkRows.length);

        cursorText = nextCursor && encodeCursor(nextCursor);
      } while (cursorText !== null);

      assert.deepEqual(pageSizes, [25, 25, 25, 25, 20]);
      assert.equal(new Set(pagedIds).size, 120);
      assert.deepEqual(
        pagedIds,
        wholeList.bookmarkRows.map(({ id }) => id),
      );
    });
  }

  test('a list that ends exactly with the page has no next one', async () => {
    const { nextCursor } = await searchRepo.search(
      { searchWords: [], status: 'active', domain: 'paged.test' },
      { sort: 'created', after: null, limit: 120 },
    );

    assert.equal(nextCursor, null);
  });

  test('a cursor that was tampered with, or is for another sort, is refused', () => {
    const titleCursor = encodeCursor({ sort: 'title', key: 'a', id: guideId });

    const badDates = [
      'soon',
      '0000-01-01T00:00:00.000000Z',
      '2026-13-01T00:00:00.000000Z',
      '2026-01-01T00:00:00.000000+16:00',
      `2026-01-01T00:00:00.${'1'.repeat(300)}Z`,
    ].map((key) => Buffer.from(JSON.stringify({ sort: 'created', key, id: guideId })).toString('base64url'));

    for (const badCursor of ['', 'nonsense', titleCursor, ...badDates]) {
      assert.throws(() => decodeBookmarkCursor(badCursor, 'created'), { code: 'VALIDATION_FAILED' });
    }
  });
});
