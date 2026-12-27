import { beforeEach, describe, expect, test, vi } from 'vitest';
import { installFakeChrome, type FakeChrome } from './index.ts';

let fakeChrome: FakeChrome;

/** Every bookmark event since the test began, as `[name, ...payload]`. */
let firedEvents: unknown[][];

const EVENT_NAMES = ['onCreated', 'onChanged', 'onMoved', 'onRemoved', 'onImportBegan', 'onImportEnded'] as const;

beforeEach(() => {
  fakeChrome = installFakeChrome();

  firedEvents = [];

  for (const eventName of EVENT_NAMES) {
    fakeChrome.bookmarks[eventName].addListener((...eventArgs: unknown[]) => {
      firedEvents.push([eventName, ...eventArgs]);
    });
  }
});

/** Folder > Sub > B, and Folder > A. */
async function createFolderTree() {
  const folder = await chrome.bookmarks.create({ title: 'Folder' });

  const subfolder = await chrome.bookmarks.create({ parentId: folder.id, title: 'Sub' });

  const bookmarkA = await chrome.bookmarks.create({ parentId: folder.id, title: 'A', url: 'https://a.example' });

  const bookmarkB = await chrome.bookmarks.create({ parentId: subfolder.id, title: 'B', url: 'https://b.example/x y' });

  firedEvents = [];

  return { folder, subfolder, bookmarkA, bookmarkB };
}

