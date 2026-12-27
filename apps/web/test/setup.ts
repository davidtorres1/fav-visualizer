import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { mswServer } from './msw.ts';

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
});

afterEach(() => {
  cleanup();

  mswServer.resetHandlers();
});

afterAll(() => {
  mswServer.close();
});

// jsdom has no layout. Every test sees a wide screen.
window.matchMedia = (mediaQuery) =>
  Object.assign(new EventTarget(), { matches: true, media: mediaQuery }) as unknown as MediaQueryList;
