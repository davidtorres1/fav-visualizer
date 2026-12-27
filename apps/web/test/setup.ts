import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { FakeWebSocket, openedSockets } from './fake-web-socket.ts';
import { mswServer } from './msw.ts';

// Patient, because a busy machine can take seconds.
configure({ asyncUtilTimeout: 5_000 });

// jsdom has the dialog element but not its methods.
HTMLDialogElement.prototype.showModal = function showModal() {
  this.open = true;
};

HTMLDialogElement.prototype.close = function close() {
  this.open = false;
};

// A request no test expected is a bug in the test or in the app.
beforeAll(() => {
  mswServer.listen({ onUnhandledFrame: 'error' });

  // After MSW, which puts its own there, read-only.
  Object.defineProperty(globalThis, 'WebSocket', { value: FakeWebSocket, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();

  mswServer.resetHandlers();

  openedSockets.length = 0;
});

afterAll(() => {
  mswServer.close();
});

// jsdom has no layout. Every test sees a wide screen.
window.matchMedia = (mediaQuery) =>
  Object.assign(new EventTarget(), { matches: true, media: mediaQuery }) as unknown as MediaQueryList;
