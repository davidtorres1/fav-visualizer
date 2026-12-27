import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { createBookmark } from '../../test/helpers/seed.ts';
import { asOwnerOf, createFreshDatabase, createTestDb } from '../../test/helpers/test-db.ts';
import { createDb, type Db } from './client.ts';
import { migrate, MIGRATIONS_DIR } from './migrate.ts';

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
    const freshDatabase = await createFreshDatabase();

    const olderMigrations = await mkdtemp(path.join(tmpdir(), 'fav-migrations-'));

    const ownerPool = createDb({ DATABASE_URL: freshDatabase.url }, 'fav-migrate', { maxConnections: 1 });

    try {
      for (const fileName of (await readdir(MIGRATIONS_DIR)).filter((name) => name < '0003')) {
        await copyFile(path.join(MIGRATIONS_DIR, fileName), path.join(olderMigrations, fileName));
      }

      await migrate(ownerPool, { dir: olderMigrations });

      const bookmarkId = await createBookmark(ownerPool, { title: 'Older bookmark' });

      const readUpdatedAt = () => ownerPool`select updated_at from bookmarks where id = ${bookmarkId}`;

      const [rowBefore] = await readUpdatedAt();

      await migrate(ownerPool);

      assert.deepEqual(await findIds(ownerPool, 'older'), [bookmarkId]);
      assert.deepEqual((await readUpdatedAt())[0], rowBefore);
    } finally {
      await ownerPool.end();

      await freshDatabase.drop();

      await rm(olderMigrations, { recursive: true });
    }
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
