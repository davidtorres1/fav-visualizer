import type { BookmarkSummary } from '@fav/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test } from 'vitest';
import { mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';

const makeBookmark = (title: string, pageTags: Partial<BookmarkSummary> = {}): BookmarkSummary => ({
  id: `id-${title}`,
  url: `https://${title}.example/`,
  title,
  domain: `${title}.example`,
  tags: [],
  status: 'active',
  lowValue: false,
  sourceIds: [],
  createdAt: '2026-12-26T12:00:00.000Z',
  ...pageTags,
});

const PREVIEW_URL = 'https://bread.example/loaf.jpg';

const ICON_URL = 'https://bread.example/icon.png';

let receivedQueries: string[];

beforeEach(() => {
  receivedQueries = [];

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/folders', () => HttpResponse.json({ sources: [] })),
    http.get('/v1/bookmarks', ({ request }) => {
      receivedQueries.push(new URL(request.url).search);

      return HttpResponse.json({
        items: [makeBookmark('bread', { imageUrl: PREVIEW_URL, faviconUrl: ICON_URL }), makeBookmark('plain')],
        nextCursor: null,
      });
    }),
  );
});

async function findCard(title: string) {
  const titleLink = await screen.findByRole('link', { name: title });

  return titleLink.closest('li')!;
}

const findImage = (card: HTMLElement, imageUrl: string) => card.querySelector<HTMLImageElement>(`img[src="${imageUrl}"]`);

test('switching between list and cards keeps the search and the filters', async () => {
  const { memoryRouter } = renderApp('/?q=rye&domain=bread.example&folder=Dev&folder=Ops');

  await findCard('bread');

  await userEvent.click(screen.getByRole('link', { name: 'Cards' }));

  expect(await findCard('bread')).toHaveClass('bookmark-card');
  expect(memoryRouter.state.location.pathname).toBe('/cards');
  expect(screen.getByRole('searchbox')).toHaveValue('rye');
  expect(screen.getByRole('button', { name: 'Remove domain filter bread.example' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Search' })).toHaveAttribute('aria-current', 'page');

  await userEvent.click(screen.getByRole('button', { name: 'Remove folder filter Dev › Ops' }));

  expect(memoryRouter.state.location.pathname).toBe('/cards');

  await userEvent.click(screen.getByRole('link', { name: 'List' }));

  expect(await findCard('bread')).toHaveClass('bookmark-row');
  expect(memoryRouter.state.location).toMatchObject({ pathname: '/', search: '?q=rye&domain=bread.example' });
  expect(new Set(receivedQueries)).toEqual(
    new Set(['?q=rye&domain=bread.example&folder=Dev&folder=Ops', '?q=rye&domain=bread.example']),
  );
});

test('a card shows the preview and the icon, without telling the site', async () => {
  renderApp('/cards');

  const card = await findCard('bread');

  for (const imageUrl of [PREVIEW_URL, ICON_URL]) {
    const siteImage = findImage(card, imageUrl);

    expect(siteImage).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(siteImage).toHaveAttribute('loading', 'lazy');
  }

  expect(within(card).queryByTestId('card-placeholder')).toBeNull();
  expect(within(card).getByRole('button', { name: 'bread.example' })).toBeVisible();
});

test('without a preview there is a placeholder', async () => {
  renderApp('/cards');

  const card = await findCard('plain');

  expect(within(card).getByTestId('card-placeholder')).toHaveTextContent('plain.example');
  expect(card.querySelector('img')).toBeNull();
});

test('a broken preview or icon gives way to the placeholder', async () => {
  renderApp('/cards');

  const card = await findCard('bread');

  fireEvent.error(findImage(card, PREVIEW_URL)!);

  expect(within(card).getByTestId('card-placeholder')).toBeVisible();

  fireEvent.error(findImage(card, ICON_URL)!);

  expect(card.querySelector('img')).toBeNull();
  expect(card.querySelector('.bookmark-icon')).toHaveTextContent('B');
});

test('the arrow keys move between the cards, and up from the first row to the search', async () => {
  renderApp('/cards');

  const firstLink = await screen.findByRole('link', { name: 'bread' });

  firstLink.focus();

  await userEvent.keyboard('{ArrowRight}');

  expect(screen.getByRole('link', { name: 'plain' })).toHaveFocus();

  await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');

  expect(firstLink).toHaveFocus();

  // jsdom has no layout, so this is a grid of one column.
  await userEvent.keyboard('{ArrowDown}');

  expect(screen.getByRole('link', { name: 'plain' })).toHaveFocus();

  await userEvent.keyboard('{ArrowUp}{ArrowUp}');

  expect(screen.getByRole('searchbox')).toHaveFocus();
});

test('cards can be selected and deleted together', async () => {
  let deleteRequest: unknown;

  mswServer.use(
    http.post('/v1/bookmarks/bulk-delete', async ({ request }) => {
      deleteRequest = await request.json();

      return HttpResponse.json({ deleted: 1 });
    }),
  );

  renderApp('/cards');

  await userEvent.click(within(await findCard('plain')).getByRole('checkbox', { name: 'Select plain' }));

  await userEvent.click(screen.getByRole('button', { name: /^Delete/ }));

  await waitFor(() => {
    expect(deleteRequest).toEqual({ ids: ['id-plain'] });
  });
});
