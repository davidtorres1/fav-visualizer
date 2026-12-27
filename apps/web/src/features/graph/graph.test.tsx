import type { BookmarkDetail, BookmarkSummary, GraphResponse } from '@fav/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';

// There's no WebGL here (TD §8). A button stands for the dot of the first cluster.
vi.mock('./GraphCanvas.tsx', () => ({
  GraphCanvas: ({ graphResponse, onSelect }: { graphResponse: GraphResponse; onSelect: (tagId: string) => void }) => (
    <button
      type="button"
      onClick={() => {
        onSelect(graphResponse.clusters[0]!.tagId);
      }}
    >
      First dot
    </button>
  ),
}));

const makeBookmark = (title: string): BookmarkSummary => ({
  id: `id-${title}`,
  url: `https://${title}.example/`,
  title,
  domain: `${title}.example`,
  tags: [
    { id: 'tag-css', name: 'css', source: 'llm' },
    { id: 'tag-web', name: 'web', source: 'llm' },
  ],
  status: 'active',
  lowValue: false,
  sourceIds: [],
  createdAt: '2026-12-26T12:00:00.000Z',
});

let receivedPaths: string[];

beforeEach(() => {
  receivedPaths = [];

  // Nothing is ever near the screen here, so only the button loads more.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );

  const graphResponse: GraphResponse = {
    clusters: [
      { tagId: 'tag-css', name: 'css', size: 3 },
      { tagId: 'tag-web', name: 'web', size: 1 },
    ],
    edges: [{ a: 'tag-css', b: 'tag-web', weight: 1 }],
    untagged: 4,
  };

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/graph', () => HttpResponse.json(graphResponse)),
    http.get('/v1/graph/clusters/:tagId', ({ request, params }) => {
      const { searchParams } = new URL(request.url);

      receivedPaths.push(`${String(params.tagId)} ${searchParams.get('cursor')}`);

      return HttpResponse.json(
        searchParams.has('cursor')
          ? { items: [makeBookmark('last')], nextCursor: null }
          : { items: [makeBookmark('first'), makeBookmark('second')], nextCursor: 'next' },
      );
    }),
    http.get('/v1/bookmarks/:id', () =>
      HttpResponse.json({ ...makeBookmark('first'), placements: [], tagging: { status: 'done' } } satisfies BookmarkDetail),
    ),
  );
});

test('a click on the map lists the bookmarks of the cluster, page by page', async () => {
  const { memoryRouter } = renderApp('/graph');

  await userEvent.click(await screen.findByRole('button', { name: 'First dot' }));

  const clusterPanel = await screen.findByRole('region', { name: 'css' });

  expect(await within(clusterPanel).findByRole('link', { name: 'first' })).toHaveAttribute('href', 'https://first.example/');
  expect(memoryRouter.state.location.search).toBe('?tag=tag-css');

  await userEvent.click(within(clusterPanel).getByRole('button', { name: 'Load more' }));

  expect(await within(clusterPanel).findByRole('link', { name: 'last' })).toBeInTheDocument();
  expect(receivedPaths).toEqual(['tag-css null', 'tag-css next']);
});

test('the list has the same topics, and leads to the details of a bookmark', async () => {
  renderApp('/graph');

  const topicList = await screen.findByRole('region', { name: 'Topics' });

  expect(within(topicList).getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['css 3', 'web 1']);
  expect(within(topicList).getByRole('link', { name: '4 bookmarks without a tag' })).toHaveAttribute('href', '/?flag=untagged');

  await userEvent.click(within(topicList).getByRole('button', { name: 'web 1' }));

  await userEvent.click(await screen.findByRole('button', { name: 'Details of first' }));

  const bookmarkPanel = await screen.findByRole('dialog', { name: 'first' });

  await userEvent.click(within(bookmarkPanel).getByRole('button', { name: 'Close' }));

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  // Still at the same topic.
  await userEvent.click(within(screen.getByRole('region', { name: 'web' })).getByRole('button', { name: 'All topics' }));

  expect(await screen.findByRole('region', { name: 'Topics' })).toBeInTheDocument();
});

test('without tags, says how to get a map', async () => {
  mswServer.use(http.get('/v1/graph', () => HttpResponse.json({ clusters: [], edges: [], untagged: 9 })));

  renderApp('/graph');

  expect(await screen.findByText(/Nothing to map yet/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'First dot' })).not.toBeInTheDocument();
});

test('a topic that is gone, and one that cannot be loaded, say so', async () => {
  mswServer.use(http.get('/v1/graph/clusters/:tagId', () => HttpResponse.json({ items: [], nextCursor: null })));

  const { unmount } = renderApp('/graph?tag=tag-old');

  expect(await screen.findByText('No bookmark has this tag.')).toBeInTheDocument();

  unmount();

  mswServer.use(http.get('/v1/graph/clusters/:tagId', () => errorResponse('NOT_FOUND', { message: 'Nope.' })));

  renderApp('/graph?tag=tag-css');

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load its bookmarks. Nope.');
});
