import { useQuery } from '@tanstack/react-query';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { errorResponse, mswServer } from '../../test/msw.ts';
import { renderApp } from '../../test/render-app.tsx';
import { apiFetch } from '../api/client.ts';

function ProbePage() {
  const probeQuery = useQuery({
    queryKey: ['probe'],
    queryFn: () => apiFetch<{ status: string }>('/v1/probe'),
    throwOnError: true,
  });

  return <p>{probeQuery.isSuccess ? 'Connected to the server.' : 'Connecting…'}</p>;
}

const renderProbePage = () => renderApp('/probe', { extraRoutes: [{ path: 'probe', element: <ProbePage /> }] });

beforeEach(() => {
  // React and the boundary both log a caught error.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  mswServer.use(http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })));
});

test('a failed page shows the request id, and "Try again" loads it', async () => {
  mswServer.use(http.get('/v1/probe', () => errorResponse('UNAVAILABLE', { message: 'The database is down.' })));

  renderProbePage();

  const errorNotice = await screen.findByRole('alert');

  expect(errorNotice).toHaveTextContent('The database is down.');
  expect(errorNotice).toHaveTextContent('req-test');

  mswServer.use(http.get('/v1/probe', () => HttpResponse.json({ status: 'ok' })));

  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

  expect(await screen.findByText('Connected to the server.')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('leaving a failed page clears its error', async () => {
  mswServer.use(http.get('/v1/probe', () => errorResponse('UNAVAILABLE')));

  const { memoryRouter } = renderProbePage();

  await screen.findByRole('alert');

  await act(() => memoryRouter.navigate('/nowhere'));

  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
