import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { PostgresError } from 'postgres';
import { createBookmark } from '../../test/helpers/seed.ts';
import { createTestDb } from '../../test/helpers/test-db.ts';

const { db } = await createTestDb();

const sha256 = (text: string) => createHash('sha256').update(text).digest();

/** Inserts it, or replaces it as fetching again would. */
async function storeExcerpt(bookmarkId: string, excerpt: string | null, origin = 'fetch') {
  await db`
    insert into page_content (bookmark_id, origin, excerpt, content_hash)
    values (${bookmarkId}, ${origin}, ${excerpt}, ${excerpt === null ? null : sha256(excerpt)})
    on conflict (bookmark_id) do update
      set excerpt = excluded.excerpt, content_hash = excluded.content_hash`;
}

async function findIds(searchText: string): Promise<string[]> {
  const foundRows = await db<{ id: string }[]>`
    select id from bookmarks where search @@ websearch_to_tsquery('simple', ${searchText})`;

  return foundRows.map(({ id }) => id);
}

test('a bookmark is found by a word that is only in its excerpt, and is not marked as changed', async () => {
  const bookmarkId = await createBookmark(db, { title: 'A page' });

  const readUpdatedAt = () => db`select updated_at from bookmarks where id = ${bookmarkId}`;

  const [rowBefore] = await readUpdatedAt();

  await storeExcerpt(bookmarkId, 'About Fotosíntesis in plants');

  assert.deepEqual(await findIds('fotosintesis'), [bookmarkId]);
  assert.deepEqual((await readUpdatedAt())[0], rowBefore);
});

test('the search follows a changed excerpt, and keeps it when the title changes', async () => {
  const bookmarkId = await createBookmark(db, { title: 'Animals' });

  await storeExcerpt(bookmarkId, 'giraffe');
  await storeExcerpt(bookmarkId, 'elephant');

  assert.deepEqual(await findIds('giraffe'), []);
  assert.deepEqual(await findIds('elephant'), [bookmarkId]);

  await db`update bookmarks set title = 'Beasts' where id = ${bookmarkId}`;

  assert.deepEqual(await findIds('beasts elephant'), [bookmarkId]);

  await storeExcerpt(bookmarkId, null);

  assert.deepEqual(await findIds('elephant'), []);
  assert.deepEqual(await findIds('beasts'), [bookmarkId]);
});

test('a word in the title or the domain ranks above one in the excerpt', async () => {
  const inExcerpt = await createBookmark(db, { url: 'https://one.example/', title: 'One' });

  await storeExcerpt(inExcerpt, 'zebra');

  const inDomain = await createBookmark(db, { url: 'https://zebra.example/', title: 'Two' });

  const inTitle = await createBookmark(db, { url: 'https://three.example/', title: 'Zebra' });

  const rankedRows = await db<{ id: string }[]>`
    select id
    from bookmarks, websearch_to_tsquery('simple', 'zebra') as query
    where search @@ query
    order by ts_rank(search, query) desc`;

  assert.deepEqual(
    rankedRows.map(({ id }) => id),
    [inTitle, inDomain, inExcerpt],
  );
});

test('goes with its bookmark, and only takes known origins and a hash with every excerpt', async () => {
  const bookmarkId = await createBookmark(db);

  const violates = (constraintName: string) => (thrownError: unknown) => {
    assert.ok(thrownError instanceof PostgresError, String(thrownError));
    assert.equal(thrownError.constraint_name, constraintName);

    return true;
  };

  await assert.rejects(storeExcerpt(bookmarkId, 'text', 'guess'), violates('page_content_origin_check'));
  await assert.rejects(
    db`insert into page_content (bookmark_id, origin, excerpt) values (${bookmarkId}, 'fetch', 'text')`,
    violates('page_content_hash_with_excerpt'),
  );

  await storeExcerpt(bookmarkId, 'text', 'source');

  await db`delete from bookmarks where id = ${bookmarkId}`;

  assert.equal((await db`select 1 from page_content where bookmark_id = ${bookmarkId}`).length, 0);
});