// The expected payloads are what Chrome 155 sent for the same calls.
describe('bookmarks', () => {
  test('a new profile has the two fixed folders', async () => {
    const [rootNode] = await chrome.bookmarks.getTree();

    expect(rootNode).toMatchObject({
      id: '0',
      title: '',
      children: [
        { id: '1', parentId: '0', index: 0, title: 'Bookmarks bar', children: [] },
        { id: '2', parentId: '0', index: 1, title: 'Other bookmarks', children: [] },
      ],
    });
    expect(rootNode).not.toHaveProperty('parentId');
  });

  test('create goes to "Other bookmarks" by default and fires onCreated', async () => {
    const createdNode = await chrome.bookmarks.create({ title: 'Loose', url: 'https://loose.example' });

    expect(createdNode).toEqual({
      id: '5',
      parentId: '2',
      index: 0,
      title: 'Loose',
      url: 'https://loose.example/',
      dateAdded: expect.any(Number) as number,
    });
    expect(firedEvents).toEqual([['onCreated', '5', createdNode]]);
  });

  test('update fires onChanged with title and URL, only when something changed', async () => {
    const { folder, bookmarkA } = await createFolderTree();

    await chrome.bookmarks.update(bookmarkA.id, { title: 'A2' });
    await chrome.bookmarks.update(bookmarkA.id, { title: 'A2' });
    await chrome.bookmarks.update(bookmarkA.id, { url: 'https://a2.example' });
    await chrome.bookmarks.update(folder.id, { title: 'Folder2' });

    expect(firedEvents).toEqual([
      ['onChanged', bookmarkA.id, { title: 'A2', url: 'https://a.example/' }],
      ['onChanged', bookmarkA.id, { title: 'A2', url: 'https://a2.example/' }],
      ['onChanged', folder.id, { title: 'Folder2' }],
    ]);
  });

  test('update with a new title and URL fires onChanged for each', async () => {
    const { bookmarkA } = await createFolderTree();

    await chrome.bookmarks.update(bookmarkA.id, { title: 'A2', url: 'https://a2.example' });

    expect(firedEvents).toEqual([
      ['onChanged', bookmarkA.id, { title: 'A2', url: 'https://a.example/' }],
      ['onChanged', bookmarkA.id, { title: 'A2', url: 'https://a2.example/' }],
    ]);
  });

  test('a storage call made by a listener finishes after the call that fired it', async () => {
    const { bookmarkA } = await createFolderTree();

    const steps: string[] = [];

    chrome.bookmarks.onRemoved.addListener(() => {
      steps.push('event');

      void chrome.storage.local.get('anything').then(() => steps.push('storage answered'));
    });

    await chrome.bookmarks.remove(bookmarkA.id).then(() => steps.push('removed'));

    await chrome.storage.local.get('anything');

    expect(steps).toEqual(['event', 'removed', 'storage answered']);
    expect(firedEvents).toMatchObject([['onRemoved', bookmarkA.id, { index: 1, node: { title: 'A' } }]]);
  });

  test('move fires onMoved with the old and new parent', async () => {
    const { folder, bookmarkA } = await createFolderTree();

    await chrome.bookmarks.move(bookmarkA.id, { parentId: '1' });
    await chrome.bookmarks.move(bookmarkA.id, { parentId: '1', index: 0 });

    expect(firedEvents).toEqual([
      ['onMoved', bookmarkA.id, { parentId: '1', index: 0, oldParentId: folder.id, oldIndex: 1 }],
    ]);
    expect(await chrome.bookmarks.getChildren('1')).toMatchObject([{ id: bookmarkA.id, parentId: '1', index: 0 }]);
  });

  test('moving down in the same folder counts the index from before the move', async () => {
    const { folder, subfolder, bookmarkA } = await createFolderTree();

    await chrome.bookmarks.move(subfolder.id, { index: 1 });

    expect(firedEvents).toEqual([]);

    await chrome.bookmarks.move(subfolder.id, { index: 2 });

    expect(firedEvents).toEqual([
      ['onMoved', subfolder.id, { parentId: folder.id, index: 1, oldParentId: folder.id, oldIndex: 0 }],
    ]);
    expect(await chrome.bookmarks.getChildren(folder.id)).toMatchObject([{ id: bookmarkA.id }, { id: subfolder.id }]);
  });

  test('removing a folder fires one onRemoved, with everything that was in it', async () => {
    const { folder, subfolder, bookmarkA, bookmarkB } = await createFolderTree();

    await chrome.bookmarks.removeTree(folder.id);

    expect(firedEvents).toEqual([
      [
        'onRemoved',
        folder.id,
        {
          parentId: '2',
          index: 0,
          node: {
            id: folder.id,
            title: 'Folder',
            dateAdded: expect.any(Number) as number,
            children: [{ ...subfolder, children: [bookmarkB] }, bookmarkA],
          },
        },
      ],
    ]);

    await expect(chrome.bookmarks.get(bookmarkB.id)).rejects.toThrow("Can't find bookmark for id.");
  });

  test('refuses what Chrome refuses', async () => {
    const { folder, subfolder, bookmarkA } = await createFolderTree();

    await expect(chrome.bookmarks.remove(folder.id)).rejects.toThrow("Can't remove non-empty folder");
    await expect(chrome.bookmarks.remove('999')).rejects.toThrow("Can't find bookmark for id.");
    await expect(chrome.bookmarks.get('abc')).rejects.toThrow('Bookmark id is invalid.');
    await expect(chrome.bookmarks.removeTree('1')).rejects.toThrow("Can't modify the root bookmark folders.");
    await expect(chrome.bookmarks.create({ parentId: '999' })).rejects.toThrow("Can't find parent bookmark for id.");
    await expect(chrome.bookmarks.create({ parentId: bookmarkA.id })).rejects.toThrow('does not specify a folder');
    await expect(chrome.bookmarks.create({ url: 'not a url' })).rejects.toThrow('Invalid URL.');
    await expect(chrome.bookmarks.update(folder.id, { url: 'https://a.example' })).rejects.toThrow("Can't set URL");
    await expect(chrome.bookmarks.move(bookmarkA.id, { index: 9 })).rejects.toThrow('Index out of bounds.');
    await expect(chrome.bookmarks.move(folder.id, { parentId: subfolder.id })).rejects.toThrow('descendant');

    expect(firedEvents).toEqual([]);
  });

  test('an import fires onCreated for each bookmark, between its begin and end', async () => {
    await fakeChrome.importBookmarks([{ url: 'https://a.example' }, { url: 'https://b.example' }]);

    expect(firedEvents.map(([eventName]) => eventName)).toEqual([
      'onImportBegan',
      'onCreated',
      'onCreated',
      'onImportEnded',
    ]);
  });
});

