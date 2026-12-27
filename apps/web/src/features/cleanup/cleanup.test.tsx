import type { BookmarkSummary, CleanupItem, CleanupReason } from '@fav/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';

const makeQueued = (title: string, reason: CleanupReason): CleanupItem => ({
  bookmark: {
    id: `id-${title}`,
    url: `https://${title.toLowerCase()}.example/`,
    title,
    domain: `${title.toLowerCase()}.example`,
    tags: [],
    status: 'active',
    lowValue: reason === 'low_value',
    sourceIds: [],
    createdAt: '2026-12-26T12:00:00.000Z',
  } satisfies BookmarkSummary,
  reason,
  since: '2026-12-01T12:00:00.000Z',
  ...(reason === 'dead' && { lastOutcome: 'dns_error' as const }),
});

/** A fake API that remembers the queue. */
function mockCleanupApi(queuedItems: CleanupItem[]) {
  const requests = {
    approvedIds: [] as string[][],
    dismissedIds: [] as string[][],
    checkedIds: [] as string[][],
    restoredIds: [] as string[],
  };

  const takeOff = async (request: Request, takenIds: string[][]) => {
    const { ids } = (await request.json()) as { ids: string[] };

    takenIds.push(ids);

    const keptItems = queuedItems.filter(({ bookmark }) => !ids.includes(bookmark.id));

    const takenCount = queuedItems.length - keptItems.length;

    queuedItems.splice(0, queuedItems.length, ...keptItems);

    return takenCount;
  };

  const countOf = (countedReason: CleanupReason) =>
    queuedItems.filter(({ reason }) => reason === countedReason).length;

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/folders', () => HttpResponse.json({ sources: [] })),
    http.get('/v1/bookmarks', () => HttpResponse.json({ items: [], nextCursor: null })),
    http.get('/v1/cleanup', ({ request }) => {
      const wantedReason = new URL(request.url).searchParams.get('reason');

      return HttpResponse.json({
        items: queuedItems.filter(({ reason }) => wantedReason === null || reason === wantedReason),
        nextCursor: null,
        counts: {
          dead: countOf('dead'),
          offsite_redirect: countOf('offsite_redirect'),
          homepage_redirect: countOf('homepage_redirect'),
          parked: countOf('parked'),
          low_value: countOf('low_value'),
        },
      });
    }),
    http.post('/v1/cleanup/approve', async ({ request }) =>
      HttpResponse.json({ trashed: await takeOff(request, requests.approvedIds) }),
    ),
    http.post('/v1/cleanup/dismiss', async ({ request }) =>
      HttpResponse.json({ dismissed: await takeOff(request, requests.dismissedIds) }),
    ),
    http.post('/v1/bookmarks/check', async ({ request }) => {
      const { ids } = (await request.json()) as { ids: string[] };

      requests.checkedIds.push(ids);

      return HttpResponse.json({ queued: ids.length }, { status: 202 });
    }),
    http.post('/v1/bookmarks/:id/restore', ({ params }) => {
      requests.restoredIds.push(String(params.id));

      return HttpResponse.json({});
    }),
  );

  return requests;
}

const findRows = async () =>
  within(await screen.findByRole('list', { name: 'Bookmarks to review' })).getAllByRole('listitem');

test('says why and since when each bookmark is there', async () => {
  mockCleanupApi([makeQueued('Gone', 'dead'), makeQueued('Boring', 'low_value')]);

  renderApp('/cleanup');

  const [deadRow, boringRow] = await findRows();

  expect(deadRow).toHaveTextContent('Dead link since Dec 1, 2026. Last check: The site’s name doesn’t exist anymore.');
  expect(boringRow).toHaveTextContent('No longer interested since Dec 1, 2026.');
  expect(boringRow).not.toHaveTextContent('Last check');
});

