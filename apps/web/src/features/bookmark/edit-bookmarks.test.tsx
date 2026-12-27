import type { BookmarkDetail, BookmarkSummary, CreateBookmarkRequest, UpdateBookmarkRequest } from '@fav/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';
import { queryKeys } from '../../api/query-keys.ts';

const EXISTING_ID = '0190b6c4-7e3a-7c1d-8f2e-123456789abc';

const existingBookmark: BookmarkSummary = {
  id: EXISTING_ID,
  url: 'https://old.example/',
  title: 'Old one',
  domain: 'old.example',
  tags: [],
  status: 'active',
  lowValue: false,
  sourceIds: [],
  createdAt: '2026-12-26T12:00:00.000Z',
};

const toDetail = (bookmark: BookmarkSummary): BookmarkDetail => ({
  ...bookmark,
  placements: [],
  tagging: { status: 'pending' },
});

/** A fake API with one bookmark. Returns the bodies it got. */
function mockBookmarksApi() {
  const storedBookmarks = [{ ...existingBookmark }];

  const receivedBodies: unknown[] = [];

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/folders', () => HttpResponse.json({ sources: [] })),
    http.get('/v1/bookmarks', () => HttpResponse.json({ items: storedBookmarks, nextCursor: null })),
    http.get('/v1/bookmarks/:id', ({ params }) =>
      HttpResponse.json(toDetail(storedBookmarks.find(({ id }) => id === params.id)!)),
    ),
    http.post('/v1/bookmarks', async ({ request }) => {
      const createRequest = (await request.json()) as CreateBookmarkRequest;

      receivedBodies.push(createRequest);

      if (createRequest.url.includes('old.example')) {
        return errorResponse('BOOKMARK_EXISTS', { details: { existingId: EXISTING_ID, status: 'active' } });
      }

      const addedBookmark = {
        ...existingBookmark,
        id: 'new-id',
        url: createRequest.url,
        title: createRequest.title ?? createRequest.url,
      };

      storedBookmarks.unshift(addedBookmark);

      return HttpResponse.json(toDetail(addedBookmark), { status: 201 });
    }),
    http.patch('/v1/bookmarks/:id', async ({ request }) => {
      const updateRequest = (await request.json()) as UpdateBookmarkRequest;

      receivedBodies.push(updateRequest);

      storedBookmarks[0]!.title = updateRequest.title!;

      return HttpResponse.json(toDetail(storedBookmarks[0]!));
    }),
  );

  return receivedBodies;
}

const clickButton = async (buttonName: string) => {
  await userEvent.click(await screen.findByRole('button', { name: buttonName }));
};

async function openAddDialog() {
  renderApp('/');

  await clickButton('Add bookmark');

  return screen.getByRole('textbox', { name: 'Address' });
}

test('adds a bookmark, and completes an address without https', async () => {
  const receivedBodies = mockBookmarksApi();

  const urlInput = await openAddDialog();

  await userEvent.type(urlInput, 'new.example/page');
  await userEvent.type(screen.getByRole('textbox', { name: 'Title (optional)' }), ' New one {Enter}');

  expect(await screen.findByRole('link', { name: 'New one' })).toBeInTheDocument();
  expect(receivedBodies).toEqual([{ url: 'https://new.example/page', title: 'New one' }]);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByText('Bookmark added.')).toBeVisible();
});

test('an address that isn’t one is caught before sending', async () => {
  const receivedBodies = mockBookmarksApi();

  const urlInput = await openAddDialog();

  for (const badUrl of ['not an address', 'javascript:alert(1)', ' ']) {
    await userEvent.clear(urlInput);
    await userEvent.type(urlInput, `${badUrl}{Enter}`);

    expect(urlInput).toHaveAccessibleDescription('Enter a web address, such as https://example.com.');
    expect(urlInput).toHaveFocus();
  }

  expect(receivedBodies).toEqual([]);
});