test('storage keeps JSON, fills in defaults and reports changes', async () => {
  const changeListener = vi.fn();

  chrome.storage.onChanged.addListener(changeListener);

  await chrome.storage.local.set({ token: 'secret', cursor: { lastId: 7, empty: undefined } });

  expect(await chrome.storage.local.get('cursor')).toEqual({ cursor: { lastId: 7 } });
  expect(await chrome.storage.local.get(['token', 'missing'])).toEqual({ token: 'secret' });
  expect(await chrome.storage.local.get({ token: '', missing: 'default' })).toEqual({
    token: 'secret',
    missing: 'default',
  });

  await chrome.storage.local.remove('token');

  expect(await chrome.storage.local.get(null)).toEqual({ cursor: { lastId: 7 } });
  expect(changeListener).toHaveBeenLastCalledWith({ token: { oldValue: 'secret' } }, 'local');
});

test('storage loses what Chrome’s JSON loses, and refuses more than its quota', async () => {
  await chrome.storage.local.set({ kept: { date: new Date(), notANumber: NaN, nothing: null } });

  expect(await chrome.storage.local.get('kept')).toEqual({ kept: { date: {}, nothing: null } });

  await expect(chrome.storage.local.set({ tooBig: 'a'.repeat(11_000_000) })).rejects.toThrow('quota exceeded');

  expect(await chrome.storage.local.get('tooBig')).toEqual({});
});

test('alarms fire on demand, and only repeating ones stay', async () => {
  const alarmListener = vi.fn();

  chrome.alarms.onAlarm.addListener(alarmListener);

  await chrome.alarms.create('daily', { periodInMinutes: 1_440 });
  await chrome.alarms.create('once', { delayInMinutes: 1 });

  fakeChrome.fireAlarm('daily');
  fakeChrome.fireAlarm('once');

  expect(alarmListener).toHaveBeenCalledTimes(2);
  expect((await chrome.alarms.getAll()).map((alarm) => alarm.name)).toEqual(['daily']);
  expect(() => {
    fakeChrome.fireAlarm('once');
  }).toThrow('No alarm is called "once".');
});

test('alarms refuse what Chrome refuses, and report the one that was due', async () => {
  await expect(fakeChrome.alarms.create('never', {})).rejects.toThrow('Must set at least one of');
  await expect(fakeChrome.alarms.create('both', { when: Date.now(), delayInMinutes: 1 })).rejects.toThrow('Cannot set both');

  await chrome.alarms.create('daily', { when: 1_000, periodInMinutes: 1_440 });

  const alarmListener = vi.fn();

  chrome.alarms.onAlarm.addListener(alarmListener);

  fakeChrome.fireAlarm('daily');

  expect(alarmListener).toHaveBeenCalledWith({ name: 'daily', scheduledTime: 1_000, periodInMinutes: 1_440 });
  expect((await chrome.alarms.get('daily'))?.scheduledTime).toBeGreaterThan(1_000);
});

test('a listener added during an event waits for the next one', async () => {
  const lateListener = vi.fn();

  chrome.bookmarks.onCreated.addListener(() => {
    chrome.bookmarks.onCreated.addListener(lateListener);
  });

  await chrome.bookmarks.create({ title: 'First' });

  expect(lateListener).not.toHaveBeenCalled();

  await chrome.bookmarks.create({ title: 'Second' });

  expect(lateListener).toHaveBeenCalledOnce();
});

test('stopping the worker drops the listeners and keeps the data', async () => {
  await chrome.storage.local.set({ token: 'secret' });

  await chrome.alarms.create('daily', { periodInMinutes: 1_440 });

  const { createFakeEvent } = await import('./fake-event.ts');

  fakeChrome.stopWorker();

  expect((await import('./fake-event.ts')).createFakeEvent).not.toBe(createFakeEvent);

  await chrome.bookmarks.create({ title: 'Unheard', url: 'https://a.example' });

  expect(firedEvents).toEqual([]);
  expect(await chrome.storage.local.get('token')).toEqual({ token: 'secret' });
  expect(await chrome.alarms.get('daily')).toBeDefined();
});
