import { ERROR_STATUS, type ErrorCode, type ErrorEnvelope } from '@fav/shared';
import { HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';

/** `WXT_API_ORIGIN` in vitest.config.ts. */
export const API_ORIGIN = 'http://api.test';

/** The fake API. Importing this starts it for the test file; add handlers with `mswServer.use()`. */
export const mswServer = setupServer();

beforeAll(() => {
  mswServer.listen({ onUnhandledFrame: 'error' });
});

afterEach(() => {
  mswServer.resetHandlers();
});

afterAll(() => {
  mswServer.close();
});

/** An error response shaped like the real API's. */
export function errorResponse(errorCode: ErrorCode, message = 'Error message.') {
  const errorEnvelope: ErrorEnvelope = { error: { code: errorCode, message, requestId: 'req-test' } };

  return HttpResponse.json(errorEnvelope, { status: ERROR_STATUS[errorCode] });
}
