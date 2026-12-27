import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import type { ErrorEnvelope, SnapshotNode } from '@fav/shared';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { respondAfterLockWait } from '../../../test/helpers/locked-writes.ts';
import { createBookmark, createDevice } from '../../../test/helpers/seed.ts';
import { createSimDevice } from '../../../test/helpers/sim-device.ts';
import { asOwnerOf } from '../../../test/helpers/test-db.ts';
import { newId } from '../../lib/ids.ts';

const testApp = await buildTestApp();

const { db, clock } = testApp;

afterEach(async () => {
  await db`delete from bookmarks`;
  await db`delete from devices`;
});

async function pairSimDevice() {
  const seededDevice = await createDevice(db);

  return { ...seededDevice, ...createSimDevice(testApp, seededDevice) };
}

/** `[url, title, status, trash reason, copies]` for every bookmark. */
async function readBookmarks() {
  const bookmarkRows = await db<{ summary: [string, string, string, string | null, number] }[]>`
    select jsonb_build_array(b.url, b.title, b.status, b.trash_reason, count(p.id)) as summary
    from bookmarks b left join placements p on p.bookmark_id = b.id
    group by b.id
    order by b.url`;

  return bookmarkRows.map((bookmarkRow) => bookmarkRow.summary);
}

async function countStagedNodes() {
  return (await db`select 1 from sync_snapshot_nodes`).length;
}

