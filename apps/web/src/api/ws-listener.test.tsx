import type { BookmarkSummary } from '@fav/shared';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { expect, test, vi } from 'vitest';
import { openedSockets, waitForSocket } from '../../test/fake-web-socket.ts';
import { errorResponse, mswServer } from '../../test/msw.ts';
import { renderApp } from '../../test/render-app.tsx';
import { queryKeys } from './query-keys.ts';

const BOOKMARK_ID = '0190b6c4-7e3a-7c1d-8f2e-123456789abc';

const BANNER_TEXT = /live updates are paused/i;

const makeBookmark = (title: string): BookmarkSummary => ({
  id: BOOKMARK_ID,
  url: 'https://a.example/',
  title,
  domain: 'a.example',
  tags: [],
  status: 'active',
  lowValue: false,
  sourceIds: [],
  createdAt: '2026-12-26T12:00:00.000Z',
});

/** One bookmark, whose title the test can change. Counts how often the list was loaded. */
function mockApi() {
  const serverState = { title: 'Old title', listRequests: 0 };

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/folders', () => HttpResponse.json({ sources: [] })),
    http.get('/v1/bookmarks', () => {
      serverState.listRequests++;

      return HttpResponse.json({ items: [makeBookmark(serverState.title)], nextCursor: null });
    }),
  );

  return serverState;
}

test('a changed bookmark shows up by itself', async () => {
  const serverState = mockApi();

  renderApp('/');

  await screen.findByRole('link', { name: 'Old title' });

  const socket = await waitForSocket();

  expect(socket.url).toBe('ws://localhost:5173/v1/ws?ticket=test-ticket');

  serverState.title = 'New title';

  act(() => {
    socket.receive({ type: 'bookmarks_changed', ids: [BOOKMARK_ID] });
  });

  expect(await screen.findByRole('link', { name: 'New title' })).toBeInTheDocument();
  expect(serverState.listRequests).toBe(2);
});

test('each message invalidates what it affects, and nothing else', async () => {
  mockApi();

  const { queryClient } = renderApp('/');

  const otherId = BOOKMARK_ID.replace('9', '8');

  const allKeys = {
    list: queryKeys.bookmarkList({ q: 'old' }),
    bookmark: queryKeys.bookmark(BOOKMARK_ID),
    otherBookmark: queryKeys.bookmark(otherId),
    devices: queryKeys.devices,
    // Not the ones on screen, which load again right away.
    sources: [...queryKeys.sources, 'other'],
    tags: [...queryKeys.tags, 'other'],
    cleanup: queryKeys.cleanupQueue('dead'),
  };

  const socket = await waitForSocket();

  const findInvalidated = async (serverMessage: unknown, expectedNames: string[]) => {
    for (const queryKey of Object.values(allKeys)) {
      queryClient.setQueryData(queryKey, {});
    }

    socket.receive(serverMessage);

    await waitFor(() => {
      const invalidatedNames = Object.entries(allKeys)
        .filter(([, queryKey]) => queryClient.getQueryState(queryKey)?.isInvalidated)
        .map(([keyName]) => keyName);

      expect(invalidatedNames).toEqual(expectedNames);
    });
  };

  await findInvalidated({ type: 'bookmarks_changed', ids: [BOOKMARK_ID] }, ['list', 'bookmark', 'sources', 'tags', 'cleanup']);
  await findInvalidated({ type: 'bookmarks_changed', ids: [] }, ['list', 'bookmark', 'otherBookmark', 'sources', 'tags', 'cleanup']);
  // The panel of a bookmark names its sources.
  await findInvalidated({ type: 'devices_changed' }, ['bookmark', 'otherBookmark', 'devices', 'sources']);
});

test('shows how far the tagging is', async () => {
  mockApi();

  mswServer.use(
    http.get('/v1/tagging/status', () =>
      HttpResponse.json({ pending: 120, done: 0, failed: 0, running: true, lastRunAt: '2026-12-26T12:00:00.000Z' }),
    ),
  );

  renderApp('/');

  const progressBar = await screen.findByRole('progressbar', { name: 'Tagging your bookmarks' });

  expect(progressBar).toHaveAttribute('value', '0');

  const socket = await waitForSocket();

  socket.receive({ type: 'tagging_progress', pending: 80, done: 40 });

  expect(await screen.findByText('40 of 120')).toBeInTheDocument();
  expect(progressBar).toHaveAttribute('value', '40');

  socket.receive({ type: 'tagging_progress', pending: 0, done: 120 });

  await waitFor(() => {
    expect(progressBar).not.toBeInTheDocument();
  });
});

test('many messages at once cause one round of requests', async () => {
  const serverState = mockApi();

  renderApp('/');

  await screen.findByRole('link', { name: 'Old title' });

  const socket = await waitForSocket();

  for (let messageCount = 0; messageCount < 50; messageCount++) {
    socket.receive({ type: 'bookmarks_changed', ids: [BOOKMARK_ID] });
  }

  await new Promise((resolve) => setTimeout(resolve, 600));

  expect(serverState.listRequests).toBe(2);
});

