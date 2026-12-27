import { ERROR_STATUS, type ErrorCode, type ErrorEnvelope } from '@fav/shared';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';

/** `WXT_API_ORIGIN` in vitest.config.ts. */
export const API_ORIGIN = 'http://api.test';

/**
 * The fake API. Importing this starts it for the test file; add handlers with
 * `mswServer.use()`. Every sync asks for ops, so by default there are none.
 * The worker also always wants a WebSocket, which tests play themselves.
 */
export const mswServer = setupServer(
  http.get(`${API_ORIGIN}/v1/sync/ops`, () => HttpResponse.json({ ops: [], hasMore: false })),
  http.post(`${API_ORIGIN}/v1/ws-ticket`, () =>
    HttpResponse.json({ ticket: 'test-ticket', expiresAt: '2030-01-01T00:00:00.000Z' }),
  ),
);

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
