import type { BookmarkSummary } from '@fav/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';
import { SearchBox } from './SearchBox.tsx';

const makeBookmark = (bookmarkNumber: number, title = `Bookmark ${bookmarkNumber}`): BookmarkSummary => ({
  id: `bookmark-${bookmarkNumber}`,
  url: `https://site${bookmarkNumber}.example/`,
  title,
  domain: `site${bookmarkNumber}.example`,
  tags: [],
  status: 'active',
  lowValue: false,
  sourceIds: ['source-1'],
  createdAt: '2026-12-26T12:00:00.000Z',
});

const PAGE_SIZE = 3;

/** A fake API that finds titles containing `q`, three to a page. Returns the queries it got. */
function mockBookmarksApi(allBookmarks: BookmarkSummary[]) {
  const receivedQueries: string[] = [];

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/folders', () =>
      HttpResponse.json({ sources: [{ sourceId: 'source-1', name: 'Work Chrome', tree: [] }] }),
    ),
    http.get('/v1/bookmarks', ({ request }) => {
      const { searchParams } = new URL(request.url);

      receivedQueries.push(searchParams.toString());

      const matching = allBookmarks.filter(({ title }) => title.toLowerCase().includes(searchParams.get('q') ?? ''));

      const pageStart = Number(searchParams.get('cursor') ?? 0);

      const pageEnd = pageStart + PAGE_SIZE;

      return HttpResponse.json({
        items: matching.slice(pageStart, pageEnd),
        nextCursor: pageEnd < matching.length ? String(pageEnd) : null,
      });
    }),
  );

  return receivedQueries;
}

/** jsdom has no layout. This stands in for the end of the list coming on screen. */
let scrollToEnd: () => void;

