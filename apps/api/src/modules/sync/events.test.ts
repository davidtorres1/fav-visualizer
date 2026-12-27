import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, test } from 'node:test';
import type { ErrorEnvelope } from '@fav/shared';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { respondAfterLockWait } from '../../../test/helpers/locked-writes.ts';
import { createBookmark, createDevice, createSession } from '../../../test/helpers/seed.ts';
import { createSimDevice } from '../../../test/helpers/sim-device.ts';
import { asOwnerOf } from '../../../test/helpers/test-db.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';

const testApp = await buildTestApp();

const { app, db, clock } = testApp;

afterEach(async () => {
  await db`delete from bookmarks`;
  await db`delete from devices`;
});

async function pairSimDevice() {
  const seededDevice = await createDevice(db);

  return { ...seededDevice, ...createSimDevice(testApp, seededDevice) };
}

interface StoredBookmark {
  url: string;
  title: string;
  status: string;
  trashReason: string | null;
  placements: number;
}

async function readBookmarks(): Promise<StoredBookmark[]> {
  const bookmarkRows = await db<StoredBookmark[]>`
    select b.url, b.title, b.status, b.trash_reason, count(p.id) as placements
    from bookmarks b left join placements p on p.bookmark_id = b.id
    group by b.id
    order by b.url`;

  return bookmarkRows.map((bookmarkRow) => ({ ...bookmarkRow }));
}

const activeBookmark = (url: string, title = 'A bookmark', placements = 1): StoredBookmark => ({
  url,
  title,
  status: 'active',
  trashReason: null,
  placements,
});

/** Everything the sync writes, to prove a request changed nothing. */
async function dumpTables() {
  const [tableDump] = await db<{ dump: string }[]>`
    select concat(
      (select string_agg(b::text, ';' order by id) from bookmarks b),
      (select string_agg(p::text, ';' order by id) from placements p),
      (select string_agg(e::text, ';' order by event_id) from sync_events e)
    ) as dump`;

  return tableDump!.dump;
}

describe('created', () => {
  test('stores the bookmark and its placement', async () => {
    const chrome = await pairSimDevice();

    const syncResult = await chrome.sendEvents(
      chrome.created({
        nodeId: '42',
        parentNodeId: '7',
        url: 'https://blog.example.co.uk/post?utm_source=x',
        title: 'A post',
        folderPath: ['Bookmarks bar', 'Dev'],
        dateAdded: '2020-05-01T08:00:00.000Z',
      }),
    );

    assert.deepEqual(syncResult, { accepted: 1, duplicates: 0 });

    const [storedCopy] = await db`
      select b.normalized_url, b.url, b.title, b.domain, b.created_at,
             p.source_id, p.external_id, p.parent_external_id, p.folder_path, p.date_added
      from bookmarks b join placements p on p.bookmark_id = b.id`;

    assert.deepEqual(
      { ...storedCopy },
      {
        normalizedUrl: 'blog.example.co.uk/post',
        url: 'https://blog.example.co.uk/post?utm_source=x',
        title: 'A post',
        domain: 'example.co.uk',
        createdAt: new Date('2020-05-01T08:00:00.000Z'),
        sourceId: chrome.sourceId,
        externalId: '42',
        parentExternalId: '7',
        folderPath: ['Bookmarks bar', 'Dev'],
        dateAdded: new Date('2020-05-01T08:00:00.000Z'),
      },
    );
  });

  test('variants of one URL are one bookmark, which keeps the first URL and title', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(
      chrome.created({ nodeId: '1', url: 'http://www.x.com/a/?utm_source=1', title: 'First' }),
      chrome.created({ nodeId: '2', url: 'https://x.com/a', title: 'Second' }),
    );

    assert.deepEqual(await readBookmarks(), [activeBookmark('http://www.x.com/a/?utm_source=1', 'First', 2)]);
  });

  test('URLs the tool does not manage are accepted and ignored', async () => {
    const chrome = await pairSimDevice();

    const syncResult = await chrome.sendEvents(
      chrome.created({ nodeId: '1', url: 'javascript:alert("hi there")' }),
      chrome.created({ nodeId: '2', url: 'chrome://settings' }),
      chrome.changed({ nodeId: '1', title: 'Still ignored' }),
      chrome.removed({ nodeId: '1' }),
    );

    assert.deepEqual(syncResult, { accepted: 4, duplicates: 0 });
    assert.deepEqual(await readBookmarks(), []);
  });

  test('odd but real data is stored: NUL characters, half an emoji, the longest URL, a clock that runs ahead', async () => {
    const chrome = await pairSimDevice();

    const longUrl = `https://example.com/${randomBytes(3_000).toString('base64url')}`;

    await chrome.sendEvents(
      chrome.created({
        nodeId: '1',
        parentNodeId: '7',
        url: longUrl,
        title: 'a\u0000b\ud83d',
        folderPath: ['c\u0000d'],
        dateAdded: '9999-12-31T23:59:59.999Z',
      }),
    );

    const [storedCopy] = await db`
      select b.title, b.created_at, p.folder_path, p.external_id, p.parent_external_id
      from bookmarks b join placements p on p.bookmark_id = b.id`;

    assert.deepEqual(
      { ...storedCopy },
      { title: 'ab\ufffd', createdAt: clock.now(), folderPath: ['cd'], externalId: '1', parentExternalId: '7' },
    );
  });

  test('a node the server already has is updated, not duplicated', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(chrome.created({ nodeId: '1', url: 'https://a.example' }));
    await chrome.sendEvents(chrome.created({ nodeId: '1', url: 'https://b.example' }));

    assert.deepEqual(await readBookmarks(), [
      { ...activeBookmark('https://a.example', 'A bookmark', 0), status: 'trashed', trashReason: 'source_removed' },
      activeBookmark('https://b.example'),
    ]);
  });
});

