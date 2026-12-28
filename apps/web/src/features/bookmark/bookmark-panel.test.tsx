import type { BookmarkDetail } from '@fav/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';

const { placements, tagging, ...guideSummary }: BookmarkDetail = {
  id: 'bookmark-1',
  url: 'https://ops.example/guide',
  title: 'Ops guide',
  domain: 'ops.example',
  tags: [],
  status: 'active',
  lowValue: false,
  sourceIds: ['source-1', 'source-2'],
  createdAt: '2026-03-14T12:00:00.000Z',
  tagging: { status: 'pending' },
  placements: [
    {
      sourceId: 'source-1',
      sourceName: 'Work Chrome',
      kind: 'browser',
      nodeId: '10',
      folderPath: ['Bookmarks bar', 'Dev', ''],
      url: 'https://ops.example/guide',
      title: 'Ops guide',
    },
    {
      sourceId: 'source-2',
      sourceName: 'Home Brave',
      kind: 'browser',
      nodeId: '10',
      folderPath: [],
      url: 'https://ops.example/guide#start',
      title: 'My guide',
    },
  ],
};

const guideDetail: BookmarkDetail = { ...guideSummary, placements, tagging };

beforeEach(() => {
  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/folders', () => HttpResponse.json({ sources: [] })),
    http.get('/v1/bookmarks', () => HttpResponse.json({ items: [guideSummary], nextCursor: null })),
    http.get('/v1/bookmarks/bookmark-1', () => HttpResponse.json(guideDetail)),
  );
});

