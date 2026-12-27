// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { installFakeChrome } from '../../test/fake-chrome/index.ts';
import { onPopupRequest, type PopupRequest } from '../messages.ts';
import { storedConnectAttempt } from '../pairing/connect-attempt.ts';
import { storedPairing } from '../storage/pairing.ts';
import { storedSyncStatus } from '../storage/sync-state.ts';
import { startPopup } from './popup-view.ts';

const pairedState = {
  status: 'paired',
  deviceId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc',
  token: 'secret',
} as const;

beforeEach(() => {
  installFakeChrome();

  document.body.innerHTML = '<main id="popup"></main>';
});

const openPopup = () => startPopup(document.getElementById('popup')!);

/** Stands in for the worker. */
function answerRequests(answer: (popupRequest: PopupRequest) => Promise<void>) {
  const requestHandler = vi.fn(answer);

  onPopupRequest(requestHandler);

  return requestHandler;
}

test('connects with a code and a name, then shows the connection', async () => {
  const requestHandler = answerRequests(() => storedPairing.set(pairedState));

  await openPopup();

  const codeInput = screen.getByLabelText<HTMLInputElement>('Code');

  const nameInput = screen.getByLabelText<HTMLInputElement>('Name for this browser');

  expect(document.activeElement).toBe(codeInput);
  expect(nameInput.value).toBe('My browser');

  await userEvent.type(codeInput, ' abcd-2345 ');
  await userEvent.clear(nameInput);
  await userEvent.type(nameInput, 'Home{Enter}');

  const connectedHeading = await screen.findByRole('heading', { name: 'Connected' });

  expect(document.activeElement).toBe(connectedHeading);
  expect(requestHandler).toHaveBeenCalledExactlyOnceWith({ type: 'connect', code: 'abcd-2345', name: 'Home' });
  expect(document.body.textContent).toContain('Waiting for the first sync.');
});

test('cannot be sent twice while it connects', async () => {
  let finishRequest = () => {};

  const requestHandler = answerRequests(
    () =>
      new Promise((resolve) => {
        finishRequest = resolve;
      }),
  );

  await openPopup();

  await userEvent.type(screen.getByLabelText('Code'), 'abcd2345{Enter}');

  const submitButton = screen.getByRole<HTMLButtonElement>('button', { name: 'Connecting…' });

  expect(submitButton.disabled).toBe(true);

  await userEvent.type(screen.getByLabelText('Code'), '{Enter}');

  expect(requestHandler).toHaveBeenCalledOnce();

  finishRequest();
});

test('shows why a code was refused, and keeps what was typed', async () => {
  answerRequests(() => Promise.reject(new Error('That code is wrong or expired.')));

  await openPopup();

  const codeInput = screen.getByLabelText<HTMLInputElement>('Code');

  await userEvent.type(codeInput, 'abcd2345{Enter}');

  await waitFor(() => {
    expect(screen.getByRole('alert').textContent).toBe('That code is wrong or expired.');
  });

  expect(codeInput.value).toBe('abcd2345');
  expect(document.activeElement).toBe(codeInput);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Connect' }).disabled).toBe(false);
});

test('asks for what is missing without calling the worker', async () => {
  const requestHandler = answerRequests(() => Promise.resolve());

  await openPopup();

  await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

  expect(screen.getByRole('alert').textContent).toBe('Enter the code.');

  await userEvent.type(screen.getByLabelText('Code'), 'abcd2345');
  await userEvent.clear(screen.getByLabelText('Name for this browser'));
  await userEvent.click(screen.getByRole('button', { name: 'Connect' }));

  expect(screen.getByRole('alert').textContent).toBe('Enter a name.');

  await userEvent.type(screen.getByLabelText('Name for this browser'), 'Home\u0007PC{Enter}');

  expect(screen.getByRole('alert').textContent).toContain('invisible characters');
  expect(document.activeElement).toBe(screen.getByLabelText('Name for this browser'));
  expect(requestHandler).not.toHaveBeenCalled();
});

test('says so when the worker does not answer', async () => {
  await openPopup();

  await userEvent.type(screen.getByLabelText('Code'), 'abcd2345{Enter}');

  await waitFor(() => {
    expect(screen.getByRole('alert').textContent).toBe('The extension didn’t answer. Try again.');
  });
});

test('shows the last sync and its problem, follows changes, and disconnects', async () => {
  await storedPairing.set(pairedState);

  await storedSyncStatus.set({ lastSyncedAt: '2026-12-26T10:00:00.000Z' });

  answerRequests(() => storedPairing.clear());

  await openPopup();

  expect(document.body.textContent).toContain(
    `Last synced ${new Date('2026-12-26T10:00:00.000Z').toLocaleString()}.`,
  );

  const disconnectButton = screen.getByRole('button', { name: 'Disconnect' });

  disconnectButton.focus();

  await storedSyncStatus.set({ lastError: 'Can’t reach the server.' });

  await waitFor(() => {
    expect(screen.getByRole('alert').textContent).toBe('Can’t reach the server.');
  });

  expect(document.activeElement).toBe(disconnectButton);

  await userEvent.click(disconnectButton);

  expect(await screen.findByRole('heading', { name: 'Connect this browser' })).toBeTruthy();
});

test('a popup opened again shows the attempt that is still running, and how it ends', async () => {
  const startedAt = Date.now();

  await storedConnectAttempt.set({ startedAt });

  await openPopup();

  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Connecting…' }).disabled).toBe(true);

  await userEvent.type(screen.getByLabelText('Code'), 'abcd');

  await storedConnectAttempt.set({ startedAt, errorMessage: 'Wrong or expired code.' });

  await waitFor(() => {
    expect(screen.getByRole('alert').textContent).toBe('Wrong or expired code.');
  });

  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Connect' }).disabled).toBe(false);
  expect(screen.getByLabelText<HTMLInputElement>('Code').value).toBe('abcd');
});

test('an attempt whose worker stopped does not block the form, and old errors are gone', async () => {
  await storedConnectAttempt.set({ startedAt: Date.now() - 31_000 });

  await openPopup();

  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Connect' }).disabled).toBe(false);

  await storedConnectAttempt.set({ startedAt: Date.now() - 600_000, errorMessage: 'Old problem.' });

  expect(screen.getByRole('alert').textContent).toBe('');
});

test('a revoked browser is told so, and can connect again', async () => {
  await storedPairing.set(pairedState);

  await openPopup();

  await storedPairing.set({ status: 'revoked' });

  expect(await screen.findByRole('heading', { name: 'This browser was disconnected' })).toBeTruthy();
  expect(screen.getByLabelText('Code')).toBeTruthy();
});