describe('changed', () => {
  test('a new title reaches the placement and the bookmark', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(
      chrome.created({ nodeId: '1', url: 'https://a.example', title: 'Old' }),
      chrome.changed({ nodeId: '1', title: 'New' }),
    );

    assert.deepEqual(await readBookmarks(), [activeBookmark('https://a.example', 'New')]);

    const [placement] = await db<{ title: string }[]>`select title from placements`;

    assert.equal(placement?.title, 'New');
  });

  test('an older title edit loses to one made in the app', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(chrome.created({ nodeId: '1', url: 'https://a.example', title: 'Old' }));

    await db`update bookmarks set title = 'From the app', title_updated_at = ${clock.now()}`;

    const oneSecondEarlier = new Date(clock.now().getTime() - 1_000).toISOString();

    await chrome.sendEvents(chrome.changed({ nodeId: '1', title: 'Late', occurredAt: oneSecondEarlier }));

    assert.deepEqual(await readBookmarks(), [activeBookmark('https://a.example', 'From the app')]);
  });

  test('of two browser edits the newer one wins, also when the older one arrives last', async () => {
    const [chrome, brave] = [await pairSimDevice(), await pairSimDevice()];

    await chrome.sendEvents(chrome.created({ nodeId: '1', url: 'https://a.example', title: 'Old' }));
    await brave.sendEvents(brave.created({ nodeId: '1', url: 'https://a.example', title: 'Old' }));

    const offlineEdit = brave.changed({ nodeId: '1', title: 'Older edit' });

    clock.advance(1_000);

    await chrome.sendEvents(chrome.changed({ nodeId: '1', title: 'Newer edit' }));
    await brave.sendEvents(offlineEdit);

    assert.deepEqual(await readBookmarks(), [activeBookmark('https://a.example', 'Newer edit', 2)]);
  });

  test('an edit dated in the future does not block later ones', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(
      chrome.created({ nodeId: '1', url: 'https://a.example' }),
      chrome.changed({ nodeId: '1', title: 'From 2099', occurredAt: '2099-01-01T00:00:00.000Z' }),
    );

    clock.advance(1_000);

    await chrome.sendEvents(chrome.changed({ nodeId: '1', title: 'Later' }));

    assert.deepEqual(await readBookmarks(), [activeBookmark('https://a.example', 'Later')]);
  });

  test('changing the URL to one deleted in the app counts as saving it again', async () => {
    const chrome = await pairSimDevice();

    await createBookmark(db, { url: 'https://deleted.example' });

    await db`update bookmarks set status = 'trashed', trashed_at = ${clock.now()}, trash_reason = 'user'`;

    clock.advance(1_000);

    await chrome.sendEvents(
      chrome.created({ nodeId: '1', url: 'https://a.example', dateAdded: '2020-01-01T00:00:00.000Z' }),
      chrome.changed({ nodeId: '1', url: 'https://deleted.example' }),
    );

    assert.deepEqual((await readBookmarks())[1], activeBookmark('https://deleted.example'));
  });

  test('a new URL moves the placement and trashes the old bookmark if that was its last copy', async () => {
    const [chrome, brave] = [await pairSimDevice(), await pairSimDevice()];

    await chrome.sendEvents(
      chrome.created({ nodeId: '1', url: 'https://alone.example' }),
      chrome.created({ nodeId: '2', url: 'https://shared.example' }),
    );
    await brave.sendEvents(brave.created({ nodeId: '1', url: 'https://shared.example' }));

    await chrome.sendEvents(
      chrome.changed({ nodeId: '1', url: 'https://new-1.example' }),
      chrome.changed({ nodeId: '2', url: 'https://new-2.example' }),
    );

    assert.deepEqual(await readBookmarks(), [
      { ...activeBookmark('https://alone.example', 'A bookmark', 0), status: 'trashed', trashReason: 'source_removed' },
      activeBookmark('https://new-1.example'),
      activeBookmark('https://new-2.example'),
      activeBookmark('https://shared.example'),
    ]);
  });

  test('a URL variant only updates the placement', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(
      chrome.created({ nodeId: '1', url: 'http://a.example' }),
      chrome.changed({ nodeId: '1', url: 'https://www.a.example/' }),
    );

    assert.deepEqual(await readBookmarks(), [activeBookmark('http://a.example')]);

    const [placement] = await db<{ url: string }[]>`select url from placements`;

    assert.equal(placement?.url, 'https://www.a.example/');
  });

  test('a URL the tool does not manage removes the placement', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(
      chrome.created({ nodeId: '1', url: 'https://a.example' }),
      chrome.changed({ nodeId: '1', url: 'javascript:void(0)' }),
    );

    assert.equal((await readBookmarks())[0]?.status, 'trashed');
  });
});

