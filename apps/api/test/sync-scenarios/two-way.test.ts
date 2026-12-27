import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import type { BookmarkDetail } from '@fav/shared';
import { SESSION_COOKIE } from '../../src/plugins/auth.ts';
import { buildTestApp } from '../helpers/app.ts';
import { createDevice, createSession } from '../helpers/seed.ts';
import { createSimBrowser, type SimBrowser } from '../helpers/sim-browser.ts';

// Stories of the app and several browsers (TD §8 "Sync scenarios").

const testApp = await buildTestApp();

const { app, db, clock } = testApp;

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

const PAGE_URL = 'https://a.example/';

const OTHER_URL = 'https://b.example/';

afterEach(async () => {
  await db`delete from bookmarks`;
  await db`delete from devices`;
  await db`delete from sources`;
});

const pairBrowser = async () => createSimBrowser(testApp, await createDevice(db));

async function callAsWeb(method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  clock.advance(1_000);

  const response = await app.inject({
    method,
    url,
    cookies: webCookies,
    ...(payload === undefined ? {} : { payload }),
  });

  assert.ok(response.statusCode < 300, response.body);

  return response;
}

const deleteInApp = (bookmarkId: string) => callAsWeb('DELETE', `/v1/bookmarks/${bookmarkId}`);

const restoreInApp = (bookmarkId: string) => callAsWeb('POST', `/v1/bookmarks/${bookmarkId}/restore`);

const renameInApp = (bookmarkId: string, title: string) =>
  callAsWeb('PATCH', `/v1/bookmarks/${bookmarkId}`, { title });

const addInApp = async (url: string, title: string) =>
  (await callAsWeb('POST', '/v1/bookmarks', { url, title })).json<BookmarkDetail>().id;

/** Every bookmark as [url, title, status, copies], in a fixed order. */
async function listBookmarks() {
  const bookmarkRows = await db<{ url: string; title: string; status: string; copyCount: number }[]>`
    select b.url, b.title, b.status, (select count(*) from placements p where p.bookmark_id = b.id) as copy_count
    from bookmarks b order by b.url`;

  return bookmarkRows.map(({ url, title, status, copyCount }) => [url, title, status, copyCount]);
}

async function findBookmarkId(url: string): Promise<string> {
  const [bookmark] = await db<{ id: string }[]>`select id from bookmarks where url = ${url}`;

  return bookmark!.id;
}

/** The server knows exactly the copies that the browser has. */
async function assertInStep(browser: SimBrowser) {
  const placementRows = await db<{ url: string; title: string; parentExternalId: string }[]>`
    select url, title, parent_external_id from placements where source_id = ${browser.sourceId}`;

  assert.deepEqual(
    placementRows.map(({ url, title, parentExternalId }) => [url, title, parentExternalId]).sort(),
    browser.listNodes(),
  );
}

/** Two browsers that both have the page. */
async function pairTwoWithPage() {
  const [work, home] = [await pairBrowser(), await pairBrowser()];

  for (const browser of [work, home]) {
    browser.add(PAGE_URL, 'Page');

    await browser.sync();
  }

  return { work, home, bookmarkId: await findBookmarkId(PAGE_URL) };
}

