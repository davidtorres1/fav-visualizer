import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { withOlderDb } from '../../test/helpers/older-db.ts';
import { createBookmark } from '../../test/helpers/seed.ts';
import { asOwnerOf, createTestDb } from '../../test/helpers/test-db.ts';
import type { Db } from './client.ts';

const { db } = await createTestDb();

async function findIds(searchDb: Db, searchText: string): Promise<string[]> {
  const foundRows = await searchDb<{ id: string }[]>`
    select id from bookmarks where search @@ websearch_to_tsquery('simple', ${searchText})`;

  return foundRows.map(({ id }) => id);
}

describe('the search column', () => {
  test('has the words of the title and of the domain', async () => {
    const bookmarkId = await createBookmark(db, {
      url: 'https://docs.my-kubernetes.example/intro',
      title: 'Programación con Pods',
    });

    assert.deepEqual(await findIds(db, 'programacion'), [bookmarkId]);
    assert.deepEqual(await findIds(db, 'kubernetes'), [bookmarkId]);
    assert.deepEqual(await findIds(db, 'intro'), []);
  });

  test('ranks a word in the title above the same word in the domain', async () => {
    const inDomain = await createBookmark(db, { url: 'https://zebra.example/1', title: 'Something else' });

    const inTitle = await createBookmark(db, { url: 'https://other.example/1', title: 'All about the zebra' });

    const rankedRows = await db<{ id: string }[]>`
      select id
      from bookmarks, websearch_to_tsquery('simple', 'zebra') as query
      where search @@ query
      order by ts_rank(search, query) desc`;

    assert.deepEqual(
      rankedRows.map(({ id }) => id),
      [inTitle, inDomain],
    );
  });

  test('follows a changed title and domain', async () => {
    const bookmarkId = await createBookmark(db, { title: 'Giraffe' });

    await db`update bookmarks set title = 'Elephant' where id = ${bookmarkId}`;

    assert.deepEqual(await findIds(db, 'giraffe'), []);
    assert.deepEqual(await findIds(db, 'elephant'), [bookmarkId]);

    await db`update bookmarks set domain = 'savanna.example' where id = ${bookmarkId}`;

    assert.deepEqual(await findIds(db, 'savanna'), [bookmarkId]);
  });

  test('is filled in for rows from before the migration, without marking them as changed', async () => {
    await withOlderDb('0003', async (ownerDb, applyRest) => {
      const bookmarkId = await createBookmark(ownerDb, { title: 'Older bookmark' });

      const readUpdatedAt = () => ownerDb`select updated_at from bookmarks where id = ${bookmarkId}`;

      const [rowBefore] = await readUpdatedAt();

      await applyRest();

      assert.deepEqual(await findIds(ownerDb, 'older'), [bookmarkId]);
      assert.deepEqual((await readUpdatedAt())[0], rowBefore);
    });
  });
});

test('typos and words are looked up through the indexes', async () => {
  await db`
    insert into bookmarks (id, normalized_url, url, title, domain)
    select gen_random_uuid(), 'https://site.example/' || md5(n::text), 'https://site.example/' || n, md5(n::text), 'site.example'
    from generate_series(1, 20000) as n`;

  await asOwnerOf(db, (ownerPool) => ownerPool`vacuum analyze bookmarks`);

  const explainPlan = async (condition: ReturnType<typeof db>) => {
    const planRows = await db<{ 'QUERY PLAN': string }[]>`explain select id from bookmarks where ${condition}`;

    return planRows.map((planRow) => Object.values(planRow)[0]).join('\n');
  };

  assert.match(await explainPlan(db`search_title %> 'kubernets'`), /bookmarks_search_title_trgm_idx/);
  assert.match(await explainPlan(db`normalized_url %> 'kubernets'`), /bookmarks_url_trgm_idx/);
  assert.match(
    await explainPlan(db`search @@ websearch_to_tsquery('simple', 'kubernetes')`),
    /bookmarks_search_idx/,
  );
});