describe('reconcile', () => {
  test('scenario 1: overlapping snapshots of two browsers merge into shared bookmarks', async () => {
    const [chrome, brave] = [await pairSimDevice(), await pairSimDevice()];

    const chromeCounts = await chrome.sendSnapshot([
      chrome.node({ nodeId: '1', url: 'https://shared.example/?utm_source=x', title: 'Shared' }),
      chrome.node({ nodeId: '2', url: 'https://chrome.example' }),
    ]);

    const braveCounts = await brave.sendSnapshot([
      brave.node({ nodeId: '1', url: 'http://www.shared.example', title: 'Shared too' }),
      brave.node({ nodeId: '2', url: 'https://brave.example' }),
    ]);

    assert.deepEqual(chromeCounts, { created: 2, updated: 0, removed: 0 });
    assert.deepEqual(braveCounts, { created: 2, updated: 0, removed: 0 });
    assert.deepEqual(await readBookmarks(), [
      ['https://brave.example', 'A bookmark', 'active', null, 1],
      ['https://chrome.example', 'A bookmark', 'active', null, 1],
      ['https://shared.example/?utm_source=x', 'Shared', 'active', null, 2],
    ]);
  });

  test('stores every field, and copies of one URL are named by the oldest', async () => {
    const chrome = await pairSimDevice();

    await chrome.sendSnapshot([
      chrome.node({ nodeId: '1', url: 'https://a.example', title: 'Newer' }),
      chrome.node({
        nodeId: '2',
        parentNodeId: '7',
        url: 'https://a.example/',
        title: 'Old\u0000est',
        folderPath: [],
        dateAdded: '2015-01-01T00:00:00.000Z',
      }),
    ]);

    const [oldestCopy] = await db`
      select b.title as bookmark_title, b.created_at, p.parent_external_id, p.url, p.title, p.folder_path, p.date_added
      from placements p join bookmarks b on b.id = p.bookmark_id
      where p.external_id = '2'`;

    assert.deepEqual(
      { ...oldestCopy },
      {
        bookmarkTitle: 'Oldest',
        createdAt: new Date('2015-01-01T00:00:00.000Z'),
        parentExternalId: '7',
        url: 'https://a.example/',
        title: 'Oldest',
        folderPath: [],
        dateAdded: new Date('2015-01-01T00:00:00.000Z'),
      },
    );
  });

  test('a later snapshot applies only what changed', async () => {
    const chrome = await pairSimDevice();

    const firstNodes = [
      chrome.node({ nodeId: '1', url: 'https://kept.example' }),
      chrome.node({ nodeId: '2', url: 'https://retitled.example', title: 'Old' }),
      chrome.node({ nodeId: '3', url: 'https://removed.example' }),
    ];

    await chrome.sendSnapshot(firstNodes);

    clock.advance(1_000);

    assert.deepEqual(await chrome.sendSnapshot([firstNodes[0]!, { ...firstNodes[1]!, title: 'New' }]), {
      created: 0,
      updated: 1,
      removed: 1,
    });
    assert.deepEqual(await readBookmarks(), [
      ['https://kept.example', 'A bookmark', 'active', null, 1],
      ['https://removed.example', 'A bookmark', 'trashed', 'source_removed', 0],
      ['https://retitled.example', 'New', 'active', null, 1],
    ]);
  });

  test('moved nodes, changed URLs and URLs the tool does not manage', async () => {
    const chrome = await pairSimDevice();

    const [movedNode, relinkedNode, scriptNode] = [
      chrome.node({ nodeId: '1', url: 'https://moved.example' }),
      chrome.node({ nodeId: '2', url: 'https://before.example' }),
      chrome.node({ nodeId: '3', url: 'https://script.example' }),
    ];

    await chrome.sendSnapshot([movedNode, relinkedNode, scriptNode]);

    const reconcileCounts = await chrome.sendSnapshot([
      { ...movedNode, parentNodeId: '9', folderPath: ['Other bookmarks'] },
      { ...relinkedNode, url: 'https://after.example' },
      { ...scriptNode, url: 'javascript:void(0)' },
      chrome.node({ nodeId: '4', url: 'chrome://settings' }),
    ]);

    assert.deepEqual(reconcileCounts, { created: 0, updated: 2, removed: 1 });
    assert.deepEqual(await readBookmarks(), [
      ['https://after.example', 'A bookmark', 'active', null, 1],
      ['https://before.example', 'A bookmark', 'trashed', 'source_removed', 0],
      ['https://moved.example', 'A bookmark', 'active', null, 1],
      ['https://script.example', 'A bookmark', 'trashed', 'source_removed', 0],
    ]);

    const [movedPlacement] = await db`
      select parent_external_id, folder_path from placements where external_id = '1'`;

    assert.deepEqual({ ...movedPlacement }, { parentExternalId: '9', folderPath: ['Other bookmarks'] });
  });

  test('a title edited in the app survives a snapshot', async () => {
    const chrome = await pairSimDevice();

    const snapshotNode = chrome.node({ nodeId: '1', url: 'https://a.example', title: 'Old' });

    await chrome.sendSnapshot([snapshotNode]);

    await db`update bookmarks set title = 'From the app', title_updated_at = ${clock.now()}`;

    await chrome.sendSnapshot([{ ...snapshotNode, title: 'Drifted' }]);

    assert.deepEqual(await readBookmarks(), [['https://a.example', 'From the app', 'active', null, 1]]);
  });

  test('a bookmark deleted in the app stays deleted, unless the browser saved it again later', async () => {
    const chrome = await pairSimDevice();

    const deletedNodes = [
      chrome.node({ nodeId: '1', url: 'https://known.example' }),
      chrome.node({ nodeId: '2', url: 'https://saved-again.example' }),
    ];

    await chrome.sendSnapshot(deletedNodes);

    await createBookmark(db, { url: 'https://older-copy.example', trashedAt: clock.now() });

    await db`
      update bookmarks set status = 'trashed', trashed_at = ${clock.now()}, trash_reason = 'user'
      where status = 'active'`;

    const olderCopy = chrome.node({
      nodeId: '3',
      url: 'https://older-copy.example',
      dateAdded: '2020-01-01T00:00:00.000Z',
    });

    clock.advance(1_000);

    await chrome.sendSnapshot([
      { ...deletedNodes[0]!, title: 'Edited' },
      deletedNodes[1]!,
      olderCopy,
      chrome.node({ nodeId: '4', url: 'https://saved-again.example' }),
    ]);

    assert.deepEqual(await readBookmarks(), [
      ['https://known.example', 'A bookmark', 'trashed', 'user', 1],
      ['https://older-copy.example', 'A bookmark', 'trashed', 'user', 1],
      ['https://saved-again.example', 'A bookmark', 'active', null, 2],
    ]);
  });

  test('a URL changed to one deleted in the app counts as saving it again', async () => {
    const chrome = await pairSimDevice();

    const editedNode = chrome.node({ nodeId: '1', url: 'https://before.example' });

    await chrome.sendSnapshot([editedNode]);

    clock.advance(1_000);

    await createBookmark(db, { url: 'https://deleted.example', trashedAt: clock.now() });

    clock.advance(1_000);

    await chrome.sendSnapshot([{ ...editedNode, url: 'https://deleted.example' }]);

    assert.deepEqual(await readBookmarks(), [
      ['https://before.example', 'A bookmark', 'trashed', 'source_removed', 0],
      ['https://deleted.example', 'A bookmark', 'active', null, 1],
    ]);
  });

  test('two browsers emptied at once trash what they shared', async () => {
    const [chrome, brave] = [await pairSimDevice(), await pairSimDevice()];

    const sharedNodes = Array.from({ length: 50 }, (_unused, nodeIndex) =>
      chrome.node({ nodeId: `${nodeIndex}`, url: `https://${nodeIndex}.example` }),
    );

    await chrome.sendSnapshot(sharedNodes);
    await brave.sendSnapshot(sharedNodes);

    await Promise.all([chrome.sendSnapshot([]), brave.sendSnapshot([])]);

    assert.deepEqual(new Set((await readBookmarks()).map(([, , status]) => status)), new Set(['trashed']));
  });

  test('a reconcile that fails halfway changes nothing, and works when resent', async () => {
    const chrome = await pairSimDevice();

    const keptNode = chrome.node({ nodeId: '1', url: 'https://kept.example' });

    await chrome.sendSnapshot([keptNode]);

    const bookmarksBefore = await readBookmarks();

    const failingPart = {
      snapshotId: newId(),
      part: 1,
      totalParts: 1,
      nodes: [chrome.node({ nodeId: '2', url: 'https://new.example', title: 'Refused' })],
    };

    await asOwnerOf(
      db,
      (ownerPool) => ownerPool`alter table placements add constraint placements_fault check (title <> 'Refused')`,
    );

    try {
      assert.equal((await chrome.postSnapshotPart(failingPart)).statusCode, 500);
    } finally {
      await asOwnerOf(db, (ownerPool) => ownerPool`alter table placements drop constraint placements_fault`);
    }

    assert.deepEqual(await readBookmarks(), bookmarksBefore);
    assert.deepEqual((await chrome.postSnapshotPart(failingPart)).json(), { created: 1, updated: 0, removed: 1 });
  });

  test('a browser disconnected while its snapshot waits is refused', async () => {
    const chrome = await pairSimDevice();

    const refusedResponse = await respondAfterLockWait(
      db,
      () => chrome.postSnapshotPart({ snapshotId: newId(), part: 1, totalParts: 1, nodes: [] }),
      () => db`update devices set revoked_at = ${clock.now()} where id = ${chrome.deviceId}`,
    );

    assert.equal(refusedResponse.json<ErrorEnvelope>().error.code, 'DEVICE_REVOKED');
  });

  test('an empty browser removes only its own copies', async () => {
    const [chrome, brave] = [await pairSimDevice(), await pairSimDevice()];

    await chrome.sendSnapshot([chrome.node({ nodeId: '1', url: 'https://shared.example' })]);
    await brave.sendSnapshot([brave.node({ nodeId: '1', url: 'https://shared.example' })]);

    assert.deepEqual(await chrome.sendSnapshot([]), { created: 0, updated: 0, removed: 1 });
    assert.deepEqual(await readBookmarks(), [['https://shared.example', 'A bookmark', 'active', null, 1]]);
  });
});

