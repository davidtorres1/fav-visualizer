import type { BookmarkDetail, BookmarkSummary, BulkDeleteRequest } from '@fav/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';

const makeBookmark = (title: string, status: BookmarkSummary['status'] = 'active'): BookmarkSummary => ({
  id: `id-${title}`,
  url: `https://${title}.example/`,
  title,
  domain: `${title}.example`,
  tags: [],
  status,
  lowValue: false,
  sourceIds: [],
  createdAt: '2026-12-26T12:00:00.000Z',
});

/** A fake API that remembers what is in the trash. */
function mockBookmarksApi(storedBookmarks: BookmarkSummary[]) {
  const requests: { deletedIds: string[][]; restoredIds: string[]; emptiedCount: number } = {
    deletedIds: [],
    restoredIds: [],
    emptiedCount: 0,
  };

  const setStatus = (bookmarkIds: readonly string[], status: BookmarkSummary['status']) => {
    for (const storedBookmark of storedBookmarks) {
      if (bookmarkIds.includes(storedBookmark.id)) {
        storedBookmark.status = status;
      }
    }
  };

  const findDetail = (bookmarkId: unknown): BookmarkDetail => ({
    ...storedBookmarks.find(({ id }) => id === bookmarkId)!,
    placements: [],
    tagging: { status: 'pending' },
  });

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/folders', () => HttpResponse.json({ sources: [] })),
    http.get('/v1/bookmarks', ({ request }) => {
      const shownStatus = new URL(request.url).searchParams.get('status') ?? 'active';

      return HttpResponse.json({
        items: storedBookmarks.filter(({ status }) => status === shownStatus),
        nextCursor: null,
      });
    }),
    http.get('/v1/bookmarks/:id', ({ params }) => HttpResponse.json(findDetail(params.id))),
    http.post('/v1/bookmarks/bulk-delete', async ({ request }) => {
      const { ids } = (await request.json()) as BulkDeleteRequest;

      requests.deletedIds.push(ids);

      setStatus(ids, 'trashed');

      return HttpResponse.json({ trashed: ids.length });
    }),
    http.post('/v1/bookmarks/:id/restore', ({ params }) => {
      requests.restoredIds.push(String(params.id));

      setStatus([String(params.id)], 'active');

      return HttpResponse.json(findDetail(params.id));
    }),
    http.delete('/v1/trash', () => {
      requests.emptiedCount++;

      const keptBookmarks = storedBookmarks.filter(({ status }) => status === 'active');

      const deletedCount = storedBookmarks.length - keptBookmarks.length;

      storedBookmarks.splice(0, storedBookmarks.length, ...keptBookmarks);

      return HttpResponse.json({ deleted: deletedCount });
    }),
  );

  return requests;
}

const findTitles = async (listName: string) =>
  within(await screen.findByRole('list', { name: listName }))
    .getAllByRole('link')
    .map((rowLink) => rowLink.textContent);

const clickButton = async (buttonName: string | RegExp) => {
  await userEvent.click(await screen.findByRole('button', { name: buttonName }));
};

const selectRow = async (title: string) => {
  await userEvent.click(await screen.findByRole('checkbox', { name: `Select ${title}` }));
};

beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );

  return () => {
    vi.unstubAllGlobals();
  };
});

test('deletes 3 selected rows with one request, and Undo brings them back', async () => {
  const requests = mockBookmarksApi(['a', 'b', 'c', 'd'].map((title) => makeBookmark(title)));

  renderApp('/');

  await selectRow('a');
  await selectRow('b');
  await selectRow('c');
  await selectRow('d');
  await selectRow('d');

  expect(screen.getByText('3 bookmarks selected')).toBeVisible();

  await clickButton('Delete');

  await waitFor(async () => {
    expect(await findTitles('Bookmarks')).toEqual(['d']);
  });

  expect(requests.deletedIds).toEqual([['id-a', 'id-b', 'id-c']]);
  expect(screen.queryByRole('group', { name: 'Selected bookmarks' })).not.toBeInTheDocument();
  expect(document.body).not.toHaveFocus();
  expect(screen.getByText('3 bookmarks moved to the trash.')).toBeVisible();

  await clickButton('Undo');

  await screen.findByText('3 bookmarks restored.');

  await waitFor(async () => {
    expect(await findTitles('Bookmarks')).toEqual(['a', 'b', 'c', 'd']);
  });

  expect(requests.restoredIds.toSorted()).toEqual(['id-a', 'id-b', 'id-c']);
});