describe('changed, for a node the server does not have', () => {
  const place = { parentNodeId: '7', folderPath: ['Bookmarks bar'], dateAdded: '2020-05-01T08:00:00.000Z' };

  test('adds the bookmark when its URL becomes one the tool manages', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(
      chrome.created({ nodeId: '1', url: 'javascript:void(0)' }),
      chrome.changed({ nodeId: '1', url: 'https://x.com/a', title: 'Now a page', ...place }),
      chrome.changed({ nodeId: '1', url: 'https://x.com/a', title: 'Renamed', ...place }),
    );

    assert.deepEqual(await readBookmarks(), [activeBookmark('https://x.com/a', 'Renamed')]);

    const [storedPlacement] = await db`select external_id, parent_external_id, folder_path, date_added from placements`;

    assert.deepEqual(
      { ...storedPlacement },
      {
        externalId: '1',
        parentExternalId: '7',
        folderPath: ['Bookmarks bar'],
        dateAdded: new Date('2020-05-01T08:00:00.000Z'),
      },
    );
  });

  test('ignores it when it does not say where the bookmark is', async () => {
    const chrome = await pairSimDevice();

    const syncResult = await chrome.sendEvents(chrome.changed({ nodeId: '1', url: 'https://x.com/a', title: 'A' }));

    assert.deepEqual(syncResult, { accepted: 1, duplicates: 0 });
    assert.deepEqual(await readBookmarks(), []);
  });

  test('renaming an older copy does not bring back a deleted bookmark', async () => {
    const chrome = await pairSimDevice();

    await createBookmark(db, { url: 'https://x.com/a', trashedAt: new Date('2024-01-01T00:00:00Z') });

    await chrome.sendEvents(chrome.changed({ nodeId: '1', url: 'https://x.com/a', title: 'Renamed', ...place }));

    assert.equal((await readBookmarks())[0]?.status, 'trashed');
  });
});

test('moved updates the folder', async () => {
  const chrome = await pairSimDevice();

  await chrome.sendEvents(
    chrome.created({ nodeId: '1', url: 'https://a.example' }),
    chrome.moved({ nodeId: '1', parentNodeId: '9', folderPath: ['Other bookmarks', 'Later'] }),
  );

  const [placement] = await db`select parent_external_id, folder_path from placements`;

  assert.deepEqual({ ...placement }, { parentExternalId: '9', folderPath: ['Other bookmarks', 'Later'] });
});

