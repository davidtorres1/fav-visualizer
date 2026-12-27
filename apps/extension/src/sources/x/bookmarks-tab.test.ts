import { beforeEach, expect, test } from 'vitest';
import { installFakeChrome, type FakeChrome } from '../../../test/fake-chrome/index.ts';
import { openBookmarksTab } from './bookmarks-tab.ts';

let fakeChrome: FakeChrome;

beforeEach(() => {
  fakeChrome = installFakeChrome();
});

const capturedResponse = { type: 'x-response', requestUrl: 'https://x.com/', status: 200, body: '{}', account: null };

async function openPage() {
  const bookmarksPage = await openBookmarksTab();

  const [bookmarksTab] = fakeChrome.tabs.openTabs.values();

  return { bookmarksPage, bookmarksTab: bookmarksTab! };
}

test('opens the bookmarks behind the current tab, and leaves nothing behind', async () => {
  const { bookmarksPage, bookmarksTab } = await openPage();

  expect(bookmarksTab).toMatchObject({ url: 'https://x.com/i/bookmarks', active: false });
  expect([...fakeChrome.tabs.contentScripts.values()].map(({ world, matches }) => [world, matches])).toEqual([
    ['MAIN', ['https://x.com/*']],
    ['ISOLATED', ['https://x.com/*']],
  ]);

  await bookmarksPage.close();

  expect(fakeChrome.tabs.openTabs.size).toBe(0);
  expect(fakeChrome.tabs.contentScripts.size).toBe(0);
});

test('works after a run that a stopped worker left behind', async () => {
  await openPage();

  fakeChrome.stopWorker();

  const bookmarksPage = await openBookmarksTab();

  expect(fakeChrome.tabs.contentScripts.size).toBe(2);

  await bookmarksPage.close();
});

test('passes on what its own tab sends, in order, and nothing from others', async () => {
  const { bookmarksPage, bookmarksTab } = await openPage();

  await fakeChrome.sendFromTab(7, { ...capturedResponse, body: 'other tab' });
  await fakeChrome.sendFromTab(bookmarksTab.id, { ...capturedResponse, body: 'first' });
  await fakeChrome.sendFromTab(bookmarksTab.id, { type: 'unknown' });
  await fakeChrome.sendFromTab(bookmarksTab.id, { ...capturedResponse, body: 'second' });

  expect(await bookmarksPage.nextEvent(0)).toEqual({
    type: 'response',
    capturedResponse: { ...capturedResponse, body: 'first' },
  });
  expect(await bookmarksPage.nextEvent(0)).toMatchObject({ capturedResponse: { body: 'second' } });
  expect(await bookmarksPage.nextEvent(20)).toEqual({ type: 'quiet' });

  // While it waits.
  const nextEvent = bookmarksPage.nextEvent(10_000);

  await fakeChrome.sendFromTab(bookmarksTab.id, capturedResponse);

  expect(await nextEvent).toMatchObject({ type: 'response' });

  await bookmarksPage.close();
});

test('notices a login, another page, and a closed tab', async () => {
  const { bookmarksPage, bookmarksTab } = await openPage();

  fakeChrome.tabs.navigateTab(bookmarksTab.id, 'https://x.com/i/bookmarks/all');

  expect(await bookmarksPage.nextEvent(0)).toEqual({ type: 'quiet' });

  fakeChrome.tabs.navigateTab(bookmarksTab.id, 'https://x.com/i/flow/login?redirect_after_login=%2Fi%2Fbookmarks');

  expect(await bookmarksPage.nextEvent(0)).toEqual({ type: 'login' });

  fakeChrome.tabs.navigateTab(bookmarksTab.id, 'https://x.com/home');

  expect(await bookmarksPage.nextEvent(0)).toEqual({ type: 'left' });

  await chrome.tabs.remove(bookmarksTab.id);

  expect(await bookmarksPage.nextEvent(0)).toEqual({ type: 'closed' });

  // Its tab is gone already.
  await bookmarksPage.close();
});

test('scrolls through the script in its tab', async () => {
  const { bookmarksPage, bookmarksTab } = await openPage();

  await bookmarksPage.scroll();

  expect(fakeChrome.tabs.messagesToTabs).toEqual([{ tabId: bookmarksTab.id, message: { type: 'x-scroll' } }]);

  await bookmarksPage.close();
});