test('a row opens its details, with every place it’s saved in', async () => {
  const { memoryRouter } = renderApp('/?q=guide');

  await userEvent.click(await screen.findByRole('button', { name: 'Details of Ops guide' }));

  const panel = await screen.findByRole('dialog', { name: 'Ops guide' });

  expect(memoryRouter.state.location.search).toBe('?q=guide&id=bookmark-1');
  expect(within(panel).getByRole('link')).toHaveAttribute('href', 'https://ops.example/guide');
  expect(within(panel).getByText('Domain').nextElementSibling).toHaveTextContent(/^ops\.example$/);
  expect(panel).toHaveTextContent('March 14, 2026');

  const [workCopy, homeCopy] = within(panel).getAllByRole('listitem');

  expect(workCopy).toHaveTextContent(/^Work ChromeBookmarks bar › Dev › Unnamed folder$/);
  expect(homeCopy).toHaveTextContent(/^Home BraveNot in a folderTitled “My guide”https:\/\/ops\.example\/guide#start$/);
});

test('a post on X can be read in full', async () => {
  mswServer.use(
    http.get('/v1/bookmarks/bookmark-1', () =>
      HttpResponse.json({
        ...guideDetail,
        placements: [
          {
            sourceId: 'source-x',
            sourceName: 'X (@me)',
            kind: 'x',
            postId: '42',
            url: 'https://x.com/ana/status/42',
            authorHandle: 'ana',
            authorName: 'Ana Ruiz',
            text: 'First line\nSee https://ops.example/more',
            postedAt: '2026-02-03T12:00:00.000Z',
            links: ['https://ops.example/more'],
            media: [
              { type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' },
              { type: 'video', url: 'https://video.twimg.com/b.mp4' },
            ],
          },
        ],
      } satisfies BookmarkDetail),
    ),
  );

  renderApp('/?id=bookmark-1');

  const placementSection = await screen.findByRole('region', { name: 'Where it’s saved' });

  expect(placementSection).toHaveTextContent('Ana Ruiz (@ana) · February 3, 2026');
  expect(within(placementSection).getByText(/First line/).textContent).toBe('First line\nSee https://ops.example/more');

  expect(within(placementSection).getByRole('link', { name: /February 3/ })).toHaveAttribute(
    'href',
    'https://x.com/ana/status/42',
  );

  expect(within(placementSection).getByRole('link', { name: 'https://ops.example/more' })).toHaveAttribute(
    'href',
    'https://ops.example/more',
  );

  const photoLink = within(placementSection).getByRole('link', { name: 'Photo 1' });

  const videoLink = within(placementSection).getByRole('link', { name: 'Video 2' });

  expect(photoLink.querySelector('img')).toHaveAttribute('src', 'https://pbs.twimg.com/media/a.jpg');
  expect(videoLink).toHaveAttribute('href', 'https://video.twimg.com/b.mp4');
  expect(videoLink.querySelector('img')).toBeNull();
});

test('closing takes only the id out of the URL, and Back does not open it again', async () => {
  const { memoryRouter } = renderApp('/devices');

  mswServer.use(http.get('/v1/devices', () => HttpResponse.json({ items: [] })));

  await act(() => memoryRouter.navigate('/?q=guide'));

  await userEvent.click(await screen.findByRole('button', { name: 'Details of Ops guide' }));

  await userEvent.click(await screen.findByRole('button', { name: 'Close' }));

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  expect(memoryRouter.state.location.search).toBe('?q=guide');

  await act(() => memoryRouter.navigate(-1));

  expect(memoryRouter.state.location.pathname).toBe('/devices');
});

test('a link to a bookmark opens it, and closing stays in the app', async () => {
  const { memoryRouter } = renderApp('/?id=bookmark-1&q=guide');

  await screen.findByRole('dialog', { name: 'Ops guide' });

  await userEvent.click(screen.getByRole('button', { name: 'Close' }));

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(memoryRouter.state.location.search).toBe('?q=guide');
});

test.each(['NOT_FOUND', 'VALIDATION_FAILED'] as const)('says that it’s not found after %s', async (errorCode) => {
  mswServer.use(http.get('/v1/bookmarks/gone', () => errorResponse(errorCode)));

  renderApp('/?id=gone');

  expect(await screen.findByRole('dialog', { name: 'Bookmark not found' })).toBeVisible();
  // The list behind it still works.
  expect(await screen.findByText('Ops guide')).toBeInTheDocument();
});

test('another problem can be tried again', async () => {
  let isBroken = true;

  mswServer.use(
    http.get('/v1/bookmarks/bookmark-1', () => (isBroken ? errorResponse('INTERNAL') : HttpResponse.json(guideDetail))),
  );

  renderApp('/?id=bookmark-1');

  const tryAgainButton = await screen.findByRole('button', { name: 'Try again' });

  isBroken = false;

  await userEvent.click(tryAgainButton);

  expect(await screen.findByRole('dialog', { name: 'Ops guide' })).toBeVisible();
  // Its button is gone; the focus isn't.
  expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
});

test('a trashed bookmark says so', async () => {
  mswServer.use(
    http.get('/v1/bookmarks/bookmark-1', () =>
      HttpResponse.json({ ...guideDetail, status: 'trashed', placements: [] } satisfies BookmarkDetail),
    ),
  );

  renderApp('/?id=bookmark-1');

  expect(await screen.findByText('This bookmark is in the trash.')).toBeVisible();
  expect(screen.getByText('In none of your sources.')).toBeVisible();
});

test('closing twice quickly goes back only once', async () => {
  const { memoryRouter } = renderApp('/devices');

  mswServer.use(http.get('/v1/devices', () => HttpResponse.json({ items: [] })));

  await act(() => memoryRouter.navigate('/?q=guide'));

  await userEvent.click(await screen.findByRole('button', { name: 'Details of Ops guide' }));

  const closeButton = await screen.findByRole('button', { name: 'Close' });

  act(() => {
    closeButton.click();
    closeButton.click();
  });

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  expect(memoryRouter.state.location).toMatchObject({ pathname: '/', search: '?q=guide' });

  // It can be opened and closed again.
  await act(() => memoryRouter.navigate(1));

  await userEvent.click(await screen.findByRole('button', { name: 'Close' }));

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

test('closing a linked bookmark replaces the entry', async () => {
  const { memoryRouter } = renderApp('/devices');

  mswServer.use(http.get('/v1/devices', () => HttpResponse.json({ items: [] })));

  await act(() => memoryRouter.navigate('/?id=bookmark-1'));

  await userEvent.click(await screen.findByRole('button', { name: 'Close' }));

  await act(() => memoryRouter.navigate(-1));

  expect(memoryRouter.state.location.pathname).toBe('/devices');
});

test('the second click of a double click on Close does nothing behind the panel', async () => {
  renderApp('/?id=bookmark-1');

  await userEvent.click(await screen.findByRole('button', { name: 'Close' }));

  const logoutClick = vi.fn();

  const logoutButton = screen.getByRole('button', { name: 'Log out' });

  logoutButton.addEventListener('click', logoutClick);

  const secondMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 2 });

  logoutButton.dispatchEvent(secondMouseDown);

  // Or it would move the focus there.
  expect(secondMouseDown.defaultPrevented).toBe(true);

  logoutButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));

  expect(logoutClick).not.toHaveBeenCalled();
});

test('without a title the address stands in, and one deleted meanwhile is not shown', async () => {
  mswServer.use(http.get('/v1/bookmarks/bookmark-1', () => HttpResponse.json({ ...guideDetail, title: ' ' })));

  const { queryClient } = renderApp('/?id=bookmark-1');

  expect(await screen.findByRole('dialog', { name: 'https://ops.example/guide' })).toBeVisible();

  mswServer.use(http.get('/v1/bookmarks/bookmark-1', () => errorResponse('NOT_FOUND')));

  await act(() => queryClient.invalidateQueries());

  expect(await screen.findByRole('dialog', { name: 'Bookmark not found' })).toBeVisible();
  expect(screen.queryByText('https://ops.example/guide')).not.toBeInTheDocument();
});