test('a change during the first load shows up too', async () => {
  const serverState = mockApi();

  mswServer.use(
    http.get(
      '/v1/bookmarks',
      async () => {
        const outdatedBookmark = makeBookmark(serverState.title);

        await delay(800);

        return HttpResponse.json({ items: [outdatedBookmark], nextCursor: null });
      },
      { once: true },
    ),
  );

  renderApp('/');

  const socket = await waitForSocket();

  await delay(200);

  serverState.title = 'New title';

  socket.receive({ type: 'bookmarks_changed', ids: [BOOKMARK_ID] });

  expect(await screen.findByRole('link', { name: 'New title' })).toBeInTheDocument();
});

test('a change shows up although the next page is asked for during the refresh', async () => {
  const serverState = mockApi();

  // Never sees the button, so the test decides when to load more.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );

  const requestedCursors: (string | null)[] = [];

  mswServer.use(
    http.get('/v1/bookmarks', async ({ request }) => {
      const cursor = new URL(request.url).searchParams.get('cursor');

      requestedCursors.push(cursor);

      const pageBookmark = cursor
        ? { ...makeBookmark('Second page'), id: BOOKMARK_ID.replace('9', '8') }
        : makeBookmark(serverState.title);

      await delay(requestedCursors.length === 1 ? 0 : 400);

      return HttpResponse.json({ items: [pageBookmark], nextCursor: cursor ? null : 'next' });
    }),
  );

  renderApp('/');

  await screen.findByRole('link', { name: 'Old title' });

  const socket = await waitForSocket();

  serverState.title = 'New title';

  socket.receive({ type: 'bookmarks_changed', ids: [BOOKMARK_ID] });

  await waitFor(() => {
    expect(requestedCursors).toHaveLength(2);
  });

  await userEvent.click(screen.getByRole('button', { name: /more/i }));

  expect(await screen.findByRole('link', { name: 'Second page' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'New title' })).toBeInTheDocument();
  expect(requestedCursors).toEqual([null, null, 'next']);
});

test('changes during a refresh wait for it, and cause one more', async () => {
  const serverState = mockApi();

  renderApp('/');

  await screen.findByRole('link', { name: 'Old title' });

  const socket = await waitForSocket();

  let refreshRequests = 0;

  mswServer.use(
    http.get('/v1/bookmarks', async () => {
      refreshRequests++;

      await delay(700);

      return HttpResponse.json({ items: [makeBookmark(serverState.title)], nextCursor: null });
    }),
  );

  // For 1.2 s, at a pace that would never let a request finish.
  for (let messageCount = 0; messageCount < 6; messageCount++) {
    socket.receive({ type: 'bookmarks_changed', ids: [BOOKMARK_ID] });

    await delay(200);
  }

  serverState.title = 'Last title';

  socket.receive({ type: 'bookmarks_changed', ids: [BOOKMARK_ID] });

  expect(await screen.findByRole('link', { name: 'Last title' })).toBeInTheDocument();
  expect(refreshRequests).toBeLessThanOrEqual(4);
});

test('one connection for all pages, closed when leaving them', async () => {
  mockApi();

  mswServer.use(http.get('/v1/devices', () => HttpResponse.json({ devices: [] })));

  const { memoryRouter, unmount } = renderApp('/');

  const socket = await waitForSocket();

  for (const path of ['/devices', '/', '/devices']) {
    await act(() => memoryRouter.navigate(path));
  }

  expect(openedSockets).toHaveLength(1);
  expect(socket.isClosed).toBe(false);

  unmount();

  expect(socket.isClosed).toBe(true);
});

test('a lost connection shows the banner; a new one hides it and loads everything again', async () => {
  const serverState = mockApi();

  renderApp('/');

  await screen.findByRole('link', { name: 'Old title' });

  expect(screen.queryByText(BANNER_TEXT)).not.toBeInTheDocument();

  const firstSocket = await waitForSocket();

  act(() => {
    firstSocket.drop();
  });

  expect(screen.getByText(BANNER_TEXT)).toBeInTheDocument();

  serverState.title = 'Changed meanwhile';

  const secondSocket = await waitForSocket(2);

  act(() => {
    secondSocket.acceptConnection();
  });

  expect(screen.queryByText(BANNER_TEXT)).not.toBeInTheDocument();
  expect(await screen.findByRole('link', { name: 'Changed meanwhile' })).toBeInTheDocument();
});

test('tries again right away when the network is back', async () => {
  mockApi();

  const ticketError = vi.fn(() => errorResponse('UNAVAILABLE'));

  mswServer.use(http.post('/v1/ws-ticket', ticketError, { once: true }));

  renderApp('/');

  await screen.findByText(BANNER_TEXT);

  window.dispatchEvent(new Event('online'));

  // The next attempt would otherwise only come after a second.
  await waitFor(
    () => {
      expect(openedSockets).toHaveLength(1);
    },
    { timeout: 900 },
  );
});

test('a session that ended elsewhere leads to the login', async () => {
  mockApi();

  const { memoryRouter } = renderApp('/');

  const firstSocket = await waitForSocket();

  mswServer.use(http.post('/v1/ws-ticket', () => errorResponse('UNAUTHENTICATED')));

  act(() => {
    firstSocket.drop();
  });

  await waitFor(() => {
    expect(memoryRouter.state.location.pathname).toBe('/login');
  });

  expect(openedSockets).toHaveLength(1);
});