test('selects all, clears, and forgets the selection in another search', async () => {
  const requests = mockBookmarksApi([makeBookmark('a'), makeBookmark('b')]);

  renderApp('/');

  await selectRow('a');

  await clickButton('Select all 2');

  expect(screen.getByRole('checkbox', { name: 'Select b' })).toBeChecked();

  await clickButton('Clear');

  expect(screen.getByRole('checkbox', { name: 'Select b' })).not.toBeChecked();

  await selectRow('b');

  await clickButton('a.example');

  await clickButton('Clear filters');

  expect(await screen.findByRole('checkbox', { name: 'Select b' })).not.toBeChecked();
  expect(requests.deletedIds).toEqual([]);
});

test('a failed delete keeps the rows and the selection, and says why', async () => {
  mockBookmarksApi([makeBookmark('a')]);

  mswServer.use(
    http.post('/v1/bookmarks/bulk-delete', () => errorResponse('INTERNAL', { message: 'It broke.' })),
  );

  renderApp('/');

  await selectRow('a');

  await clickButton('Delete');

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t delete 1 bookmark. It broke.');
  expect(await findTitles('Bookmarks')).toEqual(['a']);
  expect(screen.getByText('1 bookmark selected')).toBeVisible();
});

test('the details delete a bookmark, close, and offer to undo it', async () => {
  const requests = mockBookmarksApi([makeBookmark('a'), makeBookmark('b')]);

  renderApp('/');

  await clickButton('Details of a');

  await clickButton('Delete');

  await waitFor(async () => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await findTitles('Bookmarks')).toEqual(['b']);
  });

  expect(requests.deletedIds).toEqual([['id-a']]);

  await clickButton('Undo');

  await waitFor(async () => {
    expect(await findTitles('Bookmarks')).toEqual(['a', 'b']);
  });
});

test('Undo is still there on another page', async () => {
  const requests = mockBookmarksApi([makeBookmark('a'), makeBookmark('b')]);

  renderApp('/');

  await selectRow('a');

  await clickButton('Delete');

  await screen.findByText('1 bookmark moved to the trash.');

  await userEvent.click(screen.getByRole('link', { name: 'Trash' }));

  await clickButton('Undo');

  expect(await screen.findByText('1 bookmark restored.')).toBeVisible();
  expect(requests.restoredIds).toEqual(['id-a']);
  expect(document.body).not.toHaveFocus();
});

test('a delete that fails after its buttons are gone still says so', async () => {
  mockBookmarksApi([makeBookmark('a')]);

  mswServer.use(
    http.post('/v1/bookmarks/bulk-delete', async () => {
      await delay(300);

      return errorResponse('INTERNAL', { message: 'It broke.' });
    }),
  );

  renderApp('/');

  await selectRow('a');

  await clickButton('Delete');

  await clickButton('Clear');

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t delete 1 bookmark. It broke.');
});