test('says what the last link check found, and checks again', async () => {
  const checkedIds: unknown[] = [];

  mswServer.use(
    http.get('/v1/bookmarks/bookmark-1', () =>
      HttpResponse.json({
        ...guideDetail,
        health: { flaggedReason: 'dead', since: '2026-12-01T12:00:00.000Z' },
        linkHealth: {
          lastOutcome: 'http_error',
          lastCheckedAt: '2026-12-20T12:00:00.000Z',
          consecutiveFailures: 3,
          nextCheckAt: '2026-12-27T12:00:00.000Z',
        },
      } satisfies BookmarkDetail),
    ),
    http.post('/v1/bookmarks/check', async ({ request }) => {
      checkedIds.push(await request.json());

      return HttpResponse.json({ queued: 1 }, { status: 202 });
    }),
  );

  renderApp('/?id=bookmark-1');

  const linkSection = await screen.findByRole('region', { name: 'Link' });

  expect(linkSection).toHaveTextContent('Dead link');
  expect(linkSection).toHaveTextContent('The page is gone, or the site has an error. It failed 3 times in a row.');
  expect(linkSection).toHaveTextContent('Checked Dec 20, 2026');

  await userEvent.click(within(linkSection).getByRole('button', { name: 'Check now' }));

  expect(await screen.findByText(/Checking the link/)).toBeInTheDocument();
  expect(checkedIds).toEqual([{ ids: ['bookmark-1'] }]);
});

test('marks a bookmark as no longer interesting, and back', async () => {
  const sentMarks: unknown[] = [];

  let isMarked = false;

  mswServer.use(
    http.get('/v1/bookmarks/bookmark-1', () => HttpResponse.json({ ...guideDetail, lowValue: isMarked })),
    http.patch('/v1/bookmarks/bookmark-1', async ({ request }) => {
      const sentMark = (await request.json()) as { lowValue: boolean };

      sentMarks.push(sentMark);

      isMarked = sentMark.lowValue;

      return HttpResponse.json({ ...guideDetail, lowValue: isMarked });
    }),
  );

  renderApp('/?id=bookmark-1');

  const markCheckbox = await screen.findByRole('checkbox', { name: /No longer interested/ });

  await userEvent.click(markCheckbox);

  await waitFor(() => {
    expect(sentMarks).toEqual([{ lowValue: true }]);
  });

  expect(markCheckbox).toBeChecked();

  // The one before has to be over.
  await waitFor(async () => {
    await userEvent.click(markCheckbox);

    expect(sentMarks).toEqual([{ lowValue: true }, { lowValue: false }]);
  });

  await waitFor(() => {
    expect(markCheckbox).not.toBeChecked();
  });
});

test('when the mark cannot be saved, says so and shows the old one', async () => {
  mswServer.use(http.patch('/v1/bookmarks/bookmark-1', () => errorResponse('INTERNAL')));

  renderApp('/?id=bookmark-1');

  const markCheckbox = await screen.findByRole('checkbox', { name: /No longer interested/ });

  await userEvent.click(markCheckbox);

  expect(await screen.findByText(/Couldn’t change the mark/)).toBeInTheDocument();
  expect(markCheckbox).not.toBeChecked();
});

test('a click beside the panel closes it, but not one that starts or ends inside', async () => {
  const { memoryRouter } = renderApp('/?id=bookmark-1&q=guide');

  const panel = await screen.findByRole('dialog', { name: 'Ops guide' });

  vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(new DOMRect(500, 0, 300, 600));

  const outside = { target: panel, coords: { clientX: 100, clientY: 100 } };

  const panelPadding = { target: panel, coords: { clientX: 505, clientY: 100 } };

  const panelTitle = { target: screen.getByRole('heading', { name: 'Ops guide' }), coords: { clientX: 550, clientY: 50 } };

  const pressAndRelease = async (pressedAt: typeof outside, releasedAt: typeof outside) => {
    fireEvent.mouseDown(pressedAt.target, { ...pressedAt.coords, detail: 1 });
    fireEvent.mouseUp(releasedAt.target, releasedAt.coords);
    fireEvent.click(pressedAt.target === releasedAt.target ? releasedAt.target : panel, releasedAt.coords);

    await act(async () => {});
  };

  await pressAndRelease(panelPadding, panelPadding);
  await pressAndRelease(panelTitle, outside);
  await pressAndRelease(outside, panelTitle);

  // The rest of a double click on "Details".
  fireEvent.mouseDown(panel, { ...outside.coords, detail: 2 });
  fireEvent.click(panel, { ...outside.coords, detail: 2 });

  expect(panel).toBeInTheDocument();
  expect(memoryRouter.state.location.search).toBe('?id=bookmark-1&q=guide');

  await pressAndRelease(outside, outside);

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  expect(memoryRouter.state.location.search).toBe('?q=guide');
});