describe('deleting in the app', () => {
  test('scenario 3: beats a title edit in a browser that was offline', async () => {
    const { work, home, bookmarkId } = await pairTwoWithPage();

    await deleteInApp(bookmarkId);

    work.rename(PAGE_URL, 'Edited');

    await work.sync();
    await home.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Page', 'trashed', 0]]);
    assert.deepEqual([work.listNodes(), home.listNodes()], [[], []]);
  });

  test('scenario 4: adding the URL again in a browser restores it', async () => {
    const { work, home, bookmarkId } = await pairTwoWithPage();

    await deleteInApp(bookmarkId);

    await work.sync();

    work.add(PAGE_URL, 'Again');

    await work.sync();

    // Its old copy still goes, and that must not trash the bookmark.
    await home.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Page', 'active', 1]]);

    await assertInStep(work);
    await assertInStep(home);
  });

  test('also removes an older copy that only arrives now, by event or by snapshot', async () => {
    const { bookmarkId } = await pairTwoWithPage();

    const [byEvent, bySnapshot] = [await pairBrowser(), await pairBrowser()];

    byEvent.add(PAGE_URL);

    bySnapshot.add(PAGE_URL);
    bySnapshot.loseOutbox();

    await deleteInApp(bookmarkId);

    await byEvent.sync();

    await bySnapshot.takeSnapshot();
    await bySnapshot.sync();

    assert.deepEqual([byEvent.listNodes(), bySnapshot.listNodes()], [[], []]);
    assert.equal((await listBookmarks())[0]?.[2], 'trashed');
  });

  test('stays deleted when the trash is emptied before a browser is back', async () => {
    const { work, home, bookmarkId } = await pairTwoWithPage();

    await deleteInApp(bookmarkId);

    await callAsWeb('DELETE', '/v1/trash');

    work.rename(PAGE_URL, 'Edited');

    await work.takeSnapshot();
    await work.sync();

    await home.sync();
    await home.takeSnapshot();

    assert.deepEqual(await listBookmarks(), []);
    assert.deepEqual([work.listNodes(), home.listNodes()], [[], []]);
  });

  test('a rename that only arrives after the browser removed the copy changes nothing', async () => {
    for (const isRestored of [false, true]) {
      const { work, bookmarkId } = await pairTwoWithPage();

      const [nodeId] = work.nodeIds();

      await deleteInApp(bookmarkId);

      if (isRestored) {
        await restoreInApp(bookmarkId);
      } else {
        await callAsWeb('DELETE', '/v1/trash');
      }

      work.rename(PAGE_URL, 'Edited');

      // The op is done before that is sent.
      await work.ackOps(...(await work.applyWaitingOps()));

      await work.sync();

      assert.ok(!work.nodeIds().includes(nodeId!));

      await assertInStep(work);

      if (!isRestored) {
        assert.deepEqual(await listBookmarks(), []);
      }

      await db`delete from bookmarks`;
      await db`delete from devices`;
      await db`delete from sources`;
    }
  });

  test('a restore is not undone by what the browser did before it, while offline', async () => {
    const work = await pairBrowser();

    work.add(PAGE_URL, 'Page');

    await work.sync();

    const bookmarkId = await findBookmarkId(PAGE_URL);

    await deleteInApp(bookmarkId);

    await work.sync();

    // Not reported yet.
    work.add(PAGE_URL, 'Page');
    work.delete(PAGE_URL);

    await restoreInApp(bookmarkId);
    await work.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Page', 'active', 1]]);

    await assertInStep(work);

    // Later, it's what the user wants.
    work.delete(PAGE_URL);

    await work.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Page', 'trashed', 0]]);
  });

  test('a removal that failed is not taken for one that worked', async () => {
    const { work, bookmarkId } = await pairTwoWithPage();

    await deleteInApp(bookmarkId);

    const [removeOp] = (await work.pullOps()).ops;

    await work.ackOps({ opId: removeOp!.id, status: 'failed', error: 'No' });

    await callAsWeb('DELETE', '/v1/trash');

    // It's still there, and the user is using it.
    work.rename(PAGE_URL, 'Edited');

    await work.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Edited', 'active', 1]]);
  });

  test('scenario 9: two browsers on one profile, where one reports what the other did', async () => {
    const { work, home, bookmarkId } = await pairTwoWithPage();

    await deleteInApp(bookmarkId);

    await work.sync();

    // Chrome Sync removes it there, before its own op is done.
    home.delete(PAGE_URL);

    await home.sync();

    assert.deepEqual((await db`select status from sync_ops order by id`).map(({ status }) => status as string), [
      'applied',
      'skipped',
    ]);
    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Page', 'trashed', 0]]);
    assert.equal((await db<{ trashReason: string }[]>`select trash_reason from bookmarks`)[0]?.trashReason, 'user');
  });

  test('a copy that got another URL meanwhile goes too, and what it became is in the trash', async () => {
    const { work, home, bookmarkId } = await pairTwoWithPage();

    await deleteInApp(bookmarkId);

    home.add(PAGE_URL);

    await home.sync();

    work.changeUrl(PAGE_URL, OTHER_URL);

    await work.sync();

    assert.deepEqual(await listBookmarks(), [
      [PAGE_URL, 'Page', 'active', 1],
      [OTHER_URL, 'Page', 'trashed', 0],
    ]);
  });
});

