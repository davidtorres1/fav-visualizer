import type { BookmarkSummary, FolderTrees } from '@fav/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';

const guide: BookmarkSummary = {
  id: 'bookmark-1',
  url: 'https://ops.example/guide',
  title: 'Guide',
  domain: 'ops.example',
  tags: [],
  status: 'active',
  lowValue: false,
  sourceIds: ['source-1'],
  createdAt: '2026-12-26T12:00:00.000Z',
};

const folderTrees: FolderTrees = {
  sources: [
    {
      sourceId: 'source-1',
      name: 'Work Chrome',
      tree: [
        {
          name: 'Bookmarks bar',
          count: 3,
          children: [{ name: 'A / B', count: 2, children: [{ name: 'Ops', count: 1, children: [] }] }],
        },
      ],
    },
    { sourceId: 'source-2', name: 'Home Brave', tree: [{ name: 'Bookmarks bar', count: 1, children: [] }] },
  ],
};

let receivedQueries: string[];

beforeEach(() => {
  receivedQueries = [];

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/folders', () => HttpResponse.json(folderTrees)),
    http.get('/v1/bookmarks', ({ request }) => {
      receivedQueries.push(decodeURIComponent(new URL(request.url).search.replaceAll('+', ' ')));

      return HttpResponse.json({ items: [guide], nextCursor: null });
    }),
  );
});

const findBrowserFolders = (browserName: string) => screen.findByRole('region', { name: `Folders in ${browserName}` });

const waitForQuery = (expectedQuery: string) =>
  waitFor(() => {
    expect(receivedQueries.at(-1)).toBe(expectedQuery);
  });

