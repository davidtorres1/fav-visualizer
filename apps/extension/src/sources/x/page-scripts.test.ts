// @vitest-environment jsdom
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { installFakeChrome, type FakeChrome } from '../../../test/fake-chrome/index.ts';
import { mswServer } from '../../../test/msw.ts';
import { waitUntil } from '../../../test/wait-until.ts';
import pageCapture from './page-capture.ts';
import pageRelay from './page-relay.ts';

const BOOKMARKS_URL = `${window.location.origin}/i/api/graphql/abc/Bookmarks?variables=%7B%7D`;

const OTHER_URL = `${window.location.origin}/i/api/graphql/abc/HomeTimeline`;

let fakeChrome: FakeChrome;

let sentMessages: unknown[];

let areScriptsRunning = false;

beforeEach(() => {
  fakeChrome = installFakeChrome();

  sentMessages = [];

  chrome.runtime.onMessage.addListener((message: unknown) => {
    sentMessages.push(message);
  });

  // jsdom's own leaves out where a message is from.
  vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
    window.dispatchEvent(new MessageEvent('message', { data: message, source: window }));
  });

  // Once per page, as in Chrome.
  if (!areScriptsRunning) {
    void pageCapture.main();

    areScriptsRunning = true;
  }

  mswServer.use(
    http.get('*/i/api/graphql/abc/:operation', ({ params }) => HttpResponse.json({ operation: params.operation })),
  );
});

const loadWithXhr = (url: string, responseType: XMLHttpRequestResponseType = '') =>
  new Promise<unknown>((resolve) => {
    const xhr = new XMLHttpRequest();

    xhr.open('GET', url);

    xhr.responseType = responseType;

    xhr.onload = () => {
      resolve(xhr.response);
    };

    xhr.send();
  });

test('hands over the bookmarks that the page loads, says who is signed in, and scrolls when asked', async () => {
  void pageRelay.main();

  document.body.innerHTML = '<a data-testid="AppTabBar_Profile_Link" href="/me">Profile</a>';

  document.cookie = 'twid=u%3D12';

  await loadWithXhr(OTHER_URL);

  // The page gets what it asked for.
  expect(await loadWithXhr(BOOKMARKS_URL)).toBe('{"operation":"Bookmarks"}');
  expect(await loadWithXhr(BOOKMARKS_URL, 'json')).toEqual({ operation: 'Bookmarks' });

  const expectedMessage = {
    type: 'x-response',
    requestUrl: BOOKMARKS_URL,
    status: 200,
    body: '{"operation":"Bookmarks"}',
    account: { id: '12', handle: 'me' },
  };

  await waitUntil(() => {
    expect(sentMessages).toEqual([expectedMessage, expectedMessage]);
  });

  // The page's own state counts first.
  Object.assign(window, {
    __INITIAL_STATE__: {
      session: { user_id: '13' },
      entities: { users: { entities: { 13: { screen_name: 'state_handle' } } } },
    },
  });

  const response = await window.fetch(BOOKMARKS_URL);

  expect(await response.json()).toEqual({ operation: 'Bookmarks' });

  await waitUntil(() => {
    expect(sentMessages.at(-1)).toEqual({ ...expectedMessage, account: { id: '13', handle: 'state_handle' } });
  });

  // Other messages in the page are none of its business.
  window.postMessage({ channel: 'something-else' }, '*');

  const scrollTo = vi.spyOn(window, 'scrollTo').mockReturnValue(undefined);

  const onScroll = vi.fn();

  window.addEventListener('scroll', onScroll);

  await fakeChrome.runtime.sendMessage({ type: 'x-scroll' });

  expect(scrollTo).toHaveBeenCalledOnce();
  expect(onScroll).toHaveBeenCalledOnce();
  expect(sentMessages.filter((message) => (message as { type: string }).type === 'x-response')).toHaveLength(3);
});

test('a page in a hidden tab still draws', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);

  const drawFrame = vi.fn();

  const cancelledFrame = vi.fn();

  window.cancelAnimationFrame(window.requestAnimationFrame(cancelledFrame));

  window.requestAnimationFrame(drawFrame);

  await waitUntil(() => {
    expect(drawFrame).toHaveBeenCalledOnce();
  });

  expect(cancelledFrame).not.toHaveBeenCalled();
});