test('shows one reason at a time, with how many each has', async () => {
  mockCleanupApi([makeQueued('Gone', 'dead'), makeQueued('Sold', 'parked'), makeQueued('Lost', 'dead')]);

  renderApp('/cleanup');

  await findRows();

  const reasonTabs = screen.getByRole('navigation', { name: 'Reasons' });

  expect(within(reasonTabs).getByRole('link', { name: 'All 3' })).toHaveAttribute('aria-current', 'page');

  await userEvent.click(within(reasonTabs).getByRole('link', { name: 'Dead link 2' }));

  await waitFor(async () => {
    expect(await findRows()).toHaveLength(2);
  });

  expect(within(reasonTabs).getByRole('link', { name: 'Dead link 2' })).toHaveAttribute('aria-current', 'page');

  await userEvent.click(within(reasonTabs).getByRole('link', { name: 'Leads to another site 0' }));

  expect(await screen.findByText('Nothing here with this reason.')).toBeInTheDocument();
});

test('an unknown reason in the address shows everything', async () => {
  mockCleanupApi([makeQueued('Gone', 'dead')]);

  renderApp('/cleanup?reason=nonsense');

  expect(await findRows()).toHaveLength(1);
});

test('deleting moves to the trash, and can be undone', async () => {
  const requests = mockCleanupApi([makeQueued('Gone', 'dead'), makeQueued('Sold', 'parked')]);

  renderApp('/cleanup');

  await userEvent.click(await screen.findByRole('button', { name: 'Delete Gone' }));

  expect(await screen.findByText('1 bookmark moved to the trash.')).toBeInTheDocument();
  expect(await findRows()).toHaveLength(1);
  expect(requests.approvedIds).toEqual([['id-Gone']]);

  await userEvent.click(screen.getByRole('button', { name: 'Undo' }));

  await waitFor(() => {
    expect(requests.restoredIds).toEqual(['id-Gone']);
  });
});

test('keeping several takes them off the list', async () => {
  const requests = mockCleanupApi([makeQueued('Gone', 'dead'), makeQueued('Sold', 'parked')]);

  renderApp('/cleanup');

  await userEvent.click(await screen.findByRole('checkbox', { name: 'Select Gone' }));

  const selectionBar = screen.getByRole('group', { name: 'Selected bookmarks' });

  await userEvent.click(within(selectionBar).getByRole('button', { name: 'Select all 2' }));

  await userEvent.click(within(selectionBar).getByRole('button', { name: 'Keep' }));

  expect(await screen.findByText('2 bookmarks kept.')).toBeInTheDocument();
  expect(await screen.findByText('Nothing to clean up. All your links are fine.')).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: 'Selected bookmarks' })).not.toBeInTheDocument();
  expect(requests.dismissedIds).toEqual([['id-Gone', 'id-Sold']]);
  expect(requests.approvedIds).toEqual([]);
});

test('says so when some were fine again by then', async () => {
  mockCleanupApi([makeQueued('Gone', 'dead')]);

  mswServer.use(http.post('/v1/cleanup/approve', () => HttpResponse.json({ trashed: 0 })));

  renderApp('/cleanup');

  await userEvent.click(await screen.findByRole('button', { name: 'Delete Gone' }));

  expect(await screen.findByText(/1 bookmark stayed: nothing is wrong with it anymore/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
});

test('a failed review leaves the list as it was', async () => {
  mockCleanupApi([makeQueued('Gone', 'dead')]);

  mswServer.use(http.post('/v1/cleanup/approve', () => errorResponse('INTERNAL')));

  renderApp('/cleanup');

  await userEvent.click(await screen.findByRole('button', { name: 'Delete Gone' }));

  expect(await screen.findByText(/Couldn’t delete 1 bookmark/)).toBeInTheDocument();
  expect(await findRows()).toHaveLength(1);
});

test('checks a link again', async () => {
  const requests = mockCleanupApi([makeQueued('Gone', 'dead')]);

  renderApp('/cleanup');

  await userEvent.click(await screen.findByRole('button', { name: 'Check Gone now' }));

  expect(await screen.findByText(/Checking the link/)).toBeInTheDocument();
  expect(requests.checkedIds).toEqual([['id-Gone']]);
});
