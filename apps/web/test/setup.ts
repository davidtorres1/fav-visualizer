import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { mswServer } from './msw.ts';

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
