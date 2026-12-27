import type { Device } from '@fav/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';

const NOW = new Date('2026-12-26T12:00:00.000Z');

beforeEach(() => {
  // Real promises and MSW need the other timers; the page only uses these.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

const makeDevice = (deviceFields: Partial<Device> & { id: string; name: string }): Device => ({
  browser: 'chrome',
  pendingOps: 0,
  failedOps: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...deviceFields,
});

/** A fake API with a device list that the tests and the app change. */
function mockDevicesApi(initialDevices: Device[]) {
  const apiState = { devices: initialDevices, codesCreated: 0 };

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/devices', () => HttpResponse.json({ items: apiState.devices })),
    http.post('/v1/devices/pairing-codes', () => {
      apiState.codesCreated++;

      return HttpResponse.json({ code: `ABCD-234${apiState.codesCreated + 1}`, expiresAt: minutesFromNow(10) });
    }),
    http.patch<{ id: string }, { name: string }>('/v1/devices/:id', async ({ params, request }) => {
      const { name } = await request.json();

      apiState.devices = apiState.devices.map((device) => (device.id === params.id ? { ...device, name } : device));

      return HttpResponse.json(apiState.devices.find((device) => device.id === params.id));
    }),
    http.delete('/v1/devices/:id', ({ params }) => {
      apiState.devices = apiState.devices.map((device) =>
        device.id === params.id ? { ...device, revokedAt: minutesFromNow(0) } : device,
      );

      return new HttpResponse(null, { status: 204 });
    }),
  );

  return apiState;
}

const workChrome = makeDevice({ id: 'device-1', name: 'Work Chrome', lastSeenAt: '2026-12-26T11:55:00.000Z' });

const homeBrave = makeDevice({ id: 'device-2', name: 'Home Brave', browser: 'brave', pendingOps: 3, failedOps: 1 });

async function advanceTime(elapsedMs: number) {
  await act(() => vi.advanceTimersByTimeAsync(elapsedMs));
}

test('lists the connected browsers, without the disconnected ones', async () => {
  mockDevicesApi([
    workChrome,
    homeBrave,
    makeDevice({ id: 'device-3', name: 'Old laptop', revokedAt: '2026-12-20T00:00:00.000Z' }),
  ]);

  renderApp('/devices');

  const deviceRows = await screen.findAllByRole('listitem');

  expect(deviceRows).toHaveLength(2);
  expect(deviceRows[0]).toHaveTextContent('Work ChromeChrome · last seen 5 minutes ago');
  expect(deviceRows[1]).toHaveTextContent('Home BraveBrave · not seen yet · 3 changes waiting · 1 change failed');
});

test('the code counts down until it expires, and a new one can be asked for', async () => {
  mockDevicesApi([]);

  renderApp('/devices');

  expect(await screen.findByText(/No browser is connected yet/)).toBeVisible();

  await userEvent.click(screen.getByRole('button', { name: 'Connect a browser' }));

  const pairingDialog = screen.getByRole('dialog', { name: 'Connect a browser' });

  expect(await within(pairingDialog).findByText('ABCD-2342')).toBeVisible();
  expect(pairingDialog).toHaveTextContent('Expires in 10:00');

  await advanceTime(61_000);

  expect(pairingDialog).toHaveTextContent('Expires in 8:59');

  await advanceTime(9 * 60_000);

  expect(within(pairingDialog).getByRole('status')).toHaveTextContent('This code expired.');
  expect(pairingDialog).not.toHaveTextContent('ABCD');

  await userEvent.click(within(pairingDialog).getByRole('button', { name: 'Get a new code' }));

  expect(await within(pairingDialog).findByText('ABCD-2343')).toBeVisible();
  expect(within(pairingDialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
});

test('notices when a browser used the code', async () => {
  const apiState = mockDevicesApi([workChrome]);

  renderApp('/devices');

  await screen.findByText('Work Chrome');

  await userEvent.click(screen.getByRole('button', { name: 'Connect a browser' }));

  await screen.findByText('ABCD-2342');

  apiState.devices = [workChrome, homeBrave];

  await advanceTime(3_000);

  const connectedDialog = await screen.findByRole('dialog', { name: 'Browser connected' });

  expect(connectedDialog).toHaveTextContent('Home Brave is connected.');
  expect(within(connectedDialog).getByRole('button', { name: 'Done' })).toHaveFocus();

  await userEvent.click(within(connectedDialog).getByRole('button', { name: 'Done' }));

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
});

test('says why there is no code, and tries again', async () => {
  mockDevicesApi([]);

  mswServer.use(
    http.post('/v1/devices/pairing-codes', () => errorResponse('UNAVAILABLE', { message: 'Try later.' }), {
      once: true,
    }),
  );

  renderApp('/devices');

  await screen.findByText(/No browser is connected yet/);

  await userEvent.click(screen.getByRole('button', { name: 'Connect a browser' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t get a code. Try later.');

  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

  expect(await screen.findByText('ABCD-2342')).toBeVisible();
});

test('renames a browser in its row', async () => {
  mockDevicesApi([workChrome, homeBrave]);

  renderApp('/devices');

  await userEvent.click(await screen.findByRole('button', { name: 'Rename Work Chrome' }));

  const nameInput = screen.getByRole('textbox', { name: 'New name for Work Chrome' });

  expect(nameInput).toHaveFocus();

  await userEvent.clear(nameInput);
  await userEvent.keyboard('   {Enter}');

  expect(screen.getByRole('alert')).toHaveTextContent('Enter a name.');

  await userEvent.clear(nameInput);
  await userEvent.type(nameInput, ' Office {Enter}');

  expect(await screen.findByRole('heading', { name: 'Office' })).toBeVisible();
  expect(screen.queryByText('Work Chrome')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Rename Office' })).toHaveFocus();
});

test('a failed rename keeps the form, and Escape leaves the old name', async () => {
  mockDevicesApi([workChrome]);

  mswServer.use(http.patch('/v1/devices/:id', () => errorResponse('NOT_FOUND', { message: 'No such device.' })));

  renderApp('/devices');

  await userEvent.click(await screen.findByRole('button', { name: 'Rename Work Chrome' }));

  await userEvent.keyboard(' 2{Enter}');

  expect(await screen.findByRole('alert')).toHaveTextContent('No such device.');

  await userEvent.click(screen.getByRole('textbox'));
  await userEvent.keyboard('{Escape}');

  expect(screen.getByRole('heading', { name: 'Work Chrome' })).toBeVisible();
});

test('disconnects a browser only after confirming', async () => {
  mockDevicesApi([workChrome, homeBrave]);

  renderApp('/devices');

  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect Work Chrome' }));

  // jsdom doesn't turn Escape into a cancel event.
  fireEvent(
    screen.getByRole('dialog', { name: 'Disconnect Work Chrome?' }),
    new Event('cancel', { cancelable: true }),
  );

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getAllByRole('listitem')).toHaveLength(2);

  await userEvent.click(screen.getByRole('button', { name: 'Disconnect Work Chrome' }));

  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Disconnect' }));

  await waitFor(() => {
    expect(screen.queryByText('Work Chrome')).not.toBeInTheDocument();
  });

  expect(screen.getByText('Home Brave')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Browsers' })).toHaveFocus();
});

test('a disconnect that fails after closing its dialog is still told', async () => {
  mockDevicesApi([workChrome]);

  mswServer.use(
    http.delete('/v1/devices/:id', async () => {
      await delay(50);

      return errorResponse('INTERNAL', { message: 'Something broke.' });
    }),
  );

  renderApp('/devices');

  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect Work Chrome' }));

  const disconnectDialog = screen.getByRole('dialog');

  await userEvent.click(within(disconnectDialog).getByRole('button', { name: 'Disconnect' }));
  await userEvent.click(within(disconnectDialog).getByRole('button', { name: 'Cancel' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t disconnect it. Something broke.');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('a saved change shows even when the list cannot be loaded again', async () => {
  mockDevicesApi([workChrome, homeBrave]);

  renderApp('/devices');

  await userEvent.click(await screen.findByRole('button', { name: 'Rename Home Brave' }));

  mswServer.use(http.get('/v1/devices', () => errorResponse('NOT_FOUND')));

  await userEvent.keyboard(' 2{Enter}');

  expect(await screen.findByRole('heading', { name: 'Home Brave 2' })).toBeVisible();

  await userEvent.click(screen.getByRole('button', { name: 'Disconnect Work Chrome' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Disconnect' }));

  await waitFor(() => {
    expect(screen.queryByText('Work Chrome')).not.toBeInTheDocument();
  });

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('closing the dialog right after pairing still brings the new browser', async () => {
  const apiState = mockDevicesApi([]);

  renderApp('/devices');

  await screen.findByText(/No browser is connected yet/);

  await userEvent.click(screen.getByRole('button', { name: 'Connect a browser' }));

  await screen.findByText('ABCD-2342');

  apiState.devices = [homeBrave];

  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  expect(await screen.findByText('Home Brave')).toBeVisible();
});

test('a list that does not load can be tried again', async () => {
  mockDevicesApi([workChrome]);

  mswServer.use(http.get('/v1/devices', () => errorResponse('NOT_FOUND', { message: 'Gone.' }), { once: true }));

  renderApp('/devices');

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your browsers. Gone.');

  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

  expect(await screen.findByText('Work Chrome')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Browsers' })).toHaveFocus();
});