describe('restoring', () => {
  test('brings it back in every browser, in the folder it was in', async () => {
    const { work, home, bookmarkId } = await pairTwoWithPage();

    await deleteInApp(bookmarkId);

    await work.sync();

    await restoreInApp(bookmarkId);

    // Home was offline all along.
    await home.sync();
    await work.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Page', 'active', 2]]);

    for (const browser of [work, home]) {
      assert.deepEqual(browser.listNodes(), [[PAGE_URL, 'Page', '1']]);

      await assertInStep(browser);
    }
  });

  test('a browser that reports what the app removed does not trash it again', async () => {
    const work = await pairBrowser();

    work.add(PAGE_URL);

    await work.sync();

    const bookmarkId = await findBookmarkId(PAGE_URL);

    const [nodeId] = work.nodeIds();

    await deleteInApp(bookmarkId);
    await restoreInApp(bookmarkId);

    // Before the new copy is there, so the waiting op has to count as one.
    await work.sendEvents(work.removed({ nodeId: nodeId! }));

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'A bookmark', 'active', 0]]);

    await work.sendSnapshot([]);
    await work.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'A bookmark', 'active', 1]]);
  });

  test('the last copy going by an op trashes a bookmark that a browser had brought back', async () => {
    const { work, home, bookmarkId } = await pairTwoWithPage();

    await deleteInApp(bookmarkId);

    await home.sync();

    home.add(PAGE_URL);
    home.delete(PAGE_URL);

    await home.sync();
    await work.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Page', 'trashed', 0]]);
  });

  test('uses the folder it was in last', async () => {
    const work = await pairBrowser();

    work.add(PAGE_URL, 'Page', '1');

    await work.sync();

    const bookmarkId = await findBookmarkId(PAGE_URL);

    await deleteInApp(bookmarkId);
    await work.sync();

    work.add(PAGE_URL, 'Page', '2');

    await work.sync();
    await deleteInApp(bookmarkId);
    await work.sync();
    await restoreInApp(bookmarkId);
    await work.sync();

    assert.deepEqual(work.listNodes(), [[PAGE_URL, 'Page', '2']]);
  });
});

describe('adding in the app', () => {
  for (const isEventFirst of [true, false]) {
    test(`scenario 6: one bookmark and one copy, with the ${isEventFirst ? 'event' : 'ack'} first`, async () => {
      const work = await pairBrowser();

      await addInApp(PAGE_URL, 'Page');

      const opResults = await work.applyWaitingOps();

      if (isEventFirst) {
        await work.flushOutbox();

        // Done already: a browser that stops here must not add it twice.
        assert.deepEqual((await work.pullOps()).ops, []);

        await work.ackOps(...opResults);
      } else {
        await work.ackOps(...opResults);
        await work.flushOutbox();
      }

      assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Page', 'active', 1]]);

      await assertInStep(work);
    });

    test(`deleted while a browser adds it, with the ${isEventFirst ? 'event' : 'ack'} first`, async () => {
      for (const isPurged of [false, true]) {
        const work = await pairBrowser();

        const bookmarkId = await addInApp(PAGE_URL, 'Page');

        const opResults = await work.applyWaitingOps();

        await deleteInApp(bookmarkId);

        if (isPurged) {
          await callAsWeb('DELETE', '/v1/trash');
        }

        if (!isEventFirst) {
          await work.ackOps(...opResults);
        }

        await work.sync();

        assert.deepEqual(work.listNodes(), []);
        assert.deepEqual(await listBookmarks(), isPurged ? [] : [[PAGE_URL, 'Page', 'trashed', 0]]);

        await db`delete from bookmarks`;
        await db`delete from devices`;
      }
    });
  }

  test('its report arriving after the app removed it again changes nothing', async () => {
    const work = await pairBrowser();

    const bookmarkId = await addInApp(PAGE_URL, 'Page');

    await work.ackOps(...(await work.applyWaitingOps()));

    await deleteInApp(bookmarkId);

    await work.ackOps(...(await work.applyWaitingOps()));

    await work.flushOutbox();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Page', 'trashed', 0]]);
  });

  test('a browser that saved the same page meanwhile gets no second copy', async () => {
    const [work, home] = [await pairBrowser(), await pairBrowser()];

    work.add(PAGE_URL, 'Mine');

    await addInApp(PAGE_URL, 'Page');

    await work.sync();
    await home.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Page', 'active', 2]]);
    assert.deepEqual(work.listNodes(), [[PAGE_URL, 'Mine', '1']]);
  });

  test('a browser that changes a bookmark to that page gets no second copy, by event or by snapshot', async () => {
    for (const isLost of [false, true]) {
      const work = await pairBrowser();

      work.add(OTHER_URL, 'Mine');

      await work.sync();

      await addInApp(PAGE_URL, 'Page');

      work.changeUrl(OTHER_URL, PAGE_URL);

      if (isLost) {
        work.loseOutbox();

        await work.takeSnapshot();
      }

      await work.sync();

      assert.deepEqual(work.listNodes(), [[PAGE_URL, 'Mine', '1']]);

      await db`delete from bookmarks`;
      await db`delete from devices`;
      await db`delete from sources`;
    }
  });

  test('a copy that is about to go does not stop the one that replaces it', async () => {
    const work = await pairBrowser();

    work.add(PAGE_URL, 'Page');

    await work.sync();

    const bookmarkId = await findBookmarkId(PAGE_URL);

    await deleteInApp(bookmarkId);
    await restoreInApp(bookmarkId);

    work.move(PAGE_URL, '2');
    work.loseOutbox();

    await work.takeSnapshot();
    await work.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Page', 'active', 1]]);

    await assertInStep(work);
  });

  test('added by a browser for a bookmark deleted since, after its own copy had replaced the op', async () => {
    const work = await pairBrowser();

    const bookmarkId = await addInApp(PAGE_URL, 'Page');

    const [createOp] = (await work.pullOps()).ops;

    // Its own copy arrives first, so the server drops the op the browser is doing.
    work.add(PAGE_URL, 'Page');

    await work.flushOutbox();

    await deleteInApp(bookmarkId);

    const lateNode = work.node({ nodeId: '900', url: PAGE_URL, title: 'Page' });

    await work.sendEvents(work.created({ ...lateNode, originOpId: createOp!.id }));

    const waitingNodeIds = (await work.pullOps()).ops.map((op) => (op.type === 'remove' ? op.nodeId : op.type));

    assert.ok(waitingNodeIds.includes('900'));
  });

  test('a node with another URL than its op asked for is a bookmark of its own', async () => {
    const work = await pairBrowser();

    await addInApp(PAGE_URL, 'Page');

    const [createOp] = (await work.pullOps()).ops;

    await work.sendEvents(work.created({ nodeId: '900', url: OTHER_URL, title: 'Other', originOpId: createOp!.id }));

    assert.deepEqual(await listBookmarks(), [
      [PAGE_URL, 'Page', 'active', 0],
      [OTHER_URL, 'Other', 'active', 1],
    ]);
  });

  test('a late ack does not bring back a copy the user deleted', async () => {
    const { work } = await pairTwoWithPage();

    await addInApp(OTHER_URL, 'Other');

    const opResults = await work.applyWaitingOps();

    work.delete(OTHER_URL);

    await work.flushOutbox();
    await work.ackOps(...opResults);

    await assertInStep(work);
  });
});