describe('removed', () => {
  test('scenario 5: removing the only copy trashes the bookmark', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(chrome.created({ nodeId: '1', url: 'https://a.example' }));
    await chrome.sendEvents(chrome.removed({ nodeId: '1' }));

    assert.deepEqual(await readBookmarks(), [
      { ...activeBookmark('https://a.example', 'A bookmark', 0), status: 'trashed', trashReason: 'source_removed' },
    ]);
  });

  test('a bookmark another browser still has stays active', async () => {
    const [chrome, brave] = [await pairSimDevice(), await pairSimDevice()];

    await chrome.sendEvents(chrome.created({ nodeId: '1', url: 'https://a.example' }));
    await brave.sendEvents(brave.created({ nodeId: '1', url: 'https://a.example' }));
    await chrome.sendEvents(chrome.removed({ nodeId: '1' }));

    assert.deepEqual(await readBookmarks(), [activeBookmark('https://a.example')]);
  });

  test('two browsers removing the last two copies at once still trash it', async () => {
    const [chrome, brave] = [await pairSimDevice(), await pairSimDevice()];

    const sharedUrls = Array.from({ length: 20 }, (_unused, urlIndex) => `https://${urlIndex}.example`);

    for (const simDevice of [chrome, brave]) {
      await simDevice.sendEvents(...sharedUrls.map((url, urlIndex) => simDevice.created({ nodeId: `${urlIndex}`, url })));
    }

    // One batch each, so that without the lock both transactions overlap.
    await Promise.all(
      [chrome, brave].map((simDevice) =>
        simDevice.sendEvents(...sharedUrls.map((_url, urlIndex) => simDevice.removed({ nodeId: `${urlIndex}` }))),
      ),
    );

    assert.deepEqual(new Set((await readBookmarks()).map(({ status }) => status)), new Set(['trashed']));
  });

  test('cutting and pasting a bookmark offline keeps it', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(chrome.created({ nodeId: '1', url: 'https://a.example' }));

    const cutAt = clock.now().toISOString();

    clock.advance(60_000);

    await chrome.sendEvents(
      chrome.removed({ nodeId: '1', occurredAt: cutAt }),
      chrome.created({ nodeId: '2', url: 'https://a.example', occurredAt: cutAt, dateAdded: cutAt }),
    );

    assert.deepEqual(await readBookmarks(), [activeBookmark('https://a.example')]);
  });
});

describe('a bookmark deleted in the app', () => {
  async function pairWithTrashedBookmark() {
    const chrome = await pairSimDevice();

    await chrome.sendEvents(chrome.created({ nodeId: '1', url: 'https://a.example', title: 'Old' }));

    await db`update bookmarks set status = 'trashed', trashed_at = ${clock.now()}, trash_reason = 'user'`;

    return chrome;
  }

  test('ignores changes and moves from a browser (rule 1)', async () => {
    const chrome = await pairWithTrashedBookmark();

    await chrome.sendEvents(
      chrome.changed({ nodeId: '1', title: 'New', url: 'https://b.example' }),
      chrome.moved({ nodeId: '1' }),
    );

    assert.deepEqual(await readBookmarks(), [
      { ...activeBookmark('https://a.example', 'Old'), status: 'trashed', trashReason: 'user' },
    ]);
  });

  test('comes back when the URL is saved again later (rule 2)', async () => {
    const chrome = await pairWithTrashedBookmark();

    clock.advance(1_000);

    await chrome.sendEvents(chrome.created({ nodeId: '2', url: 'https://a.example' }));

    assert.deepEqual(await readBookmarks(), [activeBookmark('https://a.example', 'Old', 2)]);
  });

  test('stays deleted after its last copy is removed, even if an older copy shows up', async () => {
    const chrome = await pairWithTrashedBookmark();

    const brave = await pairSimDevice();

    await chrome.sendEvents(chrome.removed({ nodeId: '1' }));

    await brave.sendEvents(
      brave.created({ nodeId: '5', url: 'https://a.example', dateAdded: '2020-01-01T00:00:00.000Z' }),
    );

    assert.deepEqual(await readBookmarks(), [
      { ...activeBookmark('https://a.example', 'Old'), status: 'trashed', trashReason: 'user' },
    ]);
  });

  test('stays deleted when an offline browser reports an older copy, which is still recorded', async () => {
    await pairWithTrashedBookmark();

    const brave = await pairSimDevice();

    await brave.sendEvents(
      brave.created({ nodeId: '5', url: 'https://a.example', dateAdded: '2020-01-01T00:00:00.000Z' }),
    );

    assert.deepEqual(await readBookmarks(), [
      { ...activeBookmark('https://a.example', 'Old', 2), status: 'trashed', trashReason: 'user' },
    ]);
  });
});