beforeEach(() => {
  const observerCallbacks = new Set<() => void>();

  vi.stubGlobal(
    'IntersectionObserver',
    class {
      readonly notify: () => void;

      constructor(observerCallback: (entries: { isIntersecting: boolean }[]) => void) {
        this.notify = () => {
          observerCallback([{ isIntersecting: true }]);
        };
      }

      observe() {
        observerCallbacks.add(this.notify);
      }

      disconnect() {
        observerCallbacks.delete(this.notify);
      }
    },
  );

  scrollToEnd = () => {
    act(() => {
      for (const notify of [...observerCallbacks]) {
        notify();
      }
    });
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const readTitles = () =>
  within(screen.getByRole('list', { name: 'Bookmarks' }))
    .getAllByRole('link')
    .map((rowLink) => rowLink.textContent);

const getSearchBox = () => screen.getByRole('searchbox', { name: 'Search your bookmarks' });

test('shows each bookmark with its title, address and browsers', async () => {
  mockBookmarksApi([makeBookmark(1, 'React docs'), makeBookmark(2, '  ')]);

  renderApp('/');

  const titleLink = await screen.findByRole('link', { name: 'React docs' });

  expect(titleLink).toHaveAttribute('href', 'https://site1.example/');
  expect(titleLink).toHaveAttribute('target', '_blank');
  expect(titleLink.closest('li')).toHaveTextContent('site1.example');
  expect(
    await within(screen.getByRole('list', { name: 'Bookmarks' })).findAllByText('Work Chrome'),
  ).toHaveLength(2);
  // Without a title, the address stands in.
  expect(screen.getByRole('link', { name: 'https://site2.example/' })).toBeVisible();
});

test('typing sends one request after a pause, and puts the search in the URL', async () => {
  const receivedQueries = mockBookmarksApi([makeBookmark(1, 'React docs'), makeBookmark(2, 'Recipes')]);

  const { memoryRouter } = renderApp('/');

  await screen.findByRole('link', { name: 'Recipes' });

  await userEvent.type(getSearchBox(), 'react');

  await waitFor(() => {
    expect(readTitles()).toEqual(['React docs']);
  });

  expect(receivedQueries).toEqual(['', 'q=react']);
  expect(memoryRouter.state.location.search).toBe('?q=react');
  expect(screen.getByRole('status')).toHaveTextContent('1 bookmark');

  await userEvent.clear(getSearchBox());

  await waitFor(() => {
    expect(readTitles()).toHaveLength(2);
  });

  expect(memoryRouter.state.location.search).toBe('');
});

test('a search replaces the history entry, so that Back leaves the page', async () => {
  mockBookmarksApi([makeBookmark(1, 'React docs')]);

  mswServer.use(http.get('/v1/devices', () => HttpResponse.json({ items: [] })));

  const { memoryRouter } = renderApp('/devices');

  await userEvent.click(await screen.findByRole('link', { name: 'Search' }));

  await userEvent.type(getSearchBox(), 'react');

  await waitFor(() => {
    expect(memoryRouter.state.location.search).toBe('?q=react');
  });

  await act(() => memoryRouter.navigate(-1));

  expect(memoryRouter.state.location.pathname).toBe('/devices');
});

test('the box keeps what is typed while the URL is still behind', async () => {
  const onSearch = vi.fn();

  let locationKey = 0;

  const makeBox = (searchText: string, isFromSearchBox: boolean) => (
    <SearchBox
      searchText={searchText}
      locationKey={String(locationKey++)}
      isFromSearchBox={isFromSearchBox}
      onType={() => undefined}
      onSearch={onSearch}
      onMoveToResults={() => undefined}
    />
  );

  const { rerender } = render(makeBox('', false));

  await userEvent.type(getSearchBox(), 'gar');

  await waitFor(() => {
    expect(onSearch).toHaveBeenLastCalledWith('gar');
  });

  expect(getSearchBox()).toHaveValue('gar');

  await userEvent.type(getSearchBox(), 'den');

  rerender(makeBox('gar', true));

  expect(getSearchBox()).toHaveValue('garden');

  await waitFor(() => {
    expect(onSearch).toHaveBeenLastCalledWith('garden');
  });

  // Another part of the URL changed before it said so.
  rerender(makeBox('garden', false));

  expect(getSearchBox()).toHaveValue('garden');

  // Back.
  rerender(makeBox('gar', false));

  expect(getSearchBox()).toHaveValue('gar');

  await userEvent.type(getSearchBox(), 'lic');

  await waitFor(() => {
    expect(onSearch).toHaveBeenLastCalledWith('garlic');
  });

  // A link that was faster than the search: the URL never said "garlic".
  rerender(makeBox('gar', false));

  expect(getSearchBox()).toHaveValue('gar');
  expect(onSearch).toHaveBeenCalledTimes(3);
});

test('while an answer is on its way, nothing is said about the previous one', async () => {
  mockBookmarksApi([makeBookmark(1, 'React docs')]);

  renderApp('/?q=zebra');

  await screen.findByText(/Nothing matches “zebra”/);

  mswServer.use(
    http.get('/v1/bookmarks', async () => {
      await delay(100);

      return HttpResponse.json({ items: [makeBookmark(1, 'React docs')], nextCursor: null });
    }),
  );

  await userEvent.clear(getSearchBox());

  expect(await screen.findByText('Loading your bookmarks…')).toBeInTheDocument();
  expect(screen.queryByText(/Nothing matches|No bookmarks yet/)).not.toBeInTheDocument();

  await screen.findByRole('link', { name: 'React docs' });
});

test('the down arrow right after typing waits for the new results', async () => {
  mockBookmarksApi([makeBookmark(1, 'Old'), makeBookmark(2, 'Rust book')]);

  renderApp('/');

  await screen.findByRole('link', { name: 'Old' });

  mswServer.use(
    http.get('/v1/bookmarks', async () => {
      await delay(100);

      return HttpResponse.json({ items: [makeBookmark(2, 'Rust book')], nextCursor: null });
    }),
  );

  await userEvent.type(getSearchBox(), 'rust{ArrowDown}');

  expect(getSearchBox()).toHaveFocus();

  await waitFor(() => {
    expect(readTitles()).toEqual(['Rust book']);
  });

  expect(screen.getByRole('link', { name: 'Rust book' })).toHaveFocus();
});

test('typing on after the down arrow keeps the focus in the box', async () => {
  mockBookmarksApi([makeBookmark(1, 'Rust news')]);

  renderApp('/');

  await screen.findByRole('link', { name: 'Rust news' });

  mswServer.use(
    http.get('/v1/bookmarks', async () => {
      await delay(50);

      return HttpResponse.json({ items: [makeBookmark(1, 'Rust news')], nextCursor: null });
    }),
  );

  await userEvent.type(getSearchBox(), 'rust{ArrowDown} n');

  await waitFor(() => {
    expect(screen.getByRole('status')).toHaveTextContent('1 bookmark');
  });

  await act(() => delay(300));

  expect(getSearchBox()).toHaveFocus();
  expect(getSearchBox()).toHaveValue('rust n');
});

test('opening a link with a search restores it, and so does going back', async () => {
  const receivedQueries = mockBookmarksApi([makeBookmark(1, 'React docs'), makeBookmark(2, 'Recipes')]);

  const { memoryRouter } = renderApp('/?q=react');

  await screen.findByRole('link', { name: 'React docs' });

  expect(getSearchBox()).toHaveValue('react');
  expect(receivedQueries).toEqual(['q=react']);

  await userEvent.click(screen.getByRole('link', { name: 'Search' }));

  await screen.findByRole('link', { name: 'Recipes' });

  expect(getSearchBox()).toHaveValue('');

  await act(() => memoryRouter.navigate(-1));

  expect(getSearchBox()).toHaveValue('react');

  await waitFor(() => {
    expect(readTitles()).toEqual(['React docs']);
  });
});

test('scrolling to the end loads the next page, until the last', async () => {
  const receivedQueries = mockBookmarksApi(Array.from({ length: 7 }, (_unused, index) => makeBookmark(index + 1)));

  renderApp('/');

  await screen.findByRole('link', { name: 'Bookmark 3' });

  expect(screen.getByRole('status')).toHaveTextContent('3 or more bookmarks');

  scrollToEnd();

  await screen.findByRole('link', { name: 'Bookmark 6' });

  scrollToEnd();

  await screen.findByRole('link', { name: 'Bookmark 7' });

  expect(readTitles()).toHaveLength(7);
  expect(receivedQueries).toEqual(['', 'cursor=3', 'cursor=6']);
  expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
});

test('a next page that fails is only tried again on request, and the list stays', async () => {
  mockBookmarksApi(Array.from({ length: 5 }, (_unused, index) => makeBookmark(index + 1)));

  renderApp('/');

  await screen.findByRole('link', { name: 'Bookmark 3' });

  let failedRequests = 0;

  mswServer.use(
    http.get('/v1/bookmarks', () => {
      failedRequests++;

      return errorResponse('NOT_FOUND', { message: 'Broken.' });
    }),
  );

  scrollToEnd();

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load more. Broken.');
  expect(readTitles()).toHaveLength(3);

  // It's still on screen, but nothing watches it anymore.
  scrollToEnd();

  await act(() => delay(50));

  expect(failedRequests).toBe(1);

  mswServer.use(
    http.get('/v1/bookmarks', () =>
      HttpResponse.json({ items: [makeBookmark(4), makeBookmark(5)], nextCursor: null }),
    ),
  );

  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

  await screen.findByRole('link', { name: 'Bookmark 5' });

  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('without bookmarks it says how to get them, and without results it says so', async () => {
  mockBookmarksApi([]);

  renderApp('/');

  expect(await screen.findByRole('link', { name: 'Connect a browser' })).toHaveAttribute('href', '/devices');

  await userEvent.type(getSearchBox(), 'zebra');

  expect(await screen.findByText(/Nothing matches “zebra”/)).toBeVisible();
});

test('a list that does not load can be tried again', async () => {
  mockBookmarksApi([makeBookmark(1)]);

  mswServer.use(http.get('/v1/bookmarks', () => errorResponse('NOT_FOUND', { message: 'Broken.' }), { once: true }));

  renderApp('/');

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your bookmarks. Broken.');

  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

  expect(await screen.findByRole('link', { name: 'Bookmark 1' })).toBeVisible();
});

test('the keyboard goes from the search box through the rows and back', async () => {
  mockBookmarksApi([makeBookmark(1), makeBookmark(2)]);

  renderApp('/');

  const firstRow = await screen.findByRole('link', { name: 'Bookmark 1' });

  await userEvent.keyboard('/');

  expect(getSearchBox()).toHaveFocus();
  expect(getSearchBox()).toHaveValue('');

  // In the box it's a character like any other.
  await userEvent.keyboard('/');

  expect(getSearchBox()).toHaveValue('/');

  await userEvent.clear(getSearchBox());

  await userEvent.keyboard('{ArrowDown}');

  expect(firstRow).toHaveFocus();

  await userEvent.keyboard('{ArrowDown}{ArrowDown}');

  expect(screen.getByRole('link', { name: 'Bookmark 2' })).toHaveFocus();

  await userEvent.keyboard('{ArrowUp}{ArrowUp}');

  expect(getSearchBox()).toHaveFocus();
});
