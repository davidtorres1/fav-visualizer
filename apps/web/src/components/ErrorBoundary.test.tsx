import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, expect, test, vi } from 'vitest';
import { errorResponse, mswServer } from '../../test/msw.ts';
import { createQueryClient } from '../api/query-client.ts';
import { appRoutes } from '../router.tsx';

beforeEach(() => {
  // React and the boundary both log a caught error.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

function renderHome() {
  const memoryRouter = createMemoryRouter(appRoutes);

  const queryClient = createQueryClient({ onUnauthenticated: vi.fn(), retryDelay: () => 0 });

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={memoryRouter} />
    </QueryClientProvider>,
  );

  return memoryRouter;
}

test('a failed page shows the request id, and "Try again" loads it', async () => {
  mswServer.use(http.get('/healthz', () => errorResponse('UNAVAILABLE', { message: 'The database is down.' })));

  renderHome();

  const errorNotice = await screen.findByRole('alert');

  expect(errorNotice).toHaveTextContent('The database is down.');
  expect(errorNotice).toHaveTextContent('req-test');

  mswServer.use(http.get('/healthz', () => HttpResponse.json({ status: 'ok' })));

  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

  expect(await screen.findByText('Connected to the server.')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('leaving a failed page clears its error', async () => {
  mswServer.use(http.get('/healthz', () => errorResponse('UNAVAILABLE')));

  const memoryRouter = renderHome();

  await screen.findByRole('alert');

  await act(() => memoryRouter.navigate('/nowhere'));

  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