describe('parts', () => {
  test('6,000 nodes in 3 parts, twice', async () => {
    const chrome = await pairSimDevice();

    const manyNodes = Array.from({ length: 6_000 }, (_unused, nodeIndex) =>
      chrome.node({ nodeId: `${nodeIndex}`, url: `https://site-${nodeIndex}.example/page` }),
    );

    assert.deepEqual(await chrome.sendSnapshot(manyNodes), { created: 6_000, updated: 0, removed: 0 });
    assert.deepEqual(await chrome.sendSnapshot(manyNodes), { created: 0, updated: 0, removed: 0 });
    assert.equal(await countStagedNodes(), 0);
  });

  async function startTwoPartSnapshot() {
    const chrome = await pairSimDevice();

    const [firstNode, secondNode] = [
      chrome.node({ nodeId: '1', url: 'https://a.example' }),
      chrome.node({ nodeId: '2', url: 'https://b.example' }),
    ];

    const partFields = { snapshotId: newId(), totalParts: 2 };

    return {
      ...chrome,
      sendFirst: () => chrome.postSnapshotPart({ ...partFields, part: 1, nodes: [firstNode] }),
      sendLast: (nodes: SnapshotNode[] = [secondNode]) =>
        chrome.postSnapshotPart({ ...partFields, part: 2, appFolderNodeId: '77', nodes }),
    };
  }

  test('a resent part counts once, and a resent last part changes nothing', async () => {
    const twoPartDevice = await startTwoPartSnapshot();

    await twoPartDevice.sendFirst();
    await twoPartDevice.sendFirst();

    assert.equal(await countStagedNodes(), 1);
    assert.deepEqual((await twoPartDevice.sendLast()).json(), { created: 2, updated: 0, removed: 0 });

    const bookmarksBefore = await readBookmarks();

    const resentResponse = await twoPartDevice.sendLast();

    assert.equal(resentResponse.statusCode, 200);
    assert.deepEqual(resentResponse.json(), { created: 0, updated: 0, removed: 0 });
    assert.deepEqual(await readBookmarks(), bookmarksBefore);
    assert.equal(await countStagedNodes(), 0);
  });

  test('the last part sent twice at once applies once', async () => {
    const twoPartDevice = await startTwoPartSnapshot();

    await twoPartDevice.sendFirst();

    const lastResponses = await Promise.all([twoPartDevice.sendLast(), twoPartDevice.sendLast()]);

    assert.deepEqual(
      lastResponses.map((lastResponse) => lastResponse.json<{ created: number }>().created).sort(),
      [0, 2],
    );
  });

  test('a missing part is refused without touching anything, and the snapshot can still finish', async () => {
    const twoPartDevice = await startTwoPartSnapshot();

    const incompleteResponse = await twoPartDevice.sendLast();

    assert.equal(incompleteResponse.statusCode, 409);
    assert.equal(incompleteResponse.json<ErrorEnvelope>().error.code, 'SNAPSHOT_INCOMPLETE');
    assert.deepEqual(await readBookmarks(), []);

    await twoPartDevice.sendFirst();

    assert.deepEqual((await twoPartDevice.sendLast()).json(), { created: 2, updated: 0, removed: 0 });
  });

  test('the right number of parts is not enough: they must be the right ones', async () => {
    const chrome = await pairSimDevice();

    const syncedNodes = ['1', '2', '3'].map((nodeId) => chrome.node({ nodeId, url: `https://${nodeId}.example` }));

    await chrome.sendSnapshot(syncedNodes);

    const bookmarksBefore = await readBookmarks();

    const snapshotId = newId();

    await chrome.postSnapshotPart({ snapshotId, part: 3, totalParts: 4, nodes: [syncedNodes[2]!] });

    const shortenedResponse = await chrome.postSnapshotPart({
      snapshotId,
      part: 2,
      totalParts: 2,
      nodes: [syncedNodes[1]!],
    });

    assert.equal(shortenedResponse.statusCode, 409);
    assert.deepEqual(await readBookmarks(), bookmarksBefore);
  });

  test('a late part of an old snapshot leaves the new one alone', async () => {
    const twoPartDevice = await startTwoPartSnapshot();

    await twoPartDevice.sendFirst();

    await twoPartDevice.postSnapshotPart({
      snapshotId: newId(),
      part: 2,
      totalParts: 3,
      nodes: [twoPartDevice.node({ nodeId: '9', url: 'https://old.example' })],
    });

    assert.equal((await twoPartDevice.sendLast()).statusCode, 200);
  });

  test('a new snapshot drops what the device left unfinished, not what others did', async () => {
    const [twoPartDevice, otherDevice] = [await startTwoPartSnapshot(), await startTwoPartSnapshot()];

    await twoPartDevice.sendFirst();
    await otherDevice.sendFirst();
    await twoPartDevice.sendSnapshot([]);

    assert.equal(await countStagedNodes(), 1);
    assert.equal((await otherDevice.sendLast()).statusCode, 200);
  });

  test('a part number past the total is refused', async () => {
    const chrome = await pairSimDevice();

    const partResponse = await chrome.postSnapshotPart({ snapshotId: newId(), part: 3, totalParts: 2, nodes: [] });

    assert.equal(partResponse.statusCode, 400);
  });

  test('saves the app folder and when the source last synced', async () => {
    const twoPartDevice = await startTwoPartSnapshot();

    await twoPartDevice.sendFirst();
    await twoPartDevice.sendLast();

    const [syncedDevice] = await db`
      select d.app_folder_node_id, s.last_synced_at
      from devices d join sources s on s.device_id = d.id
      where d.id = ${twoPartDevice.deviceId}`;

    assert.deepEqual({ ...syncedDevice }, { appFolderNodeId: '77', lastSyncedAt: clock.now() });
  });
});
