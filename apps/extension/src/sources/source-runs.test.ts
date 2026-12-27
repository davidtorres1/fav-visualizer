import { readFileSync } from 'node:fs';
import type { XSyncBatch } from '@fav/shared';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { installFakeChrome, type FakeChrome } from '../../test/fake-chrome/index.ts';
import { mockSnapshotApi } from '../../test/mock-api.ts';
import { API_ORIGIN, mswServer } from '../../test/msw.ts';
import { startWorker } from '../../test/start-worker.ts';
import { waitUntil } from '../../test/wait-until.ts';
import { askWorker } from '../messages.ts';
import { storedPairing } from '../storage/pairing.ts';
import { storedSourceRun } from './source-runs.ts';

let fakeChrome: FakeChrome;

let arrivedBatches: XSyncBatch[];

const xPermission = { origins: ['https://x.com/*'] };

beforeEach(async () => {
  fakeChrome = installFakeChrome();

  arrivedBatches = [];

  mockSnapshotApi();

  mswServer.use(
    http.post(`${API_ORIGIN}/v1/sources/sync`, async ({ request }) => {
      arrivedBatches.push((await request.json()) as XSyncBatch);

      return HttpResponse.json({ created: 1, updated: 0, removed: 0 });
    }),
  );

  await storedPairing.set({ status: 'paired', deviceId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc', token: 'secret' });

  await chrome.permissions.request(xPermission);
});

const readFixture = (fixtureName: string) =>
  readFileSync(new URL(`../../test/fixtures/x/${fixtureName}.json`, import.meta.url), 'utf8');

/** Plays the page: X's answer to a request for what follows `cursor`. */
const sendFromPage = (fixtureName: string, cursor?: string) =>
  fakeChrome.sendFromTab([...fakeChrome.tabs.openTabs.keys()][0]!, {
    type: 'x-response',
    requestUrl: `https://x.com/i/api/graphql/abc/Bookmarks?variables=${encodeURIComponent(JSON.stringify({ cursor }))}`,
    status: 200,
    body: readFixture(fixtureName),
    account: { id: '12', handle: 'me' },
  });

const startRun = () => askWorker({ type: 'sync-source', kind: 'x', mode: 'full' });

const waitForTab = () =>
  waitUntil(() => {
    expect(fakeChrome.tabs.openTabs.size).toBe(1);
  });

/** Those of the first page. */
const waitForFivePosts = () =>
  waitUntil(async () => {
    expect(await storedSourceRun.get()).toEqual({ state: 'running', itemCount: 5 });
  });

const waitForEnd = () =>
  waitUntil(async () => {
    const sourceRun = await storedSourceRun.get();

    expect(sourceRun?.state).toBe('ended');

    return sourceRun;
  });

test('reads X from a click in the popup to the server, one run at a time', async () => {
  await startWorker();

  expect(await startRun()).toEqual({ ok: true });
  expect(await startRun()).toMatchObject({ ok: false, message: expect.stringContaining('already running') as string });

  await waitForTab();

  await sendFromPage('first-page');

  await waitForFivePosts();

  await sendFromPage('last-page', 'bottom-1');

  expect(await waitForEnd()).toEqual({ state: 'ended', isComplete: true, itemCount: 5 });
  expect(fakeChrome.tabs.openTabs.size).toBe(0);

  await waitUntil(() => {
    expect(arrivedBatches).toMatchObject([{ kind: 'x', final: true, reachedEnd: true }]);
  });

  expect(arrivedBatches[0]!.items).toHaveLength(5);

  // Then another can start.
  expect(await startRun()).toEqual({ ok: true });

  await waitForTab();

  await chrome.tabs.remove([...fakeChrome.tabs.openTabs.keys()][0]!);

  expect(await waitForEnd()).toMatchObject({ isComplete: false, problem: 'Its tab was closed.' });
});

test('turning X off stops a run, and sends nothing of it', async () => {
  await startWorker();
  await startRun();
  await waitForTab();
  await sendFromPage('first-page');
  await waitForFivePosts();

  await chrome.permissions.remove(xPermission);

  expect(await waitForEnd()).toMatchObject({ isComplete: false, itemCount: 5 });
  expect(fakeChrome.tabs.openTabs.size).toBe(0);
  expect(arrivedBatches).toEqual([]);
});

test('disconnecting the browser stops a run and forgets it', async () => {
  await startWorker();
  await startRun();
  await waitForTab();
  await sendFromPage('first-page');
  await waitForFivePosts();

  expect(await askWorker({ type: 'disconnect' })).toEqual({ ok: true });

  expect(await storedSourceRun.get()).toBeNull();
  expect(fakeChrome.tabs.openTabs.size).toBe(0);
  expect(arrivedBatches).toEqual([]);
});

test('a run whose worker was stopped has ended, and does not block the next one', async () => {
  await startWorker();
  await startRun();
  await waitForTab();

  fakeChrome.stopWorker();

  await startWorker();

  expect(await waitForEnd()).toMatchObject({ isComplete: false, problem: 'The browser stopped it. Try again.' });
  expect(fakeChrome.tabs.contentScripts.size).toBe(0);
  expect(await startRun()).toEqual({ ok: true });

  await chrome.permissions.remove(xPermission);

  await waitForEnd();
});

test('a script in a web page cannot ask the worker for anything', async () => {
  vi.spyOn(console, 'warn').mockReturnValue(undefined);

  await startWorker();

  expect(await fakeChrome.sendFromTab(1, { type: 'disconnect' })).toBeUndefined();

  expect((await storedPairing.get()).status).toBe('paired');
});
