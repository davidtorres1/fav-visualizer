import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';
import { PostgresError } from 'postgres';
import { createBookmark, createDevice, createPlacement } from '../../test/helpers/seed.ts';
import { createTestDb } from '../../test/helpers/test-db.ts';
import { newId } from '../lib/ids.ts';

const { db } = await createTestDb();

function violates(constraintName: string) {
  return (thrownError: unknown) => {
    assert.ok(thrownError instanceof PostgresError, String(thrownError));
    assert.equal(thrownError.constraint_name, constraintName);

    return true;
  };
}

async function countRows(tableName: 'devices' | 'sources' | 'placements' | 'bookmarks', rowId: string) {
  return (await db`select 1 from ${db(tableName)} where id = ${rowId}`).length;
}

describe('bookmarks', () => {
  test('a normalized URL is unique', async () => {
    await createBookmark(db, { url: 'http://www.example.com/a/?utm_source=x' });

    await assert.rejects(createBookmark(db, { url: 'https://example.com/a' }), violates('bookmarks_url_uq'));
  });

  test('a URL as long as the API allows can be stored, and is still unique', async () => {
    // Random, because Postgres compresses repetitive text before it measures an index entry.
    const longUrl = `https://example.com/?state=${randomBytes(3_000).toString('base64url')}`;

    await createBookmark(db, { url: longUrl });

    await assert.rejects(createBookmark(db, { url: longUrl }), violates('bookmarks_url_uq'));
  });

  test('trashed goes together with trashed_at and trash_reason', async () => {
    const bookmarkId = await createBookmark(db);

    const inconsistentUpdates = [
      db`update bookmarks set status = 'trashed' where id = ${bookmarkId}`,
      db`update bookmarks set status = 'trashed', trashed_at = now() where id = ${bookmarkId}`,
      db`update bookmarks set status = 'trashed', trash_reason = 'user' where id = ${bookmarkId}`,
      db`update bookmarks set trashed_at = now(), trash_reason = 'user' where id = ${bookmarkId}`,
    ];

    for (const inconsistentUpdate of inconsistentUpdates) {
      await assert.rejects(inconsistentUpdate, violates('bookmarks_trashed_consistent'));
    }

    await db`
      update bookmarks set status = 'trashed', trashed_at = now(), trash_reason = 'source_removed'
      where id = ${bookmarkId}`;
  });

  test('a new bookmark is active and waits for tagging', async () => {
    const [bookmarkRow] = await db<{ status: string; taggingStatus: string }[]>`
      select status, tagging_status from bookmarks where id = ${await createBookmark(db)}`;

    assert.deepEqual({ ...bookmarkRow }, { status: 'active', taggingStatus: 'pending' });
  });

  test('status, trash_reason and tagging_status only take known values', async () => {
    const bookmarkId = await createBookmark(db);

    await assert.rejects(
      db`update bookmarks set status = 'archived' where id = ${bookmarkId}`,
      violates('bookmarks_status_check'),
    );

    await assert.rejects(
      db`update bookmarks set status = 'trashed', trashed_at = now(), trash_reason = 'browser_removed'
         where id = ${bookmarkId}`,
      violates('bookmarks_trash_reason_check'),
    );

    await assert.rejects(
      db`update bookmarks set tagging_status = 'running' where id = ${bookmarkId}`,
      violates('bookmarks_tagging_status_check'),
    );
  });
});

describe('sources', () => {
  test('a browser source needs a device, and other kinds must not have one', async () => {
    await assert.rejects(
      db`insert into sources (id, kind, name) values (${newId()}, 'browser', 'No device')`,
      violates('sources_browser_has_device'),
    );

    const { deviceId } = await createDevice(db);

    await assert.rejects(
      db`insert into sources (id, kind, name, device_id, account_id)
         values (${newId()}, 'x', 'With device', ${deviceId}, 'account-0')`,
      violates('sources_browser_has_device'),
    );
  });

  test('a device has one source, and an account has one source per kind', async () => {
    const { deviceId } = await createDevice(db);

    await assert.rejects(
      db`insert into sources (id, kind, name, device_id) values (${newId()}, 'browser', 'Second', ${deviceId})`,
      violates('sources_device_uq'),
    );

    const insertAccount = () =>
      db`insert into sources (id, kind, name, account_id) values (${newId()}, 'x', 'X', 'account-1')`;

    await insertAccount();

    await assert.rejects(insertAccount(), violates('sources_account_uq'));
  });

  test('a source other than a browser needs an account', async () => {
    await assert.rejects(
      db`insert into sources (id, kind, name) values (${newId()}, 'x', 'No account')`,
      violates('sources_account_matches_kind'),
    );
  });

  test('a kind the tool does not know is refused', async () => {
    await assert.rejects(
      db`insert into sources (id, kind, name, account_id) values (${newId()}, 'pocket', 'Pocket', 'account-0')`,
      violates('sources_kind_check'),
    );
  });
});

test('a browser the tool does not know is refused', async () => {
  const { deviceId } = await createDevice(db);

  await assert.rejects(
    db`update devices set browser = 'firefox' where id = ${deviceId}`,
    violates('devices_browser_check'),
  );
});

describe('placements', () => {
  test('an external id is unique within its source only', async () => {
    const [firstDevice, secondDevice] = [await createDevice(db), await createDevice(db)];

    const bookmarkId = await createBookmark(db);

    await createPlacement(db, { bookmarkId, sourceId: firstDevice.sourceId, externalId: '42' });
    await createPlacement(db, { bookmarkId, sourceId: secondDevice.sourceId, externalId: '42' });

    await assert.rejects(
      createPlacement(db, { bookmarkId, sourceId: firstDevice.sourceId, externalId: '42' }),
      violates('placements_source_external_uq'),
    );
  });

  test('deleting a device takes its source and placements, not the bookmark', async () => {
    const { deviceId, sourceId } = await createDevice(db);

    const bookmarkId = await createBookmark(db);

    const placementId = await createPlacement(db, { bookmarkId, sourceId });

    await db`insert into sync_events (device_id, event_id) values (${deviceId}, ${newId()})`;

    await db`
      insert into sync_snapshot_nodes
        (device_id, snapshot_id, part, node_id, parent_node_id, url, title, folder_path, date_added)
      values (${deviceId}, ${newId()}, 1, '5', '1', 'https://example.com', 'A', ${['Bookmarks bar']}, now())`;

    await db`delete from devices where id = ${deviceId}`;

    assert.equal(await countRows('sources', sourceId), 0);
    assert.equal(await countRows('placements', placementId), 0);
    assert.equal(await countRows('bookmarks', bookmarkId), 1);
  });

  test('deleting a bookmark takes its placements, but not tombstones', async () => {
    const { sourceId } = await createDevice(db);

    const bookmarkId = await createBookmark(db);

    const placementId = await createPlacement(db, { bookmarkId, sourceId });

    const tombstoneId = await createPlacement(db, { bookmarkId: null, sourceId });

    await db`delete from bookmarks where id = ${bookmarkId}`;

    assert.equal(await countRows('placements', placementId), 0);
    assert.equal(await countRows('placements', tombstoneId), 1);
  });
});

test('every constraint is named on purpose, not by PostgreSQL', async () => {
  // PostgreSQL's own names end in these; ours use _pk, _fk and _uq.
  const generatedNames = await db<{ conname: string }[]>`
    select conname from pg_constraint
    where connamespace = 'public'::regnamespace and contype <> 'n' and conname ~ '_(pkey|fkey|key)$'`;

  assert.deepEqual(
    generatedNames.map(({ conname }) => conname),
    [],
  );
});
