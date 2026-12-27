import type { BookmarkSummary, Tag } from '@fav/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test } from 'vitest';
import { mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';

const makeTag = (id: string, name: string, count: number, blocked = false): Tag => ({
  id,
  name,
  count,
  blocked,
  createdBy: 'llm',
  aliases: [],
});

const makeBookmark = (id: string, tagNames: string[]): BookmarkSummary => ({
  id,
  url: `https://${id}.example/`,
  title: `Page ${id}`,
  domain: `${id}.example`,
  tags: tagNames.map((name) => ({ id: `tag-${name}`, name, source: 'llm' })),
  status: 'active',
  lowValue: false,
  sourceIds: [],
  createdAt: '2026-12-26T12:00:00.000Z',
});

let receivedQueries: string[];

let retaggedIds: unknown[];

beforeEach(() => {
  receivedQueries = [];

  retaggedIds = [];

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/folders', () => HttpResponse.json({ sources: [] })),
    http.get('/v1/tags', () =>
      HttpResponse.json({
        items: [
          makeTag('tag-food', 'food', 2),
          makeTag('tag-css', 'css', 1),
          makeTag('tag-unused', 'unused', 0),
          makeTag('tag-spam', 'spam', 0, true),
        ],
      }),
    ),
    http.get('/v1/bookmarks', ({ request }) => {
      receivedQueries.push(new URL(request.url).search);

      return HttpResponse.json({
        items: [makeBookmark('one', ['food', 'css']), makeBookmark('two', ['food'])],
        nextCursor: null,
      });
    }),
    http.post('/v1/bookmarks/retag', async ({ request }) => {
      const { ids } = (await request.json()) as { ids: string[] };

      retaggedIds.push(ids);

      return HttpResponse.json({ queued: ids.length }, { status: 202 });
    }),
  );
});

const waitForQuery = (expectedQuery: string) =>
  waitFor(() => {
    expect(receivedQueries.at(-1)).toBe(expectedQuery);
  });

test('choosing tags adds them to the request, and their chips take them away', async () => {
  renderApp('/?q=soup');

  const tagSelect = await screen.findByRole('combobox', { name: 'Filter by tag' });

  await screen.findByRole('option', { name: 'food (2)' });

  expect(within(tagSelect).getAllByRole('option').map(({ textContent }) => textContent)).toEqual([
    'Tag…', 'Untagged', 'css (1)', 'food (2)',
  ]);

  await userEvent.selectOptions(tagSelect, 'food (2)');

  await waitForQuery('?q=soup&tag=tag-food');

  await userEvent.selectOptions(tagSelect, 'css (1)');

  await waitForQuery('?q=soup&tag=tag-food&tag=tag-css');

  await userEvent.click(screen.getByRole('button', { name: 'Remove tag filter food' }));

  await waitForQuery('?q=soup&tag=tag-css');
});

test('untagged takes the place of the tags, and the other way round', async () => {
  renderApp('/?tag=tag-food');

  const tagSelect = await screen.findByRole('combobox', { name: 'Filter by tag' });

  await userEvent.selectOptions(tagSelect, 'Untagged');

  await waitForQuery('?flag=untagged');

  await userEvent.selectOptions(tagSelect, await screen.findByRole('option', { name: 'css (1)' }));

  await waitForQuery('?tag=tag-css');

  await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

  expect(await screen.findByRole('option', { name: 'Tag…' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Remove tag filter/ })).not.toBeInTheDocument();
});

test.each(['/', '/cards'])('the tags on a bookmark at %s show what else has them', async (startPath) => {
  renderApp(startPath);

  const firstBookmark = (await screen.findByRole('link', { name: 'Page one' })).closest('li')!;

  await userEvent.click(within(firstBookmark).getByRole('button', { name: 'css' }));

  await waitForQuery('?tag=tag-css');
});

test('re-tags the selected bookmarks', async () => {
  renderApp('/');

  await userEvent.click(await screen.findByRole('checkbox', { name: 'Select Page one' }));

  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Page two' }));

  await userEvent.click(screen.getByRole('button', { name: 'Re-tag' }));

  expect(await screen.findByText('The AI will choose new tags for 2 bookmarks.')).toBeInTheDocument();
  expect(retaggedIds).toEqual([['one', 'two']]);
});

test('the tags page says what waits and what failed', async () => {
  mswServer.use(
    http.get('/v1/tagging/status', () => HttpResponse.json({ pending: 3, done: 5, failed: 1, running: false })),
  );

  renderApp('/tags');

  expect(await screen.findByText(/^3 bookmarks waiting for tags\. The AI couldn’t tag 1 bookmark\./)).toBeInTheDocument();
});
