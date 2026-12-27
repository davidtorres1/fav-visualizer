import { onlineManager, useQuery } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';
import { apiFetch } from '../../api/client.ts';

/** A fake API with one session that the tests open and close. */
function mockAuthApi({ hasSession }: { hasSession: boolean }) {
  const authState = { hasSession, loginBodies: [] as unknown[] };

  mswServer.use(
    http.get('/v1/auth/me', () =>
      authState.hasSession ? new HttpResponse(null, { status: 204 }) : errorResponse('UNAUTHENTICATED'),
    ),
    http.post('/v1/auth/login', async ({ request }) => {
      const loginBody = (await request.json()) as { password: string };

      authState.loginBodies.push(loginBody);

      if (loginBody.password !== 'right') {
        return errorResponse('INVALID_CREDENTIALS', { message: 'Wrong password.' });
      }

      authState.hasSession = true;

      return new HttpResponse(null, { status: 204 });
    }),
    http.post('/v1/auth/logout', () => {
      authState.hasSession = false;

      return new HttpResponse(null, { status: 204 });
    }),
    // The start page.
    http.get('/v1/bookmarks', () => HttpResponse.json({ items: [], nextCursor: null })),
    http.get('/v1/folders', () => HttpResponse.json({ sources: [] })),
    http.get('/v1/secrets', () =>
      authState.hasSession ? HttpResponse.json({ secret: 'private thing' }) : errorResponse('UNAUTHENTICATED'),
    ),
  );

  return authState;
}

function SecretPage() {
  const secretQuery = useQuery({
    queryKey: ['secret'],
    queryFn: () => apiFetch<{ secret: string }>('/v1/secrets'),
  });

  return (
    <>
      <p>{secretQuery.data?.secret}</p>
      <button type="button" onClick={() => void secretQuery.refetch()}>
        Reload
      </button>
    </>
  );
}

const renderSecretPage = (startPath = '/secret') =>
  renderApp(startPath, { extraRoutes: [{ path: 'secret', element: <SecretPage /> }] });

async function submitPassword(password: string) {
  const passwordInput = await screen.findByLabelText('Password');

  await userEvent.clear(passwordInput);

  if (password) {
    await userEvent.type(passwordInput, password);
  }

  await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
}

test('a wrong password shows the server message and stays on the login page', async () => {
  mockAuthApi({ hasSession: false });

  const { memoryRouter } = renderSecretPage();

  await submitPassword('wrong');

  expect(await screen.findByRole('alert')).toHaveTextContent('Wrong password.');
  expect(screen.getByLabelText('Password')).toHaveFocus();
  expect(memoryRouter.state.location.pathname).toBe('/login');
});

test('says so when the browser is offline, instead of waiting', async () => {
  mockAuthApi({ hasSession: false });

  renderSecretPage();

  await screen.findByLabelText('Password');

  mswServer.use(http.post('/v1/auth/login', () => HttpResponse.error()));

  onlineManager.setOnline(false);

  try {
    await submitPassword('right');

    expect(await screen.findByRole('alert')).toHaveTextContent('Can’t reach the server.');
  } finally {
    onlineManager.setOnline(true);
  }
});

test('logging in lands on the page asked for, query string included', async () => {
  mockAuthApi({ hasSession: false });

  const { memoryRouter } = renderSecretPage('/secret?q=react#top');

  await submitPassword('right');

  expect(await screen.findByText('private thing')).toBeInTheDocument();
  expect(memoryRouter.state.location).toMatchObject({ pathname: '/secret', search: '?q=react', hash: '#top' });
});

test('an empty password is caught before anything is sent', async () => {
  const authState = mockAuthApi({ hasSession: false });

  renderSecretPage();

  await submitPassword('');

  expect(await screen.findByRole('alert')).toHaveTextContent('Enter the password.');
  expect(authState.loginBodies).toEqual([]);
});

test('a 401 on a later query goes to the login page, and logging in comes back', async () => {
  const authState = mockAuthApi({ hasSession: true });

  const { memoryRouter } = renderSecretPage();

  await screen.findByText('private thing');

  authState.hasSession = false;

  await userEvent.click(screen.getByRole('button', { name: 'Reload' }));

  await screen.findByLabelText('Password');

  expect(memoryRouter.state.location.pathname).toBe('/login');

  await submitPassword('right');

  await screen.findByText('private thing');

  expect(memoryRouter.state.location.pathname).toBe('/secret');
});

test('logging out clears what was loaded and returns to the login page', async () => {
  mockAuthApi({ hasSession: true });

  const { memoryRouter, queryClient } = renderSecretPage();

  await screen.findByText('private thing');

  await userEvent.click(screen.getByRole('button', { name: 'Log out' }));

  await screen.findByLabelText('Password');

  expect(memoryRouter.state.location.pathname).toBe('/login');

  await waitFor(() => {
    expect(queryClient.getQueryData(['secret'])).toBeUndefined();
  });
});

test('visiting /login with a session goes to the start page', async () => {
  mockAuthApi({ hasSession: true });

  const { memoryRouter } = renderSecretPage('/login');

  await screen.findByRole('searchbox');

  expect(memoryRouter.state.location.pathname).toBe('/');
});

test('a server failure while checking the session offers a retry, not a login', async () => {
  mswServer.use(http.get('/v1/auth/me', () => errorResponse('UNAVAILABLE', { message: 'The database is down.' })));

  renderSecretPage();

  expect(await screen.findByRole('alert')).toHaveTextContent('The database is down.');

  mockAuthApi({ hasSession: true });

  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

  expect(await screen.findByText('private thing')).toBeInTheDocument();
});