test('choosing a folder filters by it, together with the search, and choosing it again does not', async () => {
  const { memoryRouter } = renderApp('/?q=guide');

  const workFolders = await findBrowserFolders('Work Chrome');

  await userEvent.click(within(workFolders).getByRole('button', { name: 'A / B 2' }));

  await waitForQuery('?q=guide&sourceId=source-1&folder=Bookmarks bar&folder=A / B');

  expect(within(workFolders).getByRole('button', { name: 'A / B 2' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(1);
  expect(new URLSearchParams(memoryRouter.state.location.search).getAll('folder')).toEqual(['Bookmarks bar', 'A / B']);

  await userEvent.click(within(workFolders).getByRole('button', { name: 'A / B 2' }));

  await waitFor(() => {
    expect(memoryRouter.state.location.search).toBe('?q=guide');
  });
});

test('a link to a nested folder opens the way to it', async () => {
  renderApp('/?sourceId=source-1&folder=Bookmarks+bar&folder=A+%2F+B&folder=Ops');

  const workFolders = await findBrowserFolders('Work Chrome');

  expect(within(workFolders).getByRole('button', { name: 'Ops 1' })).toHaveAttribute('aria-pressed', 'true');
  expect(await screen.findByRole('button', { name: 'Remove folder filter Bookmarks bar › A / B › Ops' })).toBeVisible();
});

test('folders open and close', async () => {
  renderApp('/');

  const workFolders = await findBrowserFolders('Work Chrome');

  expect(within(workFolders).queryByRole('button', { name: 'Ops 1' })).not.toBeInTheDocument();

  await userEvent.click(within(workFolders).getByRole('button', { name: 'Subfolders of A / B' }));

  expect(within(workFolders).getByRole('button', { name: 'Ops 1' })).toBeVisible();

  await userEvent.click(within(workFolders).getByRole('button', { name: 'Subfolders of Bookmarks bar' }));

  expect(within(workFolders).queryByRole('button', { name: 'A / B 2' })).not.toBeInTheDocument();
  expect(receivedQueries).toEqual(['']);
});

test('browser, domain and status are filters too, and each can be removed', async () => {
  const { memoryRouter } = renderApp('/');

  await userEvent.click(await screen.findByRole('button', { name: 'Home Brave' }));

  await waitForQuery('?sourceId=source-2');

  await userEvent.click(screen.getByRole('button', { name: 'ops.example' }));

  await waitForQuery('?domain=ops.example&sourceId=source-2');

  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Show' }), 'Trash');

  await waitForQuery('?domain=ops.example&sourceId=source-2&status=trashed');

  await userEvent.click(screen.getByRole('button', { name: 'Remove source filter Home Brave' }));

  await waitForQuery('?domain=ops.example&status=trashed');

  // Its button is gone; the focus isn't.
  expect(screen.getByRole('combobox', { name: 'Show' })).toHaveFocus();

  await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

  await waitFor(() => {
    expect(memoryRouter.state.location.search).toBe('');
  });

  expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
});

test('clearing the filters keeps the search, and Back brings them back', async () => {
  const { memoryRouter } = renderApp('/?q=guide&domain=ops.example');

  await userEvent.click(await screen.findByRole('button', { name: 'Clear filters' }));

  expect(memoryRouter.state.location.search).toBe('?q=guide');

  await act(() => memoryRouter.navigate(-1));

  expect(screen.getByRole('button', { name: 'Remove domain filter ops.example' })).toBeVisible();
});

test('without results it says that filters are on', async () => {
  mswServer.use(http.get('/v1/bookmarks', () => HttpResponse.json({ items: [], nextCursor: null })));

  renderApp('/?domain=ops.example');

  expect(await screen.findByText('Nothing here with these filters.')).toBeVisible();
});

test('a search and a filter that follow each other at once are both kept', async () => {
  const { memoryRouter } = renderApp('/');

  const workFolders = await findBrowserFolders('Work Chrome');

  const folderButton = within(workFolders).getByRole('button', { name: 'A / B 2' });

  const searchBox = screen.getByRole('searchbox');

  await userEvent.type(searchBox, 'guide');

  // The arrow sends the search right away. In one `act`, nothing renders in between.
  act(() => {
    searchBox.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));

    folderButton.click();
  });

  await waitForQuery('?q=guide&sourceId=source-1&folder=Bookmarks bar&folder=A / B');

  expect(memoryRouter.state.location.search).toContain('q=guide');
  expect(searchBox).toHaveValue('guide');
});

test('the way to a folder stays open once it is not selected anymore', async () => {
  renderApp('/?sourceId=source-1&folder=Bookmarks+bar&folder=A+%2F+B&folder=Ops');

  const opsButton = within(await findBrowserFolders('Work Chrome')).getByRole('button', { name: 'Ops 1' });

  await userEvent.click(opsButton);

  await waitFor(() => {
    expect(opsButton).toHaveAttribute('aria-pressed', 'false');
  });

  expect(opsButton).toBeInTheDocument();
  expect(opsButton).toHaveFocus();
});

test('the same folder in another browser is not highlighted, and choosing a browser drops the folder', async () => {
  const { memoryRouter } = renderApp('/?sourceId=source-1&folder=Bookmarks+bar');

  const homeFolders = await findBrowserFolders('Home Brave');

  expect(within(homeFolders).getByRole('button', { name: 'Bookmarks bar 1' })).toHaveAttribute('aria-pressed', 'false');

  await userEvent.click(within(homeFolders).getByRole('button', { name: 'Home Brave' }));

  expect(memoryRouter.state.location.search).toBe('?sourceId=source-2');

  await userEvent.click(within(homeFolders).getByRole('button', { name: 'Home Brave' }));

  expect(memoryRouter.state.location.search).toBe('');
});

test.each(['Remove source filter Work Chrome', 'Clear filters'])('“%s” also drops the folder', async (buttonName) => {
  const { memoryRouter } = renderApp('/?sourceId=source-1&folder=Bookmarks+bar&folder=');

  expect(await screen.findByRole('button', { name: 'Remove folder filter Bookmarks bar › Unnamed folder' })).toBeVisible();

  await userEvent.click(await screen.findByRole('button', { name: buttonName }));

  expect(memoryRouter.state.location.search).toBe('');
});

test('an X account is a filter as well', async () => {
  mswServer.use(
    http.get('/v1/sources', () =>
      HttpResponse.json({
        items: [
          { id: 'source-1', kind: 'browser', name: 'Work Chrome', deviceId: 'device-1', placements: 3 },
          { id: 'source-x', kind: 'x', name: 'X (@ana)', accountHandle: 'ana', placements: 7 },
        ],
      }),
    ),
  );

  renderApp('/');

  await userEvent.click(await screen.findByRole('button', { name: 'X (@ana)' }));

  await waitForQuery('?sourceId=source-x');

  expect(screen.getAllByRole('button', { name: 'Work Chrome' })).toHaveLength(1);

  await userEvent.click(screen.getByRole('button', { name: 'Remove source filter X (@ana)' }));

  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'X (@ana)' })).toHaveAttribute('aria-pressed', 'false');
  });
});

test('folders that do not load can be tried again', async () => {
  mswServer.use(http.get('/v1/folders', () => errorResponse('NOT_FOUND', { message: 'Broken.' }), { once: true }));

  renderApp('/?sourceId=source-1');

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the folders. Broken.');
  expect(screen.getByRole('button', { name: 'Remove source filter One source' })).toBeVisible();

  await userEvent.click(screen.getByRole('button', { name: 'Load folders again' }));

  await findBrowserFolders('Work Chrome');

  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('on a narrow screen the folders are closed, and close again after choosing one', async () => {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    () => Object.assign(new EventTarget(), { matches: false }) as unknown as MediaQueryList,
  );

  renderApp('/');

  const foldersSummary = await screen.findByText('Folders');

  const foldersPanel = foldersSummary.closest('details')!;

  expect(foldersPanel.open).toBe(false);

  await userEvent.click(foldersSummary);

  await waitFor(() => {
    expect(foldersPanel.open).toBe(true);
  });

  await userEvent.click(within(foldersPanel).getByRole('button', { name: 'A / B 2' }));

  await waitForQuery('?sourceId=source-1&folder=Bookmarks bar&folder=A / B');

  expect(foldersPanel.open).toBe(false);
  expect(foldersSummary).toHaveFocus();
});