test('for one that exists already, offers to open it', async () => {
  mockBookmarksApi();

  await userEvent.type(await openAddDialog(), 'https://old.example{Enter}');

  await clickButton('Open existing');

  const panel = await screen.findByRole('dialog', { name: 'Old one' });

  expect(within(panel).getByRole('link')).toHaveAttribute('href', 'https://old.example/');
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
});

test('a problem while adding keeps what was typed', async () => {
  mockBookmarksApi();

  mswServer.use(http.post('/v1/bookmarks', () => errorResponse('INTERNAL', { message: 'It broke.' })));

  const urlInput = await openAddDialog();

  await userEvent.type(urlInput, 'https://new.example{Enter}');

  expect(await screen.findByText('Couldn’t add it. It broke.')).toBeVisible();
  expect(urlInput).toHaveValue('https://new.example');
});

test('a new title shows in the panel and in the list', async () => {
  const receivedBodies = mockBookmarksApi();

  renderApp(`/?id=${EXISTING_ID}`);

  await clickButton('Edit title');

  const titleInput = screen.getByRole('textbox', { name: 'Title' });

  await userEvent.clear(titleInput);
  await userEvent.type(titleInput, '{Enter}');

  expect(titleInput).toHaveAccessibleDescription('Enter a title.');

  await userEvent.type(titleInput, 'Better title{Enter}');

  expect(await screen.findByRole('dialog', { name: 'Better title' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Edit title' })).toHaveFocus();
  expect(receivedBodies).toEqual([{ title: 'Better title' }]);

  await waitFor(() => {
    expect(within(screen.getByRole('list', { name: 'Bookmarks' })).getByRole('link')).toHaveTextContent('Better title');
  });
});

test('an untouched title form follows a rename by a browser, and does not undo it', async () => {
  const receivedBodies = mockBookmarksApi();

  const { queryClient } = renderApp(`/?id=${EXISTING_ID}`);

  await clickButton('Edit title');

  act(() => {
    queryClient.setQueryData(queryKeys.bookmark(EXISTING_ID), toDetail({ ...existingBookmark, title: 'By a browser' }));
  });

  expect(await screen.findByRole('textbox', { name: 'Title' })).toHaveValue('By a browser');

  await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), '{Enter}');

  expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument();
  expect(receivedBodies).toEqual([]);
});

test('Escape on a button of the title form is for the form, not for the panel', async () => {
  mockBookmarksApi();

  renderApp(`/?id=${EXISTING_ID}`);

  await clickButton('Edit title');

  // False when something prevented what the browser does: closing the dialog.
  expect(fireEvent.keyDown(screen.getByRole('button', { name: 'Save' }), { key: 'Escape' })).toBe(false);
  expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument();
});

test('a save that fails after its form is closed still says so; a second click sends nothing', async () => {
  mockBookmarksApi();

  let requestCount = 0;

  const failSlowly = async () => {
    requestCount++;

    await delay(300);

    return errorResponse('INTERNAL', { message: 'It broke.' });
  };

  mswServer.use(http.patch('/v1/bookmarks/:id', failSlowly), http.post('/v1/bookmarks', failSlowly));

  renderApp(`/?id=${EXISTING_ID}`);

  await clickButton('Edit title');

  const titleInput = screen.getByRole('textbox', { name: 'Title' });

  await userEvent.type(titleInput, ' changed{Enter}{Enter}');

  expect(titleInput).toHaveAttribute('readonly');

  await clickButton('Cancel');

  expect(await screen.findByText('Couldn’t change the title. It broke.')).toBeInTheDocument();
  expect(requestCount).toBe(1);

  await clickButton('Close');

  await clickButton('Add bookmark');

  await userEvent.type(screen.getByRole('textbox', { name: 'Address' }), 'new.example{Enter}{Enter}');

  await clickButton('Cancel');

  expect(await screen.findByText('Couldn’t add the bookmark. It broke.')).toBeInTheDocument();
  expect(requestCount).toBe(2);
});

test('a problem while saving a title shows in the form only, and goes away once it works', async () => {
  mockBookmarksApi();

  mswServer.use(
    http.patch('/v1/bookmarks/:id', () => errorResponse('INTERNAL', { message: 'It broke.' }), { once: true }),
  );

  renderApp(`/?id=${EXISTING_ID}`);

  await clickButton('Edit title');

  const titleInput = screen.getByRole('textbox', { name: 'Title' });

  await userEvent.type(titleInput, '  changed {Enter}');

  await waitFor(() => {
    expect(titleInput).toHaveAccessibleDescription('It broke.');
  });

  await userEvent.type(titleInput, '{Enter}');

  expect(await screen.findByRole('dialog', { name: 'Old one changed' })).toBeInTheDocument();
  expect(screen.queryByText(/It broke/)).not.toBeInTheDocument();
});

test('a title that a browser changed again before the answer came is loaded', async () => {
  mockBookmarksApi();

  mswServer.use(
    http.patch('/v1/bookmarks/:id', () => HttpResponse.json(toDetail({ ...existingBookmark, title: 'Mine' }))),
  );

  renderApp(`/?id=${EXISTING_ID}`);

  await clickButton('Edit title');

  mswServer.use(
    http.get('/v1/bookmarks/:id', () => HttpResponse.json(toDetail({ ...existingBookmark, title: 'By a browser' }))),
  );

  await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' changed{Enter}');

  expect(await screen.findByRole('dialog', { name: 'By a browser' })).toBeInTheDocument();
});