describe('titles', () => {
  test('an edit in a browser reaches the app and every other browser', async () => {
    const { work, home } = await pairTwoWithPage();

    work.rename(PAGE_URL, 'Edited');

    await work.sync();
    await home.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Edited', 'active', 2]]);
    assert.deepEqual(home.listNodes(), [[PAGE_URL, 'Edited', '1']]);

    await assertInStep(home);
  });

  test('the newest edit wins everywhere, whichever arrives last', async () => {
    const { work, home, bookmarkId } = await pairTwoWithPage();

    work.rename(PAGE_URL, 'Older');

    await renameInApp(bookmarkId, 'From the app');

    home.rename(PAGE_URL, 'Newest');

    await home.sync();
    await work.sync();
    await home.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Newest', 'active', 2]]);

    for (const browser of [work, home]) {
      assert.deepEqual(browser.listNodes(), [[PAGE_URL, 'Newest', '1']]);

      await assertInStep(browser);
    }
  });

  test('an older edit in a browser is corrected there', async () => {
    const { work, bookmarkId } = await pairTwoWithPage();

    await renameInApp(bookmarkId, 'First');

    await work.sync();

    work.rename(PAGE_URL, 'Older');

    await renameInApp(bookmarkId, 'From the app');

    await work.sync();

    assert.deepEqual(work.listNodes(), [[PAGE_URL, 'From the app', '1']]);

    await assertInStep(work);
  });

  test('a snapshot with an edit nobody dated: it wins only over a title nobody edited', async () => {
    const { work, home } = await pairTwoWithPage();

    work.rename(PAGE_URL, 'Undated');
    work.loseOutbox();

    await work.takeSnapshot();
    await home.sync();

    assert.deepEqual(home.listNodes(), [[PAGE_URL, 'Undated', '1']]);

    await renameInApp(await findBookmarkId(PAGE_URL), 'From the app');

    await work.sync();

    work.rename(PAGE_URL, 'Undated again');
    work.loseOutbox();

    await work.takeSnapshot();
    await work.sync();

    assert.deepEqual(work.listNodes(), [[PAGE_URL, 'From the app', '1']]);
  });

  test('a snapshot with several of them gives each bookmark its own', async () => {
    const { work, home } = await pairTwoWithPage();

    work.add(OTHER_URL, 'Other');

    await work.sync();

    work.rename(PAGE_URL, 'New page');
    work.rename(OTHER_URL, 'New other');
    work.loseOutbox();

    await work.takeSnapshot();
    await home.sync();

    assert.deepEqual(await listBookmarks(), [
      [PAGE_URL, 'New page', 'active', 2],
      [OTHER_URL, 'New other', 'active', 1],
    ]);

    await assertInStep(home);
  });

  test('an edit in a browser whose clock is behind loses, and is corrected there', async () => {
    const { work, bookmarkId } = await pairTwoWithPage();

    await renameInApp(bookmarkId, 'From the app');

    await work.sync();

    clock.advance(-60_000);

    work.rename(PAGE_URL, 'Too early');

    clock.advance(60_000);

    await work.sync();

    assert.deepEqual(work.listNodes(), [[PAGE_URL, 'From the app', '1']]);

    await assertInStep(work);
  });

  test('a title that is on its way is not sent twice', async () => {
    const { work, bookmarkId } = await pairTwoWithPage();

    await renameInApp(bookmarkId, 'First');

    // Loses, so it would be corrected with what is waiting already.
    clock.advance(-60_000);

    work.rename(PAGE_URL, 'Too early');

    clock.advance(60_000);

    await work.flushOutbox();

    assert.equal((await work.pullOps()).ops.length, 1);
  });

  test('a copy made for the app while the browser saved the same page gets the newest title too', async () => {
    const work = await pairBrowser();

    work.add(PAGE_URL, 'Mine');

    const bookmarkId = await addInApp(PAGE_URL, 'First');

    const opResults = await work.applyWaitingOps();

    await renameInApp(bookmarkId, 'Second');

    await work.flushOutbox();
    await work.ackOps(...opResults);
    await work.sync();

    assert.deepEqual(work.listNodes(), [
      [PAGE_URL, 'Second', '1'],
      [PAGE_URL, 'Second', '3'],
    ]);

    await assertInStep(work);
  });

  test('one meant for a node that became another bookmark is corrected', async () => {
    const [work, home] = [await pairBrowser(), await pairBrowser()];

    work.add(PAGE_URL, 'Page');

    home.add(PAGE_URL, 'Page');
    home.add(OTHER_URL, 'Other');

    await work.sync();
    await home.sync();

    const bookmarkId = await findBookmarkId(PAGE_URL);

    await renameInApp(bookmarkId, 'First');

    work.changeUrl(PAGE_URL, OTHER_URL);

    await work.flushOutbox();

    const opResults = await work.applyWaitingOps();

    await renameInApp(bookmarkId, 'Second');

    await work.ackOps(...opResults);

    for (const browser of [work, home, work]) {
      await browser.sync();
      await browser.takeSnapshot();
    }

    assert.deepEqual(await listBookmarks(), [
      [PAGE_URL, 'Second', 'active', 1],
      [OTHER_URL, 'Other', 'active', 2],
    ]);
    assert.deepEqual(work.listNodes(), [[OTHER_URL, 'Other', '1']]);
  });

  test('an ack that arrives after a newer title does not undo it', async () => {
    const { work, home, bookmarkId } = await pairTwoWithPage();

    await renameInApp(bookmarkId, 'First');

    const opResults = await work.applyWaitingOps();

    await renameInApp(bookmarkId, 'Second');

    await work.ackOps(...opResults);
    await work.sync();
    await home.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Second', 'active', 2]]);

    for (const browser of [work, home]) {
      assert.deepEqual(browser.listNodes(), [[PAGE_URL, 'Second', '1']]);

      await assertInStep(browser);
    }
  });

  test('a new bookmark renamed in the app before the browser reported it keeps the new title', async () => {
    const work = await pairBrowser();

    const bookmarkId = await addInApp(PAGE_URL, 'First');

    await work.ackOps(...(await work.applyWaitingOps()));

    await renameInApp(bookmarkId, 'Second');

    await work.ackOps(...(await work.applyWaitingOps()));

    // Only now the event of the new node.
    await work.sync();

    await assertInStep(work);

    await renameInApp(bookmarkId, 'First');

    await work.sync();

    assert.deepEqual(work.listNodes(), [[PAGE_URL, 'First', '3']]);
  });

  test('no title is sent to a copy that is going', async () => {
    const { work, bookmarkId } = await pairTwoWithPage();

    await deleteInApp(bookmarkId);
    await restoreInApp(bookmarkId);
    await renameInApp(bookmarkId, 'New');

    assert.deepEqual(
      (await work.pullOps()).ops.map(({ type }) => type),
      ['remove', 'create'],
    );
  });

  test('what a synced browser reports of an outdated app title is no edit', async () => {
    const { work, home, bookmarkId } = await pairTwoWithPage();

    await renameInApp(bookmarkId, 'First');
    await renameInApp(bookmarkId, 'Second');

    // Chrome Sync brings the first one from the other browser.
    home.rename(PAGE_URL, 'First');

    await home.sync();
    await work.sync();

    assert.deepEqual(await listBookmarks(), [[PAGE_URL, 'Second', 'active', 2]]);
    assert.deepEqual(home.listNodes(), [[PAGE_URL, 'Second', '1']]);
  });
});

