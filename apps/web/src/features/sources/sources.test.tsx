import type { Device, Source } from '@fav/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const workChrome: Device = {
  id: 'device-1',
  name: 'Work Chrome',
  browser: 'chrome',
  pendingOps: 0,
  failedOps: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
};

const chromeSource: Source = {
  id: 'source-1',
  kind: 'browser',
  name: 'Work Chrome',
  deviceId: 'device-1',
  placements: 12,
};

let apiSources: Source[];

const deleteSource = vi.fn<(sourceId: unknown) => void>();

beforeEach(() => {
  deleteSource.mockReset();

  apiSources = [
    chromeSource,
    {
      id: 'source-x',
      kind: 'x',
      name: 'X (@ana)',
      accountHandle: 'ana',
      placements: 230,
      lastSyncedAt: hoursAgo(2.5),
      lastFullSyncAt: hoursAgo(75),
    },
  ];

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/devices', () => HttpResponse.json({ items: [workChrome] })),
    http.get('/v1/sources', () => HttpResponse.json({ items: apiSources })),
    http.delete('/v1/sources/:id', ({ params }) => {
      deleteSource(params.id);

      apiSources = apiSources.filter(({ id }) => id !== params.id);

      return new HttpResponse(null, { status: 204 });
    }),
  );
});

test('lists an X account after the browsers, with what it has', async () => {
  renderApp('/devices');

  await screen.findByRole('heading', { name: 'Work Chrome' });

  await screen.findByRole('heading', { name: 'X (@ana)' });

  const [chromeRow, xRow, ...otherRows] = screen.getAllByRole('listitem');

  expect(chromeRow).toHaveTextContent('Work Chrome');
  expect(xRow).toHaveTextContent('X (@ana)230 posts · last synced 2 hours ago · last full sync 3 days ago');
  expect(otherRows).toEqual([]);
  expect(within(xRow!).getByRole('link', { name: '230 posts' })).toHaveAttribute('href', '/?sourceId=source-x');
});

test('removes an X account only after confirming', async () => {
  renderApp('/devices');

  await userEvent.click(await screen.findByRole('button', { name: 'Remove X (@ana)' }));

  const removeDialog = screen.getByRole('dialog', { name: 'Remove X (@ana)?' });

  await userEvent.click(within(removeDialog).getByRole('button', { name: 'Cancel' }));

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(deleteSource).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole('button', { name: 'Remove X (@ana)' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));

  await waitFor(() => {
    expect(screen.queryByText('X (@ana)')).not.toBeInTheDocument();
  });

  expect(deleteSource).toHaveBeenCalledExactlyOnceWith('source-x');
  expect(screen.getByRole('heading', { name: 'Sources' })).toHaveFocus();
  expect(screen.getByText(/turn on X/)).toBeVisible();
});

test('a removal that fails says why', async () => {
  mswServer.use(http.delete('/v1/sources/:id', () => errorResponse('INTERNAL', { message: 'Something broke.' })));

  renderApp('/devices');

  await userEvent.click(await screen.findByRole('button', { name: 'Remove X (@ana)' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t remove it. Something broke.');
  expect(screen.getByRole('dialog')).toBeVisible();
});

test('accounts that do not load can be tried again, and the browsers still show', async () => {
  mswServer.use(http.get('/v1/sources', () => errorResponse('NOT_FOUND', { message: 'Gone.' }), { once: true }));

  renderApp('/devices');

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your X account. Gone.');
  expect(await screen.findByRole('heading', { name: 'Work Chrome' })).toBeVisible();

  await userEvent.click(screen.getByRole('button', { name: 'Load it again' }));

  expect(await screen.findByRole('heading', { name: 'X (@ana)' })).toBeVisible();
});