test('an answer from before the rename does not bring the old title back', async () => {
  mockBookmarksApi();

  const { queryClient } = renderApp(`/?id=${EXISTING_ID}`);

  await clickButton('Edit title');

  let hasAnswered = false;

  mswServer.use(
    http.get(
      '/v1/bookmarks/:id',
      async () => {
        await delay(500);

        hasAnswered = true;

        return HttpResponse.json(toDetail(existingBookmark));
      },
      { once: true },
    ),
  );

  void queryClient.refetchQueries({ queryKey: queryKeys.bookmark(EXISTING_ID) });

  const titleInput = screen.getByRole('textbox', { name: 'Title' });

  await userEvent.clear(titleInput);
  await userEvent.type(titleInput, 'Better title{Enter}');

  await screen.findByRole('dialog', { name: 'Better title' });

  await waitFor(() => {
    expect(hasAnswered).toBe(true);
  });

  await delay(50);

  expect(screen.getByRole('dialog', { name: 'Better title' })).toBeInTheDocument();
});

test('a bookmark in the trash has no title form', async () => {
  mockBookmarksApi();

  mswServer.use(
    http.get('/v1/bookmarks/:id', () => HttpResponse.json(toDetail({ ...existingBookmark, status: 'trashed' }))),
  );

  renderApp(`/?id=${EXISTING_ID}`);

  await screen.findByRole('button', { name: 'Restore' });

  expect(screen.queryByRole('button', { name: 'Edit title' })).not.toBeInTheDocument();
});

test('an address that only the server refuses gets its message', async () => {
  mockBookmarksApi();

  mswServer.use(http.post('/v1/bookmarks', () => errorResponse('INVALID_URL', { message: 'Not that one.' })));

  const urlInput = await openAddDialog();

  await userEvent.type(urlInput, 'https://new.example{Enter}');

  await waitFor(() => {
    expect(urlInput).toHaveAccessibleDescription('Not that one.');
  });

  await userEvent.type(urlInput, '/other');

  expect(urlInput).toHaveAccessibleDescription('');
});

test('Escape and an unchanged title only close the form', async () => {
  const receivedBodies = mockBookmarksApi();

  renderApp(`/?id=${EXISTING_ID}`);

  await clickButton('Edit title');
  await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' changed{Escape}');

  expect(screen.getByRole('dialog', { name: 'Old one' })).toBeInTheDocument();

  await clickButton('Edit title');
  await userEvent.keyboard('{Enter}');

  expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument();
  expect(receivedBodies).toEqual([]);
});