test('while a delete is on its way, another click does nothing and another row can be selected', async () => {
  const requests = mockBookmarksApi([makeBookmark('a'), makeBookmark('b'), makeBookmark('c')]);

  let finishDelete = () => {};

  mswServer.use(
    // Without an answer of its own, so the usual one follows.
    http.post('/v1/bookmarks/bulk-delete', async () => {
      await new Promise<void>((resolve) => (finishDelete = resolve));
    }),
  );

  renderApp('/');

  await selectRow('a');

  await clickButton('Delete');

  await clickButton('Delete');

  await selectRow('b');

  finishDelete();

  await waitFor(async () => {
    expect(await findTitles('Bookmarks')).toEqual(['b', 'c']);
  });

  expect(requests.deletedIds).toEqual([['id-a']]);
  expect(screen.getByRole('checkbox', { name: 'Select b' })).toBeChecked();
});

test('the second click of a double click does not reach what comes in place of the button', async () => {
  const requests = mockBookmarksApi([makeBookmark('a'), makeBookmark('b', 'trashed'), makeBookmark('c', 'trashed')]);

  const { memoryRouter } = renderApp('/trash');

  await clickButton('Restore b');

  await waitFor(async () => {
    expect(await findTitles('Deleted bookmarks')).toEqual(['c']);
  });

  fireEvent.click(screen.getByRole('button', { name: 'Restore c' }), { detail: 2 });

  // Until that would have arrived, and the first guard is gone: the next part needs its own.
  await act(() => delay(600));

  expect(requests.restoredIds).toEqual(['id-b']);

  await act(() => memoryRouter.navigate('/'));

  await selectRow('a');

  await clickButton('Delete');

  // False when something prevented the link from opening.
  expect(fireEvent.click(await screen.findByRole('link', { name: 'b' }), { detail: 2 })).toBe(false);

  expect(requests.restoredIds).toEqual(['id-b']);
});

test('the trash can also be searched, but its rows not selected', async () => {
  mockBookmarksApi([makeBookmark('a', 'trashed')]);

  renderApp('/?status=trashed');

  expect(await findTitles('Bookmarks')).toEqual(['a']);
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});

test('"Select all" leaves the focus in the bar', async () => {
  mockBookmarksApi([makeBookmark('a'), makeBookmark('b')]);

  renderApp('/');

  await selectRow('a');

  await clickButton('Select all 2');

  expect(screen.getByRole('group', { name: 'Selected bookmarks' })).toHaveFocus();
});

test('the details of a deleted bookmark restore it', async () => {
  const requests = mockBookmarksApi([makeBookmark('a', 'trashed')]);

  renderApp('/?id=id-a');

  expect(await screen.findByText('This bookmark is in the trash.')).toBeVisible();

  await clickButton('Restore');

  expect(await screen.findByRole('button', { name: 'Delete' })).toBeVisible();
  expect(requests.restoredIds).toEqual(['id-a']);
});

test('the trash lists deleted bookmarks, and Restore moves one back', async () => {
  mockBookmarksApi([makeBookmark('a'), makeBookmark('b', 'trashed'), makeBookmark('c', 'trashed')]);

  const { memoryRouter } = renderApp('/');

  await userEvent.click(await screen.findByRole('link', { name: 'Trash' }));

  expect(await findTitles('Deleted bookmarks')).toEqual(['b', 'c']);

  await clickButton('Restore b');

  await waitFor(async () => {
    expect(await findTitles('Deleted bookmarks')).toEqual(['c']);
  });

  expect(screen.getByRole('heading', { name: 'Trash' })).toHaveFocus();

  await memoryRouter.navigate('/');

  await waitFor(async () => {
    expect(await findTitles('Bookmarks')).toEqual(['a', 'b']);
  });
});

test('emptying the trash asks first', async () => {
  const requests = mockBookmarksApi([makeBookmark('a', 'trashed'), makeBookmark('b', 'trashed')]);

  renderApp('/trash');

  await clickButton('Empty trash');

  await clickButton('Cancel');

  expect(requests.emptiedCount).toBe(0);

  await clickButton('Empty trash');

  await clickButton('Delete for good');

  expect(await screen.findByText('The trash is empty.')).toBeVisible();
  expect(screen.getByText('2 bookmarks deleted for good.')).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(requests.emptiedCount).toBe(1);
});