describe('batches', () => {
  test('scenario 7: the same batch twice changes nothing the second time', async () => {
    const chrome = await pairSimDevice();

    const eventBatch = [
      chrome.created({ nodeId: '1', url: 'https://a.example' }),
      chrome.changed({ nodeId: '1', title: 'New' }),
      chrome.created({ nodeId: '2', url: 'https://b.example' }),
      chrome.removed({ nodeId: '2' }),
    ];

    assert.deepEqual(await chrome.sendEvents(...eventBatch), { accepted: 4, duplicates: 0 });

    const tablesBefore = await dumpTables();

    clock.advance(5_000);

    assert.deepEqual(await chrome.sendEvents(...eventBatch), { accepted: 0, duplicates: 4 });
    assert.equal(await dumpTables(), tablesBefore);
  });

  test('a batch that fails halfway stores nothing, and works when resent', async () => {
    const chrome = await pairSimDevice();

    const eventBatch = [
      chrome.created({ nodeId: '1', url: 'https://a.example' }),
      chrome.created({ nodeId: '2', url: 'https://b.example', title: 'Refused' }),
    ];

    const tablesBefore = await dumpTables();

    await asOwnerOf(
      db,
      (ownerPool) => ownerPool`alter table placements add constraint placements_fault check (title <> 'Refused')`,
    );

    try {
      assert.equal((await chrome.postEvents(eventBatch)).statusCode, 500);
    } finally {
      await asOwnerOf(db, (ownerPool) => ownerPool`alter table placements drop constraint placements_fault`);
    }

    assert.equal(await dumpTables(), tablesBefore);
    assert.deepEqual(await chrome.sendEvents(...eventBatch), { accepted: 2, duplicates: 0 });
  });

  test('a browser disconnected while its batch waits is refused', async () => {
    const chrome = await pairSimDevice();

    const refusedResponse = await respondAfterLockWait(
      db,
      () => chrome.postEvents([chrome.created({ nodeId: '1', url: 'https://a.example' })]),
      () => db`update devices set revoked_at = ${clock.now()} where id = ${chrome.deviceId}`,
    );

    assert.equal(refusedResponse.statusCode, 401);
    assert.equal(refusedResponse.json<ErrorEnvelope>().error.code, 'DEVICE_REVOKED');
    assert.deepEqual(await readBookmarks(), []);
  });

  test('an id repeated within a batch counts once, whatever its case', async () => {
    const chrome = await pairSimDevice();

    const createdEvent = chrome.created({ nodeId: '1', url: 'https://a.example' });

    const syncResult = await chrome.sendEvents(
      { ...createdEvent, eventId: createdEvent.eventId.toUpperCase() },
      createdEvent,
    );

    assert.deepEqual(syncResult, { accepted: 1, duplicates: 1 });
    assert.equal((await readBookmarks()).length, 1);
  });

  test('two devices can use the same event id', async () => {
    const [chrome, brave] = [await pairSimDevice(), await pairSimDevice()];

    const createdEvent = chrome.created({ nodeId: '1', url: 'https://a.example' });

    await chrome.sendEvents(createdEvent);

    assert.deepEqual(await brave.sendEvents(createdEvent), { accepted: 1, duplicates: 0 });
  });

  test('a full batch of 500 fits, also with long URLs', async () => {
    const chrome = await pairSimDevice();

    const eventBatch = Array.from({ length: 500 }, (_unused, eventIndex) =>
      chrome.created({ nodeId: `${eventIndex}`, url: `https://${eventIndex}.example/${'a'.repeat(4_000)}` }),
    );

    assert.deepEqual(await chrome.sendEvents(...eventBatch), { accepted: 500, duplicates: 0 });
    assert.equal((await readBookmarks()).length, 500);
  });

  test('sets when the source last synced', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendEvents();

    const [syncedSource] = await db<{ lastSyncedAt: Date }[]>`
      select last_synced_at from sources where id = ${chrome.sourceId}`;

    assert.deepEqual(syncedSource?.lastSyncedAt, clock.now());
  });
});

test('events never touch bookmarks the browser does not have', async () => {
  const [chrome, brave] = [await pairSimDevice(), await pairSimDevice()];

  await createBookmark(db, { url: 'https://web-only.example' });

  await chrome.sendEvents(chrome.created({ nodeId: '1', url: 'https://a.example' }));

  // The same node id, but another browser's.
  await brave.sendEvents(brave.removed({ nodeId: '1' }), brave.changed({ nodeId: '1', title: 'Hijacked' }));

  assert.deepEqual(await readBookmarks(), [
    activeBookmark('https://a.example'),
    activeBookmark('https://web-only.example', 'A bookmark', 0),
  ]);
});

test('a web session cannot send events', async () => {
  const eventsResponse = await app.inject({
    method: 'POST',
    url: '/v1/sync/events',
    cookies: { [SESSION_COOKIE]: await createSession(db) },
    payload: { events: [] },
  });

  assert.equal(eventsResponse.statusCode, 401);
  assert.equal(eventsResponse.json<ErrorEnvelope>().error.code, 'UNAUTHENTICATED');
});