test('random stories always end with the app and every browser in step', async () => {
  for (let seed = 1; seed <= Number(process.env.STORY_SEEDS ?? 25); seed++) {
    const nextRandom = createRandom(seed);

    const pick = <Choice>(choices: Choice[]): Choice => choices[Math.floor(nextRandom() * choices.length)]!;

    const browsers = [await pairBrowser(), await pairBrowser(), await pairBrowser()];

    const pageUrls = Array.from({ length: 4 }, (_unused, index) => `https://page-${index}.example/`);

    for (let step = 0; step < 60; step++) {
      const browser = pick(browsers);

      const ownUrls = browser.listNodes().map(([url]) => url!);

      const [bookmark] = await db<{ id: string; status: string }[]>`
        select id, status from bookmarks order by md5(id::text || ${step}::text) limit 1`;

      const action = pick([
        ...['add', 'rename', 'delete', 'move', 'changeUrl', 'snapshot', 'purge', 'addInApp'],
        ...['sync', 'sync', 'ackFirst', 'app', 'app'],
      ]);

      if (action === 'add') {
        browser.add(pick(pageUrls), `Added ${step}`, pick(['1', '2']));
      } else if (action === 'rename' && ownUrls.length > 0) {
        browser.rename(pick(ownUrls), `Renamed ${step}`);
      } else if (action === 'delete' && ownUrls.length > 0) {
        browser.delete(pick(ownUrls));
      } else if (action === 'move' && ownUrls.length > 0) {
        browser.move(pick(ownUrls), pick(['1', '2']));
      } else if (action === 'changeUrl' && ownUrls.length > 0) {
        browser.changeUrl(pick(ownUrls), pick(pageUrls));
      } else if (action === 'addInApp') {
        // Refused when it's there already.
        await app.inject({
          method: 'POST',
          url: '/v1/bookmarks',
          cookies: webCookies,
          payload: { url: pick(pageUrls), title: `App added ${step}` },
        });
      } else if (action === 'ackFirst') {
        await browser.flushOutbox();
        await browser.ackOps(...(await browser.applyWaitingOps()));
      } else if (action === 'sync') {
        await browser.sync();
      } else if (action === 'snapshot') {
        await browser.takeSnapshot();
      } else if (action === 'purge' && nextRandom() < 0.3) {
        await callAsWeb('DELETE', '/v1/trash');
      } else if (action === 'app' && bookmark) {
        if (bookmark.status === 'trashed') {
          await restoreInApp(bookmark.id);
        } else if (nextRandom() < 0.5) {
          await deleteInApp(bookmark.id);
        } else {
          await renameInApp(bookmark.id, `App ${step}`);
        }
      }
    }

    // Twice, since the first round can give the others something to do.
    for (const browser of [...browsers, ...browsers]) {
      await browser.sync();
    }

    for (const browser of browsers) {
      await assertInStep(browser);
    }

    const lostBookmarks = (await listBookmarks()).filter(([, , status, copyCount]) =>
      status === 'active' ? copyCount === 0 : copyCount !== 0,
    );

    assert.deepEqual(lostBookmarks, [], `seed ${seed}`);

    await db`delete from bookmarks`;
    await db`delete from devices`;
    await db`delete from sources`;
  }
});

/** The same numbers for the same seed (mulberry32), so a failure can be repeated. */
function createRandom(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;

    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}
