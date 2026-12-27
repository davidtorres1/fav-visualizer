import type { BulkDeleteRequest } from '@fav/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';
import { useDeleteBookmarks } from './use-trash-actions.ts';

const manyIds = Array.from({ length: 700 }, (_nothing, index) => `id-${index}`);

function DeleteManyPage() {
  const { mutate: deleteBookmarks } = useDeleteBookmarks();

  return (
    <button
      type="button"
      onClick={() => {
        deleteBookmarks(manyIds);
      }}
    >
      Delete many
    </button>
  );
}

let restoredIds: string[];

beforeEach(() => {
  restoredIds = [];

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.post('/v1/bookmarks/:id/restore', ({ params }) => {
      restoredIds.push(String(params.id));

      return HttpResponse.json({});
    }),
  );
});

async function deleteMany(respond: (requestNumber: number) => Response) {
  const batchSizes: number[] = [];

  mswServer.use(
    http.post('/v1/bookmarks/bulk-delete', async ({ request }) => {
      batchSizes.push(((await request.json()) as BulkDeleteRequest).ids.length);

      return respond(batchSizes.length);
    }),
  );

  renderApp('/many', { extraRoutes: [{ path: 'many', element: <DeleteManyPage /> }] });

  await userEvent.click(await screen.findByRole('button', { name: 'Delete many' }));

  return batchSizes;
}

test('deletes more than 500 in batches, and restores each one', async () => {
  const batchSizes = await deleteMany(() => HttpResponse.json({ trashed: 0 }));

  await screen.findByText('700 bookmarks moved to the trash.');

  expect(batchSizes).toEqual([500, 200]);

  await userEvent.click(screen.getByRole('button', { name: 'Undo' }));

  await screen.findByText('700 bookmarks restored.');

  expect(new Set(restoredIds)).toEqual(new Set(manyIds));
  expect(restoredIds).toHaveLength(700);
});

test('when a later batch fails, says so and undoes only what was deleted', async () => {
  await deleteMany((requestNumber) =>
    requestNumber === 1 ? HttpResponse.json({ trashed: 500 }) : errorResponse('INTERNAL', { message: 'It broke.' }),
  );

  expect(await screen.findByRole('alert')).toHaveTextContent(
    '500 bookmarks moved to the trash, but not the other 200. It broke.',
  );

  await userEvent.click(screen.getByRole('button', { name: 'Undo' }));

  await screen.findByText('500 bookmarks restored.');

  expect(new Set(restoredIds)).toEqual(new Set(manyIds.slice(0, 500)));
});

test('says so when a restore fails', async () => {
  await deleteMany(() => HttpResponse.json({ trashed: 0 }));

  mswServer.use(http.post('/v1/bookmarks/:id/restore', () => errorResponse('INTERNAL', { message: 'It broke.' })));

  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));

  await waitFor(() => {
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t restore everything. It broke.');
  });
});
